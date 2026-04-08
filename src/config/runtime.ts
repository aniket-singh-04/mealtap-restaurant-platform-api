import { ENV } from "./env";

export type AppRuntime = "lambda" | "ec2";

export const getAllowedCorsOrigins = () =>
  ENV.CORS_ORIGIN.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

export const getAppRuntime = (): AppRuntime =>
  ENV.APP_RUNTIME === "lambda" || ENV.APP_RUNTIME === "ec2"
    ? ENV.APP_RUNTIME
    : process.env.AWS_LAMBDA_FUNCTION_NAME
      ? "lambda"
      : "ec2";

export const isBackgroundJobsEnabled = () =>
  ["1", "true", "yes", "on"].includes(ENV.ENABLE_BACKGROUND_JOBS.trim().toLowerCase());
