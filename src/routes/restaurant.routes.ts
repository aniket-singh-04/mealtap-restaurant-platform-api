import { Router } from "express";
import {
  createRestaurant,
  getRestaurantById,
  getAllRestaurants,
  updateRestaurant,
  toggleRestaurantStatus,
} from "../controllers/restaurant.controller";
import { validate } from "../middlewares/validate";
import {
  createRestaurantSchema,
  updateRestaurantSchema,
  toggleRestaurantStatusSchema,
} from "../validators/restaurant.validator";
import { protect } from "../middlewares/auth.middleware";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";
import checkAuth from "../middlewares/auth";

const router = Router();

router.post(
  "/create-restaurant",
  checkAuth,
  authorize(UserRole.RESTRO_OWNER),
  validate(createRestaurantSchema),
  createRestaurant
);

router.get("/", protect, authorize(UserRole.ADMIN), getAllRestaurants);

// router.get("/:restaurantId", protect ,authorize(UserRole.ADMIN), getRestaurantById);
router.get("/:restaurantId", checkAuth ,authorize(UserRole.ADMIN , UserRole.RESTRO_OWNER), getRestaurantById);

router.put(
  "/:restaurantId",
  checkAuth,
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

export default router;
