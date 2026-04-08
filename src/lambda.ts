import serverless from "serverless-http";
import app from "./app";
import { connectDB } from "./config/db";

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

  const nextHandler = await getHandler();
  return nextHandler(event as never, context as never);
};
