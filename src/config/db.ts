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

    await mongoose.connect(
      `${ENV.MONGO_URI}&replicaSet=${ENV.MONGO_REPLICA_SET}&directConnection=true`
    );
  } catch (err) {
    console.error("❌ Failed to connect to MongoDB", err);
    process.exit(1); // HARD FAIL
  }
}
