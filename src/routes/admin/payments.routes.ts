import { Router } from "express";
import {
  getAdminPaymentById,
  listAdminPayments,
  refundAdminPayment,
} from "../../controllers/admin/payments.controller";
import { validate } from "../../middlewares/validate";
import {
  adminManualRefundSchema,
  adminPaymentIdSchema,
  listAdminPaymentsSchema,
} from "../../validators/admin/payments.validator";

const router = Router();

router.get("/", validate(listAdminPaymentsSchema), listAdminPayments);
router.get("/:paymentAttemptId", validate(adminPaymentIdSchema), getAdminPaymentById);
router.post(
  "/:paymentAttemptId/refund",
  validate(adminManualRefundSchema),
  refundAdminPayment,
);

export default router;
