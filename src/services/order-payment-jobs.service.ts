import { ENV } from "../config/env";
import { expireOrderAcceptanceWindowsService } from "./order-core.service";
import { processDueBackgroundJobsService } from "./background-jobs.service";
import { retryPendingRefundsService } from "./payment-core.service";
import { queueScheduledReportsForActiveRestaurantsService } from "./report.service";
import { processSubscriptionLifecycleJobsService } from "./subscription.service";

let jobsStarted = false;
let jobsInterval: NodeJS.Timeout | null = null;
let jobsInFlight: Promise<void> | null = null;

export const runOrderPaymentJobsOnce = async () => {
  if (jobsInFlight) {
    return jobsInFlight;
  }

  jobsInFlight = (async () => {
    const results = await Promise.allSettled([
      expireOrderAcceptanceWindowsService(),
      retryPendingRefundsService(),
      processSubscriptionLifecycleJobsService(),
    ]);

    for (const result of results) {
      if (result.status === "rejected") {
        console.error("Background periodic job failed:", result.reason);
      }
    }

    await queueScheduledReportsForActiveRestaurantsService().catch((error) => {
      console.error("Scheduled report queueing failed:", error);
    });
    await processDueBackgroundJobsService().catch((error) => {
      console.error("Background job queue processing failed:", error);
    });
  })().finally(() => {
    jobsInFlight = null;
  });

  return jobsInFlight;
};

export const startOrderPaymentJobs = () => {
  if (jobsStarted) {
    return;
  }

  jobsStarted = true;
  jobsInterval = setInterval(() => {
    void runOrderPaymentJobsOnce();
  }, ENV.PAYMENT_JOB_POLL_INTERVAL_MS);

  void runOrderPaymentJobsOnce();
};

export const stopOrderPaymentJobs = () => {
  if (jobsInterval) {
    clearInterval(jobsInterval);
    jobsInterval = null;
  }
  jobsStarted = false;
};
