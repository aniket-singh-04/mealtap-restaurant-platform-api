import mongoose, { Types } from "mongoose";
import { randomUUID } from "crypto";
import { ENV } from "../config/env";
import { BranchModel } from "../model/branch.model";
import { MenuModel } from "../model/menu.model";
import { OrderModel } from "../model/order.model";
import { PaymentAttemptModel } from "../model/paymentAttempt.model";
import { RestaurantModel } from "../model/restaurant.model";
import { TableModel, TableStatus } from "../model/table.model";
import {
  creatablePaymentCollectionModes,
  CreateOrderBody,
  ModifyOrderBody,
  OrderItemSnapshot,
  OrderSource,
  OrderStatus,
  OrderType,
  PaymentCollectionMode,
  PaymentStatus,
  RefundStatus,
} from "../types/orderTypes";
import {
  PaymentProvider,
  PaymentPurpose,
  PaymentStatus as PaymentAttemptStatus,
} from "../types/paymentTypes";
import { AppError } from "../utils/AppError";
import { UserRole } from "../types/userType";
import { BranchStatus } from "../types/branchTypes";
import { assertRestaurantPlatformOperationalService } from "./restaurant.service";
import {
  queueRefundsForCancelledOrderService,
  releaseTransferHoldForOrderService,
} from "./payment-core.service";
import { assertRestaurantOperationalSubscriptionAccessService } from "./subscription.service";
import {
  occupyTableForOrderService,
  releaseTableForCancelledOrderService,
  releaseTableForCompletedOrderService,
} from "./table-lifecycle.service";
import { TableOccupancyStatus } from "../types/platformTypes";

