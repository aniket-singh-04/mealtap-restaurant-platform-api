import { ENV } from "../config/env";
import { expireOrderAcceptanceWindowsService } from "./order-core.service";
import { retryPendingRefundsService } from "./payment-core.service";
import { processSubscriptionLifecycleJobsService } from "./subscription.service";

let jobsStarted = false;
let jobsInterval: NodeJS.Timeout | null = null;

export const runOrderPaymentJobsOnce = async () => {
  await Promise.allSettled([
    expireOrderAcceptanceWindowsService(),
    retryPendingRefundsService(),
    processSubscriptionLifecycleJobsService(),
  ]);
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
