import mongoose from "mongoose";
import { ENV } from "./env";

export async function connectDB() {

  try {
    mongoose.connection.on("connected", () => {
      console.log("✅ MongoDB connected");
    });

    mongoose.connection.on("disconnected", () => {
      console.error("⚠️ MongoDB disconnected");
    });

    mongoose.connection.on("error", (err) => {
      console.error("❌ MongoDB error:", err);
    });

    const connectionUri =
      ENV.MONGO_URI.startsWith("mongodb+srv://")
        ? ENV.MONGO_URI
        : ENV.MONGO_REPLICA_SET
          ? `${ENV.MONGO_URI}${ENV.MONGO_URI.includes("?") ? "&" : "?"}replicaSet=${ENV.MONGO_REPLICA_SET}`
          : ENV.MONGO_URI;

    await mongoose.connect(connectionUri, {
      maxPoolSize: 20,
      serverSelectionTimeoutMS: 10000,
    });
  } catch (err) {
    console.error("❌ Failed to connect to MongoDB", err);
    process.exit(1); // HARD FAIL
  }
}
