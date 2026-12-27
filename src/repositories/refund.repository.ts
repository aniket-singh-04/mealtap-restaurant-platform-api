import type { ClientSession, Types } from "mongoose";
import { OrderModel } from "../model/order.model";
import { PaymentAttemptModel } from "../model/paymentAttempt.model";
import { RefundLogModel } from "../model/refundLog.model";
import { RefundModel } from "../model/refund.model";
import { RefundStatus } from "../types/orderTypes";
import { PaymentStatus } from "../types/paymentTypes";
import { RefundActionType } from "../types/platformTypes";

export const findRefundByPaymentAttemptOrIdempotency = async (
  paymentAttemptId: string,
  idempotencyKey: string,
  session?: ClientSession,
) =>
  RefundModel.findOne({
    $or: [{ paymentAttemptId }, { idempotencyKey }],
  }).session(session ?? null);

export const findPaymentAttemptById = async (paymentAttemptId: string, session?: ClientSession) =>
  PaymentAttemptModel.findById(paymentAttemptId).session(session ?? null);

export const findOrderById = async (orderId: string | Types.ObjectId, session?: ClientSession) =>
  OrderModel.findById(orderId).session(session ?? null);

export const createRefundRecord = async (
  payload: Record<string, unknown>,
  session?: ClientSession,
) => {
  if (session) {
    const [created] = await RefundModel.create([payload], { session });
    return created;
  }

  return RefundModel.create(payload);
};

export const updateRefundRecordById = async (
  refundId: string,
  update: Record<string, unknown>,
) =>
  RefundModel.findByIdAndUpdate(
    refundId,
    {
      $set: update,
    },
    { new: true },
  );

export const findRefundById = async (refundId: string) => RefundModel.findById(refundId);

export const findRefundLogsByOrder = async (orderId: string | Types.ObjectId) =>
  RefundLogModel.find({ orderId }).sort({ createdAt: -1 }).lean();

export const appendRefundLog = async (
  input: {
    refundId: Types.ObjectId | string;
    orderId: Types.ObjectId | string;
    restaurantId: Types.ObjectId | string;
    branchId: Types.ObjectId | string;
    actionType: RefundActionType;
    status: RefundStatus;
    message?: string;
    metadata?: Record<string, unknown>;
  },
  session?: ClientSession,
) => {
  const payload = {
    ...input,
    metadata: input.metadata ?? {},
  };

  if (session) {
    const [created] = await RefundLogModel.create([payload], { session });
    return created;
  }

  return RefundLogModel.create(payload);
};

export const listCapturedAttemptsForOrder = async (orderId: string) =>
  PaymentAttemptModel.find({
    orderId,
    status: PaymentStatus.CAPTURED,
  }).sort({ createdAt: 1 });
