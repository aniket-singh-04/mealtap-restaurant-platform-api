import { Schema, model } from "mongoose";
import {
  PaymentProvider,
  PaymentPurpose,
  PaymentStatus,
} from "../types/paymentTypes";

const PaymentAttemptSchema = new Schema(
  {
    orderId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
      ref: "Order",
    },
    branchId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
      ref: "Branch",
    },
    customerId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
      ref: "User",
    },
    provider: {
      type: String,
      enum: Object.values(PaymentProvider),
      required: true,
    },
    purpose: {
      type: String,
      enum: Object.values(PaymentPurpose),
      required: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    providerRefId: {
      type: String,
      index: true,
    },
    providerPaymentId: {
      type: String,
      sparse: true,
      unique: true,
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
    retries: {
      type: Number,
      default: 0,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
    lastFailureCode: {
      type: String,
    },
    lastFailureMessage: {
      type: String,
    },
    capturedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

PaymentAttemptSchema.index({ provider: 1, providerRefId: 1 });
PaymentAttemptSchema.index(
  { orderId: 1, purpose: 1, status: 1 },
  {
    partialFilterExpression: {
      status: {
        $in: [
          PaymentStatus.INITIATED,
          PaymentStatus.PENDING_CUSTOMER_ACTION,
          PaymentStatus.AUTHORIZED,
        ],
      },
    },
  },
);

export const PaymentAttemptModel = model("PaymentAttempt", PaymentAttemptSchema);
