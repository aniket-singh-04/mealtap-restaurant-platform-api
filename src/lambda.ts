import serverless from "serverless-http";
import app from "./app";
import { connectDB } from "./config/db";
import {
  handleRealtimeWebSocketEvent,
  isRealtimeWebSocketEvent,
} from "./services/realtime-lambda.service";

let cachedHandlerPromise: Promise<ReturnType<typeof serverless>> | null = null;

const getHandler = async () => {
  if (!cachedHandlerPromise) {
    cachedHandlerPromise = (async () => {
      await connectDB();
      return serverless(app);
    })();
  }

  return cachedHandlerPromise;
};

export const handler = async (
  event: unknown,
  context: { callbackWaitsForEmptyEventLoop: boolean },
) => {
  context.callbackWaitsForEmptyEventLoop = false;

  if (isRealtimeWebSocketEvent(event)) {
    await connectDB();
    return handleRealtimeWebSocketEvent(event);
  }

  const nextHandler = await getHandler();
  return nextHandler(event as never, context as never);
};
