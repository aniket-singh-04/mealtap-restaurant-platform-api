import { Types } from "mongoose";
import { OrderModel } from "../model/order.model";
import { MenuModel } from "../model/menu.model";
import {
  OrderType,
  // OrderStatus,
  PaymentStatus,
  ModifyOrderBody,
  OrderItemSnapshot,
  OrderAddonSnapshot,
  OrderTotalsSnapshot,
  OrderStatus,
} from "../types/orderTypes";
import { AppError } from "../utils/AppError";
export * from "./order-core.service";

/* =========================
   CREATE ORDER
========================= */


export const createOrderService = async (payload: {
  restaurantId: string;
  branchId: string;
  tableId?: string;
  userId: string;
  orderType: OrderType;
  items: {
    menuId: string;
    quantity: number;
    addOns?: { name: string; price: number }[];
  }[];
}) => {
  const {
    restaurantId,
    branchId,
    tableId,
    userId,
    orderType,
    items,
  } = payload;

  if (
    !restaurantId ||
    !branchId ||
    !userId ||
    !orderType ||
    !Array.isArray(items) ||
    items.length === 0
  ) {
    throw new AppError("Invalid order request", 400);
  }

  if (
    !Types.ObjectId.isValid(restaurantId) ||
    !Types.ObjectId.isValid(branchId) ||
    !Types.ObjectId.isValid(userId)
  ) {
    throw new AppError("Invalid ObjectId", 400);
  }

  let subtotal = 0;
  let addonsTotal = 0;

  const itemsSnapshot: OrderItemSnapshot[] = [];

  for (const item of items) {
    const menu = await MenuModel.findById(item.menuId).lean();
    if (!menu || !menu.isAvailable || menu.isDeleted) {
      throw new AppError("Invalid menu item", 400);
    }

    const addonsSnapshot: OrderAddonSnapshot[] =
      item.addOns?.map((addon) => ({
        // addonId: addon.addonId,
        nameSnapshot: addon.name,
        priceDeltaSnapshot: addon.price,
      })) ?? [];

    subtotal += menu.price * item.quantity;

    addonsSnapshot.forEach((addon) => {
      addonsTotal += addon.priceDeltaSnapshot * item.quantity;
    });

    itemsSnapshot.push({
      itemId: menu._id,
      nameSnapshot: menu.name,
      priceSnapshot: menu.price,
      addonsSnapshot,
      quantity: item.quantity,
    });
  }

  const tax = Math.round((subtotal + addonsTotal) * 0.05);
  const discount = 0;
  const grandTotal = subtotal + addonsTotal + tax;

  const totalsSnapshot: OrderTotalsSnapshot = {
    subtotal,
    addonsTotal,
    tax,
    discount,
    grandTotal,
  };

  const order = await OrderModel.create({
    restaurantId,
    branchId,
    tableId,
    userId,
    orderType: orderType as OrderType,
    OrderStatus: OrderStatus.CREATED,  // YAHA PEHLE HALF PAYMET HOGA TAB PAID HOGA TAB ACCPT HOGA ORDER 
    itemsSnapshot,
    totalsSnapshot,
    paymentStatus: PaymentStatus.NO_PAID,
    statusHistory: [
      {
        state: OrderStatus.CREATED,
        actor: "customer",
        timestamp: new Date(),
      },
    ],
  });

  return order;
};

/* =========================
   MODIFY ORDER
========================= */

export const modifyOrderService = async (
  orderId: string,
  body: ModifyOrderBody
) => {
  if (!Types.ObjectId.isValid(orderId)) {
    throw new AppError("Invalid orderId", 400);
  }

  const order = await OrderModel.findById(orderId);
  if (!order) {
    throw new AppError("Order not found", 400);
  }

  if (order.OrderStatus !== OrderStatus.CREATED) {
    throw new AppError("Order can no longer be modified", 400);
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new AppError("Order must contain at least one item", 400);
  }

  let subtotal = 0;
  let addonsTotal = 0;

  const finalSnapshots: OrderItemSnapshot[] = [];

  for (const reqItem of body.items) {
    if (!Types.ObjectId.isValid(reqItem.menuId)) {
      throw new AppError("Invalid menuId", 400);
    }

    const menu = await MenuModel.findById(reqItem.menuId).lean();
    if (!menu || !menu.isAvailable || menu.isDeleted) {
      throw new AppError("Invalid or unavailable menu item", 400);
    }

    const addonsSnapshot: OrderAddonSnapshot[] =
      reqItem.addOns?.map((addon) => ({
        nameSnapshot: addon.name,
        priceDeltaSnapshot: addon.price,
      })) ?? [];

    subtotal += menu.price * reqItem.quantity;

    addonsSnapshot.forEach((addon) => {
      addonsTotal += addon.priceDeltaSnapshot * reqItem.quantity;
    });

    finalSnapshots.push({
      itemId: menu._id,
      nameSnapshot: menu.name,
      priceSnapshot: menu.price,
      addonsSnapshot,
      quantity: reqItem.quantity,
    });
  }

  const tax = Math.round((subtotal + addonsTotal) * 0.05);
  const grandTotal = subtotal + addonsTotal + tax;

  const totalsSnapshot: OrderTotalsSnapshot = {
    subtotal,
    addonsTotal,
    tax,
    discount: 0,
    grandTotal,
  };

  order.itemsSnapshot = finalSnapshots;
  order.totalsSnapshot = totalsSnapshot;

  await order.save();
  return order;
};

/* =========================
   CANCEL ORDER
========================= */

