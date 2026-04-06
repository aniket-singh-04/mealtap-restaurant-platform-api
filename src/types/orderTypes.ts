import { Types } from "mongoose";

export enum OrderType {
  DINE_IN = "DINE_IN",
  TAKEAWAY = "TAKEAWAY",
}

export enum OrderSource {
  QR_DINE_IN = "QR_DINE_IN",
  STAFF_CREATED = "STAFF_CREATED",
}

export enum PaymentCollectionMode {
  ONLINE_ADVANCE = "ONLINE_ADVANCE",
  ONLINE_FULL = "ONLINE_FULL",
  CASH_CONFIRMED_BY_STAFF = "CASH_CONFIRMED_BY_STAFF",
  SETTLE_ON_READY = "SETTLE_ON_READY",
}

export const creatablePaymentCollectionModes = [
  PaymentCollectionMode.ONLINE_ADVANCE,
  PaymentCollectionMode.ONLINE_FULL,
  PaymentCollectionMode.CASH_CONFIRMED_BY_STAFF,
] as const;

export type CreatablePaymentCollectionMode =
  (typeof creatablePaymentCollectionModes)[number];

export enum OrderStatus {
  CREATED = "CREATED",
  HALF_PAID = "HALF_PAID",
  PENDING_VALIDATION = "PENDING_VALIDATION",
  AWAITING_ADVANCE_PAYMENT = "AWAITING_ADVANCE_PAYMENT",
  AWAITING_CASH_CONFIRMATION = "AWAITING_CASH_CONFIRMATION",
  PLACED = "PLACED",
  ACCEPTANCE_EXPIRED = "ACCEPTANCE_EXPIRED",
  ACCEPTED = "ACCEPTED",
  PREPARING = "PREPARING",
  READY = "READY",
  COMPLETED = "COMPLETED",
  CANCELLED = "CANCELLED",
}

export enum PaymentStatus {
  NO_PAID = "NO_PAID",
  PENDING = "PENDING",
  PARTIALLY_SETTLED = "PARTIALLY_SETTLED",
  FULLY_SETTLED = "FULLY_SETTLED",
  REFUND_PENDING = "REFUND_PENDING",
  REFUNDED = "REFUNDED",
}

export enum RefundStatus {
  NOT_REQUIRED = "NOT_REQUIRED",
  PENDING = "PENDING",
  PROCESSING = "PROCESSING",
  REFUNDED = "REFUNDED",
  FAILED = "FAILED",
}

export interface OrderAddonSnapshot {
  code?: string;
  nameSnapshot: string;
  priceDeltaSnapshot: number;
}

export interface OrderItemSnapshot {
  itemId: Types.ObjectId;
  nameSnapshot: string;
  priceSnapshot: number;
  addonsSnapshot: OrderAddonSnapshot[];
  quantity: number;
  lineTotalSnapshot?: number;
}

export interface OrderTotalsSnapshot {
  subtotal: number;
  addonsTotal: number;
  tax: number;
  discount: number;
  dineInCharge: number;
  grandTotal: number;
}

export interface OrderPaymentSnapshot {
  mode: PaymentCollectionMode;
  advanceRequired: number;
  advanceReceived: number;
  remainingDue: number;
  settlementStatus: PaymentStatus;
  cashConfirmedBy?: Types.ObjectId;
  cashConfirmedAt?: Date;
  readyForSettlement?: boolean;
}

export interface IOrder {
  restaurantId: Types.ObjectId;
  branchId: Types.ObjectId;
  tableId?: Types.ObjectId;
  userId: Types.ObjectId;
  orderType: OrderType;
  orderSource?: OrderSource;
  OrderStatus: OrderStatus;
  itemsSnapshot: OrderItemSnapshot[];
  totalsSnapshot: OrderTotalsSnapshot;
  paymentStatus: PaymentStatus;
  paymentId?: Types.ObjectId;
  paymentSnapshot?: OrderPaymentSnapshot;
  stateVersion?: number;
  notes?: string;
  acceptanceDeadlineAt?: Date;
  acceptanceExpiredAt?: Date;
  cancelledAt?: Date;
  cancellationReason?: string;
  refundStatus?: RefundStatus;
  statusHistory: {
    state: OrderStatus;
    actor: "customer" | "admin" | "staff" | "system";
    actorId?: Types.ObjectId;
    timestamp: Date;
    reason?: string;
  }[];
  createdAt?: Date;
  updatedAt?: Date;
  completedAt?: Date;
}

export interface ModifyOrderBody {
  items: {
    menuId: string;
    quantity: number;
    addOns?: { name: string; price: number }[];
  }[];
  notes?: string;
}

export interface CreateOrderBody extends ModifyOrderBody {
  restaurantId: string;
  branchId: string;
  tableId?: string;
  orderType: OrderType;
  paymentMode: CreatablePaymentCollectionMode;
}
