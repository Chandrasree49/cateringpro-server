import { Router, type Request, type Response } from "express";
import { z } from "zod";
import mongoose from "mongoose";
import Stripe from "stripe";
import { env } from "../config/env";
import { requireAuth, authorize, type AuthRequest } from "../middlewares/auth";
import { validate } from "../middlewares/validate";
import { asyncHandler } from "../utils/asyncHandler";
import { sendResponse } from "../utils/sendResponse";
import { ApiError } from "../utils/ApiError";
import { generateCode } from "../utils/slugify";
import { Booking } from "../models/Booking";
import { Transaction } from "../models/Transaction";

const stripe = new Stripe(env.STRIPE_SECRET_KEY);

const router = Router();

const createCheckoutSchema = z.object({
  bookingId: z.string().refine((v) => mongoose.Types.ObjectId.isValid(v), "Invalid booking ID"),
});

const verifySessionSchema = z.object({
  sessionId: z.string().min(5, "Stripe session ID is required"),
  bookingId: z.string().refine((v) => mongoose.Types.ObjectId.isValid(v), "Invalid booking ID"),
});

/**
 * Idempotent helper: marks a booking + transaction Paid after server-side Stripe verification.
 */
async function markPaymentPaid(params: {
  bookingId: string;
  sessionId: string;
  paymentIntentId?: string;
  transactionId?: string;
}) {
  const { bookingId, sessionId, paymentIntentId, transactionId } = params;

  const booking = await Booking.findById(bookingId);
  if (!booking) return null;

  const now = new Date();

  let tx = await Transaction.findOne({ stripeSessionId: sessionId });
  if (!tx && transactionId) {
    tx = await Transaction.findOne({ transactionId });
  }

  if (tx) {
    if (tx.status !== "Paid") {
      tx.status = "Paid";
      tx.stripeSessionId = sessionId;
      if (paymentIntentId) tx.stripePaymentIntentId = paymentIntentId;
      tx.paidAt = now;
      tx.verifiedAt = now;
      await tx.save();
    }
  } else {
    tx = await Transaction.create({
      transactionId: transactionId || generateCode("TXN"),
      bookingId: booking._id,
      customerId: booking.customerId,
      managerId: booking.managerId,
      amount: booking.totalAmount,
      currency: "BDT",
      paymentMethod: "Stripe",
      stripeSessionId: sessionId,
      stripePaymentIntentId: paymentIntentId ?? "",
      status: "Paid",
      paidAt: now,
      verifiedAt: now,
    });
  }

  if (booking.paymentStatus !== "Paid") {
    booking.paymentStatus = "Paid";
    booking.paidAt = now;
    booking.statusHistory.push({
      status: booking.status,
      note: `Full payment of BDT ${booking.totalAmount.toLocaleString()} verified via Stripe (${tx.transactionId}).`,
      updatedBy: booking.customerId,
      updatedAt: now,
    });
    await booking.save();
  }

  return { booking, transaction: tx };
}

/**
 * Stripe Webhook handler — MUST be mounted with express.raw({ type: "application/json" })
 * BEFORE express.json().
 */
export async function handleStripeWebhook(req: Request, res: Response): Promise<void> {
  if (!env.STRIPE_WEBHOOK_SECRET) {
    res.status(400).send("Webhook secret not configured");
    return;
  }

  const signature = req.headers["stripe-signature"];
  if (!signature || typeof signature !== "string") {
    res.status(400).send("Missing Stripe signature");
    return;
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body as Buffer, signature, env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Signature verification failed";
    console.error("[Stripe Webhook] Verification failed:", msg);
    res.status(400).send(`Webhook Error: ${msg}`);
    return;
  }

  try {
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status === "paid" && session.metadata?.bookingId) {
        await markPaymentPaid({
          bookingId: session.metadata.bookingId,
          sessionId: session.id,
          paymentIntentId:
            typeof session.payment_intent === "string"
              ? session.payment_intent
              : session.payment_intent?.id,
          transactionId: session.metadata.transactionId,
        });
      }
    } else if (event.type === "checkout.session.expired") {
      const session = event.data.object as Stripe.Checkout.Session;
      await Transaction.findOneAndUpdate(
        { stripeSessionId: session.id, status: "Pending" },
        { $set: { status: "Failed", failureReason: "Checkout session expired" } },
      );
      if (session.metadata?.bookingId) {
        await Booking.findOneAndUpdate(
          { _id: session.metadata.bookingId, paymentStatus: "Pending" },
          { $set: { paymentStatus: "Failed" } },
        );
      }
    } else if (event.type === "payment_intent.payment_failed") {
      const intent = event.data.object as Stripe.PaymentIntent;
      await Transaction.findOneAndUpdate(
        { stripePaymentIntentId: intent.id, status: "Pending" },
        {
          $set: {
            status: "Failed",
            failureReason: intent.last_payment_error?.message ?? "Payment failed",
          },
        },
      );
    }

    res.status(200).json({ received: true });
  } catch (err) {
    console.error("[Stripe Webhook] Processing error:", err);
    res.status(500).json({ error: "Webhook processing failed" });
  }
}

