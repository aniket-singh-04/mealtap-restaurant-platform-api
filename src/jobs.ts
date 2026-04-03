import { pathToFileURL } from "url";
import { connectDB } from "./config/db";
import { ENV } from "./config/env";
import { isBackgroundJobsEnabled } from "./config/runtime";
import {
  runOrderPaymentJobsOnce,
  startOrderPaymentJobs,
  stopOrderPaymentJobs,
} from "./services/order-payment-jobs.service";

export const runJobsOnce = async () => {
  if (!isBackgroundJobsEnabled()) {
    console.log("Background jobs are disabled for this runtime.");
    return;
  }

  await connectDB();
  await runOrderPaymentJobsOnce();
};

export const handler = async (
  _event: unknown,
  context?: { callbackWaitsForEmptyEventLoop?: boolean },
) => {
  if (context) {
    context.callbackWaitsForEmptyEventLoop = false;
  }

  await runJobsOnce();

  return {
    statusCode: 200,
    body: JSON.stringify({
      success: true,
      jobsEnabled: isBackgroundJobsEnabled(),
    }),
  };
};

export const startJobsWorker = async () => {
  if (!isBackgroundJobsEnabled()) {
    console.log("Background jobs worker is disabled. Set ENABLE_BACKGROUND_JOBS=true to enable it.");
    return;
  }

  await connectDB();
  startOrderPaymentJobs();

  console.log(
    `Background jobs worker started. Polling every ${ENV.PAYMENT_JOB_POLL_INTERVAL_MS}ms.`,
  );

  const shutdown = (signal: string) => {
    console.log(`Stopping background jobs worker on ${signal}.`);
    stopOrderPaymentJobs();
    process.exit(0);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
};

const isDirectExecution =
  Boolean(process.argv[1]) &&
  pathToFileURL(process.argv[1] as string).href === import.meta.url;

if (isDirectExecution) {
  void startJobsWorker().catch((error) => {
    console.error("Failed to start background jobs worker", error);
    process.exit(1);
  });
}
