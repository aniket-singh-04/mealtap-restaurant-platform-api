import type { Server as SocketIOServer } from "socket.io";

let io: SocketIOServer | null = null;

export const setSocketServer = (server: SocketIOServer | null) => {
  io = server;
};

export const getSocketServer = () => io;

export const emitToBranch = (branchId: string, event: string, payload: unknown) => {
  io?.to(`branch:${branchId}`).emit(event, payload);
};

export const emitToRestaurant = (restaurantId: string, event: string, payload: unknown) => {
  io?.to(`restaurant:${restaurantId}`).emit(event, payload);
};

export const emitToOrder = (orderId: string, event: string, payload: unknown) => {
  io?.to(`order:${orderId}`).emit(event, payload);
};

export const emitToUser = (userId: string, event: string, payload: unknown) => {
  io?.to(`user:${userId}`).emit(event, payload);
};
