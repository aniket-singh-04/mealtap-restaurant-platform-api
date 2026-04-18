import { z } from "zod";

const addOnSchema = z.object({
  name: z.string().trim().min(1, "Add-on name is required"),
  price: z.coerce.number().nonnegative("Add-on price must be >= 0"),
  isAvailable: z.coerce.boolean().default(true),
});

const imageSchema = z
  .object({
    url: z.string().trim().min(1, "Image URL is required").optional(),
    s3Key: z.string().trim().min(1, "Image key is required").optional(),
    mimeType: z.string().trim().optional(),
    sizeBytes: z.coerce.number().int().nonnegative().optional(),
    altText: z.string().trim().optional(),
    isPrimary: z.coerce.boolean().optional(),
    displayOrder: z.coerce.number().int().nonnegative().optional(),
  })
  .refine((image) => Boolean(image.url || image.s3Key), {
    message: "Image URL or key is required",
    path: ["s3Key"],
  });

const videoSchema = z
  .object({
    url: z.string().trim().optional(),
    s3Key: z.string().trim().optional(),
    mimeType: z.string().trim().optional(),
    sizeBytes: z.coerce.number().int().nonnegative().optional(),
  })
  .refine((v) => Boolean(v.url || v.s3Key), {
    message: "Video URL or S3 key is required",
    path: ["s3Key"],
  });

const ratingSchema = z.object({
  average: z.coerce.number().min(0).max(5),
  count: z.coerce.number().int().nonnegative(),
});

const menuBodySchema = z.object({
  restaurantId: z.string().trim().min(1, "Restaurant ID is required"),
  branchIds: z
    .array(z.string().trim().min(1))
    .nonempty("At least one branch ID is required"),
  name: z.string().trim().min(2, "Menu item name must be at least 2 characters"),
  description: z.string().trim().optional(),
  price: z.coerce.number().nonnegative("Price must be >= 0"),
  addOns: z.array(addOnSchema).optional().default([]),
  category: z.string().trim().min(1, "Category is required"),
  images: z.array(imageSchema).optional().default([]),
  video: videoSchema.optional().nullable().default(null),
  isVeg: z.coerce.boolean().optional(),
  isSpicy: z.coerce.boolean().optional(),
  has3DModel: z.coerce.boolean().optional(),
  isAvailable: z.coerce.boolean().optional(),
  preparationTimeMinutes: z.coerce
    .number()
    .int()
    .positive("Preparation time must be greater than 0"),
  rating: ratingSchema.optional(),
});

export const createMenuSchema = z.object({
  body: menuBodySchema,
});

export const createMenuUploadUrlSchema = z.object({
  body: z.object({
    restaurantId: z.string().trim().min(1, "Restaurant ID is required"),
    branchId: z.string().trim().min(1, "Branch ID is required"),
    fileName: z.string().trim().min(1, "File name is required"),
    contentType: z.string().trim().min(1, "Content type is required"),
  }),
});

export const updateMenuSchema = z.object({
  params: z.object({
    menuId: z.string().trim().min(1, "Menu ID is required"),
  }),
  body: menuBodySchema,
});

export const viewMenuSchema = z.object({
  query: z.object({
    restaurantId: z.string().trim().min(1).optional(),
    branchId: z.string().trim().min(1).optional(),
  }),
});

export const menuBranchIdSchema = z.object({
  params: z.object({
    branchId: z.string().trim().min(1, "Branch ID is required"),
  }),
});

export const menuIdSchema = z.object({
  params: z.object({
    menuId: z.string().trim().min(1, "Menu ID is required"),
  }),
});

export const menuRatingCreateSchema = z.object({
  params: z.object({
    menuId: z.string().trim().min(1, "Menu ID is required"),
  }),
  body: z.object({
    rating: z.coerce.number().int().min(1).max(5),
    review: z.string().trim().max(500).optional(),
  }),
});

export const menuRatingMeSchema = z.object({
  params: z.object({
    menuId: z.string().trim().min(1, "Menu ID is required"),
  }),
});
