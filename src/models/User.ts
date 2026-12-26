import mongoose, { Schema, type Document, type Model } from "mongoose";

export type UserRole = "customer" | "manager" | "admin";

export interface IUser extends Document {
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string;
  role: UserRole;
  isActive: boolean;
  phone?: string;
  address?: string;
  businessName?: string;
  businessDescription?: string;
  businessImage?: string;
  businessAddress?: string;
  businessPhone?: string;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    emailVerified: { type: Boolean, default: false },
    image: { type: String, default: "" },
    role: {
      type: String,
      enum: ["customer", "manager", "admin"],
      default: "customer",
      index: true,
    },
    isActive: { type: Boolean, default: true, index: true },
    phone: { type: String, default: "", trim: true },
    address: { type: String, default: "", trim: true },
    businessName: { type: String, default: "", trim: true },
    businessDescription: { type: String, default: "", trim: true },
    businessImage: { type: String, default: "" },
    businessAddress: { type: String, default: "", trim: true },
    businessPhone: { type: String, default: "", trim: true },
  },
  {
    timestamps: true,
    collection: "user", // Shares BetterAuth's user collection
  },
);

export const User: Model<IUser> =
  (mongoose.models.User as Model<IUser>) || mongoose.model<IUser>("User", userSchema);
