import { Schema, model } from "mongoose";
import { IRestaurant } from "../types/restaurantTypes";

const RestaurantSchema = new Schema<IRestaurant>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },

    legalName: {
      type: String,
      trim: true,
    },

    gstNumber: {
      type: String,
      trim: true,
    },

    supportEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },

    supportPhone: {
      type: String,
      required: true,
      trim: true,
    },

    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },

    isVerified: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

/**
 * Model Export
 * Collection name will be: restaurants
 */
export const RestaurantModel = model<IRestaurant>(
  "Restaurant",
  RestaurantSchema
);
