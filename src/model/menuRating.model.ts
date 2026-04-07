import { Schema, model } from "mongoose";

const MenuRatingSchema = new Schema(
  {
    restaurantId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Restaurant",
      index: true,
    },
    branchId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Branch",
      index: true,
    },
    menuId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Menu",
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "User",
      index: true,
    },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
    },
    review: {
      type: String,
      trim: true,
      maxlength: 500,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

MenuRatingSchema.index({ restaurantId: 1, userId: 1, menuId: 1 }, { unique: true });
MenuRatingSchema.index({ restaurantId: 1, menuId: 1 });
MenuRatingSchema.index({ userId: 1, createdAt: -1 });

export const MenuRatingModel = model("MenuRating", MenuRatingSchema);
