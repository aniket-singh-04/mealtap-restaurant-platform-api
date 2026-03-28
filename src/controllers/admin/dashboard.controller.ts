import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import { getAdminDashboardService } from "../../services/admin/dashboard.service";

export const getAdminDashboard = asyncHandler(async (_req: Request, res: Response) => {
  const data = await getAdminDashboardService();

  res.status(200).json({
    success: true,
    data,
  });
});
