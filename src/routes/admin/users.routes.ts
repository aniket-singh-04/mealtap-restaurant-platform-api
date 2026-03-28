import { Router } from "express";
import {
  listAdminUsers,
  softDeleteAdminUser,
  updateAdminUserStatus,
} from "../../controllers/admin/users.controller";
import { validate } from "../../middlewares/validate";
import {
  adminUserDeleteSchema,
  adminUserStatusSchema,
  listAdminUsersSchema,
} from "../../validators/admin/users.validator";

const router = Router();

router.get("/", validate(listAdminUsersSchema), listAdminUsers);
router.patch("/:userId/status", validate(adminUserStatusSchema), updateAdminUserStatus);
router.delete("/:userId", validate(adminUserDeleteSchema), softDeleteAdminUser);

export default router;
