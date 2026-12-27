import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { parseBuffer } from "music-metadata";
import { ENV } from "../config/env";
import { AppError } from "../utils/AppError";

const client = new S3Client({
  region: ENV.AWS_REGION,
});

/** Maximum allowed video duration in seconds. */
export const MAX_VIDEO_DURATION_SECONDS = 15;

/** Maximum allowed video file size in bytes (10 MB). */
export const MAX_VIDEO_SIZE_BYTES = 10 * 1024 * 1024;

/** Video MIME types accepted by the platform. */
export const ALLOWED_VIDEO_MIME_TYPES = new Set(["video/mp4", "video/webm"]);

/**
 * Downloads a video object from S3 and validates its file size, MIME type,
 * and duration using container-level metadata (MP4 `mvhd` / WebM `Segment-Info`).
 *
 * Uses the pure-JS `music-metadata` parser — no native binary (ffprobe)
 * required, so it runs reliably inside AWS Lambda without layers.
 *
 * @throws {AppError} if the video exceeds any limit or cannot be parsed.
 */
export const validateVideoFromS3 = async (
  s3Key: string,
  mimeType?: string,
): Promise<void> => {
  if (!ENV.S3_PRIVATE_BUCKET) {
    // S3 not configured (local dev) — skip server-side validation.
    return;
  }

  /* ── 1. Download the object ──────────────────────────────────────── */

  const response = await client.send(
    new GetObjectCommand({
      Bucket: ENV.S3_PRIVATE_BUCKET,
      Key: s3Key,
    }),
  );

  if (
    typeof response.ContentLength === "number" &&
    response.ContentLength > MAX_VIDEO_SIZE_BYTES
  ) {
    throw new AppError(
      `Video file size (${(response.ContentLength / (1024 * 1024)).toFixed(1)} MB) exceeds the 10 MB limit.`,
      400,
    );
  }

  const body = await response.Body?.transformToByteArray();
  if (!body || body.length === 0) {
    throw new AppError("Uploaded video file is empty or unreadable.", 400);
  }

  /* ── 2. File-size check ──────────────────────────────────────────── */

  if (body.length > MAX_VIDEO_SIZE_BYTES) {
    throw new AppError(
      `Video file size (${(body.length / (1024 * 1024)).toFixed(1)} MB) exceeds the 10 MB limit.`,
      400,
    );
  }

  /* ── 3. MIME-type check ──────────────────────────────────────────── */

  const resolvedMime = (
    mimeType ?? response.ContentType ?? ""
  )
    .trim()
    .toLowerCase();

  if (resolvedMime && !ALLOWED_VIDEO_MIME_TYPES.has(resolvedMime)) {
    throw new AppError(
      "Only MP4 and WebM video formats are allowed.",
      400,
    );
  }

  /* ── 4. Duration check via container metadata ────────────────────── */

  try {
    const metadata = await parseBuffer(
      Buffer.from(body),
      { mimeType: resolvedMime || undefined },
    );

    const duration = metadata.format.duration ?? 0;

    if (duration <= 0) {
      throw new AppError(
        "Unable to determine video duration. Please upload a valid MP4 or WebM file.",
        400,
      );
    }

    if (duration > MAX_VIDEO_DURATION_SECONDS) {
      throw new AppError(
        `Video duration (${Math.ceil(duration)}s) exceeds the ${MAX_VIDEO_DURATION_SECONDS}-second limit.`,
        400,
      );
    }
  } catch (error) {
    if (error instanceof AppError) throw error;

    console.error("Video metadata parsing failed:", error);
    throw new AppError(
      "Unable to validate video. Please ensure the file is a valid MP4 or WebM.",
      400,
    );
  }
};
