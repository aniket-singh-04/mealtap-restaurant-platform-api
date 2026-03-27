import { z } from "zod";
import { UserRole } from "../types/userType";

const phoneSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{10}$/, "Phone number must be exactly 10 digits");

const emailSchema = z
  .string()
  .trim()
  .email("Enter a valid email address");

const passwordSchema = z
  .string()
  .min(6, "Password must be at least 6 characters");

const nameSchema = z
  .string()
  .trim()
  .min(2, "Name must be at least 2 characters");

const managedRoleSchema = z.enum([UserRole.BRANCH_OWNER, UserRole.STAFF]);

const optionalManagedUserFields = z.object({
  name: nameSchema.optional(),
  email: emailSchema.optional(),
  phone: phoneSchema.optional(),
  role: managedRoleSchema.optional(),
  branchIds: z.array(z.string().trim().min(1, "Branch ID is required")).optional(),
  password: passwordSchema.optional(),
  isActive: z.boolean().optional(),
});

export const createManagedUserSchema = z.object({
  body: z.object({
    name: nameSchema,
    email: emailSchema,
    phone: phoneSchema,
    password: passwordSchema,
    role: managedRoleSchema,
    branchIds: z.array(z.string().trim().min(1, "Branch ID is required")).optional(),
    restroId: z.string().trim().min(1, "Restaurant ID is required").optional(),
    isActive: z.boolean().optional(),
  }),
});

export const updateManagedUserSchema = z.object({
  params: z.object({
    userId: z.string().trim().min(1, "User ID is required"),
  }),
  body: optionalManagedUserFields.refine(
    (data) => Object.keys(data).length > 0,
    "At least one field must be provided",
  ),
});

export const updateOwnAccountSchema = z.object({
  body: z
    .object({
      name: nameSchema.optional(),
      email: emailSchema.optional(),
      phone: phoneSchema.optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: "At least one field must be provided",
    }),
});

export const createAvatarUploadUrlSchema = z.object({
  body: z.object({
    fileName: z.string().trim().min(1, "fileName is required"),
    contentType: z.string().trim().min(1, "contentType is required"),
  }),
});

export const saveAvatarSchema = z.object({
  body: z.object({
    s3Key: z.string().trim().min(1, "s3Key is required"),
  }),
});
