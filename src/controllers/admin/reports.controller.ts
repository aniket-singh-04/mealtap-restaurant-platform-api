import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import {
  getPlatformReportByIdService,
  getPlatformReportDownloadService,
  listPlatformReportsService,
  queueReportGenerationService,
} from "../../services/report.service";
import { ReportPeriodType } from "../../types/platformTypes";

export const listAdminReports = asyncHandler(async (req: Request, res: Response) => {
  const data = await listPlatformReportsService({
    restaurantId:
      typeof req.query.restaurantId === "string" ? req.query.restaurantId : undefined,
    periodType:
      typeof req.query.periodType === "string"
        ? (req.query.periodType as ReportPeriodType)
        : undefined,
  });

  res.status(200).json({
    success: true,
    count: data.length,
    data,
  });
});

export const generateAdminReport = asyncHandler(async (req: Request, res: Response) => {
  const artifact = await queueReportGenerationService({
    restaurantId: req.body.restaurantId,
    periodType: req.body.periodType as ReportPeriodType,
    requestedBy: req.admin?._id?.toString(),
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

export const getAdminReportById = asyncHandler(
  async (req: Request<{ reportId: string }>, res: Response) => {
    const data = await getPlatformReportByIdService(req.params.reportId);

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const downloadAdminReport = asyncHandler(
  async (req: Request<{ reportId: string }>, res: Response) => {
    const data = await getPlatformReportDownloadService(req.params.reportId);

    res.status(200).json({
      success: true,
      data,
    });
  },
);
