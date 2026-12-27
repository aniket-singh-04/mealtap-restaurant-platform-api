import { ENV } from "../config/env";
import {
  claimDueBackgroundJobs,
  completeBackgroundJob,
  failBackgroundJob,
  rescheduleBackgroundJob,
} from "../repositories/background-job.repository";
import { BackgroundJobType } from "../types/platformTypes";
import { cleanupExpiredReportsService, generateReportArtifactByIdService } from "./report.service";
import { processRefundByIdService } from "./refund.service";
import { processTableAutoReleaseJobService } from "./table-lifecycle.service";

const handleBackgroundJob = async (job: any) => {
  if (job.type === BackgroundJobType.REFUND_PROCESS) {
    await processRefundByIdService(job.payload?.refundId);
    return;
  }

  if (job.type === BackgroundJobType.TABLE_AUTO_RELEASE) {
    await processTableAutoReleaseJobService(job.payload ?? {});
    return;
  }

  if (job.type === BackgroundJobType.REPORT_GENERATE) {
    await generateReportArtifactByIdService(job.payload?.reportId);
    return;
  }

  if (job.type === BackgroundJobType.REPORT_RETENTION_CLEANUP) {
    await cleanupExpiredReportsService();
  }
};

const MAX_REFUND_JOB_ATTEMPTS = 5;

export const processDueBackgroundJobsService = async (limit = 10) => {
  const claimedJobs = await claimDueBackgroundJobs(limit);
  let processed = 0;

  for (const job of claimedJobs) {
    const lockToken = typeof job.lockToken === "string" ? job.lockToken : undefined;
    try {
      await handleBackgroundJob(job);
      await completeBackgroundJob(job._id.toString(), lockToken);
      processed += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Background job failed";
      if (
        job.type === BackgroundJobType.REFUND_PROCESS &&
        (job.attempts ?? 1) < MAX_REFUND_JOB_ATTEMPTS
      ) {
        await rescheduleBackgroundJob(
          job._id.toString(),
          new Date(Date.now() + ENV.REFUND_RETRY_DELAY_MS),
          message,
          lockToken,
        );
      } else {
        await failBackgroundJob(job._id.toString(), message, lockToken);
      }
    }
  }

  return {
    claimed: claimedJobs.length,
    processed,
  };
};
