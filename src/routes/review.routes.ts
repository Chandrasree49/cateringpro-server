import { Router } from "express";
import { z } from "zod";
import mongoose from "mongoose";
import { requireAuth, authorize, type AuthRequest } from "../middlewares/auth";
import { validate } from "../middlewares/validate";
import { asyncHandler } from "../utils/asyncHandler";
import { sendResponse } from "../utils/sendResponse";
import { ApiError } from "../utils/ApiError";
import { Review } from "../models/Review";
import { Booking } from "../models/Booking";
import { Package } from "../models/Package";

const router = Router();

const createReviewSchema = z.object({
  bookingId: z.string().refine((v) => mongoose.Types.ObjectId.isValid(v), "Invalid booking ID"),
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().min(5, "Please share at least a short review").max(1000),
});

// PUBLIC: Latest reviews for homepage testimonials
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 6));
    const reviews = await Review.find()
      .populate("customerId", "name image")
      .populate("packageId", "name")
      .sort({ rating: -1, createdAt: -1 })
      .limit(limit)
      .lean();

    sendResponse(res, {
      message: "Reviews retrieved",
      data: reviews,
    });
  }),
);

// PUBLIC: Reviews for a specific package
router.get(
  "/package/:packageId",
  asyncHandler(async (req, res) => {
    const packageId = String(req.params.packageId);
    if (!mongoose.Types.ObjectId.isValid(packageId)) {
      throw ApiError.badRequest("Invalid package ID");
    }

    const reviews = await Review.find({ packageId })
      .populate("customerId", "name image")
      .sort({ createdAt: -1 })
      .lean();

    sendResponse(res, {
      message: "Package reviews retrieved",
      data: reviews,
    });
  }),
);

// CUSTOMER: Submit review for completed & paid booking
router.post(
  "/",
  requireAuth,
  authorize("customer"),
  validate(createReviewSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const { bookingId, rating, comment } = req.body as z.infer<typeof createReviewSchema>;

    const booking = await Booking.findById(bookingId);
    if (!booking) throw ApiError.notFound("Booking not found");

    if (String(booking.customerId) !== req.user!.id) {
      throw ApiError.forbidden("You can only review your own completed bookings");
    }

    if (booking.status !== "Completed") {
      throw ApiError.badRequest("You can submit a review only after the event is Completed");
    }

    const existing = await Review.findOne({ bookingId });
    if (existing) {
      throw ApiError.conflict("You have already submitted a review for this booking");
    }

    const review = await Review.create({
      bookingId: booking._id,
      packageId: booking.packageId,
      customerId: req.user!.id,
      managerId: booking.managerId,
      rating,
      comment,
    });

    // Update package rating summary via aggregation
    const stats = await Review.aggregate([
      { $match: { packageId: booking.packageId } },
      {
        $group: {
          _id: "$packageId",
          avgRating: { $avg: "$rating" },
          count: { $sum: 1 },
        },
      },
    ]);

    if (stats.length > 0) {
      await Package.findByIdAndUpdate(booking.packageId, {
        $set: {
          ratingAverage: Math.round(stats[0].avgRating * 10) / 10,
          ratingCount: stats[0].count,
        },
      });
    }

    sendResponse(res, {
      statusCode: 201,
      message: "Thank you for reviewing your catering experience!",
      data: review,
    });
  }),
);

export default router;
