import { ENV } from "./env";

export type AppRuntime = "lambda" | "ec2";

const normalizeBooleanEnv = (value: string, defaultValue: boolean) => {
  const normalized = value.trim().toLowerCase();

  if (!normalized) {
    return defaultValue;
  }

  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }

  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }

  return defaultValue;
};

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

export const isLambdaRuntime = () => getAppRuntime() === "lambda";

export const isEc2Runtime = () => getAppRuntime() === "ec2";

export const isRealtimeEnabled = () =>
  normalizeBooleanEnv(ENV.ENABLE_REALTIME, isEc2Runtime());

export const isBackgroundJobsEnabled = () =>
  normalizeBooleanEnv(ENV.ENABLE_BACKGROUND_JOBS, false);
