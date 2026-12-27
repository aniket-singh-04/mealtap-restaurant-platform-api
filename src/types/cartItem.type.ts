import { Types } from "mongoose";

/* =====================
   CART ADDON
===================== */

export interface ICartAddon {
    addonId?: Types.ObjectId;           // optional (menu addon may not have id)
    nameSnapshot: string;               // same as OrderAddonSnapshot
    priceDeltaSnapshot: number;
    isAvailable: boolean;
}

/* =====================
   CART ITEM
===================== */

export interface ICartItem {
    /* ---------- Identity ---------- */
    //   cartItemId: string;                 // for frontend UUID
    menuId: Types.ObjectId;              // MenuType _id
    userId: Types.ObjectId;
    restaurantId: Types.ObjectId;
    branchId: Types.ObjectId;

    /* ---------- Menu Snapshot ---------- */
    nameSnapshot: string;
    imageUrlSnapshot?: string;

    /* ---------- Pricing Snapshot ---------- */
    basePriceSnapshot: number;           // MenuType.price
    addonsSnapshot: ICartAddon[];

    finalUnitPriceSnapshot: number;      // base + addons
    currency: "INR";

    /* ---------- Quantity ---------- */
    quantity: number;

   
    preparationTimeMinutesSnapshot: number;

    /* ---------- Meta ---------- */
    createdAt: Date;
    updatedAt: Date;

    /* ---------- Flags ---------- */
    isDirty?: boolean;                   // price/menu changed
}



// const toOrderItemSnapshot = (cartItem: CartItem): OrderItemSnapshot => ({
//   itemId: cartItem.menuId,
//   nameSnapshot: cartItem.nameSnapshot,
//   priceSnapshot: cartItem.finalUnitPriceSnapshot,
//   addonsSnapshot: cartItem.addonsSnapshot.map(a => ({
//     nameSnapshot: a.nameSnapshot,
//     priceDeltaSnapshot: a.priceDeltaSnapshot,
//   })),
//   quantity: cartItem.quantity,
// });
