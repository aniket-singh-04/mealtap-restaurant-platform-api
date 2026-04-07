import http from "http";
import { Server as SocketIOServer } from "socket.io";
import app from "./app";
import { connectDB } from "./config/db";
import { ENV } from "./config/env";
import { getAllowedCorsOrigins, isRealtimeEnabled } from "./config/runtime";
import { verifyAccessToken } from "./services/auth-core.service";
import { setSocketServer } from "./utils/socket";

const attachRealtimeServer = (server: http.Server) => {
  if (!isRealtimeEnabled()) {
    setSocketServer(null);
    console.log("Realtime socket server disabled for this runtime.");
    return;
  }

  const io = new SocketIOServer(server, {
    cors: {
      origin: getAllowedCorsOrigins(),
      credentials: true,
    },
  });

  setSocketServer(io);

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;

    if (!token) {
      return next();
    }

    try {
      const decoded = verifyAccessToken(token);
      socket.data.userId = decoded.userId;
      socket.data.branchIds = decoded.branchIds ?? [];
      socket.data.restroId = decoded.restroId ?? null;
      return next();
    } catch {
      return next(new Error("Unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    socket.emit("socket.ready", {
      connectionId: socket.id,
      serverTime: new Date().toISOString(),
    });

    if (socket.data.userId) {
      socket.join(`user:${socket.data.userId}`);
    }

    if (socket.data.restroId) {
      socket.join(`restaurant:${socket.data.restroId}`);
    }

    for (const branchId of socket.data.branchIds ?? []) {
      socket.join(`branch:${branchId}`);
    }

    socket.on("order.subscribe", (payload: string | { orderId?: string }) => {
      const orderId = typeof payload === "string" ? payload : payload?.orderId;
      if (!orderId) {
        return;
      }
      socket.join(`order:${orderId}`);
    });

    socket.on("branch.subscribe", (payload: string | { branchId?: string }) => {
      const branchId = typeof payload === "string" ? payload : payload?.branchId;
      if (!branchId) {
        return;
      }
      if ((socket.data.branchIds ?? []).includes(branchId)) {
        socket.join(`branch:${branchId}`);
      }
    });

    socket.on("restaurant.subscribe", (payload: string | { restaurantId?: string }) => {
      const restaurantId = typeof payload === "string" ? payload : payload?.restaurantId;
      if (!restaurantId) {
        return;
      }
      if (socket.data.restroId === restaurantId) {
        socket.join(`restaurant:${restaurantId}`);
      }
    });
  });
};

const bootstrap = async () => {
  await connectDB();

  const server = http.createServer(app);
  attachRealtimeServer(server);

  server.listen(ENV.PORT, () => {
    console.log(`Server running on port ${ENV.PORT}`);
  });
};

void bootstrap().catch((error) => {
  console.error("Failed to start EC2 server", error);
  process.exit(1);
});
