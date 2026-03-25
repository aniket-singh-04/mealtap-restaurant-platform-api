import { Schema, model } from "mongoose";
import { RefundStatus } from "../types/orderTypes";
import { PaymentProvider } from "../types/paymentTypes";

const RefundSchema = new Schema(
  {
    paymentAttemptId: {
      type: Schema.Types.ObjectId,
      required: true,
      unique: true,
      ref: "PaymentAttempt",
      index: true,
    },
    orderId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Order",
      index: true,
    },
    provider: {
      type: String,
      enum: Object.values(PaymentProvider),
      required: true,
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
      enum: Object.values(RefundStatus),
      required: true,
      index: true,
    },
    providerRefundId: {
      type: String,
      index: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    initiatedByActorType: {
      type: String,
      enum: ["admin", "customer", "staff", "system"],
      required: true,
    },
    initiatedByActorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    reason: {
      type: String,
      trim: true,
    },
    retryCount: {
      type: Number,
      default: 0,
    },
    nextRetryAt: {
      type: Date,
      index: true,
    },
    lastErrorCode: {
      type: String,
    },
    lastErrorMessage: {
      type: String,
    },
    providerPayload: {
      type: Schema.Types.Mixed,
      default: {},
    },
    processedAt: {
      type: Date,
    },
    failedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

RefundSchema.index({ orderId: 1, createdAt: -1 });
RefundSchema.index({ status: 1, nextRetryAt: 1 });

export const RefundModel = model("Refund", RefundSchema);
