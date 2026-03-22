import { z } from "zod";
import { UserRole } from "../types/userType";

// =========================
// Register Schema
// =========================
export const registerSchema = z.object({
  body: z.object({
    name: z.string().min(2, "Name must be at least 2 characters"),
    email: z.string().email("Invalid email address"),
    phone: z
      .string()
      .regex(/^[0-9]{10}$/, "Phone number must be exactly 10 digits"),
    password: z.string().min(6, "Password must be at least 6 characters"),
    role: z.enum([UserRole.RESTRO_OWNER, UserRole.CUSTOMER]),
  }),
});

// =========================
// Login Schema
// =========================
export const loginSchema = z.object({
  body: z
    .object({
      email: z.string().email("Invalid email address").optional().or(z.literal("")),
      phone: z
        .string()
        .regex(/^[0-9]{10}$/, "Phone number must be exactly 10 digits")
        .optional()
        .or(z.literal("")),
      password: z.string().min(6, "Password must be at least 6 characters"),
    })
    .refine(
      (data) => (data.email && data.email !== "") || (data.phone && data.phone !== ""),
      { message: "Either email or phone is required" }
    ),
});

export const confirmEmailVerificationSchema = z.object({
  body: z.object({
    userId: z.string().min(1, "userId is required"),
    token: z.string().min(1, "token is required"),
  }),
});
