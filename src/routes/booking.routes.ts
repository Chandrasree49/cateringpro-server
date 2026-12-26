import { Router } from "express";
import { z } from "zod";
import mongoose from "mongoose";
import { requireAuth, authorize, type AuthRequest } from "../middlewares/auth";
import { validate } from "../middlewares/validate";
import { asyncHandler } from "../utils/asyncHandler";
import { sendResponse } from "../utils/sendResponse";
import { ApiError } from "../utils/ApiError";
import { generateCode } from "../utils/slugify";
import { Booking, BOOKING_STATUSES, PAYMENT_STATUSES, type BookingStatus } from "../models/Booking";
import { Package } from "../models/Package";
import { Transaction } from "../models/Transaction";
import { Review } from "../models/Review";

const router = Router();

const createBookingSchema = z.object({
  packageId: z.string().refine((v) => mongoose.Types.ObjectId.isValid(v), "Invalid package ID"),
  eventType: z.string().trim().min(2, "Event type is required").max(100),
  eventDate: z.string().refine((val) => {
    const parsed = new Date(val);
    if (Number.isNaN(parsed.getTime())) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return parsed >= today;
  }, "Event date must be today or in the future"),
  eventLocation: z.string().trim().min(5, "Event location is required").max(300),
  guestCount: z.coerce.number().int().min(1, "Guest count must be at least 1"),
  specialRequirements: z.string().trim().max(1500).optional(),
});

const respondBookingSchema = z.object({
  action: z.enum(["accept", "reject"]),
  rejectionReason: z.string().trim().max(500).optional(),
});

const progressBookingSchema = z.object({
  status: z.enum(["Preparation", "In Progress", "Completed"]),
  note: z.string().trim().max(400).optional(),
});

const reportIssueSchema = z.object({
  issueReport: z.string().trim().min(10, "Please describe the issue (at least 10 characters)").max(1000),
});

const adminBookingUpdateSchema = z.object({
  issueResolved: z.boolean().optional(),
  status: z.enum(["Cancelled", "Rejected"]).optional(),
  note: z.string().trim().max(400).optional(),
});

const ALLOWED_PROGRESS_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  Pending: [],
  Confirmed: ["Preparation"],
  Preparation: ["In Progress"],
  "In Progress": ["Completed"],
  Completed: [],
  Rejected: [],
  Cancelled: [],
};

// CUSTOMER: Create booking request (strict server-side price calculation)
router.post(
  "/",
  requireAuth,
  authorize("customer"),
  validate(createBookingSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const body = req.body as z.infer<typeof createBookingSchema>;

    const pkg = await Package.findById(body.packageId).populate("categoryId", "name").lean();
    if (!pkg || pkg.isArchived || !pkg.isVisible || !pkg.isAvailable) {
      throw ApiError.notFound("Selected catering package is currently unavailable");
    }

    if (String(pkg.managerId) === req.user!.id) {
      throw ApiError.badRequest("You cannot book your own catering package");
    }

    if (body.guestCount < pkg.minGuests) {
      throw ApiError.badRequest(
        `Minimum guest requirement for "${pkg.name}" is ${pkg.minGuests} guests`,
      );
    }

    // Security invariant: never trust frontend price/total
    const pricePerPerson = pkg.pricePerPerson;
    const totalAmount = pricePerPerson * body.guestCount;
    const categoryName =
      typeof pkg.categoryId === "object" && pkg.categoryId !== null && "name" in pkg.categoryId
        ? String((pkg.categoryId as { name: string }).name)
        : "Catering";

    const booking = await Booking.create({
      bookingCode: generateCode("CP"),
      customerId: req.user!.id,
      managerId: pkg.managerId,
      packageId: pkg._id,
      packageSnapshot: {
        name: pkg.name,
        categoryName,
        image: pkg.images[0] ?? "",
        pricePerPerson,
        minGuests: pkg.minGuests,
        menuItems: pkg.menuItems.map((m) => ({
          name: m.name,
          description: m.description,
          foodCategory: m.foodCategory,
          image: m.image ?? "",
        })),
      },
      eventType: body.eventType,
      eventDate: new Date(body.eventDate),
      eventLocation: body.eventLocation,
      guestCount: body.guestCount,
      specialRequirements: body.specialRequirements ?? "",
      pricePerPerson,
      totalAmount,
      status: "Pending",
      paymentStatus: "Unpaid",
      statusHistory: [
        {
          status: "Pending",
          note: "Booking request submitted by customer",
          updatedBy: new mongoose.Types.ObjectId(req.user!.id),
          updatedAt: new Date(),
        },
      ],
    });

    sendResponse(res, {
      statusCode: 201,
      message: "Booking request submitted successfully! Awaiting catering manager approval.",
      data: booking,
    });
  }),
);

// CUSTOMER: My bookings
router.get(
  "/mine",
  requireAuth,
  authorize("customer"),
  asyncHandler(async (req: AuthRequest, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const filter: Record<string, unknown> = { customerId: req.user!.id };
    if (status && (BOOKING_STATUSES as readonly string[]).includes(status)) {
      filter.status = status;
    }

    const bookings = await Booking.find(filter)
      .populate("managerId", "name email businessName businessPhone businessImage image")
      .sort({ createdAt: -1 })
      .lean();

    sendResponse(res, {
      message: "Your bookings retrieved",
      data: bookings,
    });
  }),
);

