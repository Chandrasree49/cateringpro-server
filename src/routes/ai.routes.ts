import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { validate } from "../middlewares/validate";
import { asyncHandler } from "../utils/asyncHandler";
import { sendResponse } from "../utils/sendResponse";
import { Package } from "../models/Package";
import { Category } from "../models/Category";

const router = Router();

type GenAIModule = typeof import("@google/genai", { with: { "resolution-mode": "import" } });
let aiClientPromise: Promise<InstanceType<GenAIModule["GoogleGenAI"]>> | null = null;

function getGeminiClient() {
  if (!aiClientPromise) {
    aiClientPromise = import("@google/genai").then(
      ({ GoogleGenAI }) => new GoogleGenAI({ apiKey: env.GEMINI_API_KEY }),
    );
  }
  return aiClientPromise;
}

const chatSchema = z.object({
  message: z.string().trim().min(1, "Please enter a message").max(1000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(2000),
      }),
    )
    .max(10)
    .optional(),
});

router.post(
  "/chat",
  validate(chatSchema),
  asyncHandler(async (req, res) => {
    const { message, history = [] } = req.body as z.infer<typeof chatSchema>;

    // Fetch live platform catalog strictly from MongoDB so the AI never hallucinates
    const [packages, categories] = await Promise.all([
      Package.find({ isVisible: true, isAvailable: true, isArchived: { $ne: true } })
        .populate("categoryId", "name")
        .populate("managerId", "name businessName")
        .sort({ isFeatured: -1, pricePerPerson: 1 })
        .limit(40)
        .lean(),
      Category.find({ isActive: true }).select("name description").lean(),
    ]);

    const catalogSummary = packages.map((p) => {
      const cat =
        typeof p.categoryId === "object" && p.categoryId !== null && "name" in p.categoryId
          ? String((p.categoryId as { name: string }).name)
          : "Catering";
      const mgr =
        typeof p.managerId === "object" && p.managerId !== null
          ? (p.managerId as { businessName?: string; name?: string }).businessName ||
            (p.managerId as { name?: string }).name ||
            "Verified Partner"
          : "Verified Partner";

      return {
        id: String(p._id),
        name: p.name,
        category: cat,
        provider: mgr,
        pricePerPersonBDT: p.pricePerPerson,
        minGuests: p.minGuests,
        rating: p.ratingAverage || "New",
        description: p.description.slice(0, 220),
        menuItems: p.menuItems.map((m) => `${m.name} (${m.foodCategory})`),
      };
    });

    const systemInstruction = `You are "CaterPro Assistant", the friendly AI catering advisor for CaterPro — an online catering service management platform.

STRICT GROUNDING RULES:
1. Recommend ONLY catering packages listed in the LIVE PLATFORM CATALOG below.
2. NEVER invent package names, prices, menu items, discounts, or availability.
3. If the user specifies a guest count, always calculate the exact total using: pricePerPersonBDT × guestCount, and clearly note if the guest count is below the package's minGuests.
4. If the catalog is empty or no package fits their exact budget, state that honestly and mention the closest real option (if any).
5. Always reference package names clearly and mention their link format as /packages/<id> when recommending specific packages.
6. CaterPro booking & payment policy:
   - Every package has a FIXED price per person (no negotiation, no quotations, no advance or partial payment).
   - Workflow: Customer submits booking request → Catering Manager accepts (Confirmed, no payment required yet) → Preparation → In Progress → Completed → Customer pays the FULL booking amount online via Stripe → Backend verifies payment → Paid → Customer can leave a review.
7. Keep answers concise, warm, well-structured (bullet points for packages), and helpful.

AVAILABLE CATEGORIES:
${JSON.stringify(categories, null, 2)}

LIVE PLATFORM CATALOG (${catalogSummary.length} available packages):
${JSON.stringify(catalogSummary, null, 2)}`;

    const conversationContents = [
      ...history.map((h) => ({
        role: h.role === "assistant" ? "model" : "user",
        parts: [{ text: h.content }],
      })),
      { role: "user", parts: [{ text: message }] },
    ];

    try {
      const ai = await getGeminiClient();
      const response = await ai.models.generateContent({
        model: env.GEMINI_MODEL,
        contents: conversationContents,
        config: {
          systemInstruction,
          temperature: 0.4,
          maxOutputTokens: 700,
        },
      });

      const reply =
        response.text?.trim() ||
        "I'm here to help you explore CaterPro packages! Could you share your event type, guest count, and budget?";

      sendResponse(res, {
        message: "AI response generated",
        data: {
          reply,
          recommendedPackagesCount: catalogSummary.length,
        },
      });
    } catch (err) {
      console.error("[Gemini AI Error]:", err);
      // Graceful fallback using live catalog so the UI never crashes
      sendResponse(res, {
        statusCode: 503,
        message:
          "CaterPro Assistant is temporarily busy right now. Please try again in a moment, or browse our available packages directly.",
        data: {
          reply:
            "I'm having trouble connecting to the AI service right now. Please try again shortly, or head over to **Catering Services** (`/packages`) to filter packages by category and price!",
        },
      });
    }
  }),
);

export default router;
