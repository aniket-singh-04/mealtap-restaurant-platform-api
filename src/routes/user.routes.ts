import { Router } from "express";
import { getUsersByRestaurant, updateUserById } from "../controllers/user.controller";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";

const router = Router();

router.get("/", authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER), getUsersByRestaurant);
router.put("/:userId", authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER), updateUserById);

export default router;
