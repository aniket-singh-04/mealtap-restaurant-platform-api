import { Router } from "express";
import {
  createPayment,
  confirmPayment,
  failPayment,
  listOrderPayments,
  razorpayWebhook,
  refundPayment,
} from "../controllers/payment.controller";
import { protect } from "../middlewares/auth.middleware";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";

const router = Router();

router.post("/webhooks/razorpay", razorpayWebhook);

router.get(
  "/orders/:orderId",
  protect,
  listOrderPayments,
);

router.post(
  "/orders/:orderId",
  protect,
  createPayment,
);

router.patch("/:paymentId/confirm", protect, confirmPayment);
router.patch("/:paymentId/fail", protect, failPayment);
router.patch(
  "/:paymentId/refund",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER),
  refundPayment,
);

export default router;
