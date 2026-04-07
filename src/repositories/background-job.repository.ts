import { randomUUID } from "crypto";
import { BackgroundJobModel } from "../model/backgroundJob.model";
import { BackgroundJobStatus, BackgroundJobType } from "../types/platformTypes";

const DEFAULT_LOCK_MS = 2 * 60 * 1000;

export const enqueueBackgroundJob = async (input: {
  type: BackgroundJobType;
  dedupeKey: string;
  runAt: Date;
  payload?: Record<string, unknown>;
  resetIfCompleted?: boolean;
}) => {
  const existingJob = await BackgroundJobModel.findOne({ dedupeKey: input.dedupeKey });

  if (!existingJob) {
    return BackgroundJobModel.create({
      type: input.type,
      dedupeKey: input.dedupeKey,
      runAt: input.runAt,
      payload: input.payload ?? {},
      status: BackgroundJobStatus.PENDING,
    });
  }

  existingJob.type = input.type;
  existingJob.runAt = input.runAt;
  existingJob.payload = input.payload ?? {};

  if (
    existingJob.status === BackgroundJobStatus.FAILED ||
    (input.resetIfCompleted === true &&
      existingJob.status === BackgroundJobStatus.COMPLETED)
  ) {
    existingJob.status = BackgroundJobStatus.PENDING;
    existingJob.lockedAt = undefined;
    existingJob.lockExpiresAt = undefined;
    existingJob.lockToken = undefined;
    existingJob.completedAt = undefined;
    existingJob.lastError = undefined;
  }

  await existingJob.save();
  return existingJob;
};

export const claimDueBackgroundJobs = async (limit = 10) => {
  const lockToken = randomUUID();
  const claimedJobs: any[] = [];

  for (let index = 0; index < limit; index += 1) {
    const claimedJob = await BackgroundJobModel.findOneAndUpdate(
      {
        status: BackgroundJobStatus.PENDING,
        runAt: { $lte: new Date() },
        $or: [
          { lockExpiresAt: { $exists: false } },
          { lockExpiresAt: null },
          { lockExpiresAt: { $lte: new Date() } },
        ],
      },
      {
        $set: {
          status: BackgroundJobStatus.RUNNING,
          lockedAt: new Date(),
          lockExpiresAt: new Date(Date.now() + DEFAULT_LOCK_MS),
          lockToken,
        },
        $inc: {
          attempts: 1,
        },
      },
      {
        new: true,
        sort: { runAt: 1, createdAt: 1 },
      },
    );

    if (!claimedJob) {
      break;
    }

    claimedJobs.push(claimedJob);
  }

  return claimedJobs;
};

export const completeBackgroundJob = async (jobId: string) =>
  BackgroundJobModel.findByIdAndUpdate(
    jobId,
    {
      $set: {
        status: BackgroundJobStatus.COMPLETED,
        completedAt: new Date(),
        lockExpiresAt: null,
        lockToken: null,
        lastError: null,
      },
    },
    { new: true },
  );

export const rescheduleBackgroundJob = async (
  jobId: string,
  nextRunAt: Date,
  errorMessage: string,
) =>
  BackgroundJobModel.findByIdAndUpdate(
    jobId,
    {
      $set: {
        status: BackgroundJobStatus.PENDING,
        runAt: nextRunAt,
        lockExpiresAt: null,
        lockToken: null,
        lastError: errorMessage,
      },
    },
    { new: true },
  );

export const failBackgroundJob = async (jobId: string, errorMessage: string) =>
  BackgroundJobModel.findByIdAndUpdate(
    jobId,
    {
      $set: {
        status: BackgroundJobStatus.FAILED,
        lockExpiresAt: null,
        lockToken: null,
        lastError: errorMessage,
      },
    },
    { new: true },
  );
