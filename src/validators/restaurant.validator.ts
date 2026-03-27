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

export const restaurantIdParamSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
});

export const restaurantPaymentConnectionOnboardSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
  body: z.object({
    businessType: z.string().trim().min(2, "Business type is required"),
    businessCategory: z.string().trim().min(2, "Business category is required"),
    businessSubcategory: z.string().trim().min(2, "Business subcategory is required"),
    customerFacingBusinessName: z.string().trim().min(2).optional(),
    businessAddress: z.object({
      street1: z.string().trim().min(3, "Registered address is required"),
      street2: z.string().trim().optional(),
      city: z.string().trim().min(2, "City is required"),
      state: z.string().trim().min(2, "State is required"),
      postalCode: z.string().trim().min(4, "Postal code is required"),
      country: z.string().trim().min(2).default("IN"),
    }),
    legalInfo: z.object({
      pan: z.string().trim().min(10, "PAN is required"),
      gst: z.string().trim().optional(),
    }),
    bankAccount: z.object({
      accountNumber: z.string().trim().min(6, "Account number is required"),
      ifscCode: z.string().trim().min(5, "IFSC code is required"),
      beneficiaryName: z.string().trim().min(2, "Beneficiary name is required"),
    }),
    stakeholder: z.object({
      name: z.string().trim().min(2, "Stakeholder name is required"),
      email: z.string().trim().email("Invalid stakeholder email"),
      phone: z.string().trim().regex(/^[0-9]{10}$/, "Stakeholder phone must be exactly 10 digits"),
      pan: z.string().trim().min(10, "Stakeholder PAN is required"),
      percentageOwnership: z.number().min(1).max(100).default(100),
      address: z.object({
        street1: z.string().trim().min(3, "Stakeholder address is required"),
        street2: z.string().trim().optional(),
        city: z.string().trim().min(2, "Stakeholder city is required"),
        state: z.string().trim().min(2, "Stakeholder state is required"),
        postalCode: z.string().trim().min(4, "Stakeholder postal code is required"),
        country: z.string().trim().min(2).default("IN"),
      }),
    }),
    acceptTerms: z.boolean().refine((value) => value === true, {
      message: "Terms acceptance is required",
    }),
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