// CUSTOMER: Create Stripe Checkout session (ONLY after Completed status, full amount from DB)
router.post(
  "/create-checkout-session",
  requireAuth,
  authorize("customer"),
  validate(createCheckoutSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const { bookingId } = req.body as z.infer<typeof createCheckoutSchema>;

    const booking = await Booking.findById(bookingId).lean();
    if (!booking) throw ApiError.notFound("Booking not found");

    if (String(booking.customerId) !== req.user!.id) {
      throw ApiError.forbidden("You can only pay for your own bookings");
    }

    if (booking.status !== "Completed") {
      throw ApiError.badRequest(
        "Payment is only available after the Catering Manager marks your event as Completed.",
      );
    }

    if (booking.paymentStatus === "Paid") {
      throw ApiError.conflict("This booking has already been paid in full.");
    }

    const existingPaid = await Transaction.findOne({ bookingId, status: "Paid" }).lean();
    if (existingPaid) {
      throw ApiError.conflict("A verified payment already exists for this booking.");
    }

    const transactionId = generateCode("TXN");
    const successUrl = `${env.primaryClientUrl}/dashboard/customer/bookings/${booking._id}?payment=success&session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = `${env.primaryClientUrl}/dashboard/customer/bookings/${booking._id}?payment=cancelled`;

    // Strictly use server-stored totalAmount (never frontend input)
    const unitAmount = Math.round(booking.totalAmount * 100);

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: req.user!.email,
      line_items: [
        {
          price_data: {
            currency: "bdt",
            product_data: {
              name: `${booking.packageSnapshot.name} (${booking.guestCount} guests)`,
              description: `CaterPro Booking ${booking.bookingCode} • ${booking.eventType} on ${new Date(
                booking.eventDate,
              ).toLocaleDateString("en-US")}`,
              ...(booking.packageSnapshot.image ? { images: [booking.packageSnapshot.image] } : {}),
            },
            unit_amount: unitAmount,
          },
          quantity: 1,
        },
      ],
      metadata: {
        bookingId: String(booking._id),
        transactionId,
        customerId: req.user!.id,
        managerId: String(booking.managerId),
      },
      success_url: successUrl,
      cancel_url: cancelUrl,
    });

    await Transaction.create({
      transactionId,
      bookingId: booking._id,
      customerId: booking.customerId,
      managerId: booking.managerId,
      amount: booking.totalAmount,
      currency: "BDT",
      paymentMethod: "Stripe",
      stripeSessionId: session.id,
      status: "Pending",
    });

    await Booking.findByIdAndUpdate(booking._id, {
      $set: { paymentStatus: "Pending" },
    });

    sendResponse(res, {
      statusCode: 201,
      message: "Stripe checkout session created",
      data: {
        url: session.url,
        sessionId: session.id,
        transactionId,
      },
    });
  }),
);

// CUSTOMER: Server-side verification on redirect back from Stripe Checkout
router.post(
  "/verify-session",
  requireAuth,
  authorize("customer"),
  validate(verifySessionSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const { sessionId, bookingId } = req.body as z.infer<typeof verifySessionSchema>;

    const booking = await Booking.findById(bookingId).lean();
    if (!booking) throw ApiError.notFound("Booking not found");
    if (String(booking.customerId) !== req.user!.id) {
      throw ApiError.forbidden("You are not authorized to verify this payment");
    }

    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (session.metadata?.bookingId !== bookingId) {
      throw ApiError.badRequest("Payment session does not match this booking");
    }

    if (session.payment_status !== "paid") {
      throw ApiError.badRequest("Payment has not been completed yet");
    }

    const expectedAmount = Math.round(booking.totalAmount * 100);
    if (session.amount_total !== null && session.amount_total !== expectedAmount) {
      throw ApiError.badRequest("Paid amount does not match booking total");
    }

    const result = await markPaymentPaid({
      bookingId,
      sessionId: session.id,
      paymentIntentId:
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id,
      transactionId: session.metadata?.transactionId,
    });

    sendResponse(res, {
      message: "Payment verified successfully! Your booking is now Paid.",
      data: result,
    });
  }),
);

// CUSTOMER: Payment history
router.get(
  "/customer/mine",
  requireAuth,
  authorize("customer"),
  asyncHandler(async (req: AuthRequest, res) => {
    const transactions = await Transaction.find({ customerId: req.user!.id })
      .populate("bookingId", "bookingCode packageSnapshot eventDate eventType status")
      .populate("managerId", "name businessName email")
      .sort({ createdAt: -1 })
      .lean();

    sendResponse(res, {
      message: "Customer payment history retrieved",
      data: transactions,
    });
  }),
);

// MANAGER: Payment & revenue overview
router.get(
  "/manager/mine",
  requireAuth,
  authorize("manager"),
  asyncHandler(async (req: AuthRequest, res) => {
    const managerObjId = new mongoose.Types.ObjectId(req.user!.id);

    const [transactions, awaitingPayment, summaryAgg] = await Promise.all([
      Transaction.find({ managerId: req.user!.id })
        .populate("customerId", "name email phone")
        .populate("bookingId", "bookingCode packageSnapshot eventDate guestCount status paymentStatus")
        .sort({ createdAt: -1 })
        .lean(),
      Booking.find({
        managerId: req.user!.id,
        status: "Completed",
        paymentStatus: { $ne: "Paid" },
      })
        .populate("customerId", "name email phone")
        .sort({ eventDate: -1 })
        .lean(),
      Transaction.aggregate([
        { $match: { managerId: managerObjId } },
        {
          $group: {
            _id: "$status",
            totalAmount: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const paidStats = summaryAgg.find((s) => s._id === "Paid");
    const pendingAmount = awaitingPayment.reduce((sum, b) => sum + b.totalAmount, 0);

    sendResponse(res, {
      message: "Manager payment & revenue overview retrieved",
      data: {
        transactions,
        awaitingPayment,
        summary: {
          totalRevenueReceived: paidStats?.totalAmount ?? 0,
          successfulTransactions: paidStats?.count ?? 0,
          pendingPaymentsAmount: pendingAmount,
          awaitingPaymentCount: awaitingPayment.length,
        },
      },
    });
  }),
);

// ADMIN: All transactions across platform
router.get(
  "/admin/all",
  requireAuth,
  authorize("admin"),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const filter: Record<string, unknown> = {};
    if (["Pending", "Paid", "Failed", "Refunded"].includes(status)) {
      filter.status = status;
    }

    const [transactions, awaitingPayment, summaryAgg] = await Promise.all([
      Transaction.find(filter)
        .populate("customerId", "name email")
        .populate("managerId", "name businessName email")
        .populate("bookingId", "bookingCode packageSnapshot eventDate status")
        .sort({ createdAt: -1 })
        .lean(),
      Booking.find({
        status: "Completed",
        paymentStatus: { $ne: "Paid" },
      })
        .populate("customerId", "name email")
        .populate("managerId", "name businessName email")
        .sort({ eventDate: -1 })
        .lean(),
      Transaction.aggregate([
        {
          $group: {
            _id: "$status",
            totalAmount: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const statsByStatus: Record<string, { amount: number; count: number }> = {
      Paid: { amount: 0, count: 0 },
      Pending: { amount: 0, count: 0 },
      Failed: { amount: 0, count: 0 },
      Refunded: { amount: 0, count: 0 },
    };
    for (const row of summaryAgg) {
      statsByStatus[row._id] = { amount: row.totalAmount, count: row.count };
    }

    sendResponse(res, {
      message: "All transactions retrieved",
      data: {
        transactions,
        awaitingPayment,
        summary: {
          totalRevenue: statsByStatus.Paid.amount,
          successfulTransactions: statsByStatus.Paid.count,
          pendingTransactions: statsByStatus.Pending.count,
          failedTransactions: statsByStatus.Failed.count,
          refundedTransactions: statsByStatus.Refunded.count,
          awaitingPaymentCount: awaitingPayment.length,
          awaitingPaymentAmount: awaitingPayment.reduce((sum, b) => sum + b.totalAmount, 0),
        },
      },
    });
  }),
);

export default router;
