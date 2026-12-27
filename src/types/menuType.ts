/**
 * AddOn Interface
 */
export interface MenuAddOn {
  code?: string;
  name: string;
  price: number;
  isAvailable: boolean;
}

/**
 * Rating Interface
 */
export interface MenuRating {
  average: number; // 0 - 5
  count: number;
}

export interface MenuRatingSummary {
  avgRating: number;
  totalRatings: number;
  ratingSum?: number;
}

/**
 * Image Interface
 */
export interface MenuImage {
  url?: string;
  s3Key?: string;
  mimeType?: string;
  sizeBytes?: number;
  altText?: string;
  isPrimary?: boolean;
  displayOrder?: number;
}

/**
 * Video Interface (optional short video ≤ 15 s)
 */
export interface MenuVideo {
  url?: string;
  s3Key?: string;
  mimeType?: string;
  sizeBytes?: number;
}

/**
 * Menu payload shared by create/update flows
 */
export interface MenuType {
  restaurantId: string;
  branchIds: string[];

  name: string;
  description?: string;
  price: number;
  priceMinor?: number;

  addOns?: MenuAddOn[];

  category: string;

  images: MenuImage[]; // ✅ multiple images

  video?: MenuVideo | null;

  isVeg?: boolean;
  isSpicy?: boolean;
  has3DModel?: boolean;

  isAvailable?: boolean;
  isDeleted?: boolean;

  preparationTimeMinutes: number;

  rating?: MenuRating;
  avgRating?: number;
  totalRatings?: number;
  ratingSum?: number;

  menuVersion?: number;

  createdAt?: Date;
  updatedAt?: Date;
}
