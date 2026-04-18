import { z } from "zod";
import { UserRole } from "../types/userType";

// =========================
// Register Schema
// =========================
export const registerSchema = z.object({
  body: z.object({
    name: z
      .string()
      .trim()
      .min(2, "Name must be at least 2 characters")
      .refine(
        // eslint-disable-next-line no-control-regex
        (v) => !/[\u0000-\u001F\u007F]/.test(v),
        "Name contains invalid characters",
      ),
    email: z.string().email("Invalid email address"),
    phone: z
      .string()
      .regex(/^[0-9]{10}$/, "Phone number must be exactly 10 digits")
      .optional()
      .or(z.literal("")),
    password: z
      .string()
      .min(6, "Password must be at least 6 characters")
      .refine(
        (v) => v.trim().length > 0,
        "Password must not be blank",
      ),
    role: z.enum([UserRole.RESTRO_OWNER, UserRole.CUSTOMER]),
    turnstileToken: z.string().optional(),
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
      turnstileToken: z.string().optional(),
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

export const verifyOtpSchema = z.object({
  body: z.object({
    challengeId: z.string().min(1, "challengeId is required"),
    otp: z
      .string()
      .trim()
      .regex(/^[0-9]{4,6}$/, "OTP must be 4 to 6 digits"),
  }),
});

export const forgotPasswordSchema = z.object({
  body: z
    .object({
      email: z.string().email("Invalid email address").optional().or(z.literal("")),
      phone: z
        .string()
        .regex(/^[0-9]{10}$/, "Phone number must be exactly 10 digits")
        .optional()
        .or(z.literal("")),
    })
    .refine(
      (data) => (data.email && data.email !== "") || (data.phone && data.phone !== ""),
      { message: "Either email or phone is required" },
    ),
});

export const resetPasswordSchema = z.object({
  body: z.object({
    userId: z.string().min(1, "userId is required"),
    token: z.string().min(1, "token is required"),
    password: z.string().min(6, "Password must be at least 6 characters"),
  }),
});

export const confirmPasswordChangeSchema = z.object({
  body: z.object({
    challengeId: z.string().min(1, "challengeId is required"),
    otp: z
      .string()
      .trim()
      .regex(/^[0-9]{4,6}$/, "OTP must be 4 to 6 digits"),
    newPassword: z.string().min(6, "Password must be at least 6 characters"),
  }),
});
