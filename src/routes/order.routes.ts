import { Router } from "express";
import { validate } from "../middlewares/validate";
import {
  advanceOrderStatus,
  cancelOrder,
  confirmCash,
  createOrder,
  getBranchOrders,
  getOrderById,
  getMyOrders,
  getRestaurantOrders,
  modifyOrder,
} from "../controllers/order.controller";
import {
  advanceOrderSchema,
  cancelOrderSchema,
  createOrderSchema,
  modifyOrderSchema,
  orderIdParamSchema,
} from "../validators/order.validator";
import { authorize } from "../middlewares/authorize";
import { ensureOperationalRestaurantAccess } from "../middlewares/subscription-access.middleware";
import { UserRole } from "../types/userType";
import { protect } from "../middlewares/auth.middleware";

const router = Router();

router.post("/", protect, validate(createOrderSchema), createOrder);
router.get("/my", protect, getMyOrders);
router.get(
  "/restaurant/:restaurantId",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  ensureOperationalRestaurantAccess,
  getRestaurantOrders,
);
router.get(
  "/branch/:branchId",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER, UserRole.STAFF),
  ensureOperationalRestaurantAccess,
  getBranchOrders,
);

router.get("/:orderId", protect, validate(orderIdParamSchema), getOrderById);
router.patch("/:orderId", protect, validate(modifyOrderSchema), modifyOrder);
router.post("/:orderId/cancel", protect, validate(cancelOrderSchema), cancelOrder);

router.patch(
  "/:orderId/state",
  protect,
  authorize(UserRole.ADMIN, UserRole.STAFF),
  ensureOperationalRestaurantAccess,
  validate(advanceOrderSchema),
  advanceOrderStatus
);

router.post(
  "/:orderId/confirm-cash",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER, UserRole.STAFF),
  ensureOperationalRestaurantAccess,
  validate(orderIdParamSchema),
  confirmCash,
);

export default router;
