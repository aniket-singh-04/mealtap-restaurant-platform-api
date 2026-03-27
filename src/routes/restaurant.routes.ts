import { Router } from "express";
import {
  completeRestaurantPaymentConnection,
  createRestaurant,
  getRestaurantPaymentConnection,
  getRestaurantById,
  getAllRestaurants,
  startRestaurantPaymentConnection,
  updateRestaurant,
  toggleRestaurantStatus,
} from "../controllers/restaurant.controller";
import { validate } from "../middlewares/validate";
import {
  createRestaurantSchema,
  restaurantIdParamSchema,
  restaurantPaymentConnectionOnboardSchema,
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

export default router;
