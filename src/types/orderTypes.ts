import { Types } from "mongoose";

/* =====================
   ENUMS
===================== */

export enum OrderType {
  DINE_IN = "DINE_IN",
  TAKEAWAY = "TAKEAWAY",
}

export enum OrderStatus {
  CREATED = "CREATED",
  HALF_PAID = "HALF_PAID",
  PLACED = "PLACED",
  ACCEPTED = "ACCEPTED",
  PREPARING = "PREPARING",
  READY = "READY",
  COMPLETED = "COMPLETED",
  CANCELLED = "CANCELLED",
}


export enum PaymentStatus {
  NO_PAID= "NO_PAID",
  HALF_PAID = "HALF_PAID",
  FULL_PAID = "FULL_PAID",
}

/* =====================
   SNAPSHOTS
===================== */

export interface OrderAddonSnapshot {
    // addonId: Types.ObjectId;
  nameSnapshot: string;
  priceDeltaSnapshot: number;
}

export interface OrderItemSnapshot {
  itemId: Types.ObjectId;
  nameSnapshot: string;
  priceSnapshot: number;
  addonsSnapshot: OrderAddonSnapshot[];
  quantity: number;
}

export interface OrderTotalsSnapshot {
  subtotal: number;
  addonsTotal: number;
  tax: number;
  discount: number;
  grandTotal: number;
}

/* =====================
   ORDER INTERFACE
===================== */

export interface IOrder {
  restaurantId: Types.ObjectId;
  branchId: Types.ObjectId;
  tableId?: Types.ObjectId;

  userId: Types.ObjectId;

  orderType: OrderType;
  OrderStatus: OrderStatus;

  itemsSnapshot: OrderItemSnapshot[];
  totalsSnapshot: OrderTotalsSnapshot;

  paymentStatus: PaymentStatus;
  paymentId?: Types.ObjectId;

  statusHistory: {
    state: OrderStatus;
    actor: "customer" | "admin" | "system";
    timestamp: Date;
  }[];

  createdAt: Date;
  completedAt?: Date;
}
// MOdify
export interface ModifyOrderBody {
  items: {
    menuId: string;
    quantity: number;
    addOns?: { name: string; price: number }[];
  }[];
}