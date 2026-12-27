import { Schema, model } from "mongoose";
import { ReportArtifactStatus, ReportPeriodType } from "../types/platformTypes";

const ReportArtifactSchema = new Schema(
  {
    restaurantId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Restaurant",
      index: true,
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: "Branch",
      index: true,
    },
    periodType: {
      type: String,
      enum: Object.values(ReportPeriodType),
      required: true,
      index: true,
    },
    periodStart: {
      type: Date,
      required: true,
    },
    periodEnd: {
      type: Date,
      required: true,
    },
    status: {
      type: String,
      enum: Object.values(ReportArtifactStatus),
      default: ReportArtifactStatus.PENDING,
      index: true,
    },
    s3Key: {
      type: String,
      trim: true,
    },
    checksum: {
      type: String,
      trim: true,
    },
    expiresAt: {
      type: Date,
      index: true,
    },
    metrics: {
      type: Schema.Types.Mixed,
      default: {},
    },
    generationError: {
      type: String,
      trim: true,
    },
    generatedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

ReportArtifactSchema.index(
  { restaurantId: 1, branchId: 1, periodType: 1, periodStart: 1, periodEnd: 1 },
  { unique: true },
);
ReportArtifactSchema.index({ status: 1, expiresAt: 1 });

export const ReportArtifactModel = model("ReportArtifact", ReportArtifactSchema);
