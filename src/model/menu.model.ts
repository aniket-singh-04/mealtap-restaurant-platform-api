import { Schema, model } from "mongoose";

/**
 * AddOn Subdocument
 */
const AddOnSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    isAvailable: {
      type: Boolean,
      default: true,
    },
  },
  {
    _id: false,
    versionKey: false,
  }
);

/**
 * Rating Subdocument
 */
const RatingSchema = new Schema(
  {
    average: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },
    count: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    _id: false,
    versionKey: false,
  }
);

/**
 * Image Subdocument (NEW)
 */
const ImageSchema = new Schema(
  {
    s3Key: {
      type: String,
      required: true,
      trim: true,
    },
    mimeType: {
      type: String,
      trim: true,
    },
    sizeBytes: {
      type: Number,
      min: 0,
    },
    altText: {
      type: String,
      trim: true,
    },
    isPrimary: {
      type: Boolean,
      default: false,
    },
    // displayOrder: {
    //   type: Number,
    //   default: 0,
    // },
  },
  {
    _id: false,
    versionKey: false,
  }
);

/**
 * Video Subdocument (optional short video ≤ 15 s)
 */
const VideoSchema = new Schema(
  {
    s3Key: {
      type: String,
      required: true,
      trim: true,
    },
    mimeType: {
      type: String,
      trim: true,
    },
    sizeBytes: {
      type: Number,
      min: 0,
    },
  },
  {
    _id: false,
    versionKey: false,
  }
);

/**
 * Main Menu Schema
 */
const MenuSchema = new Schema(
  {
    restaurantId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Restaurant",
      index: true,
    },

    branchId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Branch",
      index: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    description: {
      type: String,
      trim: true,
    },

    price: {
      type: Number,
      required: true,
      min: 0,
    },

    addOns: {
      type: [AddOnSchema],
      default: [],
    },

    category: {
      type: String,
      required: true,
      index: true,
    },

    /**
     * Multiple Images Field (REPLACED imageUrl)
     */
    images: {
      type: [ImageSchema],
      default: [],
    },

    /**
     * Optional short video (≤ 15 s, MP4 / WebM, ≤ 10 MB)
     */
    video: {
      type: VideoSchema,
      default: null,
    },

    isVeg: {
      type: Boolean,
      default: true,
    },

    isSpicy: {
      type: Boolean,
      default: false,
    },

    has3DModel: {
      type: Boolean,
      default: false,
    },

    isAvailable: {
      type: Boolean,
      default: true,
      index: true,
    },

    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },

    preparationTimeMinutes: {
      type: Number,
      required: true,
      min: 1,
    },

    rating: {
      type: RatingSchema,
      default: () => ({
        average: 0,
        count: 0,
      }),
    },

    avgRating: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
      index: true,
    },

    totalRatings: {
      type: Number,
      default: 0,
      min: 0,
    },

    ratingSum: {
      type: Number,
      default: 0,
      min: 0,
    },

    menuVersion: {
      type: Number,
      default: 1,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

/**
 * Compound Index for FAST menu reads
 */
MenuSchema.index({
  restaurantId: 1,
  branchId: 1,
  category: 1,
  isAvailable: 1,
  isDeleted: 1,
});
MenuSchema.index({ restaurantId: 1, avgRating: -1, totalRatings: -1 });

/**
 * Export Model
 */
export const MenuModel = model("Menu", MenuSchema);
