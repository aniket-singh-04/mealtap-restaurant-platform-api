function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    console.error(`❌ Missing required env variable: ${key}`);
    process.exit(1); // HARD CRASH
  }
  return value;
}

export const ENV = {
  PORT: Number(requireEnv("PORT")),

  MONGO_URI: requireEnv("MONGO_URI"),
  MONGO_REPLICA_SET: requireEnv("MONGO_REPLICA_SET"),
  JWT_SECRET: requireEnv("JWT_SECRET"),
  MY_COOKIE_SECRETE_KEY: requireEnv("MY_COOKIE_SECRETE_KEY"),

  // RAZORPAY_KEY_ID: requireEnv("RAZORPAY_KEY_ID"),
  // RAZORPAY_KEY_SECRET: requireEnv("RAZORPAY_KEY_SECRET"),

  // CORS_ORIGIN: requireEnv("CORS_ORIGIN"),
};


