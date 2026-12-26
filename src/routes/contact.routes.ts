import { Router } from "express";
import { z } from "zod";
import { requireAuth, authorize } from "../middlewares/auth";
import { validate } from "../middlewares/validate";
import { asyncHandler } from "../utils/asyncHandler";
import { sendResponse } from "../utils/sendResponse";
import { ContactMessage } from "../models/ContactMessage";

const router = Router();

const contactSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(100),
  email: z.string().trim().email("Valid email address is required"),
  phone: z.string().trim().max(30).optional(),
  subject: z.string().trim().min(3, "Subject is required").max(150),
  message: z.string().trim().min(10, "Message must be at least 10 characters").max(2000),
});

router.post(
  "/",
  validate(contactSchema),
  asyncHandler(async (req, res) => {
    const msg = await ContactMessage.create(req.body);
    sendResponse(res, {
      statusCode: 201,
      message: "Your message has been sent! Our team will respond shortly.",
      data: msg,
    });
  }),
);

router.get(
  "/",
  requireAuth,
  authorize("admin"),
  asyncHandler(async (_req, res) => {
    const messages = await ContactMessage.find().sort({ createdAt: -1 }).limit(100).lean();
    sendResponse(res, {
      message: "Contact messages retrieved",
      data: messages,
    });
  }),
);

export default router;
