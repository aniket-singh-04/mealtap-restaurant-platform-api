import { Router } from "express";
import { validate } from "../middlewares/validate";
import {
  advanceOrderStatus,
  cancelOrder,
  confirmCash,
  createOrder,
  getBranchOrders,
  getOrderById,
  modifyOrder,
} from "../controllers/order.controller";
import {
  advanceOrderSchema,
  createOrderSchema,
  modifyOrderSchema,
  orderIdParamSchema,
} from "../validators/order.validator";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";
import { protect } from "../middlewares/auth.middleware";

const router = Router();

router.post("/", protect, validate(createOrderSchema), createOrder);

router.get("/:orderId", protect, validate(orderIdParamSchema), getOrderById);
router.patch("/:orderId", protect, validate(modifyOrderSchema), modifyOrder);

router.post("/:orderId/cancel", protect, validate(orderIdParamSchema), cancelOrder);

router.get(
  "/branch/:branchId",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER, UserRole.STAFF),
  getBranchOrders,
);

router.patch(
  "/:orderId/state",
  protect,
  authorize(UserRole.ADMIN, UserRole.STAFF),
  validate(advanceOrderSchema),
  advanceOrderStatus
);

router.post(
  "/:orderId/confirm-cash",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER, UserRole.STAFF),
  validate(orderIdParamSchema),
  confirmCash,
);

export default router;
