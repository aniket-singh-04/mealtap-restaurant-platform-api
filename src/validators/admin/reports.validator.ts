import { z } from "zod";
import { ReportPeriodType } from "../../types/platformTypes";

const reportPeriodTypeSchema = z.enum(
  Object.values(ReportPeriodType) as [ReportPeriodType, ...ReportPeriodType[]],
);

export const listAdminReportsSchema = z.object({
  query: z.object({
    restaurantId: z.string().trim().optional(),
    periodType: reportPeriodTypeSchema.optional(),
  }),
});

export const generateAdminReportSchema = z.object({
  body: z.object({
    restaurantId: z.string().trim().min(1, "restaurantId is required"),
    periodType: reportPeriodTypeSchema,
  }),
});

export const adminReportIdSchema = z.object({
  params: z.object({
    reportId: z.string().trim().min(1, "reportId is required"),
  }),
});
