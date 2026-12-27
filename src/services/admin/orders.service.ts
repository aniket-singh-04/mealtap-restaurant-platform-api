import mongoose from "mongoose";
import type { Request } from "express";
import { Types } from "mongoose";
import { OrderModel } from "../../model/order.model";
import { PaymentAttemptModel } from "../../model/paymentAttempt.model";
import { RefundModel } from "../../model/refund.model";
import {
  AdminActionStatus,
  AdminActionType,
  type PaginatedAdminResponse,
} from "../../types/admin.types";
import {
  OrderStatus,
  PaymentStatus,
  RefundStatus,
} from "../../types/orderTypes";
import { PaymentStatus as PaymentAttemptStatus } from "../../types/paymentTypes";
import { AppError } from "../../utils/AppError";
import { serializeOrder } from "../order-core.service";
import { queueRefundsForCancelledOrderService } from "../payment-core.service";
import { releaseTableForCancelledOrderService } from "../table-lifecycle.service";
import { recordAdminActionService } from "./audit.service";
import { buildPaginatedResponse, buildRegex, parsePagination } from "./common";

const serializeAdminOrder = (order: any) => serializeOrder(order);

const buildOrderFilter = (query: {
  search?: string;
  status?: string;
  paymentStatus?: string;
  restaurantId?: string;
  orderType?: string;
  orderSource?: string;
  paymentMode?: string;
}) => {
  const filter: Record<string, unknown> = {};

  if (query.status?.trim()) {
    filter.OrderStatus = query.status.trim();
  }

  if (query.paymentStatus?.trim()) {
    filter.paymentStatus = query.paymentStatus.trim();
  }

  if (query.orderType?.trim()) {
    filter.orderType = query.orderType.trim();
  }

  if (query.orderSource?.trim()) {
    filter.orderSource = query.orderSource.trim();
  }

  if (query.paymentMode?.trim()) {
    filter["paymentSnapshot.mode"] = query.paymentMode.trim();
  }

  if (query.restaurantId?.trim()) {
    if (!Types.ObjectId.isValid(query.restaurantId.trim())) {
      throw new AppError("Invalid restaurantId", 400);
    }

    filter.restaurantId = new Types.ObjectId(query.restaurantId.trim());
  }

  const search = query.search?.trim();
  if (search) {
    const searchRegex = buildRegex(search);
    const orFilter: Record<string, unknown>[] = [];

    if (searchRegex) {
      orFilter.push({ notes: searchRegex });
      orFilter.push({ cancellationReason: searchRegex });
    }

    if (Types.ObjectId.isValid(search)) {
      const objectId = new Types.ObjectId(search);
      orFilter.push({ _id: objectId });
      orFilter.push({ userId: objectId });
      orFilter.push({ branchId: objectId });
      orFilter.push({ restaurantId: objectId });
    }

    if (orFilter.length) {
      filter.$or = orFilter;
    }
  }

  return filter;
};

export const listAdminOrdersService = async (query: {
  page?: string;
  limit?: string;
  search?: string;
  status?: string;
  paymentStatus?: string;
  restaurantId?: string;
  orderType?: string;
  orderSource?: string;
  paymentMode?: string;
}): Promise<PaginatedAdminResponse<ReturnType<typeof serializeAdminOrder>>> => {
  const { page, limit, skip } = parsePagination(query);
  const filter = buildOrderFilter(query);

  const [orders, total] = await Promise.all([
    OrderModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    OrderModel.countDocuments(filter),
  ]);

  return buildPaginatedResponse(orders.map(serializeAdminOrder), page, limit, total);
};

