import { Router } from "express";
import { z } from "zod";
import mongoose from "mongoose";
import { requireAuth, authorize, type AuthRequest } from "../middlewares/auth";
import { validate } from "../middlewares/validate";
import { asyncHandler } from "../utils/asyncHandler";
import { sendResponse } from "../utils/sendResponse";
import { ApiError } from "../utils/ApiError";
import { Package, FOOD_CATEGORIES } from "../models/Package";
import { Category } from "../models/Category";
import { Booking } from "../models/Booking";
import { Review } from "../models/Review";

const router = Router();

const menuItemSchema = z.object({
  _id: z.string().optional(),
  name: z.string().trim().min(2, "Item name is required").max(100),
  description: z.string().trim().min(3, "Item description is required").max(400),
  foodCategory: z.enum(FOOD_CATEGORIES),
  image: z.string().trim().url("Invalid menu item image URL").or(z.literal("")).optional(),
});

const packageCreateSchema = z.object({
  name: z.string().trim().min(3, "Package name is required").max(120),
  description: z.string().trim().min(10, "Package description must be at least 10 characters").max(2000),
  categoryId: z.string().refine((v) => mongoose.Types.ObjectId.isValid(v), "Invalid category"),
  images: z.array(z.string().trim().url("Invalid image URL")).min(1, "At least one image is required"),
  pricePerPerson: z.coerce.number().positive("Price per person must be greater than 0"),
  minGuests: z.coerce.number().int().min(1, "Minimum guest count must be at least 1"),
  additionalInfo: z.string().trim().max(1500).optional(),
  menuItems: z.array(menuItemSchema).min(1, "At least one menu item is required"),
  isAvailable: z.boolean().optional(),
});

const packageUpdateSchema = packageCreateSchema.partial().extend({
  isFeatured: z.boolean().optional(),
  isVisible: z.boolean().optional(),
});

const publicQuerySchema = z.object({
  search: z.string().trim().optional(),
  category: z.string().trim().optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  featured: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  sort: z.enum(["newest", "price_asc", "price_desc", "rating"]).default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(9),
});

// PUBLIC: Challenge 1 — Backend Search, Filter, Sort & Pagination
router.get(
  "/",
  validate(publicQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const { search, category, minPrice, maxPrice, featured, sort, page, limit } =
      req.query as unknown as z.infer<typeof publicQuerySchema>;

    const filter: Record<string, unknown> = {
      isVisible: true,
      isArchived: { $ne: true },
      isAvailable: true,
    };

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "i");
      filter.$or = [{ name: regex }, { description: regex }];
    }

    if (category) {
      if (mongoose.Types.ObjectId.isValid(category)) {
        filter.categoryId = new mongoose.Types.ObjectId(category);
      } else {
        const cat = await Category.findOne({ slug: category.toLowerCase() }).select("_id").lean();
        if (!cat) {
          sendResponse(res, {
            message: "Packages retrieved",
            data: [],
            meta: { page, limit, total: 0, totalPages: 1 },
          });
          return;
        }
        filter.categoryId = cat._id;
      }
    }

    if (minPrice !== undefined || maxPrice !== undefined) {
      const priceRange: Record<string, number> = {};
      if (minPrice !== undefined) priceRange.$gte = minPrice;
      if (maxPrice !== undefined) priceRange.$lte = maxPrice;
      filter.pricePerPerson = priceRange;
    }

    if (featured !== undefined) {
      filter.isFeatured = featured;
    }

    const sortMap: Record<string, Record<string, 1 | -1>> = {
      newest: { createdAt: -1 },
      price_asc: { pricePerPerson: 1, createdAt: -1 },
      price_desc: { pricePerPerson: -1, createdAt: -1 },
      rating: { ratingAverage: -1, ratingCount: -1, createdAt: -1 },
    };

    const [packages, total] = await Promise.all([
      Package.find(filter)
        .populate("categoryId", "name slug")
        .populate("managerId", "name businessName businessImage image")
        .sort(sortMap[sort] ?? sortMap.newest)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Package.countDocuments(filter),
    ]);

    sendResponse(res, {
      message: "Packages retrieved",
      data: packages,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  }),
);

// MANAGER: Logged-in manager's own packages
router.get(
  "/manager/mine",
  requireAuth,
  authorize("manager"),
  asyncHandler(async (req: AuthRequest, res) => {
    const packages = await Package.find({
      managerId: req.user!.id,
      isArchived: { $ne: true },
    })
      .populate("categoryId", "name slug")
      .sort({ createdAt: -1 })
      .lean();

    sendResponse(res, {
      message: "Your catering packages retrieved",
      data: packages,
    });
  }),
);

// ADMIN: All packages across platform (search & filter)
router.get(
  "/admin/all",
  requireAuth,
  authorize("admin"),
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
    const filter: Record<string, unknown> = { isArchived: { $ne: true } };

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.name = new RegExp(escaped, "i");
    }
    if (category && mongoose.Types.ObjectId.isValid(category)) {
      filter.categoryId = category;
    }

    const packages = await Package.find(filter)
      .populate("categoryId", "name slug")
      .populate("managerId", "name email businessName isActive")
      .sort({ createdAt: -1 })
      .lean();

    sendResponse(res, {
      message: "All packages retrieved",
      data: packages,
    });
  }),
);

