import { model, Schema } from "mongoose";
import { ICartAddon, ICartItem } from "../types/cartItem.type";


export const CartAddonSchema = new Schema<ICartAddon>(
    {
        addonId: {
            type: Schema.Types.ObjectId,
        },
        nameSnapshot: {
            type: String,
            required: true,
        },
        priceDeltaSnapshot: {
            type: Number,
            required: true,
        },
        isAvailable: {
            type: Boolean,
            required: true,
        },
    },
    {
        _id: false,
        versionKey: false
    }
);


export const CartItemSchema = new Schema<ICartItem>(
    {
        menuId: {
            type: Schema.Types.ObjectId,
            required: true,
            index: true,
        },

        userId: {
            type: Schema.Types.ObjectId,
            required: true,
        },

        restaurantId: {
            type: Schema.Types.ObjectId,
            required: true,
        },

        branchId: {
            type: Schema.Types.ObjectId,
            required: true,
        },

        nameSnapshot: {
            type: String,
            required: true,
            trim: true,
        },

        imageUrlSnapshot: {
            type: String,
        },

        basePriceSnapshot: {
            type: Number,
            required: true,
            min: 0,
        },

        addonsSnapshot: {
            type: [CartAddonSchema],
            default: [],
        },

        finalUnitPriceSnapshot: {
            type: Number,
            required: true,
            min: 0,
        },

        currency: {
            type: String,
            enum: ["INR"],
            default: "INR",
        },

        quantity: {
            type: Number,
            required: true,
            min: 1,
            max: 20,
        },

        preparationTimeMinutesSnapshot: {
            type: Number,
            required: true,
            min: 0,
        },

        /* ---------- Flags ---------- */
        isDirty: {
            type: Boolean,
            default: false,
        },
    },
    {
        timestamps: true,
    }
);

/* ==============================
   INDEX STRATEGY (MANDATORY)
============================== */

CartItemSchema.index({ userId: 1 });
CartItemSchema.index({ userId: 1, menuId: 1 }, { unique: true });
CartItemSchema.index(
  { updatedAt: 1 },
  { expireAfterSeconds: 60 * 60 * 24 }
);

/* ==============================
   MODEL EXPORT
============================== */

export const CartItemModel = model<ICartItem>("CartItem", CartItemSchema);
export const OrderModel = CartItemModel;
