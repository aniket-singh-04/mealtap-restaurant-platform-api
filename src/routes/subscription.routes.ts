import { Router } from "express";
import { authorize } from "../middlewares/authorize";
import { protect } from "../middlewares/auth.middleware";
import { UserRole } from "../types/userType";
import {
  getCurrentSubscription,
  getSubscriptionHistory,
  initiateSubscription,
  listSubscriptionPlans,
  startTrialSubscription,
  subscriptionWebhook,
  verifySubscription,
} from "../controllers/subscription.controller";

const router = Router();

router.post("/webhooks/razorpay", subscriptionWebhook);

router.get(
  "/plans",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  listSubscriptionPlans,
);
router.post(
  "/trial/start",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  startTrialSubscription,
);
router.post(
  "/initiate",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  initiateSubscription,
);
router.post(
  "/verify",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  verifySubscription,
);
router.get(
  "/current",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  getCurrentSubscription,
);
router.get(
  "/history",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  getSubscriptionHistory,
);

export default router;
