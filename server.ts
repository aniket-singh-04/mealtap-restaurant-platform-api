import { globalErrorHandler } from "./src/middlewares/error.middleware";
import express, { Application } from "express";
import { connectDB } from "./src/config/db";
import cookieParser from "cookie-parser";
import { ENV } from "./src/config/env";
import cors from "cors";
import restaurantRoutes from "./src/routes/restaurant.routes";
import paymentRoutes from "./src/routes/payment.routes";
import branchRoutes from "./src/routes/branch.routes";
import orderRoutes from "./src/routes/order.routes";
import authRoutes from "./src/routes/auth.routes";
import menuRoutes from "./src/routes/menu.routes";
import userRoutes from "./src/routes/user.routes";
import checkAuth from "./src/middlewares/auth";
// import checkAuth from "./src/middleware/auth";

const app: Application = express();
app.use(express.json());
app.use(cookieParser(ENV.MY_COOKIE_SECRETE_KEY));
app.use(
  cors({
    origin: [
      "http://localhost:5173",
    ],
    credentials: true,
  }),
);
await connectDB();
const API_V1 = "/api/v1";

app.use(`${API_V1}/auth`, authRoutes);
app.use(`${API_V1}/users`, checkAuth, userRoutes);
app.use(`${API_V1}/restaurants`, checkAuth, restaurantRoutes);
app.use(`${API_V1}/branches`, checkAuth, branchRoutes);
app.use(`${API_V1}/menu`,checkAuth, menuRoutes);
app.use(`${API_V1}/orders`, orderRoutes);
app.use(`${API_V1}/payments`, paymentRoutes);

app.get(`${API_V1}/health`, (_req, res) => {
  res.status(200).json({
    status: "OK",
    version: "v1",
    uptime: process.uptime(),
  });
});

app.use(globalErrorHandler);

const PORT = Number(ENV.PORT) || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
});
