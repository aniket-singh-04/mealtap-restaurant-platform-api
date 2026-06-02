import http from "http";
import app from "./app";
import { connectDB } from "./config/db";
import { ENV } from "./config/env";
import { isRedisConnected } from "./config/redis";

const bootstrap = async () => {
  await connectDB();
  const redisStatus = await isRedisConnected();
  console.log(redisStatus);

  const server = http.createServer(app);

  server.listen(ENV.PORT, () => {
    console.log(`Server running on port ${ENV.PORT}`);
  });
};

void bootstrap().catch((error) => {
  console.error("Failed to start EC2 server", error);
  process.exit(1);
});
