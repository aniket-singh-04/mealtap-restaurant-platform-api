import { z } from "zod";
import {
  creatablePaymentCollectionModes,
  OrderStatus,
  OrderType,
} from "../types/orderTypes";

const orderTypeValues = Object.values(OrderType) as [string, ...string[]];
const orderStatusValues = Object.values(OrderStatus) as [string, ...string[]];
const paymentModeValues = creatablePaymentCollectionModes;

const orderItemSchema = z.object({
  menuId: z.string().min(1, "Menu ID is required"),
  quantity: z
    .number()
    .int("Quantity must be a whole number")
    .min(1, "Quantity must be at least 1"),
  addOns: z
    .array(
      z.object({
        code: z.string().optional(),
        name: z.string().min(1, "Add-on name is required"),
        price: z.number().min(0, "Add-on price must be >= 0"),
      }),
    )
    .optional(),
});

export const createOrderSchema = z.object({
  body: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
    branchId: z.string().min(1, "Branch ID is required"),
    tableId: z.string().min(1, "Table ID is required").optional(),
    orderType: z.enum(orderTypeValues, "Invalid order type"),
    paymentMode: z.enum(paymentModeValues, "Choose a supported payment mode"),
    notes: z.string().max(500).optional(),
    items: z.array(orderItemSchema).min(1, "At least one order item is required"),
  }).superRefine((value, ctx) => {
    if (value.orderType === OrderType.DINE_IN && !value.tableId) {
      ctx.addIssue({
        code: "custom",
        path: ["tableId"],
        message: "Table ID is required for dine-in orders",
      });
    }
  }),
});

export const modifyOrderSchema = z.object({
  params: z.object({
    orderId: z.string().min(1, "orderId is required"),
  }),
  body: z.object({
    notes: z.string().max(500).optional(),
    items: z.array(orderItemSchema).min(1, "At least one item is required"),
  }),
});

export const advanceOrderSchema = z.object({
  params: z.object({
    orderId: z.string().min(1, "orderId is required"),
  }),
  body: z.object({
    nextState: z.enum(orderStatusValues, "Invalid order status"),
    reason: z.string().max(250).optional(),
  }),
});

export const orderIdParamSchema = z.object({
  params: z.object({
    orderId: z.string().min(1, "orderId is required"),
  }),
});

export const cancelOrderSchema = z.object({
  params: z.object({
    orderId: z.string().min(1, "orderId is required"),
  }),
  body: z.object({
    reason: z.string().trim().max(250, "Reason must be 250 characters or fewer").optional(),
  }),
});

export const restaurantOrdersParamSchema = z.object({
  params: z.object({
    restaurantId: z.string().min(1, "Restaurant ID is required"),
  }),
});
