import { z } from "zod";

const paginationQuerySchema = z.object({
  page: z.string().trim().optional(),
  limit: z.string().trim().optional(),
});

export const listAdminRestaurantsSchema = z.object({
  query: paginationQuerySchema.extend({
    search: z.string().trim().optional(),
    reviewStatus: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional(),
    suspensionStatus: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
  }),
});

export const adminRestaurantIdSchema = z.object({
  params: z.object({
    restaurantId: z.string().trim().min(1, "restaurantId is required"),
  }),
});

export const adminRestaurantReviewSchema = z.object({
  params: z.object({
    restaurantId: z.string().trim().min(1, "restaurantId is required"),
  }),
  body: z.object({
    action: z.enum(["APPROVE", "REJECT"]),
    reason: z.string().trim().max(250).optional(),
  }).superRefine((value, ctx) => {
    if (value.action === "REJECT" && !value.reason?.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Reason is required when rejecting a restaurant",
      });
    }
  }),
});

export const adminRestaurantSuspensionSchema = z.object({
  params: z.object({
    restaurantId: z.string().trim().min(1, "restaurantId is required"),
  }),
  body: z.object({
    action: z.enum(["SUSPEND", "UNSUSPEND"]),
    reason: z.string().trim().max(250).optional(),
  }).superRefine((value, ctx) => {
    if (value.action === "SUSPEND" && !value.reason?.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Reason is required when suspending a restaurant",
      });
    }
  }),
});