const toObjectId = (value: string, fieldName: string) => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${fieldName}`, 400);
  }
  return new Types.ObjectId(value);
};

const toMinor = (value: number) => Math.round(value * 100);

const customerCancelableStates = [
  OrderStatus.PENDING_VALIDATION,
  OrderStatus.AWAITING_ADVANCE_PAYMENT,
  OrderStatus.AWAITING_CASH_CONFIRMATION,
  OrderStatus.ACCEPTANCE_EXPIRED,
];

const staffCancelableStates = [
  ...customerCancelableStates,
  OrderStatus.CREATED,
  OrderStatus.HALF_PAID,
  OrderStatus.PLACED,
  OrderStatus.ACCEPTED,
  OrderStatus.PREPARING,
];

const isStaffLikeRole = (role?: UserRole) =>
  role !== undefined &&
  [UserRole.ADMIN, UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER, UserRole.STAFF].includes(role);

const actorToHistoryRole = (actor: Express.AuthUser | undefined) => {
  if (!actor) return "system" as const;
  if (actor.role === UserRole.CUSTOMER) return "customer" as const;
  if ([UserRole.STAFF, UserRole.BRANCH_OWNER].includes(actor.role)) return "staff" as const;
  if ([UserRole.ADMIN, UserRole.RESTRO_OWNER].includes(actor.role)) return "admin" as const;
  return "system" as const;
};

const getAcceptanceWindowSeconds = (restaurant?: {
  settings?: { orderAcceptanceWindowSec?: number };
} | null) => restaurant?.settings?.orderAcceptanceWindowSec ?? ENV.ORDER_ACCEPTANCE_TIMEOUT_SEC;

const hasAcceptanceWindowElapsed = (order: {
  acceptanceDeadlineAt?: Date | string | null;
  OrderStatus: OrderStatus;
}) => {
  if (order.OrderStatus !== OrderStatus.PLACED || !order.acceptanceDeadlineAt) {
    return false;
  }

  return new Date(order.acceptanceDeadlineAt).getTime() <= Date.now();
};

const canCustomerCancelOrder = (order: {
  OrderStatus: OrderStatus;
  acceptanceDeadlineAt?: Date | string | null;
}) =>
  customerCancelableStates.includes(order.OrderStatus) ||
  hasAcceptanceWindowElapsed(order);

const canStaffCancelOrder = (order: { OrderStatus: OrderStatus }) =>
  staffCancelableStates.includes(order.OrderStatus);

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
    (!actor.restroId || actor.restroId.toString() === order.restaurantId.toString()) &&
    (actor.branchIds ?? []).some((id) => id.toString() === order.branchId.toString())
  ) {
    return;
  }

  if (actor._id.toString() === order.userId.toString()) {
    return;
  }

  throw new AppError("Forbidden", 403);
};

const assertStaffOrderScope = (
  actor: Express.AuthUser | undefined,
  order: { branchId: Types.ObjectId; restaurantId: Types.ObjectId },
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
    (!actor.restroId || actor.restroId.toString() === order.restaurantId.toString()) &&
    (actor.branchIds ?? []).some((id) => id.toString() === order.branchId.toString())
  ) {
    return;
  }

  throw new AppError("Forbidden", 403);
};

const assertBranchOrderScope = (
  actor: Express.AuthUser | undefined,
  branch: { _id: Types.ObjectId; restaurantId: Types.ObjectId },
) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }

  if (actor.role === UserRole.ADMIN) return;

  if (actor.role === UserRole.RESTRO_OWNER && actor.restroId?.toString() === branch.restaurantId.toString()) {
    return;
  }

  if ((actor.branchIds ?? []).some((id) => id.toString() === branch._id.toString())) {
    return;
  }

  throw new AppError("Forbidden", 403);
};

const assertRestaurantOrderScope = (
  actor: Express.AuthUser | undefined,
  restaurantId: string,
) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }

  if (actor.role === UserRole.ADMIN) return;

  if (actor.role === UserRole.RESTRO_OWNER && actor.restroId?.toString() === restaurantId) {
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
  [OrderStatus.ACCEPTANCE_EXPIRED]: [OrderStatus.ACCEPTED, OrderStatus.CANCELLED],
  [OrderStatus.ACCEPTED]: [OrderStatus.PREPARING, OrderStatus.CANCELLED],
  [OrderStatus.PREPARING]: [OrderStatus.READY],
  [OrderStatus.READY]: [OrderStatus.COMPLETED],
  [OrderStatus.COMPLETED]: [],
  [OrderStatus.CANCELLED]: [],
});

const allowedTransitions = buildTransitionMap();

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
    const menuAddons = Array.isArray((menu as { addOns?: unknown[] }).addOns)
      ? ((menu as { addOns?: Array<{ name: string; price: number; isAvailable?: boolean }> }).addOns ?? [])
      : [];
    const addonsSnapshot =
      item.addOns?.map((addon) => {
        const normalizedName = addon.name.trim().toLowerCase();
        const matchedAddon = menuAddons.find(
          (candidate) => candidate.name.trim().toLowerCase() === normalizedName,
        );

        if (!matchedAddon || matchedAddon.isAvailable === false) {
          throw new AppError(
            `Add-on "${addon.name}" is not available for ${menu.name}`,
            400,
          );
        }

        return {
          code: matchedAddon.name.toLowerCase().replace(/\s+/g, "-"),
          nameSnapshot: matchedAddon.name,
          priceDeltaSnapshot: toMinor(matchedAddon.price),
        };
      }) ?? [];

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

const buildTotalsSnapshot = (input: {
  restaurantTaxRateBps?: number;
  subtotal: number;
  addonsTotal: number;
  orderType: OrderType;
}) => {
  const taxRateBps = input.restaurantTaxRateBps ?? 500;
  const dineInCharge = input.orderType === OrderType.DINE_IN ? ENV.ORDER_DINE_IN_CHARGE_MINOR : 0;
  const taxBase = input.subtotal + input.addonsTotal;
  const tax = Math.round((taxBase * taxRateBps) / 10000);
  const grandTotal = taxBase + tax + dineInCharge;

  return {
    subtotal: input.subtotal,
    addonsTotal: input.addonsTotal,
    tax,
    discount: 0,
    dineInCharge,
    grandTotal,
  };
};

const applyPlacedState = (input: {
  order: any;
  acceptanceWindowSec: number;
  actor: "system" | "staff";
  actorId?: Types.ObjectId;
  reason: string;
}) => {
  input.order.OrderStatus = OrderStatus.PLACED;
  input.order.acceptanceDeadlineAt = new Date(Date.now() + input.acceptanceWindowSec * 1000);
  input.order.acceptanceExpiredAt = undefined;
  input.order.statusHistory.push({
    state: OrderStatus.PLACED,
    actor: input.actor,
    actorId: input.actorId,
    timestamp: new Date(),
    reason: input.reason,
  });
};

const normalizeId = (value: unknown) =>
  value && typeof (value as { toString?: () => string }).toString === "function"
    ? (value as { toString: () => string }).toString()
    : value;

const buildPaymentSummary = (plain: any) => {
  const mode = plain.paymentSnapshot?.mode;
  const remainingDue = plain.paymentSnapshot?.remainingDue ?? 0;
  const readySettlementRequired =
    plain.OrderStatus === OrderStatus.READY && remainingDue > 0;
  const canInitiateOnlineUpfrontPayment =
    plain.OrderStatus === OrderStatus.AWAITING_ADVANCE_PAYMENT &&
    [
      PaymentCollectionMode.ONLINE_ADVANCE,
      PaymentCollectionMode.ONLINE_FULL,
    ].includes(mode) &&
    remainingDue > 0;

  return plain.paymentSnapshot
    ? {
        mode,
        advanceRequired: plain.paymentSnapshot.advanceRequired,
        advanceReceived: plain.paymentSnapshot.advanceReceived,
        remainingDue,
        settlementStatus: plain.paymentSnapshot.settlementStatus,
        readySettlementRequired,
        canInitiateAdvancePayment: canInitiateOnlineUpfrontPayment,
        canInitiateFinalOnlinePayment: readySettlementRequired,
        canConfirmCash:
          (plain.OrderStatus === OrderStatus.AWAITING_CASH_CONFIRMATION &&
            mode === PaymentCollectionMode.CASH_CONFIRMED_BY_STAFF) ||
          readySettlementRequired,
      }
    : null;
};

const createCapturedCashAttempt = async (input: {
  session: mongoose.ClientSession;
  order: {
    _id: Types.ObjectId;
    branchId: Types.ObjectId;
    userId: Types.ObjectId;
  };
  amount: number;
  purpose: PaymentPurpose;
  actorId?: Types.ObjectId;
}) => {
  const records = await PaymentAttemptModel.create(
    [
      {
        orderId: input.order._id,
        branchId: input.order.branchId,
        customerId: input.order.userId,
        provider: PaymentProvider.CASH,
        purpose: input.purpose,
        idempotencyKey: `cash_${input.order._id.toString()}_${input.purpose}_${randomUUID()}`,
        providerRefId: `cash_${randomUUID()}`,
        providerOrderId: `cash_${randomUUID()}`,
        amount: input.amount,
        currency: "INR",
        status: PaymentAttemptStatus.CAPTURED,
        verifiedAt: new Date(),
        capturedAt: new Date(),
        providerPayload: {
          confirmedBy: input.actorId?.toString() ?? null,
        },
      },
    ],
    { session: input.session },
  );

  return records[0];
};

export const serializeOrder = (order: any) => {
  const plain =
    typeof order?.toObject === "function"
      ? order.toObject({ versionKey: false })
      : { ...order };

  return {
    ...plain,
    id: normalizeId(plain._id),
    restaurantId: normalizeId(plain.restaurantId),
    branchId: normalizeId(plain.branchId),
    tableId: normalizeId(plain.tableId),
    userId: normalizeId(plain.userId),
    paymentId: normalizeId(plain.paymentId),
    acceptanceRemainingMs: plain.acceptanceDeadlineAt
      ? Math.max(new Date(plain.acceptanceDeadlineAt).getTime() - Date.now(), 0)
      : null,
    canCustomerCancel: canCustomerCancelOrder(plain),
    canStaffCancel: canStaffCancelOrder(plain),
    canAccept: [OrderStatus.PLACED, OrderStatus.ACCEPTANCE_EXPIRED].includes(plain.OrderStatus),
    paymentSummary: buildPaymentSummary(plain),
    refundSummary: {
      status: plain.refundStatus ?? RefundStatus.NOT_REQUIRED,
    },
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

  if (!creatablePaymentCollectionModes.includes(payload.paymentMode)) {
    throw new AppError("This payment mode is no longer available", 400);
  }

  const restaurantId = toObjectId(payload.restaurantId, "restaurantId");
  const branchId = toObjectId(payload.branchId, "branchId");
  const tableId =
    payload.tableId && payload.orderType === OrderType.DINE_IN
      ? toObjectId(payload.tableId, "tableId")
      : undefined;

  if (actor.role === UserRole.STAFF) {
    const sameRestaurant =
      !actor.restroId || actor.restroId.toString() === restaurantId.toString();
    const sameBranch = (actor.branchIds ?? []).some(
      (id) => id.toString() === branchId.toString(),
    );
    if (!sameRestaurant || !sameBranch) {
      throw new AppError("Staff can only create orders for their assigned branch", 403);
    }
  }

  await assertRestaurantPlatformOperationalService(restaurantId);
  await assertRestaurantOperationalSubscriptionAccessService(restaurantId);

  const [restaurant, branch, table] = await Promise.all([
    RestaurantModel.findById(restaurantId).lean(),
    BranchModel.findById(branchId).lean(),
    tableId ? TableModel.findById(tableId).lean() : Promise.resolve(null),
  ]);

  if (!restaurant || !restaurant.isActive) {
    throw new AppError("Restaurant not found", 404);
  }

  if (!branch || branch.restaurantId.toString() !== restaurantId.toString()) {
    throw new AppError("Branch not found", 404);
  }

  if (branch.status !== BranchStatus.OPEN) {
    throw new AppError("Branch is currently closed or unavailable", 400);
  }

  if (
    payload.paymentMode === PaymentCollectionMode.CASH_CONFIRMED_BY_STAFF &&
    branch.paymentConfig?.acceptCash === false
  ) {
    throw new AppError("Cash payment is not accepted at this branch", 400);
  }

  if (payload.orderType === OrderType.DINE_IN) {
    if (!tableId) {
      throw new AppError("tableId is required for dine-in orders", 400);
    }

    if (
      !table ||
      table.branchId.toString() !== branchId.toString() ||
      table.status !== TableStatus.ACTIVE
    ) {
      throw new AppError("Table not available", 400);
    }

    if (table.occupancyStatus !== TableOccupancyStatus.FREE) {
      throw new AppError("Table is currently occupied", 409);
    }
  }

  const { itemsSnapshot, subtotal, addonsTotal } = await buildItemsSnapshot(
    restaurantId.toString(),
    branchId.toString(),
    payload.items,
  );

  const totalsSnapshot = buildTotalsSnapshot({
    restaurantTaxRateBps: restaurant.settings?.taxRateBps,
    subtotal,
    addonsTotal,
    orderType: payload.orderType,
  });

  const advancePercentBps = branch.paymentConfig?.advancePercentBps ?? 5000;
  const advanceRequired =
    payload.paymentMode === PaymentCollectionMode.ONLINE_ADVANCE
      ? Math.ceil((totalsSnapshot.grandTotal * advancePercentBps) / 10000)
      : payload.paymentMode === PaymentCollectionMode.ONLINE_FULL
        ? totalsSnapshot.grandTotal
      : payload.paymentMode === PaymentCollectionMode.CASH_CONFIRMED_BY_STAFF
        ? totalsSnapshot.grandTotal
        : 0;

  const status =
    payload.paymentMode === PaymentCollectionMode.ONLINE_ADVANCE ||
    payload.paymentMode === PaymentCollectionMode.ONLINE_FULL
      ? OrderStatus.AWAITING_ADVANCE_PAYMENT
      : payload.paymentMode === PaymentCollectionMode.CASH_CONFIRMED_BY_STAFF
        ? OrderStatus.AWAITING_CASH_CONFIRMATION
        : OrderStatus.PLACED;

  const paymentStatus =
    PaymentStatus.PENDING;

  const session = await mongoose.startSession();
  let order: any = null;

  try {
    await session.withTransaction(async () => {
      const orderPayload: Record<string, unknown> = {
        restaurantId,
        branchId,
        ...(tableId ? { tableId } : {}),
        userId: actor._id,
        orderType: payload.orderType as OrderType,
        orderSource:
          actor.role === UserRole.STAFF ? OrderSource.STAFF_CREATED : OrderSource.QR_DINE_IN,
        OrderStatus: status,
        itemsSnapshot,
        totalsSnapshot,
        paymentStatus,
        paymentSnapshot: {
          mode: payload.paymentMode,
          advanceRequired,
          advanceReceived: 0,
          remainingDue: totalsSnapshot.grandTotal,
          settlementStatus: paymentStatus,
          readyForSettlement: false,
        },
        notes: payload.notes?.trim(),
        refundStatus: RefundStatus.NOT_REQUIRED,
        statusHistory: [
          {
            state: status,
            actor: actor.role === UserRole.STAFF ? "staff" : "customer",
            actorId: actor._id,
            timestamp: new Date(),
          },
        ],
      };

      if (status === OrderStatus.PLACED) {
        orderPayload.acceptanceDeadlineAt = new Date(
          Date.now() + getAcceptanceWindowSeconds(restaurant) * 1000,
        );
      }

      const createdOrders = await OrderModel.create([orderPayload], { session });
      const createdOrder = createdOrders[0];
      if (!createdOrder) {
        throw new AppError("Order could not be created", 500);
      }
      order = createdOrder;

      if (tableId) {
        await occupyTableForOrderService({
          tableId: tableId.toString(),
          orderId: createdOrder._id.toString(),
          session,
        });
      }
    });
  } finally {
    await session.endSession();
  }

  return serializeOrder(order);
};

export const getOrderByIdService = async (
  actor: Express.AuthUser | undefined,
  orderId: string,
) => {
  const order = await OrderModel.findById(toObjectId(orderId, "orderId")).lean();
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  assertCustomerOrderAccess(actor, order);
  return serializeOrder(order);
};

export const listMyOrdersService = async (actor: Express.AuthUser | undefined) => {
  if (!actor?._id) {
    throw new AppError("Unauthorized", 401);
  }

  const orders = await OrderModel.find({ userId: actor._id })
    .sort({ createdAt: -1 })
    .lean();

  return orders.map(serializeOrder);
};

const parseOrderStatusFilter = (status?: string): OrderStatus | undefined => {
  const trimmed = status?.trim();
  if (!trimmed) {
    return undefined;
  }

  const matched = Object.values(OrderStatus).find((value) => value === trimmed);
  if (!matched) {
    throw new AppError("Invalid order status", 400);
  }

  return matched;
};

export const listRestaurantOrdersService = async (
  actor: Express.AuthUser | undefined,
  restaurantId: string,
  status?: string,
) => {
  const restaurantObjectId = toObjectId(restaurantId, "restaurantId");
  assertRestaurantOrderScope(actor, restaurantObjectId.toString());
  const orderStatusFilter = parseOrderStatusFilter(status);

  const orders = await OrderModel.find({
    restaurantId: restaurantObjectId,
    ...(orderStatusFilter ? { OrderStatus: orderStatusFilter } : {}),
  })
    .sort({ createdAt: -1 })
    .lean();

  return orders.map(serializeOrder);
};

export const listBranchOrdersService = async (
  actor: Express.AuthUser | undefined,
  branchId: string,
  status?: string,
) => {
  const branchObjectId = toObjectId(branchId, "branchId");
  const branch = await BranchModel.findById(branchObjectId).select("restaurantId").lean();

  if (!branch) {
    throw new AppError("Branch not found", 404);
  }

  assertBranchOrderScope(actor, {
    _id: branchObjectId,
    restaurantId: branch.restaurantId,
  });

  const orderStatusFilter = parseOrderStatusFilter(status);

  const orders = await OrderModel.find({
    branchId: branchObjectId,
    ...(orderStatusFilter ? { OrderStatus: orderStatusFilter } : {}),
  })
    .sort({ createdAt: -1 })
    .lean();

  return orders.map(serializeOrder);
};

export const modifyOrderService = async (
  actor: Express.AuthUser | undefined,
  orderId: string,
  body: ModifyOrderBody,
) => {
  const order = await OrderModel.findById(toObjectId(orderId, "orderId"));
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
  const totalsSnapshot = buildTotalsSnapshot({
    restaurantTaxRateBps: restaurant?.settings?.taxRateBps,
    subtotal,
    addonsTotal,
    orderType: order.orderType as OrderType,
  });

  order.itemsSnapshot = itemsSnapshot;
  order.totalsSnapshot = totalsSnapshot;
  if (order.paymentSnapshot) {
    order.paymentSnapshot.remainingDue = Math.max(
      totalsSnapshot.grandTotal - order.paymentSnapshot.advanceReceived,
      0,
    );
    if (order.paymentSnapshot.mode === PaymentCollectionMode.ONLINE_ADVANCE) {
      const branch = await BranchModel.findById(order.branchId).lean();
      const advancePercentBps = branch?.paymentConfig?.advancePercentBps ?? 5000;
      order.paymentSnapshot.advanceRequired = Math.ceil(
        (totalsSnapshot.grandTotal * advancePercentBps) / 10000,
      );
    } else if (order.paymentSnapshot.mode === PaymentCollectionMode.SETTLE_ON_READY) {
      order.paymentSnapshot.advanceRequired = 0;
    } else {
      order.paymentSnapshot.advanceRequired = totalsSnapshot.grandTotal;
    }
  }
  if (body.notes !== undefined) {
    order.notes = body.notes.trim();
  }
  order.stateVersion = (order.stateVersion ?? 1) + 1;
  await order.save();
  return serializeOrder(order);
};

export const cancelOrderService = async (
  actor: Express.AuthUser | undefined,
  orderId: string,
  reason?: string,
) => {
  const order = await OrderModel.findById(toObjectId(orderId, "orderId"));
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  assertCustomerOrderAccess(actor, order);

  const actorHistoryRole = actorToHistoryRole(actor);
  const isCustomerActor = actor?.role === UserRole.CUSTOMER;
  const cancellable = isCustomerActor ? canCustomerCancelOrder(order) : canStaffCancelOrder(order);

  if (!cancellable) {
    throw new AppError("Order cannot be cancelled", 403);
  }

  if (hasAcceptanceWindowElapsed(order) && !order.acceptanceExpiredAt) {
    order.acceptanceExpiredAt = new Date();
  }

  const previousOrderStatus = order.OrderStatus as OrderStatus;
  order.OrderStatus = OrderStatus.CANCELLED;
  order.cancelledAt = new Date();
  order.cancellationReason = reason?.trim();
  order.stateVersion = (order.stateVersion ?? 1) + 1;
  order.statusHistory.push({
    state: OrderStatus.CANCELLED,
    actor: actorHistoryRole,
    actorId: actor?._id,
    timestamp: new Date(),
    reason,
  });
  const paymentSnapshot = order.paymentSnapshot;

  if (paymentSnapshot && paymentSnapshot.advanceReceived > 0) {
    order.paymentStatus = PaymentStatus.REFUND_PENDING;
    paymentSnapshot.settlementStatus = PaymentStatus.REFUND_PENDING;
    paymentSnapshot.readyForSettlement = false;
    order.refundStatus = RefundStatus.PENDING;
  } else {
    if (paymentSnapshot) {
      paymentSnapshot.readyForSettlement = false;
    }
    order.refundStatus = RefundStatus.NOT_REQUIRED;
  }

  await order.save();

  if (order.tableId) {
    await releaseTableForCancelledOrderService(order._id.toString()).catch((err) =>
      console.error(`Failed to release table for cancelled order ${orderId}:`, err),
    );
  }

  if ((paymentSnapshot?.advanceReceived ?? 0) > 0) {
    await queueRefundsForCancelledOrderService({
      orderId: order._id.toString(),
      actorType: actorHistoryRole,
      actorId: actor?._id,
      reason,
      orderStatusAtCancellation: previousOrderStatus,
    });
  }

  return serializeOrder(order);
};

export const confirmCashOrderService = async (
  actor: Express.AuthUser | undefined,
  orderId: string,
) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }
  if (!isStaffLikeRole(actor.role)) {
    throw new AppError("Forbidden", 403);
  }

  const orderObjectId = toObjectId(orderId, "orderId");
  const session = await mongoose.startSession();
  let updatedOrder: any = null;

  try {
    await session.withTransaction(async () => {
      const order = await OrderModel.findById(orderObjectId).session(session);
      if (!order) {
        throw new AppError("Order not found", 404);
      }
      assertStaffOrderScope(actor, order);

      if (!order.paymentSnapshot) {
        throw new AppError("Payment snapshot missing on order", 500);
      }

      const restaurant = await RestaurantModel.findById(order.restaurantId)
        .select("settings.orderAcceptanceWindowSec")
        .lean()
        .session(session);

      if (order.OrderStatus === OrderStatus.AWAITING_CASH_CONFIRMATION) {
        await createCapturedCashAttempt({
          session,
          order,
          amount: order.totalsSnapshot.grandTotal,
          purpose: PaymentPurpose.ADVANCE,
          actorId: actor._id,
        });

        applyPlacedState({
          order,
          acceptanceWindowSec: getAcceptanceWindowSeconds(restaurant),
          actor: "staff",
          actorId: actor._id,
          reason: "Cash confirmed by staff",
        });

        order.paymentStatus = PaymentStatus.FULLY_SETTLED;
        order.paymentSnapshot.advanceReceived = order.totalsSnapshot.grandTotal;
        order.paymentSnapshot.advanceRequired = order.totalsSnapshot.grandTotal;
        order.paymentSnapshot.remainingDue = 0;
        order.paymentSnapshot.settlementStatus = PaymentStatus.FULLY_SETTLED;
        order.paymentSnapshot.cashConfirmedBy = actor._id;
        order.paymentSnapshot.cashConfirmedAt = new Date();
        order.paymentSnapshot.readyForSettlement = false;
      } else if (
        order.OrderStatus === OrderStatus.READY &&
        order.paymentSnapshot.remainingDue > 0
      ) {
        const remainingDue = order.paymentSnapshot.remainingDue;
        await createCapturedCashAttempt({
          session,
          order,
          amount: remainingDue,
          purpose: PaymentPurpose.FINAL_SETTLEMENT,
          actorId: actor._id,
        });

        order.paymentSnapshot.advanceReceived += remainingDue;
        order.paymentSnapshot.remainingDue = 0;
        order.paymentSnapshot.settlementStatus = PaymentStatus.FULLY_SETTLED;
        order.paymentSnapshot.cashConfirmedBy = actor._id;
        order.paymentSnapshot.cashConfirmedAt = new Date();
        order.paymentSnapshot.readyForSettlement = false;
        order.paymentStatus = PaymentStatus.FULLY_SETTLED;
      } else {
        throw new AppError("Order is not awaiting a cash confirmation step", 400);
      }

      order.stateVersion = (order.stateVersion ?? 1) + 1;
      await order.save({ session });
      updatedOrder = order;
    });
  } finally {
    await session.endSession();
  }

  return serializeOrder(updatedOrder);
};

export const advanceOrderStatusService = async (
  actor: Express.AuthUser | undefined,
  orderId: string,
  nextState: OrderStatus,
  reason?: string,
) => {
  const order = await OrderModel.findById(toObjectId(orderId, "orderId"));
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  assertStaffOrderScope(actor, order);

  const currentState = order.OrderStatus as OrderStatus;
  if (!allowedTransitions[currentState]?.includes(nextState)) {
    throw new AppError(`Invalid transition from ${currentState} to ${nextState}`, 400);
  }

  if (nextState === OrderStatus.CANCELLED) {
    return cancelOrderService(actor, orderId, reason);
  }

  if (nextState === OrderStatus.COMPLETED && order.paymentStatus !== PaymentStatus.FULLY_SETTLED) {
    throw new AppError("Order cannot be completed until it is fully paid", 400);
  }

  order.OrderStatus = nextState;
  order.stateVersion = (order.stateVersion ?? 1) + 1;
  order.statusHistory.push({
    state: nextState,
    actor: actorToHistoryRole(actor),
    actorId: actor?._id,
    timestamp: new Date(),
    reason,
  });

  if (order.paymentSnapshot) {
    order.paymentSnapshot.readyForSettlement =
      nextState === OrderStatus.READY && order.paymentSnapshot.remainingDue > 0;
  }

  if (nextState === OrderStatus.COMPLETED) {
    order.completedAt = new Date();
  }

  await order.save();
  if (nextState === OrderStatus.COMPLETED) {
    // Release transfer holds so Razorpay settles funds to the restaurant
    await releaseTransferHoldForOrderService(order._id.toString()).catch((err) =>
      console.error(`Failed to release transfer hold for order ${orderId}:`, err),
    );

    if (order.tableId) {
      await releaseTableForCompletedOrderService(order._id.toString()).catch((err) =>
        console.error(`Failed to release table for completed order ${orderId}:`, err),
      );
    }
  }
  return serializeOrder(order);
};

export const expireOrderAcceptanceWindowsService = async () => {
  const now = new Date();
  const overdueOrders = await OrderModel.find({
    OrderStatus: OrderStatus.PLACED,
    acceptanceDeadlineAt: { $lte: now },
  }).lean();

  let expiredCount = 0;

  for (const order of overdueOrders) {
    const expiredAt = new Date();
    const updated = await OrderModel.findOneAndUpdate(
      {
        _id: order._id,
        OrderStatus: OrderStatus.PLACED,
        stateVersion: order.stateVersion ?? 1,
      },
      {
        $set: {
          OrderStatus: OrderStatus.ACCEPTANCE_EXPIRED,
          acceptanceExpiredAt: expiredAt,
        },
        $inc: { stateVersion: 1 },
        $push: {
          statusHistory: {
            state: OrderStatus.ACCEPTANCE_EXPIRED,
            actor: "system",
            timestamp: expiredAt,
            reason: "Restaurant did not accept the order within the acceptance window",
          },
        },
      },
      { new: true },
    );

    if (updated) {
      expiredCount += 1;
    }
  }

  return expiredCount;
};
