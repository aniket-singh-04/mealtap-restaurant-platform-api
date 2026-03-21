import { Router } from "express";
import { register, login, authMe, logout, CreateNewUser } from "../controllers/auth.controller";
import { validate } from "../middlewares/validate";
import { registerSchema, loginSchema } from "../validators/auth.validator";
import { authorize } from "../middlewares/authorize";
import { UserRole } from "../types/userType";
import checkAuth from "../middlewares/auth";

const router = Router();

router.post("/register", validate(registerSchema), register); // validation check baki hai register scema me
router.post("/login", validate(loginSchema), login);
router.post("/logout",  logout);
router.post("/createuser",checkAuth, authorize(UserRole.ADMIN, UserRole.RESTRO_OWNER, UserRole.BRANCH_OWNER), CreateNewUser); 
router.get("/me",  authMe);

export default router;
