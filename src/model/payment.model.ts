import { Schema, model } from "mongoose";
import {
  PaymentProvider,
  PaymentStatus,
} from "../types/paymentTypes";

const PaymentSchema = new Schema(
  {
    orderId: {
      type: Schema.Types.ObjectId,
      required: true,
      unique: true, // 1 ─── 1 relationship
      index: true,
      ref: "Order",
    },

    provider: {
      type: String,
      enum: Object.values(PaymentProvider),
      required: true,
    },

    providerRefId: {
      type: String,
      required: true,
      index: true,
    },

    amount: {
      type: Number,
      required: true,
      min: 0,
    },

    currency: {
      type: String,
      default: "INR",
    },

    status: {
      type: String,
      enum: Object.values(PaymentStatus),
      required: true,
      index: true,
    },

    capturedAt: {
      type: Date,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  }
);

PaymentSchema.index({ provider: 1, providerRefId: 1 });

export const PaymentModel = model("Payment", PaymentSchema);
