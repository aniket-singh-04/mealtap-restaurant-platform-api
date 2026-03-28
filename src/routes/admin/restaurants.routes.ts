import { Router } from "express";
import {
  getAdminRestaurantById,
  getAdminRestaurantMetrics,
  listAdminRestaurants,
  reviewAdminRestaurant,
  updateAdminRestaurantSuspension,
} from "../../controllers/admin/restaurants.controller";
import { validate } from "../../middlewares/validate";
import {
  adminRestaurantIdSchema,
  adminRestaurantReviewSchema,
  adminRestaurantSuspensionSchema,
  listAdminRestaurantsSchema,
} from "../../validators/admin/restaurants.validator";

const router = Router();

router.get("/", validate(listAdminRestaurantsSchema), listAdminRestaurants);
router.get("/:restaurantId", validate(adminRestaurantIdSchema), getAdminRestaurantById);
router.get(
  "/:restaurantId/metrics",
  validate(adminRestaurantIdSchema),
  getAdminRestaurantMetrics,
);
router.patch(
  "/:restaurantId/review",
  validate(adminRestaurantReviewSchema),
  reviewAdminRestaurant,
);
router.patch(
  "/:restaurantId/suspension",
  validate(adminRestaurantSuspensionSchema),
  updateAdminRestaurantSuspension,
);

export default router;
