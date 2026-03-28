import { z } from "zod";

export const listAdminAuditLogsSchema = z.object({
  query: z.object({
    page: z.string().trim().optional(),
    limit: z.string().trim().optional(),
    actionType: z.string().trim().optional(),
    targetType: z.string().trim().optional(),
    adminId: z.string().trim().optional(),
  }),
});
