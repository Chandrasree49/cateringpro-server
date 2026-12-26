import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export const TRANSACTION_STATUSES = ["Pending", "Paid", "Failed", "Refunded"] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

export interface ITransaction extends Document {
  transactionId: string;
  bookingId: Types.ObjectId;
  customerId: Types.ObjectId;
  managerId: Types.ObjectId;
  amount: number;
  currency: string;
  paymentMethod: string;
  stripeSessionId?: string;
  stripePaymentIntentId?: string;
  status: TransactionStatus;
  paidAt?: Date;
  verifiedAt?: Date;
  failureReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const transactionSchema = new Schema<ITransaction>(
  {
    transactionId: { type: String, required: true, unique: true, index: true },
    bookingId: { type: Schema.Types.ObjectId, ref: "Booking", required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    managerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    amount: { type: Number, required: true, min: 1 },
    currency: { type: String, default: "BDT", uppercase: true },
    paymentMethod: { type: String, default: "Stripe" },
    stripeSessionId: { type: String, unique: true, sparse: true },
    stripePaymentIntentId: { type: String, default: "" },
    status: {
      type: String,
      enum: TRANSACTION_STATUSES,
      default: "Pending",
      index: true,
    },
    paidAt: { type: Date },
    verifiedAt: { type: Date },
    failureReason: { type: String, default: "" },
  },
  { timestamps: true },
);

// Prevent duplicate Paid transactions for the exact same booking at the database layer
transactionSchema.index(
  { bookingId: 1, status: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "Paid" },
  },
);

export const Transaction: Model<ITransaction> =
  (mongoose.models.Transaction as Model<ITransaction>) ||
  mongoose.model<ITransaction>("Transaction", transactionSchema);
