import { Schema, model } from "mongoose";
import { RefundActionType } from "../types/platformTypes";
import { RefundStatus } from "../types/orderTypes";

const RefundLogSchema = new Schema(
  {
    refundId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Refund",
      index: true,
    },
    orderId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Order",
      index: true,
    },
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
    actionType: {
      type: String,
      enum: Object.values(RefundActionType),
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: Object.values(RefundStatus),
      required: true,
      index: true,
    },
    message: {
      type: String,
      trim: true,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

RefundLogSchema.index({ refundId: 1, createdAt: -1 });
RefundLogSchema.index({ orderId: 1, createdAt: -1 });

export const RefundLogModel = model("RefundLog", RefundLogSchema);
