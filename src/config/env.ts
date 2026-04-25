const getEnv = (key: string, fallback?: string) => {
  const value = process.env[key] ?? fallback;
  if (value === undefined) {
    throw new Error(`Missing required env variable: ${key}`);
  }
  return value;
};

const getNumberEnv = (key: string, fallback: number) => {
  const raw = process.env[key];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid numeric env variable: ${key}`);
  }
  return parsed;
};

const getOptionalTrimmedEnv = (key: string) => (process.env[key] ?? "").trim();

const resolveRazorpayKeyId = () => {
  const keyId = getOptionalTrimmedEnv("RAZORPAY_KEY_ID");
  const legacyKey = getOptionalTrimmedEnv("RAZORPAY_KEY");

  if (keyId && legacyKey && keyId !== legacyKey) {
    console.warn(
      "RAZORPAY_KEY_ID and RAZORPAY_KEY are both set but differ. Using RAZORPAY_KEY_ID.",
    );
  }

  return keyId || legacyKey;
};

const resolveRazorpaySecret = () => {
  const keySecret = getOptionalTrimmedEnv("RAZORPAY_KEY_SECRET");
  const legacySecret = getOptionalTrimmedEnv("RAZORPAY_SECRET");

  if (keySecret && legacySecret && keySecret !== legacySecret) {
    console.warn(
      "RAZORPAY_KEY_SECRET and RAZORPAY_SECRET are both set but differ. Using RAZORPAY_KEY_SECRET.",
    );
  }

  return keySecret || legacySecret;
};

const getBooleanEnv = (key: string, fallback = false) => {
  const raw = getOptionalTrimmedEnv(key);
  if (!raw) {
    return fallback;
  }

  return ["1", "true", "yes", "on"].includes(raw.toLowerCase());
};

const RAZORPAY_KEY_ID = resolveRazorpayKeyId();
const RAZORPAY_SECRET = resolveRazorpaySecret();

export const ENV = {
  NODE_ENV: getEnv("NODE_ENV", "development"),
  PORT: getNumberEnv("PORT", 2300),
  APP_NAME: getEnv("APP_NAME", "restaurant-ordering-platform"),
  APP_BASE_URL: getEnv("APP_BASE_URL", "http://localhost:5173"),
  CORS_ORIGIN: getEnv("CORS_ORIGIN", "http://localhost:5173"),
  APP_RUNTIME: getEnv(
    "APP_RUNTIME",
    process.env.AWS_LAMBDA_FUNCTION_NAME ? "lambda" : "ec2",
  ).toLowerCase(),
  ENABLE_BACKGROUND_JOBS: process.env.ENABLE_BACKGROUND_JOBS ?? "",
  MONGO_URI: getEnv("MONGO_URI", "mongodb://127.0.0.1:27017/restaurant-ordering"),
  MONGO_REPLICA_SET: process.env.MONGO_REPLICA_SET ?? "",
  JWT_SECRET: getEnv("JWT_SECRET", "dev-access-secret"),
  JWT_ACCESS_SECRET: getEnv("JWT_ACCESS_SECRET", process.env.JWT_SECRET ?? "dev-access-secret"),
  JWT_REFRESH_SECRET: getEnv("JWT_REFRESH_SECRET", "dev-refresh-secret"),
  ADMIN_JWT_ACCESS_SECRET: getEnv(
    "ADMIN_JWT_ACCESS_SECRET",
    process.env.JWT_ACCESS_SECRET ?? process.env.JWT_SECRET ?? "dev-admin-access-secret",
  ),
  ADMIN_JWT_REFRESH_SECRET: getEnv(
    "ADMIN_JWT_REFRESH_SECRET",
    process.env.JWT_REFRESH_SECRET ?? "dev-admin-refresh-secret",
  ),
  MY_COOKIE_SECRETE_KEY: getEnv("MY_COOKIE_SECRETE_KEY", "dev-cookie-secret"),
  ACCESS_TOKEN_TTL_MINUTES: getNumberEnv("ACCESS_TOKEN_TTL_MINUTES", 15),
  REFRESH_TOKEN_TTL_DAYS: getNumberEnv("REFRESH_TOKEN_TTL_DAYS", 7),
  ADMIN_ACCESS_TOKEN_TTL_MINUTES: getNumberEnv("ADMIN_ACCESS_TOKEN_TTL_MINUTES", 15),
  ADMIN_REFRESH_TOKEN_TTL_DAYS: getNumberEnv("ADMIN_REFRESH_TOKEN_TTL_DAYS", 7),
  OTP_TTL_MINUTES: getNumberEnv("OTP_TTL_MINUTES", 10),
  ORDER_ADVANCE_PERCENT: getNumberEnv("ORDER_ADVANCE_PERCENT", 50),
  ORDER_ACCEPTANCE_TIMEOUT_SEC: getNumberEnv("ORDER_ACCEPTANCE_TIMEOUT_SEC", 20 * 60),
  ORDER_DINE_IN_CHARGE_MINOR: getNumberEnv("ORDER_DINE_IN_CHARGE_MINOR", 2000),
  PAYMENT_JOB_POLL_INTERVAL_MS: getNumberEnv("PAYMENT_JOB_POLL_INTERVAL_MS", 60_000),
  REFUND_RETRY_DELAY_MS: getNumberEnv("REFUND_RETRY_DELAY_MS", 60_000),
  SUBSCRIPTION_TRIAL_DAYS: getNumberEnv("SUBSCRIPTION_TRIAL_DAYS", 7),
  SUBSCRIPTION_GRACE_DAYS: getNumberEnv("SUBSCRIPTION_GRACE_DAYS", 3),
  SUBSCRIPTION_REMINDER_HOURS: getNumberEnv("SUBSCRIPTION_REMINDER_HOURS", 48),
  RAZORPAY_KEY_ID,
  RAZORPAY_SECRET,
  RAZORPAY_KEY_SECRET: RAZORPAY_SECRET,
  RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET ?? "",
  RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET:
    process.env.RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET ??
    process.env.RAZORPAY_WEBHOOK_SECRET ??
    "",
  RAZORPAY_ROUTE_DEBUG: getBooleanEnv("RAZORPAY_ROUTE_DEBUG"),
  SMTP_HOST: process.env.SMTP_HOST ?? "",
  SMTP_PORT: getNumberEnv("SMTP_PORT", 587),
  SMTP_USER: process.env.SMTP_USER ?? "",
  SMTP_PASS: process.env.SMTP_PASS ?? "",
  EMAIL_FROM: getEnv("EMAIL_FROM", "no-reply@restaurant.local"),
  PLATFORM_OWNER_EMAIL: process.env.PLATFORM_OWNER_EMAIL ?? process.env.OWNER_EMAIL ?? "",
  AWS_REGION: getEnv("AWS_REGION", "ap-south-1"),
  S3_PRIVATE_BUCKET: process.env.S3_PRIVATE_BUCKET ?? "",
  PLATFORM_COMMISSION_BPS: getNumberEnv("PLATFORM_COMMISSION_BPS", 0),
  REDIS_URL: process.env.REDIS_URL ?? "",

};

if (ENV.NODE_ENV === "production" && !ENV.RAZORPAY_WEBHOOK_SECRET) {
  console.warn(
    "RAZORPAY_WEBHOOK_SECRET is not set. Razorpay webhook signature verification is effectively disabled.",
  );
}

if (ENV.NODE_ENV === "production" && !ENV.RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET) {
  console.warn(
    "RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET is not set. Razorpay subscription webhooks will be rejected.",
  );
}

if (ENV.NODE_ENV === "production") {
  const INSECURE_DEFAULTS = [
    "dev-access-secret",
    "dev-refresh-secret",
    "dev-cookie-secret",
    "dev-admin-access-secret",
    "dev-admin-refresh-secret",
  ];
  const insecureKeys = [
    ["JWT_ACCESS_SECRET", ENV.JWT_ACCESS_SECRET],
    ["JWT_REFRESH_SECRET", ENV.JWT_REFRESH_SECRET],
    ["JWT_SECRET", ENV.JWT_SECRET],
    ["ADMIN_JWT_ACCESS_SECRET", ENV.ADMIN_JWT_ACCESS_SECRET],
    ["ADMIN_JWT_REFRESH_SECRET", ENV.ADMIN_JWT_REFRESH_SECRET],
    ["MY_COOKIE_SECRETE_KEY", ENV.MY_COOKIE_SECRETE_KEY],
  ] as const;

  for (const [key, value] of insecureKeys) {
    if (INSECURE_DEFAULTS.includes(value)) {
      throw new Error(
        `FATAL: ${key} is using a default dev secret in production. Set a strong, unique value.`,
      );
    }
  }
}