// PUBLIC: Single package details with included menu items, manager business info & reviews
router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid package ID");
    }

    const pkg = await Package.findById(id)
      .populate("categoryId", "name slug description")
      .populate(
        "managerId",
        "name email image businessName businessDescription businessImage businessAddress businessPhone phone",
      )
      .lean();

    if (!pkg || pkg.isArchived) {
      throw ApiError.notFound("Catering package not found");
    }

    const reviews = await Review.find({ packageId: id })
      .populate("customerId", "name image")
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    sendResponse(res, {
      message: "Package details retrieved",
      data: { ...pkg, reviews },
    });
  }),
);

// MANAGER: Create package (with embedded menu items)
router.post(
  "/",
  requireAuth,
  authorize("manager"),
  validate(packageCreateSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const body = req.body as z.infer<typeof packageCreateSchema>;

    const category = await Category.findById(body.categoryId).lean();
    if (!category || !category.isActive) {
      throw ApiError.badRequest("Selected catering category does not exist or is inactive");
    }

    const created = await Package.create({
      managerId: req.user!.id,
      name: body.name,
      description: body.description,
      categoryId: body.categoryId,
      images: body.images,
      pricePerPerson: body.pricePerPerson,
      minGuests: body.minGuests,
      additionalInfo: body.additionalInfo ?? "",
      menuItems: body.menuItems.map(({ _id: _omit, ...item }) => ({
        ...item,
        image: item.image ?? "",
      })),
      isAvailable: body.isAvailable ?? true,
      isVisible: true,
      isFeatured: false,
    });

    const populated = await Package.findById(created._id)
      .populate("categoryId", "name slug")
      .lean();

    sendResponse(res, {
      statusCode: 201,
      message: "Catering package created successfully",
      data: populated,
    });
  }),
);

// MANAGER (own only) or ADMIN: Update package
router.patch(
  "/:id",
  requireAuth,
  authorize("manager", "admin"),
  validate(packageUpdateSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid package ID");
    }

    const existing = await Package.findById(id);
    if (!existing || existing.isArchived) {
      throw ApiError.notFound("Catering package not found");
    }

    if (req.user!.role === "manager" && String(existing.managerId) !== req.user!.id) {
      throw ApiError.forbidden("You can only edit your own catering packages");
    }

    const body = req.body as z.infer<typeof packageUpdateSchema>;

    if (body.categoryId) {
      const cat = await Category.findById(body.categoryId).lean();
      if (!cat) throw ApiError.badRequest("Invalid category selected");
      existing.categoryId = new mongoose.Types.ObjectId(body.categoryId);
    }

    if (body.name !== undefined) existing.name = body.name;
    if (body.description !== undefined) existing.description = body.description;
    if (body.images !== undefined) existing.images = body.images;
    if (body.pricePerPerson !== undefined) existing.pricePerPerson = body.pricePerPerson;
    if (body.minGuests !== undefined) existing.minGuests = body.minGuests;
    if (body.additionalInfo !== undefined) existing.additionalInfo = body.additionalInfo;
    if (body.isAvailable !== undefined) existing.isAvailable = body.isAvailable;

    if (body.menuItems !== undefined) {
      existing.menuItems = body.menuItems.map(({ _id: _omit, ...item }) => ({
        ...item,
        image: item.image ?? "",
      }));
    }

    // Only Admin controls platform-wide visibility & featured flags
    if (req.user!.role === "admin") {
      if (body.isFeatured !== undefined) existing.isFeatured = body.isFeatured;
      if (body.isVisible !== undefined) existing.isVisible = body.isVisible;
    }

    await existing.save();

    const populated = await Package.findById(existing._id)
      .populate("categoryId", "name slug")
      .populate("managerId", "name businessName email")
      .lean();

    sendResponse(res, {
      message: "Catering package updated successfully",
      data: populated,
    });
  }),
);

// MANAGER (own only) or ADMIN: Delete (or archive if historical bookings exist)
router.delete(
  "/:id",
  requireAuth,
  authorize("manager", "admin"),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid package ID");
    }

    const existing = await Package.findById(id);
    if (!existing || existing.isArchived) {
      throw ApiError.notFound("Catering package not found");
    }

    if (req.user!.role === "manager" && String(existing.managerId) !== req.user!.id) {
      throw ApiError.forbidden("You can only delete your own catering packages");
    }

    const bookingCount = await Booking.countDocuments({ packageId: id });
    if (bookingCount > 0) {
      // Preserve historical booking integrity by soft-archiving
      existing.isArchived = true;
      existing.isAvailable = false;
      existing.isVisible = false;
      existing.isFeatured = false;
      await existing.save();

      sendResponse(res, {
        message:
          "Package archived instead of deleted to preserve historical booking records.",
        data: { archived: true, id: existing._id },
      });
      return;
    }

    await Package.findByIdAndDelete(id);
    sendResponse(res, {
      message: "Catering package deleted successfully",
      data: { archived: false, id },
    });
  }),
);

export default router;
