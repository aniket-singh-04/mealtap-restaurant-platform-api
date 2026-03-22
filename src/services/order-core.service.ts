import mongoose, { Types } from "mongoose";
import { BranchModel } from "../model/branch.model";
import { MenuModel } from "../model/menu.model";
import { OrderModel } from "../model/order.model";
import { RestaurantModel } from "../model/restaurant.model";
import { TableModel, TableStatus } from "../model/table.model";
import {
  CreateOrderBody,
  ModifyOrderBody,
  OrderItemSnapshot,
  OrderSource,
  OrderStatus,
  OrderType,
  PaymentCollectionMode,
  PaymentStatus,
} from "../types/orderTypes";
import { AppError } from "../utils/AppError";
import { emitToBranch, emitToOrder, emitToUser } from "../utils/socket";
import { UserRole } from "../types/userType";

const toObjectId = (value: string, fieldName: string) => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${fieldName}`, 400);
  }
  return new Types.ObjectId(value);
};

const toMinor = (value: number) => Math.round(value * 100);

const assertCustomerOrderAccess = (
  actor: Express.AuthUser | undefined,
  order: { userId: Types.ObjectId; branchId: Types.ObjectId; restaurantId: Types.ObjectId },
) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }

  if (actor.role === UserRole.ADMIN) return;

  if (actor.role === UserRole.RESTRO_OWNER && actor.restroId?.toString() === order.restaurantId.toString()) {
    return;
  }

  if (
    [UserRole.BRANCH_OWNER, UserRole.STAFF].includes(actor.role) &&
    (actor.branchIds ?? []).some((id) => id.toString() === order.branchId.toString())
  ) {
    return;
  }

  if (actor._id.toString() === order.userId.toString()) {
    return;
  }

  throw new AppError("Forbidden", 403);
};

const buildTransitionMap = (): Record<OrderStatus, OrderStatus[]> => ({
  [OrderStatus.CREATED]: [OrderStatus.HALF_PAID, OrderStatus.CANCELLED],
  [OrderStatus.HALF_PAID]: [OrderStatus.PLACED, OrderStatus.CANCELLED],
  [OrderStatus.PENDING_VALIDATION]: [
    OrderStatus.AWAITING_ADVANCE_PAYMENT,
    OrderStatus.AWAITING_CASH_CONFIRMATION,
    OrderStatus.CANCELLED,
  ],
  [OrderStatus.AWAITING_ADVANCE_PAYMENT]: [OrderStatus.PLACED, OrderStatus.CANCELLED],
  [OrderStatus.AWAITING_CASH_CONFIRMATION]: [OrderStatus.PLACED, OrderStatus.CANCELLED],
  [OrderStatus.PLACED]: [OrderStatus.ACCEPTED, OrderStatus.CANCELLED],
  [OrderStatus.ACCEPTED]: [OrderStatus.PREPARING, OrderStatus.CANCELLED],
  [OrderStatus.PREPARING]: [OrderStatus.READY],
  [OrderStatus.READY]: [OrderStatus.COMPLETED],
  [OrderStatus.COMPLETED]: [],
  [OrderStatus.CANCELLED]: [],
});

const allowedTransitions = buildTransitionMap();

const emitOrderChange = (order: {
  _id: Types.ObjectId;
  branchId: Types.ObjectId;
  userId: Types.ObjectId;
  OrderStatus: OrderStatus;
  stateVersion?: number;
  paymentStatus: PaymentStatus;
  paymentSnapshot?: {
    advanceReceived: number;
    remainingDue: number;
  };
}) => {
  const payload = {
    orderId: order._id.toString(),
    stateVersion: order.stateVersion ?? 1,
    status: order.OrderStatus,
    paymentStatus: order.paymentStatus,
    advanceReceived: order.paymentSnapshot?.advanceReceived ?? 0,
    remainingDue: order.paymentSnapshot?.remainingDue ?? 0,
  };

  emitToBranch(order.branchId.toString(), "order.updated", payload);
  emitToOrder(order._id.toString(), "order.updated", payload);
  emitToUser(order.userId.toString(), "order.updated", payload);
};

const buildItemsSnapshot = async (
  restaurantId: string,
  branchId: string,
  items: ModifyOrderBody["items"],
) => {
  let subtotal = 0;
  let addonsTotal = 0;
  const snapshots: OrderItemSnapshot[] = [];

  for (const item of items) {
    const menu = await MenuModel.findById(item.menuId).lean();
    if (!menu || menu.isDeleted || !menu.isAvailable) {
      throw new AppError("Invalid or unavailable menu item", 400);
    }

    if (
      menu.restaurantId.toString() !== restaurantId ||
      menu.branchId.toString() !== branchId
    ) {
      throw new AppError("Menu item does not belong to selected branch", 400);
    }

    const priceMinor = (menu as { priceMinor?: number }).priceMinor ?? toMinor(menu.price);
    const addonsSnapshot =
      item.addOns?.map((addon) => ({
        code: addon.name.toLowerCase().replace(/\s+/g, "-"),
        nameSnapshot: addon.name,
        priceDeltaSnapshot: toMinor(addon.price),
      })) ?? [];

    const lineAddonTotal = addonsSnapshot.reduce(
      (sum, addon) => sum + addon.priceDeltaSnapshot * item.quantity,
      0,
    );

    const lineTotalSnapshot = priceMinor * item.quantity + lineAddonTotal;
    subtotal += priceMinor * item.quantity;
    addonsTotal += lineAddonTotal;

    snapshots.push({
      itemId: menu._id,
      nameSnapshot: menu.name,
      priceSnapshot: priceMinor,
      addonsSnapshot,
      quantity: item.quantity,
      lineTotalSnapshot,
    });
  }

  return {
    itemsSnapshot: snapshots,
    subtotal,
    addonsTotal,
  };
};

export const createOrderService = async (
  actor: Express.AuthUser | undefined,
  payload: CreateOrderBody,
) => {
  if (!actor?._id) {
    throw new AppError("Unauthorized", 401);
  }
  if (actor.role !== UserRole.CUSTOMER && actor.role !== UserRole.STAFF) {
    throw new AppError("Only customers and staff can create orders", 403);
  }

  const restaurantId = toObjectId(payload.restaurantId, "restaurantId");
  const branchId = toObjectId(payload.branchId, "branchId");
  const tableId = toObjectId(payload.tableId, "tableId");

  const [restaurant, branch, table] = await Promise.all([
    RestaurantModel.findById(restaurantId).lean(),
    BranchModel.findById(branchId).lean(),
    TableModel.findById(tableId).lean(),
  ]);

  if (!restaurant || !restaurant.isActive) {
    throw new AppError("Restaurant not found", 404);
  }
  if (!branch || branch.restaurantId.toString() !== restaurantId.toString()) {
    throw new AppError("Branch not found", 404);
  }
  if (
    !table ||
    table.branchId.toString() !== branchId.toString() ||
    table.status !== TableStatus.ACTIVE
  ) {
    throw new AppError("Table not available", 400);
  }

  const { itemsSnapshot, subtotal, addonsTotal } = await buildItemsSnapshot(
    restaurantId.toString(),
    branchId.toString(),
    payload.items,
  );

  const taxRateBps = restaurant.settings?.taxRateBps ?? 500;
  const tax = Math.round(((subtotal + addonsTotal) * taxRateBps) / 10000);
  const grandTotal = subtotal + addonsTotal + tax;
  const advancePercentBps = branch.paymentConfig?.advancePercentBps ?? 5000;
  const advanceRequired =
    payload.paymentMode === PaymentCollectionMode.ONLINE_ADVANCE
      ? Math.ceil((grandTotal * advancePercentBps) / 10000)
      : grandTotal;

  const status =
    payload.paymentMode === PaymentCollectionMode.ONLINE_ADVANCE
      ? OrderStatus.AWAITING_ADVANCE_PAYMENT
      : OrderStatus.AWAITING_CASH_CONFIRMATION;

  const order = await OrderModel.create({
    restaurantId,
    branchId,
    tableId,
    userId: actor._id,
    orderType: payload.orderType as OrderType,
    orderSource: actor.role === UserRole.STAFF ? OrderSource.STAFF_CREATED : OrderSource.QR_DINE_IN,
    OrderStatus: status,
    itemsSnapshot,
    totalsSnapshot: {
      subtotal,
      addonsTotal,
      tax,
      discount: 0,
      grandTotal,
    },
    paymentStatus: PaymentStatus.PENDING,
    paymentSnapshot: {
      mode: payload.paymentMode,
      advanceRequired,
      advanceReceived: 0,
      remainingDue: grandTotal,
      settlementStatus: PaymentStatus.PENDING,
    },
    notes: payload.notes?.trim(),
    statusHistory: [
      {
        state: status,
        actor: actor.role === UserRole.STAFF ? "staff" : "customer",
        actorId: actor._id,
        timestamp: new Date(),
      },
    ],
  });

  emitToUser(actor._id.toString(), "order.created", {
    orderId: order._id.toString(),
    stateVersion: order.stateVersion,
    status: order.OrderStatus,
  });

  return order;
};

export const getOrderByIdService = async (
  actor: Express.AuthUser | undefined,
  orderId: string,
) => {
  const order = await OrderModel.findById(orderId).lean();
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  assertCustomerOrderAccess(actor, order);
  return order;
};

export const listBranchOrdersService = async (
  actor: Express.AuthUser | undefined,
  branchId: string,
  status?: string,
) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }
  const branchObjectId = toObjectId(branchId, "branchId");
  if (
    actor.role !== UserRole.ADMIN &&
    !(actor.branchIds ?? []).some((id) => id.toString() === branchId) &&
    actor.restroId === undefined
  ) {
    throw new AppError("Forbidden", 403);
  }

  return OrderModel.find({
    branchId: branchObjectId,
    ...(status ? { OrderStatus: status } : {}),
  })
    .sort({ createdAt: -1 })
    .lean();
};

export const modifyOrderService = async (
  actor: Express.AuthUser | undefined,
  orderId: string,
  body: ModifyOrderBody,
) => {
  const order = await OrderModel.findById(orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  assertCustomerOrderAccess(actor, order);

  if (
    ![OrderStatus.AWAITING_ADVANCE_PAYMENT, OrderStatus.AWAITING_CASH_CONFIRMATION].includes(
      order.OrderStatus as OrderStatus,
    )
  ) {
    throw new AppError("Order can no longer be modified", 400);
  }

  const { itemsSnapshot, subtotal, addonsTotal } = await buildItemsSnapshot(
    order.restaurantId.toString(),
    order.branchId.toString(),
    body.items,
  );

  const restaurant = await RestaurantModel.findById(order.restaurantId).lean();
  const taxRateBps = restaurant?.settings?.taxRateBps ?? 500;
  const tax = Math.round(((subtotal + addonsTotal) * taxRateBps) / 10000);
  const grandTotal = subtotal + addonsTotal + tax;

  order.itemsSnapshot = itemsSnapshot;
  order.totalsSnapshot = {
    subtotal,
    addonsTotal,
    tax,
    discount: 0,
    grandTotal,
  };
  if (order.paymentSnapshot) {
    order.paymentSnapshot.remainingDue = grandTotal - order.paymentSnapshot.advanceReceived;
    if (order.paymentSnapshot.mode === PaymentCollectionMode.ONLINE_ADVANCE) {
      const branch = await BranchModel.findById(order.branchId).lean();
      const advancePercentBps = branch?.paymentConfig?.advancePercentBps ?? 5000;
      order.paymentSnapshot.advanceRequired = Math.ceil((grandTotal * advancePercentBps) / 10000);
    } else {
      order.paymentSnapshot.advanceRequired = grandTotal;
    }
  }
  if (body.notes !== undefined) {
    order.notes = body.notes.trim();
  }
  order.stateVersion = (order.stateVersion ?? 1) + 1;
  await order.save();

  emitOrderChange(order);
  return order;
};

export const cancelOrderService = async (
  actor: Express.AuthUser | undefined,
  orderId: string,
  reason?: string,
) => {
  const order = await OrderModel.findById(orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  assertCustomerOrderAccess(actor, order);

  if (
    ![
      OrderStatus.PENDING_VALIDATION,
      OrderStatus.AWAITING_ADVANCE_PAYMENT,
      OrderStatus.AWAITING_CASH_CONFIRMATION,
      OrderStatus.PLACED,
    ].includes(order.OrderStatus as OrderStatus)
  ) {
    throw new AppError("Order cannot be cancelled", 403);
  }

  order.OrderStatus = OrderStatus.CANCELLED;
  order.stateVersion = (order.stateVersion ?? 1) + 1;
  order.statusHistory.push({
    state: OrderStatus.CANCELLED,
    actor:
      actor?.role === UserRole.STAFF || actor?.role === UserRole.BRANCH_OWNER
        ? "staff"
        : actor?.role === UserRole.ADMIN || actor?.role === UserRole.RESTRO_OWNER
          ? "admin"
          : "customer",
    actorId: actor?._id,
    timestamp: new Date(),
    reason,
  });
  if (order.paymentSnapshot && order.paymentSnapshot.advanceReceived > 0) {
    order.paymentStatus = PaymentStatus.REFUND_PENDING;
    order.paymentSnapshot.settlementStatus = PaymentStatus.REFUND_PENDING;
  }

  await order.save();
  emitOrderChange(order);
};

export const confirmCashOrderService = async (
  actor: Express.AuthUser | undefined,
  orderId: string,
) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }
  if (![UserRole.STAFF, UserRole.BRANCH_OWNER, UserRole.RESTRO_OWNER, UserRole.ADMIN].includes(actor.role)) {
    throw new AppError("Forbidden", 403);
  }

  const session = await mongoose.startSession();
  let updatedOrder: any = null;

  await session.withTransaction(async () => {
    const order = await OrderModel.findById(orderId).session(session);
    if (!order) {
      throw new AppError("Order not found", 404);
    }
    assertCustomerOrderAccess(actor, order);

    if (order.OrderStatus !== OrderStatus.AWAITING_CASH_CONFIRMATION) {
      throw new AppError("Order is not awaiting cash confirmation", 400);
    }

    order.OrderStatus = OrderStatus.PLACED;
    order.paymentStatus = PaymentStatus.FULLY_SETTLED;
    if (order.paymentSnapshot) {
      order.paymentSnapshot.advanceReceived = order.totalsSnapshot.grandTotal;
      order.paymentSnapshot.advanceRequired = order.totalsSnapshot.grandTotal;
      order.paymentSnapshot.remainingDue = 0;
      order.paymentSnapshot.settlementStatus = PaymentStatus.FULLY_SETTLED;
      order.paymentSnapshot.cashConfirmedBy = actor._id;
      order.paymentSnapshot.cashConfirmedAt = new Date();
    }
    order.stateVersion = (order.stateVersion ?? 1) + 1;
    order.statusHistory.push({
      state: OrderStatus.PLACED,
      actor: "staff",
      actorId: actor._id,
      timestamp: new Date(),
      reason: "Cash confirmed by staff",
    });
    await order.save({ session });
    updatedOrder = order;
  });

  session.endSession();
  if (updatedOrder) {
    emitOrderChange(updatedOrder);
  }

  return updatedOrder;
};

export const advanceOrderStatusService = async (
  actor: Express.AuthUser | undefined,
  orderId: string,
  nextState: OrderStatus,
  reason?: string,
) => {
  const order = await OrderModel.findById(orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  assertCustomerOrderAccess(actor, order);

  const currentState = order.OrderStatus as OrderStatus;
  if (!allowedTransitions[currentState]?.includes(nextState)) {
    throw new AppError(`Invalid transition from ${currentState} to ${nextState}`, 400);
  }

  if (nextState === OrderStatus.COMPLETED && order.paymentStatus !== PaymentStatus.FULLY_SETTLED) {
    throw new AppError("Order cannot be completed until it is fully paid", 400);
  }

  order.OrderStatus = nextState;
  order.stateVersion = (order.stateVersion ?? 1) + 1;
  order.statusHistory.push({
    state: nextState,
    actor:
      actor?.role === UserRole.STAFF || actor?.role === UserRole.BRANCH_OWNER
        ? "staff"
        : actor?.role === UserRole.ADMIN || actor?.role === UserRole.RESTRO_OWNER
          ? "admin"
          : "customer",
    actorId: actor?._id,
    timestamp: new Date(),
    reason,
  });

  if (nextState === OrderStatus.COMPLETED) {
    order.completedAt = new Date();
  }

  await order.save();
  emitOrderChange(order);
  return order;
};
