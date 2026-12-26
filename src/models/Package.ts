import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export const FOOD_CATEGORIES = [
  "Appetizer",
  "Main Course",
  "Side Dish",
  "Dessert",
  "Beverage",
] as const;

export type FoodCategory = (typeof FOOD_CATEGORIES)[number];

export interface IMenuItem {
  _id?: Types.ObjectId;
  name: string;
  description: string;
  foodCategory: FoodCategory;
  image?: string;
}

export interface IPackage extends Document {
  managerId: Types.ObjectId;
  name: string;
  description: string;
  categoryId: Types.ObjectId;
  images: string[];
  pricePerPerson: number;
  minGuests: number;
  additionalInfo: string;
  menuItems: IMenuItem[];
  isFeatured: boolean;
  isAvailable: boolean;
  isVisible: boolean;
  isArchived: boolean;
  ratingAverage: number;
  ratingCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const menuItemSchema = new Schema<IMenuItem>(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, required: true, trim: true, maxlength: 400 },
    foodCategory: {
      type: String,
      enum: FOOD_CATEGORIES,
      required: true,
    },
    image: { type: String, default: "", trim: true },
  },
  { _id: true },
);

const packageSchema = new Schema<IPackage>(
  {
    managerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", required: true, index: true },
    images: {
      type: [String],
      validate: [(v: string[]) => v.length >= 1, "At least one package image is required"],
    },
    pricePerPerson: { type: Number, required: true, min: 1, index: true },
    minGuests: { type: Number, required: true, min: 1 },
    additionalInfo: { type: String, default: "", trim: true, maxlength: 1500 },
    menuItems: {
      type: [menuItemSchema],
      validate: [(v: IMenuItem[]) => v.length >= 1, "At least one menu item is required"],
    },
    isFeatured: { type: Boolean, default: false, index: true },
    isAvailable: { type: Boolean, default: true, index: true },
    isVisible: { type: Boolean, default: true, index: true },
    isArchived: { type: Boolean, default: false, index: true },
    ratingAverage: { type: Number, default: 0, min: 0, max: 5 },
    ratingCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

packageSchema.index({ name: "text", description: "text" });
packageSchema.index({ isVisible: 1, isArchived: 1, isAvailable: 1, pricePerPerson: 1 });

export const Package: Model<IPackage> =
  (mongoose.models.Package as Model<IPackage>) ||
  mongoose.model<IPackage>("Package", packageSchema);
