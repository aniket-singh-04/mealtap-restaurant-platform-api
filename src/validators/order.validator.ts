import { z } from "zod";
import { OrderType, OrderStatus } from "../types/orderTypes";

// Convert OrderType enum to Zod-friendly tuple for z.enum
const orderTypeValues = Object.values(OrderType) as [string, ...string[]];
const orderTypeStatus = Object.values(OrderStatus) as [string, ...string[]];

export const createOrderSchema = z.object({
  restaurantId: z.string().min(1, "Restaurant ID is required"),
  branchId: z.string().min(1, "Branch ID is required"),
  tableId: z.string().optional(),
  userId: z.string().min(1, "User ID is required"),
  orderType: z.enum(orderTypeValues, "Invalid order type"),
  payFull: z.boolean(),
  items: z
    .array(
      z.object({
        menuId: z.string().min(1, "Menu ID is required"),
        quantity: z.number().min(1, "Quantity must be at least 1"),
        addOns: z
          .array(
            z.object({
              name: z.string().min(1, "Add-on name is required"),
              price: z.number().min(0, "Add-on price must be >= 0"),
            })
          )
          .optional(),
      })
    )
    .min(1, "At least one order item is required"),
});

// Advance order schema using nativeEnum (works for TypeScript enums)
export const advanceOrderSchema = z.object({
  nextState: z.enum(orderTypeStatus, "Invalid order status"),
});
