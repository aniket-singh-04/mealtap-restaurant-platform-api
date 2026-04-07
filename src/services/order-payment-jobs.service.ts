import { ENV } from "../config/env";
import { expireOrderAcceptanceWindowsService } from "./order-core.service";
import { processDueBackgroundJobsService } from "./background-jobs.service";
import { retryPendingRefundsService } from "./payment-core.service";
import { queueScheduledReportsForActiveRestaurantsService } from "./report.service";
import { processSubscriptionLifecycleJobsService } from "./subscription.service";

let jobsStarted = false;
let jobsInterval: NodeJS.Timeout | null = null;

export const runOrderPaymentJobsOnce = async () => {
  await Promise.allSettled([
    expireOrderAcceptanceWindowsService(),
    retryPendingRefundsService(),
    processSubscriptionLifecycleJobsService(),
  ]);

  await queueScheduledReportsForActiveRestaurantsService().catch(() => undefined);
  await processDueBackgroundJobsService().catch(() => undefined);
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
