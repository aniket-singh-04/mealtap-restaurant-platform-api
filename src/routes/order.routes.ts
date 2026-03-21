import { Router } from "express";
import { validate } from "../middlewares/validate";
import {
  advanceOrderStatus,
  cancelOrder,
  completePayment,
  createOrder,
  deleteOrder,
  modifyOrder,
} from "../controllers/order.controller";
import {
  advanceOrderSchema,
  createOrderSchema,
} from "../validators/order.validator";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";

const router = Router();

router.post("/", validate(createOrderSchema), createOrder);

router.patch("/:orderId", modifyOrder);

router.post("/:orderId/cancel", cancelOrder);

router.delete("/:orderId", authorize(UserRole.ADMIN), deleteOrder);

router.patch(
  "/:orderId/state",
  authorize(UserRole.ADMIN, UserRole.STAFF),
  validate(advanceOrderSchema),
  advanceOrderStatus
);

router.post("/:orderId/payment", completePayment);

export default router;
