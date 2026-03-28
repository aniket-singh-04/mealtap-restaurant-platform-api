import { z } from "zod";
import { SubscriptionAccessStatus } from "../../types/subscriptionTypes";

const paginationQuerySchema = z.object({
  page: z.string().trim().optional(),
  limit: z.string().trim().optional(),
});

export const listAdminSubscriptionsSchema = z.object({
  query: paginationQuerySchema.extend({
    search: z.string().trim().optional(),
    accessStatus: z.enum(Object.values(SubscriptionAccessStatus) as [string, ...string[]]).optional(),
    planCode: z.string().trim().optional(),
  }),
});

export const adminSubscriptionOverrideSchema = z.object({
  params: z.object({
    subscriptionId: z.string().trim().min(1, "subscriptionId is required"),
  }),
  body: z.object({
    action: z.enum(["ACTIVATE", "DEACTIVATE", "EXTEND"]),
    reason: z.string().trim().min(3, "Reason must be at least 3 characters").max(250),
    effectiveUntil: z.string().trim().optional(),
  }).superRefine((value, ctx) => {
    if (value.action === "EXTEND" && !value.effectiveUntil?.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["effectiveUntil"],
        message: "effectiveUntil is required when extending access",
      });
    }
  }),
});
