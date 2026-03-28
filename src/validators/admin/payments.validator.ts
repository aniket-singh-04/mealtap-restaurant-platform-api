import { z } from "zod";
import { RefundStatus } from "../../types/orderTypes";
import { PaymentProvider, PaymentStatus } from "../../types/paymentTypes";

const paginationQuerySchema = z.object({
  page: z.string().trim().optional(),
  limit: z.string().trim().optional(),
});

export const listAdminPaymentsSchema = z.object({
  query: paginationQuerySchema.extend({
    search: z.string().trim().optional(),
    status: z.enum(Object.values(PaymentStatus) as [string, ...string[]]).optional(),
    refundStatus: z.enum(Object.values(RefundStatus) as [string, ...string[]]).optional(),
    provider: z.enum(Object.values(PaymentProvider) as [string, ...string[]]).optional(),
  }),
});

export const adminPaymentIdSchema = z.object({
  params: z.object({
    paymentAttemptId: z.string().trim().min(1, "paymentAttemptId is required"),
  }),
});

export const adminManualRefundSchema = z.object({
  params: z.object({
    paymentAttemptId: z.string().trim().min(1, "paymentAttemptId is required"),
  }),
  body: z.object({
    reason: z.string().trim().min(3, "Reason must be at least 3 characters").max(500),
  }),
});
