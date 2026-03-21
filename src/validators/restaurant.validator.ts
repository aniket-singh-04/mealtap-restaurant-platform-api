import { z } from "zod";

// =========================
// Create Restaurant Schema
// =========================
export const createRestaurantSchema = z.object({
  body: z.object({
    name: z.string().min(2, "Restaurant name must be at least 2 characters"),
    legalName: z.string().optional(),
    gstNumber: z.string().optional(),
    supportEmail: z.string().email("Invalid support email"),
    supportPhone: z
      .string()
      .regex(/^[0-9]{8,15}$/, "Support phone must be 8-15 digits"),
    isActive: z.boolean().optional(),
  }),
});

// =========================
// Update Restaurant Schema
// =========================
export const updateRestaurantSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
  body: z.record(z.string(), z.any()).optional(),
  // keys are strings, values can be anything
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