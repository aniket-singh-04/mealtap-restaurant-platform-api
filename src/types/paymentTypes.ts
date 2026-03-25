import { Types } from "mongoose";

export enum PaymentProvider {
  RAZORPAY = "RAZORPAY",
  CASH = "CASH",
}

export enum PaymentPurpose {
  ADVANCE = "ADVANCE",
  FINAL_SETTLEMENT = "FINAL_SETTLEMENT",
  REFUND = "REFUND",
}

export enum PaymentStatus {
  INITIATED = "INITIATED",
  SUCCESS = "SUCCESS",
  PENDING_CUSTOMER_ACTION = "PENDING_CUSTOMER_ACTION",
  AUTHORIZED = "AUTHORIZED",
  CAPTURED = "CAPTURED",
  FAILED = "FAILED",
  RETRYABLE_FAILED = "RETRYABLE_FAILED",
  REFUND_INITIATED = "REFUND_INITIATED",
  REFUNDED = "REFUNDED",
}

export enum PaymentFailureSource {
  CUSTOMER = "CUSTOMER",
  PROVIDER = "PROVIDER",
  SIGNATURE_VERIFICATION = "SIGNATURE_VERIFICATION",
  WEBHOOK = "WEBHOOK",
  NETWORK = "NETWORK",
  SYSTEM = "SYSTEM",
}

export interface IPayment {
  orderId: Types.ObjectId;
  branchId: Types.ObjectId;
  customerId: Types.ObjectId;
  provider: PaymentProvider;
  purpose: PaymentPurpose;
  idempotencyKey: string;
  providerRefId?: string;
  providerPaymentId?: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  providerOrderId?: string;
  retries?: number;
  metadata?: Record<string, unknown>;
  providerSignature?: string;
  providerPayload?: Record<string, unknown>;
  verifiedAt?: Date;
  failureSource?: PaymentFailureSource;
  lastFailureCode?: string;
  lastFailureMessage?: string;
  capturedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}
