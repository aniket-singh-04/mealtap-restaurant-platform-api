import { z } from "zod";
import { BranchStatus } from "../types/branchTypes";

const branchStatusValues = Object.values(BranchStatus) as [string, ...string[]];
const openingHoursSchema = z.object({
  open: z.string().trim().min(1, "Opening time is required"),
  close: z.string().trim().min(1, "Closing time is required"),
});

// =========================
// Create Branch Schema
// =========================
export const createBranchSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2, "Branch name must be at least 2 characters"),
    address: z.string().trim().min(5, "Address must be at least 5 characters"),
    city: z.string().trim().min(2, "City must be at least 2 characters"),
    status: z.enum(branchStatusValues).optional(),
    openingHours: openingHoursSchema,
    maxTableCount: z.coerce.number().int().positive().optional(),
  }),
});

// =========================
// Update Branch Schema
// =========================
export const updateBranchSchema = z.object({
  params: z.object({
    branchId: z.string().min(1, "Branch ID is required"),
  }),
  body: z
    .object({
      name: z.string().trim().min(2, "Branch name must be at least 2 characters").optional(),
      address: z.string().trim().min(5, "Address must be at least 5 characters").optional(),
      city: z.string().trim().min(2, "City must be at least 2 characters").optional(),
      status: z.enum(branchStatusValues).optional(),
      openingHours: openingHoursSchema.optional(),
      branchOwnerId: z.string().trim().min(1).nullable().optional(),
      staffIds: z.array(z.string().trim().min(1, "Staff ID is required")).optional(),
      maxTableCount: z.coerce.number().int().positive().optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: "At least one field must be provided",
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
