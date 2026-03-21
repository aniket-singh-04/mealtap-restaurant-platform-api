import { z } from "zod";
import { BranchStatus } from "../types/branchTypes";

// =========================
// Create Branch Schema
// =========================
export const createBranchSchema = z.object({
  body: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
    name: z.string().min(2, "Branch name must be at least 2 characters"),
    address: z.string().min(5, "Address must be at least 5 characters"),
    phone: z
      .string()
      .regex(/^[0-9]{10}$/, "Phone number must be exactly 10 digits"),
    city: z.string().min(2, "City must be at least 2 characters"),
    geoLocation: z.object({
      lat: z.number().min(-90, "Latitude must be >= -90").max(90, "Latitude must be <= 90"),
      lng: z.number().min(-180, "Longitude must be >= -180").max(180, "Longitude must be <= 180"),
    }),
    openingHours: z.record(z.string(), z.string()).optional(), // e.g., { monday: "9:00-18:00" }
  }),
});

// =========================
// Update Branch Status Schema
// =========================
// Convert enum values to tuple for Zod
const branchStatusValues = Object.values(BranchStatus) as [string, ...string[]];

export const updateBranchStatusSchema = z.object({
  body: z
    .enum(branchStatusValues, "Invalid branch status"), // pass message here
  params: z.object({
    branchId: z.string().min(1, "Branch ID is required"),
  }),
});

// =========================
// Get Branches By Restaurant Schema
// =========================
export const getBranchesByRestaurantSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
});

// =========================
// Get Branch By ID Schema
// =========================
export const getBranchByIdSchema = z.object({
  params: z.object({
    branchId: z.string().min(1, "Branch ID is required"),
  }),
});