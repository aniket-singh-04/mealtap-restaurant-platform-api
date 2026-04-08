import type { Server as SocketIOServer } from "socket.io";
import { isLambdaRuntime, isRealtimeEnabled } from "../config/runtime";
import { emitRealtimeLambdaEvent } from "../services/realtime-lambda.service";

let io: SocketIOServer | null = null;

export const setSocketServer = (server: SocketIOServer | null) => {
  io = server;
};

export const getSocketServer = () => io;

const emitWithConfiguredRuntime = (
  scope: "branch" | "restaurant" | "order" | "user",
  targetId: string,
  event: string,
  payload: unknown,
) => {
  if (!isRealtimeEnabled()) {
    return;
  }

  if (isLambdaRuntime()) {
    void emitRealtimeLambdaEvent({
      scope,
      targetId,
      event,
      payload,
    }).catch((error) => {
      console.error(`Realtime ${scope} emit failed`, error);
    });
    return;
  }

  if (scope === "branch") {
    io?.to(`branch:${targetId}`).emit(event, payload);
    return;
  }

  if (scope === "restaurant") {
    io?.to(`restaurant:${targetId}`).emit(event, payload);
    return;
  }

  if (scope === "order") {
    io?.to(`order:${targetId}`).emit(event, payload);
    return;
  }

  io?.to(`user:${targetId}`).emit(event, payload);
};

export const emitToBranch = (branchId: string, event: string, payload: unknown) => {
  emitWithConfiguredRuntime("branch", branchId, event, payload);
};

export const emitToRestaurant = (restaurantId: string, event: string, payload: unknown) => {
  emitWithConfiguredRuntime("restaurant", restaurantId, event, payload);
};

export const emitToOrder = (orderId: string, event: string, payload: unknown) => {
  emitWithConfiguredRuntime("order", orderId, event, payload);
};

export const emitToUser = (userId: string, event: string, payload: unknown) => {
  emitWithConfiguredRuntime("user", userId, event, payload);
};
