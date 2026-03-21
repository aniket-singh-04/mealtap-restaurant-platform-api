import { Router } from "express";
import {
  createPayment,
  confirmPayment,
  refundPayment,
} from "../controllers/payment.controller";

const router = Router();

// POST /payments
router.post("/", createPayment);

// PATCH /payments/:paymentId/confirm
router.patch("/:paymentId/confirm", confirmPayment);

// PATCH /payments/:paymentId/refund
router.patch("/:paymentId/refund", refundPayment);

export default router;
