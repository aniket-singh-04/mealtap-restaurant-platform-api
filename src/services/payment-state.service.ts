import { Types } from "mongoose";
import { OrderModel } from "../model/order.model";
import { RefundModel } from "../model/refund.model";
import { PaymentStatus as AttemptPaymentStatus } from "../types/paymentTypes";
import {
  PaymentStatus as OrderPaymentStatus,
  RefundStatus,
} from "../types/orderTypes";

export const syncOrderRefundState = async (orderId: Types.ObjectId | string) => {
  const order = await OrderModel.findById(orderId);
  if (!order) {
    return null;
  }

  const [refunds, capturedAttempts] = await Promise.all([
    RefundModel.find({ orderId: order._id }).lean(),
    OrderModel.db.model("PaymentAttempt").find({
      orderId: order._id,
      status: AttemptPaymentStatus.CAPTURED,
    }).lean(),
  ]);

  if (!refunds.length) {
    order.refundStatus = RefundStatus.NOT_REQUIRED;
  } else if (
    refunds.every((refund) => refund.status === RefundStatus.REFUNDED) &&
    capturedAttempts.length === 0
  ) {
    order.refundStatus = RefundStatus.REFUNDED;
    order.paymentStatus = OrderPaymentStatus.REFUNDED;
    if (order.paymentSnapshot) {
      order.paymentSnapshot.settlementStatus = OrderPaymentStatus.REFUNDED;
    }
  } else if (refunds.some((refund) => refund.status === RefundStatus.PROCESSING)) {
    order.refundStatus = RefundStatus.PROCESSING;
    order.paymentStatus = OrderPaymentStatus.REFUND_PENDING;
  } else if (
    refunds.some((refund) => refund.status === RefundStatus.PENDING) ||
    capturedAttempts.length > 0
  ) {
    order.refundStatus = RefundStatus.PENDING;
    order.paymentStatus = OrderPaymentStatus.REFUND_PENDING;
  } else if (refunds.some((refund) => refund.status === RefundStatus.FAILED)) {
    order.refundStatus = RefundStatus.FAILED;
  }

  if (!capturedAttempts.length && order.paymentSnapshot?.advanceReceived) {
    order.paymentSnapshot.advanceReceived = 0;
  }

  order.stateVersion = (order.stateVersion ?? 1) + 1;
  await order.save();
  return order;
};
