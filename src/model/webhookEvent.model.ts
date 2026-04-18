import { Schema, model } from "mongoose";

const WebhookEventSchema = new Schema(
  {
    provider: {
      type: String,
      required: true,
      index: true,
    },
    eventId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    event: {
      type: String,
      required: true,
      index: true,
    },
    entityId: {
      type: String,
      index: true,
    },
    payloadHash: {
      type: String,
      index: true,
    },
    status: {
      type: String,
      enum: ["PROCESSING", "PROCESSED", "FAILED"],
      default: "PROCESSED",
      index: true,
    },
    processingStartedAt: {
      type: Date,
    },
    processedAt: {
      type: Date,
    },
    failedAt: {
      type: Date,
    },
    lastError: {
      type: String,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

export const WebhookEventModel = model("WebhookEvent", WebhookEventSchema);
