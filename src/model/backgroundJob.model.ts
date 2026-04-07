import { Schema, model } from "mongoose";
import { BackgroundJobStatus, BackgroundJobType } from "../types/platformTypes";

const BackgroundJobSchema = new Schema(
  {
    type: {
      type: String,
      enum: Object.values(BackgroundJobType),
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: Object.values(BackgroundJobStatus),
      default: BackgroundJobStatus.PENDING,
      index: true,
    },
    dedupeKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    runAt: {
      type: Date,
      required: true,
      index: true,
    },
    payload: {
      type: Schema.Types.Mixed,
      default: {},
    },
    lockedAt: {
      type: Date,
      index: true,
    },
    lockExpiresAt: {
      type: Date,
      index: true,
    },
    lockToken: {
      type: String,
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    lastError: {
      type: String,
    },
    completedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

BackgroundJobSchema.index({ status: 1, runAt: 1, lockExpiresAt: 1 });

export const BackgroundJobModel = model("BackgroundJob", BackgroundJobSchema);
