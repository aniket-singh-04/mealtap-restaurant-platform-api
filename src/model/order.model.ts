import {
  IOrder,
  OrderStatus,
  OrderType,
  PaymentStatus,
} from "../types/orderTypes";
import { model, Schema } from "mongoose";

/* ==============================
   SUB-SCHEMAS
============================== */

const AddonSnapshotSchema = new Schema(
  {
    // addonId: { type: Schema.Types.ObjectId, required: true },
    nameSnapshot: { type: String, required: true },
    priceDeltaSnapshot: { type: Number, required: true },
  },
  { _id: false }
);

const OrderItemSchema = new Schema(
  {
    itemId: { type: Schema.Types.ObjectId, required: true },
    nameSnapshot: { type: String, required: true },
    priceSnapshot: { type: Number, required: true },
    addonsSnapshot: { type: [AddonSnapshotSchema], default: [] },
    quantity: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const TotalsSnapshotSchema = new Schema(
  {
    subtotal: { type: Number, required: true },
    addonsTotal: { type: Number, required: true },
    tax: { type: Number, required: true },
    discount: { type: Number, required: true },
    grandTotal: { type: Number, required: true },
  },
  { _id: false }
);

const StatusHistorySchema = new Schema(
  {
    state: {
      type: String,
      enum: Object.values(OrderStatus),
      required: true,
    },
    actor: {
      type: String,
      enum: ["admin", "customer", "system"], //  enum: ["customer", "admin", "staff"],
      required: true,
    },
    timestamp: {
      type: Date,
      required: true,
    },
  },
  { _id: false }
);

/* ==============================
   MAIN ORDER SCHEMA
============================== */

const OrderSchema = new Schema<IOrder>(
  {
    restaurantId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },

    branchId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },

    tableId: {
      type: Schema.Types.ObjectId,
      index: true,
    },

    userId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },

    orderType: {
      type: String,
      enum: Object.values(OrderType),
      required: true,
    },

    itemsSnapshot: {
      type: [OrderItemSchema],
      required: true,
    },

    OrderStatus: {
      type: String,
      enum: Object.values(OrderStatus),
      default: OrderStatus.CREATED,
      index: true,
    },

    totalsSnapshot: {
      type: TotalsSnapshotSchema,
      required: true,
    },

    paymentStatus: {
      type: String,
      enum: Object.values(PaymentStatus),
      required: true,
    },

    paymentId: {
      type: Schema.Types.ObjectId,
      index: true,
    },

    statusHistory: {
      type: [StatusHistorySchema],
      default: [],
    },

    completedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

/* ==============================
   INDEX STRATEGY (MANDATORY)
============================== */

OrderSchema.index({ restaurantId: 1, OrderStatus: 1 });
OrderSchema.index({ branchId: 1, OrderStatus: 1 });
OrderSchema.index({ userId: 1, createdAt: -1 });
OrderSchema.index({ createdAt: -1 });
OrderSchema.index({ completedAt: -1 });

/* ==============================
   MODEL EXPORT
============================== */

export const OrderModel = model<IOrder>("Order", OrderSchema);
