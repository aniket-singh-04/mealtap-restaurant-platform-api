import { Types } from "mongoose";

/* =========================
   ENUMS
========================= */

export enum PaymentProvider {
  RAZORPAY = "RAZORPAY",
}

export enum PaymentStatus {
  INITIATED = "INITIATED",
  SUCCESS = "SUCCESS",
  FAILED = "FAILED",
  REFUNDED = "REFUNDED",
}

/* =========================
   PAYMENT INTERFACE
========================= */

export interface IPayment {
  orderId: Types.ObjectId;

  provider: PaymentProvider;
  providerRefId: string;

  amount: number;
  currency: string;

  status: PaymentStatus;

  capturedAt?: Date;
  createdAt: Date;
}
