import { Router } from "express";
import {
  completeRestaurantPaymentConnection,
  createRestaurant,
  getRestaurantPaymentConnection,
  getRestaurantById,
  getAllRestaurants,
  manageRestaurantPaymentConnectionLifecycle,
  previewRestaurantPaymentConnection,
  startRestaurantPaymentConnection,
  updateRestaurant,
  toggleRestaurantStatus,
} from "../controllers/restaurant.controller";
import { validate } from "../middlewares/validate";
import {
  createRestaurantSchema,
  restaurantIdParamSchema,
  restaurantPaymentConnectionLifecycleSchema,
  restaurantPaymentConnectionOnboardSchema,
  restaurantPaymentConnectionPreviewSchema,
  updateRestaurantSchema,
  toggleRestaurantStatusSchema,
} from "../validators/restaurant.validator";
import { protect } from "../middlewares/auth.middleware";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";


const router = Router();

router.post(
  "/create-restaurant",
  protect,
  authorize(UserRole.RESTRO_OWNER),
  validate(createRestaurantSchema),
  createRestaurant
);

router.get("/", protect, authorize(UserRole.ADMIN), getAllRestaurants);

// router.get("/:restaurantId", protect ,authorize(UserRole.ADMIN), getRestaurantById);
router.get("/:restaurantId", protect, authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER), getRestaurantById);

router.put(
  "/:restaurantId",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  validate(updateRestaurantSchema),
  updateRestaurant
);

router.patch(
  "/:restaurantId/status",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  validate(toggleRestaurantStatusSchema),
  toggleRestaurantStatus
);

router.get(
  "/:restaurantId/payment-connection",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  validate(restaurantIdParamSchema),
  getRestaurantPaymentConnection,
);

router.post(
  "/:restaurantId/payment-connection/preview",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  validate(restaurantPaymentConnectionPreviewSchema),
  previewRestaurantPaymentConnection,
);

router.post(
  "/:restaurantId/payment-connection/onboard",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  validate(restaurantPaymentConnectionOnboardSchema),
  startRestaurantPaymentConnection,
);

router.post(
  "/:restaurantId/payment-connection/complete",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  validate(restaurantIdParamSchema),
  completeRestaurantPaymentConnection,
);

router.post(
  "/:restaurantId/payment-connection/lifecycle",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  validate(restaurantPaymentConnectionLifecycleSchema),
  manageRestaurantPaymentConnectionLifecycle,
);

export default router;
