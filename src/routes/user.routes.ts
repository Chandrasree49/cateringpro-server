import { Router } from "express";
import { z } from "zod";
import mongoose from "mongoose";
import { requireAuth, authorize, type AuthRequest } from "../middlewares/auth";
import { validate } from "../middlewares/validate";
import { asyncHandler } from "../utils/asyncHandler";
import { sendResponse } from "../utils/sendResponse";
import { ApiError } from "../utils/ApiError";
import { User } from "../models/User";
import { Package } from "../models/Package";
import { Booking } from "../models/Booking";

const router = Router();

const updateProfileSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100).optional(),
  image: z.string().trim().url("Invalid image URL").or(z.literal("")).optional(),
  phone: z.string().trim().max(30).optional(),
  address: z.string().trim().max(300).optional(),
  businessName: z.string().trim().max(120).optional(),
  businessDescription: z.string().trim().max(1200).optional(),
  businessImage: z.string().trim().url("Invalid business image URL").or(z.literal("")).optional(),
  businessAddress: z.string().trim().max(300).optional(),
  businessPhone: z.string().trim().max(30).optional(),
});

const roleChangeSchema = z.object({
  role: z.enum(["customer", "manager", "admin"]),
});

const statusChangeSchema = z.object({
  isActive: z.boolean(),
});

const authorizeManagerByEmailSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  businessName: z.string().trim().max(120).optional(),
  businessPhone: z.string().trim().max(30).optional(),
  businessAddress: z.string().trim().max(300).optional(),
});

const adminUserQuerySchema = z.object({
  search: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(12),
});

// Get logged-in user's full profile
router.get(
  "/me",
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const user = await User.findById(req.user!.id).select("-__v").lean();
    if (!user) {
      throw ApiError.notFound("User profile not found");
    }
    sendResponse(res, {
      message: "Profile retrieved",
      data: user,
    });
  }),
);

// Update logged-in user's own profile (cannot modify role or isActive)
router.patch(
  "/me",
  requireAuth,
  validate(updateProfileSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const updates: Record<string, unknown> = {};
    const body = req.body as z.infer<typeof updateProfileSchema>;

    const allowedCustomerFields = ["name", "image", "phone", "address"] as const;
    const allowedManagerFields = [
      "businessName",
      "businessDescription",
      "businessImage",
      "businessAddress",
      "businessPhone",
    ] as const;

    for (const key of allowedCustomerFields) {
      if (body[key] !== undefined) updates[key] = body[key];
    }

    if (req.user!.role === "manager" || req.user!.role === "admin") {
      for (const key of allowedManagerFields) {
        if (body[key] !== undefined) updates[key] = body[key];
      }
    }

    const updated = await User.findByIdAndUpdate(
      req.user!.id,
      { $set: updates },
      { new: true, runValidators: true },
    )
      .select("-__v")
      .lean();

    if (!updated) {
      throw ApiError.notFound("User profile not found");
    }

    sendResponse(res, {
      message: "Profile updated successfully",
      data: updated,
    });
  }),
);

// ADMIN: List all customers (searchable & paginated)
router.get(
  "/admin/customers",
  requireAuth,
  authorize("admin"),
  validate(adminUserQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const { search, page, limit } = req.query as unknown as z.infer<typeof adminUserQuerySchema>;
    const filter: Record<string, unknown> = { role: "customer" };

    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ name: regex }, { email: regex }];
    }

    const [customers, total] = await Promise.all([
      User.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select("-__v")
        .lean(),
      User.countDocuments(filter),
    ]);

    sendResponse(res, {
      message: "Customers retrieved",
      data: customers,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  }),
);

