import type { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import {
  getOwnerReportByIdService,
  getReportDownloadService,
  listOwnerReportsService,
  queueReportGenerationService,
} from "../services/report.service";
import { AppError } from "../utils/AppError";
import { ReportPeriodType } from "../types/platformTypes";

const getActorRestaurantId = (req: Request) => {
  const restaurantId = req.user?.restroId?.toString();
  if (!restaurantId) {
    throw new AppError("Restaurant owner context is required", 403);
  }

  return restaurantId;
};

export const listOwnerReports = asyncHandler(async (req: Request, res: Response) => {
  const restaurantId = getActorRestaurantId(req);
  const data = await listOwnerReportsService(
    req.user,
    restaurantId,
    req.query.periodType as ReportPeriodType | undefined,
  );

  res.status(200).json({
    success: true,
    count: data.length,
    data,
  });
});

export const generateOwnerReport = asyncHandler(async (req: Request, res: Response) => {
  const restaurantId = getActorRestaurantId(req);
  const artifact = await queueReportGenerationService({
    restaurantId,
    periodType: req.body.periodType as ReportPeriodType,
    requestedBy: req.user?._id?.toString(),
    forceRegenerate: true,
  });

  res.status(202).json({
    success: true,
    message: "Report generation queued",
    data: {
      id: artifact._id.toString(),
      restaurantId: artifact.restaurantId.toString(),
      periodType: artifact.periodType,
      periodStart: artifact.periodStart,
      periodEnd: artifact.periodEnd,
      status: artifact.status,
      expiresAt: artifact.expiresAt ?? null,
    },
  });
});

export const getOwnerReportById = asyncHandler(
  async (req: Request<{ reportId: string }>, res: Response) => {
    const data = await getOwnerReportByIdService(req.user, req.params.reportId);

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const downloadOwnerReport = asyncHandler(
  async (req: Request<{ reportId: string }>, res: Response) => {
    const data = await getReportDownloadService(req.user, req.params.reportId);

    res.status(200).json({
      success: true,
      data,
    });
  },
);
