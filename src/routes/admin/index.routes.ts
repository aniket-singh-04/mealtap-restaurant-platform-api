import { Router } from "express";
import authRoutes from "./auth.routes";
import dashboardRoutes from "./dashboard.routes";
import usersRoutes from "./users.routes";
import restaurantsRoutes from "./restaurants.routes";
import ordersRoutes from "./orders.routes";
import paymentsRoutes from "./payments.routes";
import reportsRoutes from "./reports.routes";
import subscriptionsRoutes from "./subscriptions.routes";
import auditRoutes from "./audit.routes";
import { isAdmin, isSuperAdmin } from "../../middlewares/adminAuth";

const router = Router();

router.use("/", authRoutes);
router.use(isAdmin, isSuperAdmin);
router.use("/dashboard", dashboardRoutes);
router.use("/users", usersRoutes);
router.use("/restaurants", restaurantsRoutes);
router.use("/orders", ordersRoutes);
router.use("/payments", paymentsRoutes);
router.use("/reports", reportsRoutes);
router.use("/subscriptions", subscriptionsRoutes);
router.use("/audit-logs", auditRoutes);

export default router;
