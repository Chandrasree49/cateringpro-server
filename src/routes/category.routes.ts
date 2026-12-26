import { Router } from "express";
import { z } from "zod";
import mongoose from "mongoose";
import { requireAuth, authorize } from "../middlewares/auth";
import { validate } from "../middlewares/validate";
import { asyncHandler } from "../utils/asyncHandler";
import { sendResponse } from "../utils/sendResponse";
import { ApiError } from "../utils/ApiError";
import { slugify } from "../utils/slugify";
import { Category } from "../models/Category";
import { Package } from "../models/Package";

const router = Router();

const categoryCreateSchema = z.object({
  name: z.string().trim().min(2, "Category name is required").max(80),
  description: z.string().trim().min(5, "Description is required").max(500),
  image: z.string().trim().url("Valid image URL is required"),
  isActive: z.boolean().optional(),
});

const categoryUpdateSchema = categoryCreateSchema.partial();

// PUBLIC: Active categories with package counts
router.get(
  "/",
  asyncHandler(async (_req, res) => {
    const categories = await Category.aggregate([
      { $match: { isActive: true } },
      { $sort: { name: 1 } },
      {
        $lookup: {
          from: "packages",
          let: { cid: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$categoryId", "$$cid"] },
                    { $eq: ["$isVisible", true] },
                    { $ne: ["$isArchived", true] },
                  ],
                },
              },
            },
            { $count: "count" },
          ],
          as: "stats",
        },
      },
      {
        $addFields: {
          packageCount: { $ifNull: [{ $arrayElemAt: ["$stats.count", 0] }, 0] },
        },
      },
      { $project: { stats: 0, __v: 0 } },
    ]);

    sendResponse(res, {
      message: "Categories retrieved",
      data: categories,
    });
  }),
);

// ADMIN: All categories including inactive
router.get(
  "/all",
  requireAuth,
  authorize("admin"),
  asyncHandler(async (_req, res) => {
    const categories = await Category.aggregate([
      { $sort: { createdAt: -1 } },
      {
        $lookup: {
          from: "packages",
          let: { cid: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [{ $eq: ["$categoryId", "$$cid"] }, { $ne: ["$isArchived", true] }],
                },
              },
            },
            { $count: "count" },
          ],
          as: "stats",
        },
      },
      {
        $addFields: {
          packageCount: { $ifNull: [{ $arrayElemAt: ["$stats.count", 0] }, 0] },
        },
      },
      { $project: { stats: 0, __v: 0 } },
    ]);

    sendResponse(res, {
      message: "All categories retrieved",
      data: categories,
    });
  }),
);

// ADMIN: Create category
router.post(
  "/",
  requireAuth,
  authorize("admin"),
  validate(categoryCreateSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof categoryCreateSchema>;
    const slug = slugify(body.name);

    const existing = await Category.findOne({ $or: [{ slug }, { name: body.name }] });
    if (existing) {
      throw ApiError.conflict("A category with that name already exists");
    }

    const category = await Category.create({
      ...body,
      slug,
      isActive: body.isActive ?? true,
    });

    sendResponse(res, {
      statusCode: 201,
      message: "Category created successfully",
      data: category,
    });
  }),
);

// ADMIN: Update category
router.patch(
  "/:id",
  requireAuth,
  authorize("admin"),
  validate(categoryUpdateSchema),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid category ID");
    }

    const body = req.body as z.infer<typeof categoryUpdateSchema>;
    const updates: Record<string, unknown> = { ...body };
    if (body.name) {
      updates.slug = slugify(body.name);
    }

    const updated = await Category.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true, runValidators: true },
    ).lean();

    if (!updated) {
      throw ApiError.notFound("Category not found");
    }

    sendResponse(res, {
      message: "Category updated successfully",
      data: updated,
    });
  }),
);

// ADMIN: Delete category (blocked if active packages use it)
router.delete(
  "/:id",
  requireAuth,
  authorize("admin"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid category ID");
    }

    const linkedCount = await Package.countDocuments({ categoryId: id, isArchived: { $ne: true } });
    if (linkedCount > 0) {
      throw ApiError.conflict(
        `Cannot delete this category because ${linkedCount} active package(s) belong to it. Reassign or remove them first.`,
      );
    }

    const deleted = await Category.findByIdAndDelete(id).lean();
    if (!deleted) {
      throw ApiError.notFound("Category not found");
    }

    sendResponse(res, {
      message: "Category deleted successfully",
    });
  }),
);

export default router;
