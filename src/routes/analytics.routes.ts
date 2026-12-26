import { Router } from "express";
import mongoose from "mongoose";
import { requireAuth, authorize, type AuthRequest } from "../middlewares/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { sendResponse } from "../utils/sendResponse";
import { User } from "../models/User";
import { Package } from "../models/Package";
import { Booking } from "../models/Booking";
import { Transaction } from "../models/Transaction";

const router = Router();

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

// CUSTOMER Dashboard Overview (MongoDB Aggregation)
router.get(
  "/customer",
  requireAuth,
  authorize("customer"),
  asyncHandler(async (req: AuthRequest, res) => {
    const customerObjId = new mongoose.Types.ObjectId(req.user!.id);

    const [statusCounts, paidTotalAgg, recentBookings] = await Promise.all([
      Booking.aggregate([
        { $match: { customerId: customerObjId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      Transaction.aggregate([
        { $match: { customerId: customerObjId, status: "Paid" } },
        { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } },
      ]),
      Booking.find({ customerId: customerObjId })
        .populate("managerId", "name businessName image")
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
    ]);

    const countByStatus = (status: string) =>
      statusCounts.find((s) => s._id === status)?.count ?? 0;

    const totalBookings = statusCounts.reduce((acc, s) => acc + s.count, 0);

    sendResponse(res, {
      message: "Customer analytics retrieved",
      data: {
        stats: {
          totalBookings,
          pendingRequests: countByStatus("Pending"),
          confirmedBookings:
            countByStatus("Confirmed") + countByStatus("Preparation") + countByStatus("In Progress"),
          completedEvents: countByStatus("Completed"),
          totalAmountPaid: paidTotalAgg[0]?.total ?? 0,
        },
        statusDistribution: statusCounts.map((s) => ({ status: s._id, count: s.count })),
        recentBookings,
      },
    });
  }),
);

// MANAGER Dashboard Overview (Challenge 3: MongoDB Aggregation Pipelines)
router.get(
  "/manager",
  requireAuth,
  authorize("manager"),
  asyncHandler(async (req: AuthRequest, res) => {
    const managerObjId = new mongoose.Types.ObjectId(req.user!.id);
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
    sixMonthsAgo.setDate(1);
    sixMonthsAgo.setHours(0, 0, 0, 0);

    const [
      totalPackages,
      statusCounts,
      awaitingPaymentCount,
      txSummary,
      monthlyRevenueAgg,
      popularPackages,
      recentBookings,
    ] = await Promise.all([
      Package.countDocuments({ managerId: managerObjId, isArchived: { $ne: true } }),
      Booking.aggregate([
        { $match: { managerId: managerObjId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      Booking.countDocuments({
        managerId: managerObjId,
        status: "Completed",
        paymentStatus: { $ne: "Paid" },
      }),
      Transaction.aggregate([
        { $match: { managerId: managerObjId, status: "Paid" } },
        { $group: { _id: null, totalRevenue: { $sum: "$amount" }, txCount: { $sum: 1 } } },
      ]),
      Transaction.aggregate([
        {
          $match: {
            managerId: managerObjId,
            status: "Paid",
            paidAt: { $gte: sixMonthsAgo },
          },
        },
        {
          $group: {
            _id: { year: { $year: "$paidAt" }, month: { $month: "$paidAt" } },
            revenue: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ]),
      Booking.aggregate([
        { $match: { managerId: managerObjId, status: { $nin: ["Cancelled", "Rejected"] } } },
        {
          $group: {
            _id: "$packageId",
            packageName: { $first: "$packageSnapshot.name" },
            bookings: { $sum: 1 },
            revenue: {
              $sum: { $cond: [{ $eq: ["$paymentStatus", "Paid"] }, "$totalAmount", 0] },
            },
          },
        },
        { $sort: { bookings: -1 } },
        { $limit: 5 },
      ]),
      Booking.find({ managerId: managerObjId })
        .populate("customerId", "name email image")
        .sort({ createdAt: -1 })
        .limit(6)
        .lean(),
    ]);

    const countByStatus = (status: string) =>
      statusCounts.find((s) => s._id === status)?.count ?? 0;

    const totalBookingRequests = statusCounts.reduce((acc, s) => acc + s.count, 0);

    const monthlyRevenue = monthlyRevenueAgg.map((m) => ({
      month: `${MONTH_NAMES[(m._id.month - 1) % 12]} ${m._id.year}`,
      revenue: m.revenue,
      transactions: m.count,
    }));

    sendResponse(res, {
      message: "Manager analytics retrieved",
      data: {
        stats: {
          totalPackages,
          totalBookingRequests,
          pendingRequests: countByStatus("Pending"),
          confirmedBookings:
            countByStatus("Confirmed") + countByStatus("Preparation") + countByStatus("In Progress"),
          completedEvents: countByStatus("Completed"),
          completedAwaitingPayment: awaitingPaymentCount,
          totalRevenue: txSummary[0]?.totalRevenue ?? 0,
          successfulTransactions: txSummary[0]?.txCount ?? 0,
        },
        statusDistribution: statusCounts.map((s) => ({ status: s._id, count: s.count })),
        monthlyRevenue,
        popularPackages,
        recentBookings,
      },
    });
  }),
);

// ADMIN Dashboard Overview (Challenge 3: Platform-wide MongoDB Aggregation Pipelines)
router.get(
  "/admin",
  requireAuth,
  authorize("admin"),
  asyncHandler(async (_req, res) => {
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
    sixMonthsAgo.setDate(1);
    sixMonthsAgo.setHours(0, 0, 0, 0);

    const [
      totalCustomers,
      totalManagers,
      totalPackages,
      statusCounts,
      awaitingPaymentAgg,
      revenueAgg,
      monthlyRevenueAgg,
      bookingsPerManager,
      popularPackages,
      recentBookings,
    ] = await Promise.all([
      User.countDocuments({ role: "customer" }),
      User.countDocuments({ role: "manager" }),
      Package.countDocuments({ isArchived: { $ne: true } }),
      Booking.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      Booking.aggregate([
        { $match: { status: "Completed", paymentStatus: { $ne: "Paid" } } },
        { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$totalAmount" } } },
      ]),
      Transaction.aggregate([
        { $match: { status: "Paid" } },
        { $group: { _id: null, totalRevenue: { $sum: "$amount" }, count: { $sum: 1 } } },
      ]),
      Transaction.aggregate([
        { $match: { status: "Paid", paidAt: { $gte: sixMonthsAgo } } },
        {
          $group: {
            _id: { year: { $year: "$paidAt" }, month: { $month: "$paidAt" } },
            revenue: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ]),
      Booking.aggregate([
        {
          $group: {
            _id: "$managerId",
            totalBookings: { $sum: 1 },
            completedBookings: {
              $sum: { $cond: [{ $eq: ["$status", "Completed"] }, 1, 0] },
            },
            revenue: {
              $sum: { $cond: [{ $eq: ["$paymentStatus", "Paid"] }, "$totalAmount", 0] },
            },
          },
        },
        { $sort: { totalBookings: -1 } },
        { $limit: 8 },
        {
          $lookup: {
            from: "user",
            localField: "_id",
            foreignField: "_id",
            as: "manager",
          },
        },
        { $unwind: { path: "$manager", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            managerName: { $ifNull: ["$manager.businessName", "$manager.name"] },
            totalBookings: 1,
            completedBookings: 1,
            revenue: 1,
          },
        },
      ]),
      Booking.aggregate([
        { $match: { status: { $nin: ["Cancelled", "Rejected"] } } },
        {
          $group: {
            _id: "$packageId",
            packageName: { $first: "$packageSnapshot.name" },
            categoryName: { $first: "$packageSnapshot.categoryName" },
            bookings: { $sum: 1 },
            revenue: {
              $sum: { $cond: [{ $eq: ["$paymentStatus", "Paid"] }, "$totalAmount", 0] },
            },
          },
        },
        { $sort: { bookings: -1 } },
        { $limit: 6 },
      ]),
      Booking.find()
        .populate("customerId", "name email")
        .populate("managerId", "name businessName")
        .sort({ createdAt: -1 })
        .limit(6)
        .lean(),
    ]);

    const countByStatus = (status: string) =>
      statusCounts.find((s) => s._id === status)?.count ?? 0;

    const totalBookings = statusCounts.reduce((acc, s) => acc + s.count, 0);

    const monthlyRevenue = monthlyRevenueAgg.map((m) => ({
      month: `${MONTH_NAMES[(m._id.month - 1) % 12]} ${m._id.year}`,
      revenue: m.revenue,
      transactions: m.count,
    }));

    sendResponse(res, {
      message: "Admin platform analytics retrieved",
      data: {
        stats: {
          totalCustomers,
          totalManagers,
          totalPackages,
          totalBookings,
          completedEvents: countByStatus("Completed"),
          totalRevenueReceived: revenueAgg[0]?.totalRevenue ?? 0,
          successfulTransactions: revenueAgg[0]?.count ?? 0,
          awaitingPaymentCount: awaitingPaymentAgg[0]?.count ?? 0,
          awaitingPaymentAmount: awaitingPaymentAgg[0]?.amount ?? 0,
        },
        statusDistribution: statusCounts.map((s) => ({ status: s._id, count: s.count })),
        monthlyRevenue,
        bookingsPerManager,
        popularPackages,
        recentBookings,
      },
    });
  }),
);

export default router;
