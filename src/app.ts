import crypto from "crypto";
import cors from "cors";
import cookieParser from "cookie-parser";
import express, { type Application, type Request } from "express";
import helmet from "helmet";
import mongoSanitize from "express-mongo-sanitize";
import hpp from "hpp";
import rateLimit from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import { ENV } from "./config/env";
import { redisSendCommand } from "./config/redis";
import { getAllowedCorsOrigins, getAppRuntime } from "./config/runtime";
import { globalErrorHandler } from "./middlewares/error.middleware";
import analyticsRoutes from "./routes/analytics.routes";
import adminRoutes from "./routes/admin/index.routes";
import authRoutes from "./routes/auth.routes";
import branchRoutes from "./routes/branch.routes";
import contactRoutes from "./routes/contact.routes";
import menuRoutes from "./routes/menu.routes";
import orderRoutes from "./routes/order.routes";
import paymentRoutes from "./routes/payment.routes";
import reportRoutes from "./routes/report.routes";
import restaurantRoutes from "./routes/restaurant.routes";
import subscriptionRoutes from "./routes/subscription.routes";
import tableRoutes from "./routes/table.routes";
import userRoutes from "./routes/user.routes";

type RequestWithRequestId = Request & {
  requestId?: string;
  rawBody?: string;
};

export const API_V1_PREFIX = "/api/v1";

const corsOptions = {
  origin(origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void) {
    if (!origin) {
      callback(null, true);
      return;
    }

    const allowedOrigins = getAllowedCorsOrigins();
    callback(null, allowedOrigins.includes(origin));
  },
  credentials: true,
  methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "Idempotency-Key",
    "X-Requested-With",
  ],
};

export const createApp = (): Application => {
  const app: Application = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use((req, _res, next) => {
    const request = req as RequestWithRequestId;
    request.requestId = crypto.randomUUID();
    next();
  });

  app.use(helmet());
  app.use(cors(corsOptions));
  app.options("*", cors(corsOptions));
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buffer) => {
        (req as RequestWithRequestId).rawBody = buffer.toString("utf8");
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));
  app.use(cookieParser(ENV.MY_COOKIE_SECRETE_KEY));
  app.use(mongoSanitize());
  app.use(hpp());
  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 300,
      standardHeaders: true,
      legacyHeaders: false,
      passOnStoreError: true,
      ...(redisSendCommand
        ? {
            store: new RedisStore({
              sendCommand: redisSendCommand,
              prefix: "rl:global:",
            }),
          }
        : {}),
    }),
  );

  app.use(`${API_V1_PREFIX}/auth`, authRoutes);
  app.use(`${API_V1_PREFIX}/contact`, contactRoutes);
  app.use("/api/admin", adminRoutes);
  app.use(`${API_V1_PREFIX}/admin`, adminRoutes);
  app.use(`${API_V1_PREFIX}/users`, userRoutes);
  app.use(`${API_V1_PREFIX}/restaurants`, restaurantRoutes);
  app.use(`${API_V1_PREFIX}/branches`, branchRoutes);
  app.use(`${API_V1_PREFIX}/menu`, menuRoutes);
  app.use(`${API_V1_PREFIX}/orders`, orderRoutes);
  app.use(`${API_V1_PREFIX}/payments`, paymentRoutes);
  app.use(`${API_V1_PREFIX}/reports`, reportRoutes);
  app.use(`${API_V1_PREFIX}/subscriptions`, subscriptionRoutes);
  app.use(`${API_V1_PREFIX}/tables`, tableRoutes);
  app.use(`${API_V1_PREFIX}/analytics`, analyticsRoutes);

  app.get(`${API_V1_PREFIX}/health`, (_req, res) => {
    res.status(200).json({
      status: "OK",
      version: "v1",
      runtime: getAppRuntime(),
      uptime: process.uptime(),
    });
  });

  app.use(globalErrorHandler);

  return app;
};

const app = createApp();

export default app;
