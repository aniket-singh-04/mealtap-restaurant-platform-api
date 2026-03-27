import { Router } from "express";
import {
  createOwnAvatarUploadUrl,
  getUsersByRestaurant,
  saveOwnAvatar,
  updateOwnAccount,
  updateUserById,
} from "../controllers/user.controller";
import { authorize } from "../middlewares/authorize";
import { validate } from "../middlewares/validate";
import { UserRole } from "../types/userType";
import {
  createAvatarUploadUrlSchema,
  saveAvatarSchema,
  updateManagedUserSchema,
  updateOwnAccountSchema,
} from "../validators/user.validator";
import { protect } from "../middlewares/auth.middleware";

const router = Router();

router.get("/", protect, authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER), getUsersByRestaurant);
router.patch("/me", protect, validate(updateOwnAccountSchema), updateOwnAccount);
router.post("/me/avatar/presign", protect, validate(createAvatarUploadUrlSchema), createOwnAvatarUploadUrl);
router.patch("/me/avatar", protect, validate(saveAvatarSchema), saveOwnAvatar);
router.put(
  "/:userId",
  protect,
  authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER),
  validate(updateManagedUserSchema),
  updateUserById,
);

export default router;