export const getAdminOrderByIdService = async (orderId: string) => {
  if (!Types.ObjectId.isValid(orderId)) {
    throw new AppError("Invalid orderId", 400);
  }

  const order = await OrderModel.findById(orderId).lean();
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  const [paymentAttempts, refunds] = await Promise.all([
    PaymentAttemptModel.find({ orderId: order._id }).sort({ createdAt: -1 }).lean(),
    RefundModel.find({ orderId: order._id }).sort({ createdAt: -1 }).lean(),
  ]);

  return {
    order: serializeAdminOrder(order),
    paymentAttempts: paymentAttempts.map((attempt) => ({
      ...attempt,
      id: attempt._id.toString(),
      orderId: attempt.orderId.toString(),
      branchId: attempt.branchId.toString(),
      customerId: attempt.customerId.toString(),
    })),
    refunds: refunds.map((refund) => ({
      ...refund,
      id: refund._id.toString(),
      paymentAttemptId: refund.paymentAttemptId.toString(),
      orderId: refund.orderId.toString(),
    })),
  };
};

export const exceptionCancelAdminOrderService = async (
  req: Request,
  orderId: string,
  input: {
    reasonCategory: "DISPUTE" | "SYSTEM_FAILURE";
    reason: string;
    refundCapturedPayments: boolean;
  },
) => {
  if (!Types.ObjectId.isValid(orderId)) {
    throw new AppError("Invalid orderId", 400);
  }

  const session = await mongoose.startSession();
  let updatedOrder: any = null;
  let shouldQueueRefunds = false;
  let previousOrderStatus: OrderStatus | undefined;

  try {
    await session.withTransaction(async () => {
      const order = await OrderModel.findById(orderId).session(session);
      if (!order) {
        throw new AppError("Order not found", 404);
      }

      if (order.OrderStatus === OrderStatus.CANCELLED) {
        throw new AppError("Order is already cancelled", 400);
      }

      previousOrderStatus = order.OrderStatus as OrderStatus;

      const capturedAttempts = await PaymentAttemptModel.find({
        orderId: order._id,
        status: PaymentAttemptStatus.CAPTURED,
      })
        .session(session)
        .lean();

      if (capturedAttempts.length > 0 && !input.refundCapturedPayments) {
        throw new AppError(
          "Captured payments must be refunded when exception-cancelling this order.",
          400,
        );
      }

      order.OrderStatus = OrderStatus.CANCELLED;
      order.cancelledAt = new Date();
      order.cancellationReason = `[${input.reasonCategory}] ${input.reason.trim()}`;
      order.stateVersion = (order.stateVersion ?? 1) + 1;
      order.statusHistory.push({
        state: OrderStatus.CANCELLED,
        actor: "admin",
        timestamp: new Date(),
        reason: `[${input.reasonCategory}] ${input.reason.trim()}`,
      });

      if (capturedAttempts.length > 0) {
        shouldQueueRefunds = true;
        order.paymentStatus = PaymentStatus.REFUND_PENDING;
        order.refundStatus = RefundStatus.PENDING;
        if (order.paymentSnapshot) {
          order.paymentSnapshot.settlementStatus = PaymentStatus.REFUND_PENDING;
          order.paymentSnapshot.readyForSettlement = false;
        }
      } else {
        order.refundStatus = RefundStatus.NOT_REQUIRED;
        if (order.paymentSnapshot) {
          order.paymentSnapshot.readyForSettlement = false;
        }
      }

      await order.save({ session });

      await recordAdminActionService(
        req,
        {
          adminId: req.admin?._id?.toString(),
          actionType: AdminActionType.ORDER_EXCEPTION_CANCEL,
          targetType: "ORDER",
          targetId: order._id.toString(),
          status: AdminActionStatus.SUCCESS,
          metadata: {
            reasonCategory: input.reasonCategory,
            reason: input.reason.trim(),
            refundCapturedPayments: input.refundCapturedPayments,
          },
        },
        session,
      );

      updatedOrder = order.toObject();
    });
  } finally {
    await session.endSession();
  }

  if (updatedOrder?.tableId) {
    await releaseTableForCancelledOrderService(orderId).catch((err) =>
      console.error(`Failed to release table for admin-cancelled order ${orderId}:`, err),
    );
  }

  if (shouldQueueRefunds) {
    await queueRefundsForCancelledOrderService({
      orderId,
      actorType: "admin",
      reason: `[${input.reasonCategory}] ${input.reason.trim()}`,
      orderStatusAtCancellation: previousOrderStatus,
    });
  }

  return serializeAdminOrder(updatedOrder);
};
