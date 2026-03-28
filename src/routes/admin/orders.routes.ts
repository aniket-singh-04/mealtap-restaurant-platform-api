import { Router } from "express";
import {
  exceptionCancelAdminOrder,
  getAdminOrderById,
  listAdminOrders,
} from "../../controllers/admin/orders.controller";
import { validate } from "../../middlewares/validate";
import {
  adminExceptionCancelSchema,
  adminOrderIdSchema,
  listAdminOrdersSchema,
} from "../../validators/admin/orders.validator";

const router = Router();

router.get("/", validate(listAdminOrdersSchema), listAdminOrders);
router.get("/:orderId", validate(adminOrderIdSchema), getAdminOrderById);
router.post(
  "/:orderId/exception-cancel",
  validate(adminExceptionCancelSchema),
  exceptionCancelAdminOrder,
);

export default router;
