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
  try {
    return await BackgroundJobModel.create({
      type: input.type,
      dedupeKey: input.dedupeKey,
      runAt: input.runAt,
      payload: input.payload ?? {},
      status: BackgroundJobStatus.PENDING,
    });
  } catch (error) {
    const duplicateError = error as { code?: number };
    if (duplicateError.code !== 11000) {
      throw error;
    }

    const resetStatuses: BackgroundJobStatus[] = [BackgroundJobStatus.FAILED];
    if (input.resetIfCompleted === true) {
      resetStatuses.push(BackgroundJobStatus.COMPLETED);
    }

    const updated = await BackgroundJobModel.findOneAndUpdate(
      {
        dedupeKey: input.dedupeKey,
        status: { $in: resetStatuses },
      },
      {
        $set: {
          type: input.type,
          runAt: input.runAt,
          payload: input.payload ?? {},
          status: BackgroundJobStatus.PENDING,
        },
        $unset: {
          lockedAt: "",
          lockExpiresAt: "",
          lockToken: "",
          completedAt: "",
          lastError: "",
        },
      },
      { new: true },
    );

    if (updated) {
      return updated;
    }

    const existing = await BackgroundJobModel.findOne({ dedupeKey: input.dedupeKey });
    if (existing) {
      return existing;
    }

    throw error;
  }
};

export const claimDueBackgroundJobs = async (limit = 10) => {
  const lockToken = randomUUID();
  const claimedJobs: any[] = [];

  for (let index = 0; index < limit; index += 1) {
    const now = new Date();
    const claimedJob = await BackgroundJobModel.findOneAndUpdate(
      {
        $or: [
          {
            status: BackgroundJobStatus.PENDING,
            runAt: { $lte: now },
            $or: [
              { lockExpiresAt: { $exists: false } },
              { lockExpiresAt: null },
              { lockExpiresAt: { $lte: now } },
            ],
          },
          {
            status: BackgroundJobStatus.RUNNING,
            lockExpiresAt: { $lte: now },
          },
        ],
      },
      {
        $set: {
          status: BackgroundJobStatus.RUNNING,
          lockedAt: now,
          lockExpiresAt: new Date(now.getTime() + DEFAULT_LOCK_MS),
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

export const completeBackgroundJob = async (jobId: string, lockToken?: string) =>
  BackgroundJobModel.findOneAndUpdate(
    {
      _id: jobId,
      status: BackgroundJobStatus.RUNNING,
      ...(lockToken ? { lockToken } : {}),
    },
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
  lockToken?: string,
) =>
  BackgroundJobModel.findOneAndUpdate(
    {
      _id: jobId,
      status: BackgroundJobStatus.RUNNING,
      ...(lockToken ? { lockToken } : {}),
    },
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

export const failBackgroundJob = async (
  jobId: string,
  errorMessage: string,
  lockToken?: string,
) =>
  BackgroundJobModel.findOneAndUpdate(
    {
      _id: jobId,
      status: BackgroundJobStatus.RUNNING,
      ...(lockToken ? { lockToken } : {}),
    },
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
