import {
  IOrder,
  OrderSource,
  OrderStatus,
  OrderType,
  PaymentCollectionMode,
  PaymentStatus,
  RefundStatus,
} from "../types/orderTypes";
import { model, Schema } from "mongoose";

/* ==============================
   SUB-SCHEMAS
============================== */

const AddonSnapshotSchema = new Schema(
  {
    code: { type: String },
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
    lineTotalSnapshot: { type: Number, required: false },
  },
  { _id: false }
);

const TotalsSnapshotSchema = new Schema(
  {
    subtotal: { type: Number, required: true },
    addonsTotal: { type: Number, required: true },
    tax: { type: Number, required: true },
    discount: { type: Number, required: true },
    dineInCharge: { type: Number, required: true, default: 0 },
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
      enum: ["admin", "customer", "system", "staff"],
      required: true,
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    timestamp: {
      type: Date,
      required: true,
    },
    reason: {
      type: String,
      trim: true,
    },
  },
  { _id: false }
);

const PaymentSnapshotSchema = new Schema(
  {
    mode: {
      type: String,
      enum: Object.values(PaymentCollectionMode),
      required: true,
    },
    advanceRequired: {
      type: Number,
      required: true,
    },
    advanceReceived: {
      type: Number,
      default: 0,
    },
    remainingDue: {
      type: Number,
      required: true,
    },
    settlementStatus: {
      type: String,
      enum: Object.values(PaymentStatus),
      required: true,
    },
    cashConfirmedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    cashConfirmedAt: {
      type: Date,
    },
    readyForSettlement: {
      type: Boolean,
      default: false,
    },
  },
  { _id: false },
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

    orderSource: {
      type: String,
      enum: Object.values(OrderSource),
      default: OrderSource.QR_DINE_IN,
      required: true,
    },

    itemsSnapshot: {
      type: [OrderItemSchema],
      required: true,
    },

    OrderStatus: {
      type: String,
      enum: Object.values(OrderStatus),
      default: OrderStatus.PENDING_VALIDATION,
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

    paymentSnapshot: {
      type: PaymentSnapshotSchema,
      required: true,
    },

    stateVersion: {
      type: Number,
      default: 1,
    },

    notes: {
      type: String,
      trim: true,
    },

    acceptanceDeadlineAt: {
      type: Date,
      index: true,
    },

    acceptanceExpiredAt: {
      type: Date,
    },

    cancelledAt: {
      type: Date,
    },

    cancellationReason: {
      type: String,
      trim: true,
    },

    refundStatus: {
      type: String,
      enum: Object.values(RefundStatus),
      default: RefundStatus.NOT_REQUIRED,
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
OrderSchema.index({ restaurantId: 1, createdAt: -1 });
OrderSchema.index({ OrderStatus: 1, acceptanceDeadlineAt: 1 });

/* ==============================
   MODEL EXPORT
============================== */

export const OrderModel = model<IOrder>("Order", OrderSchema);
