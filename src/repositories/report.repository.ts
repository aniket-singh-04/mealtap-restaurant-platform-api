import { Types } from "mongoose";
import { ReportArtifactModel } from "../model/reportArtifact.model";
import { ReportArtifactStatus, ReportPeriodType } from "../types/platformTypes";

export const upsertReportArtifact = async (input: {
  restaurantId: Types.ObjectId | string;
  branchId?: Types.ObjectId | string;
  periodType: ReportPeriodType;
  periodStart: Date;
  periodEnd: Date;
  expiresAt?: Date | null;
}) =>
  ReportArtifactModel.findOneAndUpdate(
    {
      restaurantId: input.restaurantId,
      branchId: input.branchId ?? null,
      periodType: input.periodType,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
    },
    {
      $setOnInsert: {
        ...input,
        branchId: input.branchId ?? null,
        status: ReportArtifactStatus.PENDING,
      },
    },
    {
      new: true,
      upsert: true,
    },
  );

export const findReportArtifactById = async (reportId: string) => ReportArtifactModel.findById(reportId);

export const listReportArtifacts = async (filter: Record<string, unknown>) =>
  ReportArtifactModel.find(filter).sort({ periodStart: -1, createdAt: -1 }).lean();

export const markReportArtifactGenerating = async (reportId: string) =>
  ReportArtifactModel.findByIdAndUpdate(
    reportId,
    {
      $set: {
        status: ReportArtifactStatus.GENERATING,
        generationError: null,
      },
    },
    { new: true },
  );

export const markReportArtifactReady = async (
  reportId: string,
  payload: {
    s3Key: string;
    checksum: string;
    metrics: Record<string, unknown>;
    expiresAt?: Date | null;
  },
) =>
  ReportArtifactModel.findByIdAndUpdate(
    reportId,
    {
      $set: {
        status: ReportArtifactStatus.READY,
        generatedAt: new Date(),
        s3Key: payload.s3Key,
        checksum: payload.checksum,
        metrics: payload.metrics,
        expiresAt: payload.expiresAt ?? null,
        generationError: null,
      },
    },
    { new: true },
  );

export const markReportArtifactFailed = async (reportId: string, message: string) =>
  ReportArtifactModel.findByIdAndUpdate(
    reportId,
    {
      $set: {
        status: ReportArtifactStatus.FAILED,
        generationError: message,
      },
    },
    { new: true },
  );

export const requeueReportArtifact = async (reportId: string) =>
  ReportArtifactModel.findByIdAndUpdate(
    reportId,
    {
      $set: {
        status: ReportArtifactStatus.PENDING,
        generationError: null,
      },
    },
    { new: true },
  );

export const markReportArtifactExpired = async (reportId: string) =>
  ReportArtifactModel.findByIdAndUpdate(
    reportId,
    {
      $set: {
        status: ReportArtifactStatus.EXPIRED,
        s3Key: null,
        checksum: null,
      },
    },
    { new: true },
  );

export const findExpiredReportArtifacts = async (referenceDate = new Date()) =>
  ReportArtifactModel.find({
    status: ReportArtifactStatus.READY,
    expiresAt: { $lte: referenceDate },
  });

export const findMonthlyArtifactsForYear = async (restaurantId: string, year: number) =>
  ReportArtifactModel.find({
    restaurantId: new Types.ObjectId(restaurantId),
    periodType: ReportPeriodType.MONTHLY,
    status: { $ne: ReportArtifactStatus.EXPIRED },
    periodStart: {
      $gte: new Date(Date.UTC(year, 0, 1)),
      $lt: new Date(Date.UTC(year + 1, 0, 1)),
    },
  });
