import { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import {
  advanceOrderStatusService,
  cancelOrderService,
  confirmCashOrderService,
  createOrderService,
  getOrderByIdService,
  listBranchOrdersService,
  listMyOrdersService,
  listRestaurantOrdersService,
  modifyOrderService,
} from "../services/order-core.service";
import { OrderStatus } from "../types/orderTypes";

export const createOrder = asyncHandler(async (req: Request, res: Response) => {
  const order = await createOrderService(req.user, req.body);

  res.status(201).json({
    success: true,
    message: "Order created successfully",
    data: order,
  });
});

export const modifyOrder = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    const order = await modifyOrderService(req.user, req.params.orderId, req.body);

    res.status(200).json({
      success: true,
      message: "Order modified successfully",
      data: order,
    });
  }
);

export const cancelOrder = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    await cancelOrderService(req.user, req.params.orderId, req.body?.reason);

    res.status(200).json({
      success: true,
      message: "Order cancelled",
    });
  }
);

export const advanceOrderStatus = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    await advanceOrderStatusService(
      req.user,
      req.params.orderId,
      req.body.nextState as OrderStatus,
      req.body.reason,
    );

    res.status(200).json({
      success: true,
      message: "Order state updated",
    });
  }
);

export const getOrderById = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    const order = await getOrderByIdService(req.user, req.params.orderId);

    res.status(200).json({
      success: true,
      data: order,
    });
  },
);

export const getBranchOrders = asyncHandler(
  async (req: Request<{ branchId: string }>, res: Response) => {
    const orders = await listBranchOrdersService(req.user, req.params.branchId, req.query.status as string | undefined);

    res.status(200).json({
      success: true,
      count: orders.length,
      data: orders,
    });
  },
);

export const getMyOrders = asyncHandler(
  async (req: Request, res: Response) => {
    const orders = await listMyOrdersService(req.user);

    res.status(200).json({
      success: true,
      count: orders.length,
      data: orders,
    });
  },
);

export const getRestaurantOrders = asyncHandler(
  async (req: Request<{ restaurantId: string }>, res: Response) => {
    const orders = await listRestaurantOrdersService(
      req.user,
      req.params.restaurantId,
      req.query.status as string | undefined,
    );

    res.status(200).json({
      success: true,
      count: orders.length,
      data: orders,
    });
  },
);

export const confirmCash = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    const order = await confirmCashOrderService(req.user, req.params.orderId);

    res.status(200).json({
      success: true,
      message: "Cash confirmed",
      data: order,
    });
  },
);