// MANAGER: Bookings for logged-in catering manager
router.get(
  "/manager",
  requireAuth,
  authorize("manager"),
  asyncHandler(async (req: AuthRequest, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const scope = typeof req.query.scope === "string" ? req.query.scope : "all";
    const filter: Record<string, unknown> = { managerId: req.user!.id };

    if (scope === "requests") {
      filter.status = { $in: ["Pending", "Rejected", "Cancelled"] };
    } else if (scope === "events") {
      filter.status = { $in: ["Confirmed", "Preparation", "In Progress", "Completed"] };
    }

    if (status && (BOOKING_STATUSES as readonly string[]).includes(status)) {
      filter.status = status;
    }

    const bookings = await Booking.find(filter)
      .populate("customerId", "name email phone image")
      .sort({ eventDate: 1, createdAt: -1 })
      .lean();

    sendResponse(res, {
      message: "Manager bookings retrieved",
      data: bookings,
    });
  }),
);

// ADMIN: All bookings across platform with search & filters
router.get(
  "/admin/all",
  requireAuth,
  authorize("admin"),
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const managerId = typeof req.query.managerId === "string" ? req.query.managerId.trim() : "";
    const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const paymentStatus =
      typeof req.query.paymentStatus === "string" ? req.query.paymentStatus.trim() : "";
    const eventDate = typeof req.query.eventDate === "string" ? req.query.eventDate.trim() : "";
    const hasIssue = req.query.hasIssue === "true";

    const filter: Record<string, unknown> = {};
    if (managerId && mongoose.Types.ObjectId.isValid(managerId)) filter.managerId = managerId;
    if (status && (BOOKING_STATUSES as readonly string[]).includes(status)) filter.status = status;
    if (paymentStatus && (PAYMENT_STATUSES as readonly string[]).includes(paymentStatus)) {
      filter.paymentStatus = paymentStatus;
    }
    if (hasIssue) {
      filter.issueReport = { $ne: "" };
      filter.issueResolved = false;
    }
    if (eventDate) {
      const start = new Date(eventDate);
      if (!Number.isNaN(start.getTime())) {
        const end = new Date(start);
        end.setDate(end.getDate() + 1);
        filter.eventDate = { $gte: start, $lt: end };
      }
    }

    let bookings = await Booking.find(filter)
      .populate("customerId", "name email phone image")
      .populate("managerId", "name email businessName businessPhone image")
      .sort({ createdAt: -1 })
      .lean();

    if (search) {
      const q = search.toLowerCase();
      bookings = bookings.filter((b) => {
        const customer = b.customerId as unknown as { name?: string; email?: string } | null;
        return (
          customer?.name?.toLowerCase().includes(q) ||
          customer?.email?.toLowerCase().includes(q) ||
          b.bookingCode.toLowerCase().includes(q) ||
          b.packageSnapshot.name.toLowerCase().includes(q)
        );
      });
    }

    sendResponse(res, {
      message: "All bookings retrieved",
      data: bookings,
    });
  }),
);

// SHARED (authorized owner or admin): Single booking details
router.get(
  "/:id",
  requireAuth,
  asyncHandler(async (req: AuthRequest, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid booking ID");
    }

    const booking = await Booking.findById(id)
      .populate("customerId", "name email phone address image")
      .populate(
        "managerId",
        "name email image businessName businessDescription businessAddress businessPhone phone",
      )
      .lean();

    if (!booking) {
      throw ApiError.notFound("Booking not found");
    }

    const customerId = String((booking.customerId as { _id: unknown })._id);
    const managerId = String((booking.managerId as { _id: unknown })._id);

    if (
      req.user!.role !== "admin" &&
      req.user!.id !== customerId &&
      req.user!.id !== managerId
    ) {
      throw ApiError.forbidden("You do not have permission to view this booking");
    }

    const [transactions, review] = await Promise.all([
      Transaction.find({ bookingId: id }).sort({ createdAt: -1 }).lean(),
      Review.findOne({ bookingId: id }).lean(),
    ]);

    sendResponse(res, {
      message: "Booking details retrieved",
      data: { ...booking, transactions, review },
    });
  }),
);

// CUSTOMER: Cancel a pending booking request
router.patch(
  "/:id/cancel",
  requireAuth,
  authorize("customer"),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid booking ID");
    }

    const booking = await Booking.findById(id);
    if (!booking) throw ApiError.notFound("Booking not found");

    if (String(booking.customerId) !== req.user!.id) {
      throw ApiError.forbidden("You can only cancel your own bookings");
    }

    if (booking.status !== "Pending") {
      throw ApiError.badRequest(
        `Only pending booking requests can be cancelled. Current status: ${booking.status}`,
      );
    }

    booking.status = "Cancelled";
    booking.statusHistory.push({
      status: "Cancelled",
      note: "Cancelled by customer while pending",
      updatedBy: new mongoose.Types.ObjectId(req.user!.id),
      updatedAt: new Date(),
    });
    await booking.save();

    sendResponse(res, {
      message: "Booking request cancelled",
      data: booking,
    });
  }),
);

