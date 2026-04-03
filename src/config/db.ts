import mongoose from "mongoose";
import { ENV } from "./env";

let connectionPromise: Promise<typeof mongoose> | null = null;
let listenersAttached = false;

const attachConnectionListeners = () => {
  if (listenersAttached) {
    return;
  }

  listenersAttached = true;

  mongoose.connection.on("connected", () => {
    console.log("âœ… MongoDB connected");
  });

  mongoose.connection.on("disconnected", () => {
    console.error("âš ï¸ MongoDB disconnected");
  });

  mongoose.connection.on("error", (err) => {
    console.error("âŒ MongoDB error:", err);
  });
};

export async function connectDB() {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  attachConnectionListeners();

  const connectionUri =
    ENV.MONGO_URI.startsWith("mongodb+srv://")
      ? ENV.MONGO_URI
      : ENV.MONGO_REPLICA_SET
        ? `${ENV.MONGO_URI}${ENV.MONGO_URI.includes("?") ? "&" : "?"}replicaSet=${ENV.MONGO_REPLICA_SET}`
        : ENV.MONGO_URI;

  connectionPromise = mongoose
    .connect(connectionUri, {
      maxPoolSize: 20,
      serverSelectionTimeoutMS: 10000,
    })
    .catch((err) => {
      console.error("Failed to connect to MongoDB", err);
      connectionPromise = null;
      throw err;
    });

  return connectionPromise;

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
