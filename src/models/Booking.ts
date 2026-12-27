import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { IMenuItem } from "./Package";

export const BOOKING_STATUSES = [
  "Pending",
  "Confirmed",
  "Preparation",
  "In Progress",
  "Completed",
  "Rejected",
  "Cancelled",
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const PAYMENT_STATUSES = ["Unpaid", "Pending", "Paid", "Failed", "Refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface IStatusHistoryEntry {
  status: BookingStatus;
  note?: string;
  updatedBy: Types.ObjectId;
  updatedAt: Date;
}

export interface IPackageSnapshot {
  name: string;
  categoryName: string;
  image: string;
  pricePerPerson: number;
  minGuests: number;
  menuItems: IMenuItem[];
}

export interface IBooking extends Document {
  bookingCode: string;
  customerId: Types.ObjectId;
  managerId: Types.ObjectId;
  packageId: Types.ObjectId;
  packageSnapshot: IPackageSnapshot;
  eventType: string;
  eventDate: Date;
  eventLocation: string;
  guestCount: number;
  specialRequirements: string;
  pricePerPerson: number;
  totalAmount: number;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  rejectionReason: string;
  issueReport?: string;
  issueResolved?: boolean;
  paidAt?: Date;
  statusHistory: IStatusHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const snapshotMenuItemSchema = new Schema<IMenuItem>(
  {
    name: { type: String, required: true },
    description: { type: String, required: true },
    foodCategory: { type: String, required: true },
    image: { type: String, default: "" },
  },
  { _id: false },
);

const bookingSchema = new Schema<IBooking>(
  {
    bookingCode: { type: String, required: true, unique: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    managerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    packageId: { type: Schema.Types.ObjectId, ref: "Package", required: true, index: true },
    packageSnapshot: {
      name: { type: String, required: true },
      categoryName: { type: String, required: true },
      image: { type: String, default: "" },
      pricePerPerson: { type: Number, required: true },
      minGuests: { type: Number, required: true },
      menuItems: { type: [snapshotMenuItemSchema], default: [] },
    },
    eventType: { type: String, required: true, trim: true, maxlength: 100 },
    eventDate: { type: Date, required: true, index: true },
    eventLocation: { type: String, required: true, trim: true, maxlength: 300 },
    guestCount: { type: Number, required: true, min: 1 },
    specialRequirements: { type: String, default: "", trim: true, maxlength: 1500 },
    pricePerPerson: { type: Number, required: true, min: 1 },
    totalAmount: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: BOOKING_STATUSES,
      default: "Pending",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "Unpaid",
      index: true,
    },
    rejectionReason: { type: String, default: "", trim: true, maxlength: 500 },
    issueReport: { type: String, default: "", trim: true, maxlength: 1000 },
    issueResolved: { type: Boolean, default: true },
    paidAt: { type: Date },
    statusHistory: [
      {
        status: { type: String, enum: BOOKING_STATUSES, required: true },
        note: { type: String, default: "" },
        updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
        updatedAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true },
);

bookingSchema.index({ status: 1, paymentStatus: 1, createdAt: -1 });
bookingSchema.index({ managerId: 1, status: 1, eventDate: 1 });

export const Booking: Model<IBooking> =
  (mongoose.models.Booking as Model<IBooking>) ||
  mongoose.model<IBooking>("Booking", bookingSchema);
