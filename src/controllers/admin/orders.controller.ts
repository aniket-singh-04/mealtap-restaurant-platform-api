import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import {
  exceptionCancelAdminOrderService,
  getAdminOrderByIdService,
  listAdminOrdersService,
} from "../../services/admin/orders.service";

export const listAdminOrders = asyncHandler(async (req: Request, res: Response) => {
  const data = await listAdminOrdersService(req.query as Record<string, string>);

  res.status(200).json({
    success: true,
    data,
  });
});

export const getAdminOrderById = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    const data = await getAdminOrderByIdService(req.params.orderId);

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const exceptionCancelAdminOrder = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    const data = await exceptionCancelAdminOrderService(req, req.params.orderId, req.body);

    res.status(200).json({
      success: true,
      message: "Order cancelled under exception flow",
      data,
    });
  },
);
