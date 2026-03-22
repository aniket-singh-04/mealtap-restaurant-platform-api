import { Router } from "express";
import {
  getUsersByRestaurant,
  updateOwnAccount,
  updateUserById,
} from "../controllers/user.controller";
import { authorize } from "../middlewares/authorize";
import { validate } from "../middlewares/validate";
import { UserRole } from "../types/userType";
import {
  updateManagedUserSchema,
  updateOwnAccountSchema,
} from "../validators/user.validator";

const router = Router();

router.get("/", authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER), getUsersByRestaurant);
router.patch("/me", validate(updateOwnAccountSchema), updateOwnAccount);
router.put(
  "/:userId",
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  validate(updateManagedUserSchema),
  updateUserById,
);

export default router;
