import { z } from "zod";

// =========================
// Create Restaurant Schema
// =========================
export const createRestaurantSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2, "Restaurant name must be at least 2 characters"),
    legalName: z.string().trim().optional(),
    gstNumber: z.string().trim().optional(),
    supportEmail: z.string().trim().email("Invalid support email"),
    supportPhone: z
      .string()
      .trim()
      .regex(/^[0-9]{10}$/, "Support phone must be exactly 10 digits"),
    isActive: z.boolean().optional(),
    isVerified: z.boolean().optional(),
  }),
});

// =========================
// Update Restaurant Schema
// =========================
export const updateRestaurantSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
  body: z
    .object({
      name: z.string().trim().min(2, "Restaurant name must be at least 2 characters").optional(),
      legalName: z.string().trim().optional(),
      gstNumber: z.string().trim().optional(),
      supportEmail: z.string().trim().email("Invalid support email").optional(),
      supportPhone: z
        .string()
        .trim()
        .regex(/^[0-9]{10}$/, "Support phone must be exactly 10 digits")
        .optional(),
      isActive: z.boolean().optional(),
      isVerified: z.boolean().optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: "At least one field must be provided",
    }),
});

// =========================
// Toggle Restaurant Status Schema
// =========================
export const toggleRestaurantStatusSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
  body: z.object({
    isActive: z.boolean(),
  }),
});