// ADMIN: List all catering managers with aggregated package & booking counts
router.get(
  "/admin/managers",
  requireAuth,
  authorize("admin"),
  validate(adminUserQuerySchema, "query"),
  asyncHandler(async (req, res) => {
    const { search, page, limit } = req.query as unknown as z.infer<typeof adminUserQuerySchema>;
    const match: Record<string, unknown> = { role: "manager" };

    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      match.$or = [{ name: regex }, { email: regex }, { businessName: regex }];
    }

    const [managers, total] = await Promise.all([
      User.aggregate([
        { $match: match },
        { $sort: { createdAt: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
        {
          $lookup: {
            from: "packages",
            let: { mid: "$_id" },
            pipeline: [
              { $match: { $expr: { $and: [{ $eq: ["$managerId", "$$mid"] }, { $ne: ["$isArchived", true] }] } } },
              { $count: "count" },
            ],
            as: "pkgStats",
          },
        },
        {
          $lookup: {
            from: "bookings",
            let: { mid: "$_id" },
            pipeline: [
              { $match: { $expr: { $eq: ["$managerId", "$$mid"] } } },
              {
                $group: {
                  _id: null,
                  totalBookings: { $sum: 1 },
                  revenue: {
                    $sum: { $cond: [{ $eq: ["$paymentStatus", "Paid"] }, "$totalAmount", 0] },
                  },
                },
              },
            ],
            as: "bookingStats",
          },
        },
        {
          $addFields: {
            packageCount: { $ifNull: [{ $arrayElemAt: ["$pkgStats.count", 0] }, 0] },
            bookingCount: { $ifNull: [{ $arrayElemAt: ["$bookingStats.totalBookings", 0] }, 0] },
            totalRevenue: { $ifNull: [{ $arrayElemAt: ["$bookingStats.revenue", 0] }, 0] },
          },
        },
        { $project: { pkgStats: 0, bookingStats: 0, __v: 0 } },
      ]),
      User.countDocuments(match),
    ]);

    sendResponse(res, {
      message: "Catering managers retrieved",
      data: managers,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  }),
);

// ADMIN: Authorize an existing registered user as a Catering Manager by email
router.post(
  "/admin/managers",
  requireAuth,
  authorize("admin"),
  validate(authorizeManagerByEmailSchema),
  asyncHandler(async (req, res) => {
    const { email, businessName, businessPhone, businessAddress } = req.body as z.infer<
      typeof authorizeManagerByEmailSchema
    >;

    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      throw ApiError.notFound(
        "No registered account found with that email. Ask the user to register first, then authorize them as a Catering Manager.",
      );
    }

    if (user.role === "admin") {
      throw ApiError.badRequest("Cannot convert an Admin account into a Catering Manager");
    }

    user.role = "manager";
    user.isActive = true;
    if (businessName !== undefined) user.businessName = businessName;
    if (businessPhone !== undefined) user.businessPhone = businessPhone;
    if (businessAddress !== undefined) user.businessAddress = businessAddress;
    await user.save();

    sendResponse(res, {
      statusCode: 200,
      message: `${user.name} has been authorized as a Catering Manager`,
      data: user,
    });
  }),
);

// ADMIN: Get individual user or manager details with packages & bookings
router.get(
  "/admin/:id",
  requireAuth,
  authorize("admin"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid user ID");
    }

    const user = await User.findById(id).select("-__v").lean();
    if (!user) {
      throw ApiError.notFound("User not found");
    }

    const [packages, bookings] = await Promise.all([
      user.role === "manager"
        ? Package.find({ managerId: id, isArchived: { $ne: true } })
            .populate("categoryId", "name slug")
            .sort({ createdAt: -1 })
            .lean()
        : Promise.resolve([]),
      user.role === "manager"
        ? Booking.find({ managerId: id })
            .populate("customerId", "name email")
            .sort({ createdAt: -1 })
            .limit(20)
            .lean()
        : Booking.find({ customerId: id })
            .populate("managerId", "name businessName email")
            .sort({ createdAt: -1 })
            .limit(20)
            .lean(),
    ]);

    sendResponse(res, {
      message: "User details retrieved",
      data: { user, packages, bookings },
    });
  }),
);

// ADMIN: Change user role
router.patch(
  "/admin/:id/role",
  requireAuth,
  authorize("admin"),
  validate(roleChangeSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid user ID");
    }

    const { role } = req.body as z.infer<typeof roleChangeSchema>;

    if (id === req.user!.id && role !== "admin") {
      throw ApiError.badRequest("Admins cannot demote themselves");
    }

    const updated = await User.findByIdAndUpdate(id, { $set: { role } }, { new: true })
      .select("-__v")
      .lean();

    if (!updated) {
      throw ApiError.notFound("User not found");
    }

    sendResponse(res, {
      message: `User role updated to ${role}`,
      data: updated,
    });
  }),
);

// ADMIN: Activate / deactivate user or manager
router.patch(
  "/admin/:id/status",
  requireAuth,
  authorize("admin"),
  validate(statusChangeSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid user ID");
    }

    const { isActive } = req.body as z.infer<typeof statusChangeSchema>;

    if (id === req.user!.id && !isActive) {
      throw ApiError.badRequest("Admins cannot deactivate their own account");
    }

    const updated = await User.findByIdAndUpdate(id, { $set: { isActive } }, { new: true })
      .select("-__v")
      .lean();

    if (!updated) {
      throw ApiError.notFound("User not found");
    }

    sendResponse(res, {
      message: isActive ? "Account activated" : "Account deactivated",
      data: updated,
    });
  }),
);

export default router;