// MANAGER: Accept or Reject pending booking request (fixed price cannot be modified)
router.patch(
  "/:id/respond",
  requireAuth,
  authorize("manager"),
  validate(respondBookingSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid booking ID");
    }

    const { action, rejectionReason } = req.body as z.infer<typeof respondBookingSchema>;
    const booking = await Booking.findById(id);
    if (!booking) throw ApiError.notFound("Booking not found");

    if (String(booking.managerId) !== req.user!.id) {
      throw ApiError.forbidden("You can only manage bookings assigned to your business");
    }

    if (booking.status !== "Pending") {
      throw ApiError.badRequest(
        `Cannot respond to a booking with status "${booking.status}". Only pending requests can be accepted or rejected.`,
      );
    }

    if (action === "accept") {
      booking.status = "Confirmed";
      booking.statusHistory.push({
        status: "Confirmed",
        note: "Accepted by catering manager. Pay after service completion.",
        updatedBy: new mongoose.Types.ObjectId(req.user!.id),
        updatedAt: new Date(),
      });
    } else {
      booking.status = "Rejected";
      booking.rejectionReason = rejectionReason ?? "";
      booking.statusHistory.push({
        status: "Rejected",
        note: rejectionReason || "Rejected by catering manager due to unavailability",
        updatedBy: new mongoose.Types.ObjectId(req.user!.id),
        updatedAt: new Date(),
      });
    }

    await booking.save();

    sendResponse(res, {
      message:
        action === "accept"
          ? "Booking request accepted and confirmed!"
          : "Booking request rejected",
      data: booking,
    });
  }),
);

// MANAGER: Update confirmed event progress (Confirmed -> Preparation -> In Progress -> Completed)
// SECURITY: Cannot mark booking as Paid manually!
router.patch(
  "/:id/progress",
  requireAuth,
  authorize("manager"),
  validate(progressBookingSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid booking ID");
    }

    const { status: nextStatus, note } = req.body as z.infer<typeof progressBookingSchema>;
    const booking = await Booking.findById(id);
    if (!booking) throw ApiError.notFound("Booking not found");

    if (String(booking.managerId) !== req.user!.id) {
      throw ApiError.forbidden("You can only update your own events");
    }

    const allowedNext = ALLOWED_PROGRESS_TRANSITIONS[booking.status] ?? [];
    if (!allowedNext.includes(nextStatus)) {
      throw ApiError.badRequest(
        `Invalid status transition from "${booking.status}" to "${nextStatus}". Expected next step: ${allowedNext.join(", ") || "none"}.`,
      );
    }

    booking.status = nextStatus;
    booking.statusHistory.push({
      status: nextStatus,
      note:
        note ||
        (nextStatus === "Completed"
          ? "Event completed! Full payment is now open for the customer."
          : `Event status updated to ${nextStatus}`),
      updatedBy: new mongoose.Types.ObjectId(req.user!.id),
      updatedAt: new Date(),
    });
    await booking.save();

    sendResponse(res, {
      message:
        nextStatus === "Completed"
          ? "Event marked as Completed. Customer can now complete full payment."
          : `Event updated to ${nextStatus}`,
      data: booking,
    });
  }),
);

// CUSTOMER: Report an issue on a booking
router.post(
  "/:id/report-issue",
  requireAuth,
  authorize("customer"),
  validate(reportIssueSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid booking ID");
    }

    const { issueReport } = req.body as z.infer<typeof reportIssueSchema>;
    const booking = await Booking.findById(id);
    if (!booking) throw ApiError.notFound("Booking not found");

    if (String(booking.customerId) !== req.user!.id) {
      throw ApiError.forbidden("You can only report issues on your own bookings");
    }

    booking.issueReport = issueReport;
    booking.issueResolved = false;
    await booking.save();

    sendResponse(res, {
      message: "Issue reported to CaterPro Admin team for review",
      data: booking,
    });
  }),
);

// ADMIN: Resolve reported issue or cancel inappropriate booking
router.patch(
  "/:id/admin-update",
  requireAuth,
  authorize("admin"),
  validate(adminBookingUpdateSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw ApiError.badRequest("Invalid booking ID");
    }

    const { issueResolved, status, note } = req.body as z.infer<typeof adminBookingUpdateSchema>;
    const booking = await Booking.findById(id);
    if (!booking) throw ApiError.notFound("Booking not found");

    if (issueResolved !== undefined) {
      booking.issueResolved = issueResolved;
    }

    if (status && booking.paymentStatus !== "Paid") {
      booking.status = status;
      booking.statusHistory.push({
        status,
        note: note || `Updated by Admin to ${status}`,
        updatedBy: new mongoose.Types.ObjectId(req.user!.id),
        updatedAt: new Date(),
      });
    }

    await booking.save();

    sendResponse(res, {
      message: "Booking updated by Admin",
      data: booking,
    });
  }),
);

export default router;
