import crypto from "crypto";
import http from "http";
import cors from "cors";
import cookieParser from "cookie-parser";
import express, { Application, Request } from "express";
import helmet from "helmet";
import mongoSanitize from "express-mongo-sanitize";
import hpp from "hpp";
import rateLimit from "express-rate-limit";
import { Server as SocketIOServer } from "socket.io";
import { connectDB } from "./src/config/db";
import { ENV } from "./src/config/env";
import { globalErrorHandler } from "./src/middlewares/error.middleware";
import checkAuth from "./src/middlewares/auth";
import { verifyAccessToken } from "./src/services/auth-core.service";
import analyticsRoutes from "./src/routes/analytics.routes";
import adminRoutes from "./src/routes/admin/index.routes";
import authRoutes from "./src/routes/auth.routes";
import branchRoutes from "./src/routes/branch.routes";
import menuRoutes from "./src/routes/menu.routes";
import orderRoutes from "./src/routes/order.routes";
import paymentRoutes from "./src/routes/payment.routes";
import restaurantRoutes from "./src/routes/restaurant.routes";
import subscriptionRoutes from "./src/routes/subscription.routes";
import tableRoutes from "./src/routes/table.routes";
import userRoutes from "./src/routes/user.routes";
import { startOrderPaymentJobs } from "./src/services/order-payment-jobs.service";
import { setSocketServer } from "./src/utils/socket";

type RequestWithRequestId = Request & {
  requestId?: string;
  rawBody?: string;
};

const app: Application = express();
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: ENV.CORS_ORIGIN.split(",").map((origin) => origin.trim()),
    credentials: true,
  },
});

setSocketServer(io);

app.use((req, _res, next) => {
  const request = req as RequestWithRequestId;
  request.requestId = crypto.randomUUID();
  next();
});
app.use(helmet());
app.use(
  cors({
    origin: ENV.CORS_ORIGIN.split(",").map((origin) => origin.trim()),
    credentials: true,
  }),
);
app.use(
  express.json({
    limit: "1mb",
    verify: (req, _res, buffer) => {
      (req as RequestWithRequestId).rawBody = buffer.toString("utf8");
    },
  }),
);
app.use(cookieParser(ENV.MY_COOKIE_SECRETE_KEY));
app.use(mongoSanitize());
app.use(hpp());
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);

await connectDB();
startOrderPaymentJobs();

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
  } catch (error) {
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

  socket.on("order.subscribe", (orderId: string) => {
    socket.join(`order:${orderId}`);
  });

  socket.on("branch.subscribe", (branchId: string) => {
    if ((socket.data.branchIds ?? []).includes(branchId)) {
      socket.join(`branch:${branchId}`);
    }
  });

  socket.on("restaurant.subscribe", (restaurantId: string) => {
    if (socket.data.restroId === restaurantId) {
      socket.join(`restaurant:${restaurantId}`);
    }
  });
});

const API_V1 = "/api/v1";

app.use(`${API_V1}/auth`, authRoutes);
app.use("/api/admin", adminRoutes);
app.use(`${API_V1}/admin`, adminRoutes);
app.use(`${API_V1}/users`, userRoutes);
app.use(`${API_V1}/restaurants`, restaurantRoutes);
app.use(`${API_V1}/branches`, branchRoutes);
app.use(`${API_V1}/menu`, menuRoutes);
app.use(`${API_V1}/orders`, orderRoutes);
app.use(`${API_V1}/payments`, paymentRoutes);
app.use(`${API_V1}/subscriptions`, subscriptionRoutes);
app.use(`${API_V1}/tables`, tableRoutes);
app.use(`${API_V1}/analytics`, analyticsRoutes);

app.get(`${API_V1}/health`, (_req, res) => {
  res.status(200).json({
    status: "OK",
    version: "v1",
    uptime: process.uptime(),
  });
});

app.use(globalErrorHandler);

server.listen(ENV.PORT, () => {
  console.log(`Server running on port ${ENV.PORT}`);
});
