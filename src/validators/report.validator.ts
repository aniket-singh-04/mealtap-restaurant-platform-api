import { z } from "zod";
import { ReportPeriodType } from "../types/platformTypes";

const reportPeriodTypeSchema = z.enum(
  Object.values(ReportPeriodType) as [ReportPeriodType, ...ReportPeriodType[]],
);

export const ownerReportListSchema = z.object({
  query: z.object({
    periodType: reportPeriodTypeSchema.optional(),
  }),
});

export const ownerReportGenerateSchema = z.object({
  body: z.object({
    periodType: reportPeriodTypeSchema,
  }),
});

export const reportIdParamSchema = z.object({
  params: z.object({
    reportId: z.string().trim().min(1, "reportId is required"),
  }),
});