export const cancelOrderService = async (orderId: string) => {
  const order = await OrderModel.findById(orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  if (
    [
      OrderStatus.PREPARING,
      OrderStatus.READY,
      OrderStatus.COMPLETED,
    ].includes(order.OrderStatus)
  ) {
    throw new AppError("Order cannot be cancelled", 403);
  }

  order.OrderStatus = OrderStatus.CANCELLED;
  order.statusHistory.push({
    state: OrderStatus.CANCELLED,
    actor: "customer",
    timestamp: new Date(),
  });

  await order.save();
};

/* =========================
   DELETE ORDER
========================= */

export const deleteOrderService = async (orderId: string) => {
  const order = await OrderModel.findById(orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  if (
    order.OrderStatus === OrderStatus.COMPLETED ||
    order.OrderStatus === OrderStatus.PREPARING
  ) {
    throw new AppError("Order cannot be deleted", 403);
  }

  await OrderModel.findByIdAndDelete(orderId);
};

/* =========================
   ADVANCE ORDER STATE
========================= */

export const allowedTransitions : Record<OrderStatus, OrderStatus[]> = {
  [OrderStatus.CREATED]: [OrderStatus.HALF_PAID, OrderStatus.CANCELLED],

  [OrderStatus.HALF_PAID]: [OrderStatus.PLACED, OrderStatus.CANCELLED],

  [OrderStatus.PENDING_VALIDATION]: [
    OrderStatus.AWAITING_ADVANCE_PAYMENT,
    OrderStatus.AWAITING_CASH_CONFIRMATION,
    OrderStatus.CANCELLED,
  ],

  [OrderStatus.AWAITING_ADVANCE_PAYMENT]: [
    OrderStatus.PLACED,
    OrderStatus.CANCELLED,
  ],

  [OrderStatus.AWAITING_CASH_CONFIRMATION]: [
    OrderStatus.PLACED,
    OrderStatus.CANCELLED,
  ],

  [OrderStatus.PLACED]: [
    OrderStatus.ACCEPTED,
    OrderStatus.CANCELLED,
  ],

  [OrderStatus.ACCEPTED]: [
    OrderStatus.PREPARING,
    OrderStatus.CANCELLED,
  ],

  [OrderStatus.PREPARING]: [OrderStatus.READY],

  [OrderStatus.READY]: [OrderStatus.COMPLETED],

  [OrderStatus.COMPLETED]: [],

  [OrderStatus.CANCELLED]: [],
};


// IF ORDER IS COMPLETED NOT STATE MODIFY
export const advanceOrderStatusService = async (
  orderId: string,
  nextState: OrderStatus
) => {
  if (!nextState) {
    throw new AppError("nextState is missing", 400);
  }
  const order = await OrderModel.findById(orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }
  const currentState = order.OrderStatus as OrderStatus;
  const desiredState = nextState as OrderStatus;

  // Validate current state exists in transition map
  if (!allowedTransitions[currentState]) {
    throw new AppError(`Unknown current state: ${currentState}`, 400);
  }

  // Validate transition
  if (!allowedTransitions[currentState].includes(desiredState)) {
    throw new AppError(
      `Invalid transition from ${currentState} to ${desiredState}`,
      400
    );
  }
  // Apply state change
  order.OrderStatus = desiredState;

  order.statusHistory.push({
    state: desiredState,
    actor: "admin", // or dynamic later
    timestamp: new Date(),
  });

  // Side effects
  if (desiredState === OrderStatus.COMPLETED) {
    order.completedAt = new Date();
  }

  await order.save();
};

//old export const advanceOrderStatusService = async ( 
//   orderId: string,
//   nextState: OrderStatus
// ) => {
//   if (!nextState) {
//     throw new AppError("nextState missing", 400);
//   }

//   const order = await OrderModel.findById(orderId);
//   if (!order) {
//     throw new AppError("Order not found", 404);
//   }

 
//   const currentState = order.OrderStatus.trim().toUpperCase() as OrderStatus;
//   const desiredState = nextState.trim().toUpperCase() as OrderStatus;


//   if (!VALID_TRANSITIONS[currentState]) {
//     throw new AppError(`Unknown current state: ${currentState}`, 403);
//   }

//   if (!VALID_TRANSITIONS[currentState].includes(desiredState)) {
//     throw new AppError(
//       `Invalid transition from ${currentState} to ${desiredState}`
//       , 400);
//   }

//   order.OrderStatus = desiredState;
//   order.statusHistory.push({
//     state: desiredState,
//     actor: "admin",
//     timestamp: new Date(),
//   });

//   if (desiredState === OrderStatus.COMPLETED) {
//     order.completedAt = new Date();
//   }

//   await order.save();
// };

/* =========================
   COMPLETE PAYMENT
========================= */

export const completePaymentService = async (orderId: string) => {
  const order = await OrderModel.findById(orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  if (order.OrderStatus === OrderStatus.CANCELLED) {
    throw new AppError("Cannot complete payment for cancled order", 403);
  }

  if (order.paymentStatus === PaymentStatus.FULLY_SETTLED) {
    throw new AppError("Payment already completed", 400);
  }
  let moneyPayByUser ; // ye login payment ke time likhna hai aur staff ke pass permission hoga order accept karen ke lye on the behafe of cas
  if(moneyPayByUser === 'half of the order'){
    order.paymentStatus = PaymentStatus.PARTIALLY_SETTLED;
  }if (moneyPayByUser === 'full pay') {
    order.paymentStatus = PaymentStatus.FULLY_SETTLED;
  }
  await order.save();
};


