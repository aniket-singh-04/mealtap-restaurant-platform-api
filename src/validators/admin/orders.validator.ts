import { z } from "zod";
import {
  OrderSource,
  OrderStatus,
  OrderType,
  PaymentCollectionMode,
  PaymentStatus,
} from "../../types/orderTypes";

const paginationQuerySchema = z.object({
  page: z.string().trim().optional(),
  limit: z.string().trim().optional(),
});

export const listAdminOrdersSchema = z.object({
  query: paginationQuerySchema.extend({
    search: z.string().trim().optional(),
    status: z.enum(Object.values(OrderStatus) as [string, ...string[]]).optional(),
    paymentStatus: z.enum(Object.values(PaymentStatus) as [string, ...string[]]).optional(),
    restaurantId: z.string().trim().optional(),
    orderType: z.enum(Object.values(OrderType) as [string, ...string[]]).optional(),
    orderSource: z.enum(Object.values(OrderSource) as [string, ...string[]]).optional(),
    paymentMode: z.enum(Object.values(PaymentCollectionMode) as [string, ...string[]]).optional(),
  }),
});

export const adminOrderIdSchema = z.object({
  params: z.object({
    orderId: z.string().trim().min(1, "orderId is required"),
  }),
});

export const adminExceptionCancelSchema = z.object({
  params: z.object({
    orderId: z.string().trim().min(1, "orderId is required"),
  }),
  body: z.object({
    reasonCategory: z.enum(["DISPUTE", "SYSTEM_FAILURE"]),
    reason: z.string().trim().min(3, "Reason must be at least 3 characters").max(500),
    refundCapturedPayments: z.boolean(),
  }),
});
