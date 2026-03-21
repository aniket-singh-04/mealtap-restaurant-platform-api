import { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import {
  createOrderService, modifyOrderService, cancelOrderService, deleteOrderService, advanceOrderStatusService, completePaymentService,
} from "../services/order.service";

export const createOrder = asyncHandler(async (req: Request, res: Response) => {
  const order = await createOrderService(req.body);

  res.status(201).json({
    success: true,
    message: "Order created successfully",
    data: order,
  });
});

export const modifyOrder = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    const order = await modifyOrderService(req.params.orderId, req.body);

    res.status(200).json({
      success: true,
      message: "Order modified successfully",
      data: order,
    });
  }
);

export const cancelOrder = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    await cancelOrderService(req.params.orderId);

    res.status(200).json({
      success: true,
      message: "Order cancelled",
    });
  }
);

export const deleteOrder = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    await deleteOrderService(req.params.orderId);

    res.status(200).json({
      success: true,
      message: "Order deleted",
    });
  }
);

export const advanceOrderStatus = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    await advanceOrderStatusService(req.params.orderId, req.body.nextState);

    res.status(200).json({
      success: true,
      message: "Order state updated",
    });
  }
);

export const completePayment = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    await completePaymentService(req.params.orderId);

    res.status(200).json({
      success: true,
      message: "Payment completed",
    });
  }
);
