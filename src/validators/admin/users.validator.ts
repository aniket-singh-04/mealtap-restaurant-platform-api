import { z } from "zod";
import { UserRole, UserStatus } from "../../types/userType";

const paginationQuerySchema = z.object({
  page: z.string().trim().optional(),
  limit: z.string().trim().optional(),
});

export const listAdminUsersSchema = z.object({
  query: paginationQuerySchema.extend({
    search: z.string().trim().optional(),
    role: z.enum(Object.values(UserRole) as [string, ...string[]]).optional(),
    status: z.enum(Object.values(UserStatus) as [string, ...string[]]).optional(),
    isDeleted: z.enum(["true", "false"]).optional(),
  }),
});

export const adminUserIdSchema = z.object({
  params: z.object({
    userId: z.string().trim().min(1, "userId is required"),
  }),
});

export const adminUserStatusSchema = z.object({
  params: z.object({
    userId: z.string().trim().min(1, "userId is required"),
  }),
  body: z.object({
    action: z.enum(["BLOCK", "UNBLOCK"]),
    reason: z.string().trim().min(3, "Reason must be at least 3 characters").max(250),
  }),
});

export const adminUserDeleteSchema = z.object({
  params: z.object({
    userId: z.string().trim().min(1, "userId is required"),
  }),
  body: z.object({
    reason: z.string().trim().min(3, "Reason must be at least 3 characters").max(250),
  }),
});
