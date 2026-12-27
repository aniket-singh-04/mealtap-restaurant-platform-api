import http from "http";
import app from "./app";
import { connectDB } from "./config/db";
import { ENV } from "./config/env";
import { isRedisConnected } from "./config/redis";

const bootstrap = async () => {
  try {
    await connectDB();
    console.log("Database connected");

    const redisStatus = await isRedisConnected();
    console.log("Redis status:", redisStatus);

    const server = http.createServer(app);

    server.listen(ENV.PORT, () => {
      console.log(`Server running on port ${ENV.PORT}`);
    });
  } catch (error) {
    console.error("Startup failed:", error);
    process.exit(1);
  }
};

void bootstrap().catch((error) => {
  console.error("Failed to start EC2 server", error);
  process.exit(1);
});
