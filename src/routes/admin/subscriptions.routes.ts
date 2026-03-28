import { Router } from "express";
import {
  listAdminSubscriptions,
  updateAdminSubscriptionOverride,
} from "../../controllers/admin/subscriptions.controller";
import { validate } from "../../middlewares/validate";
import {
  adminSubscriptionOverrideSchema,
  listAdminSubscriptionsSchema,
} from "../../validators/admin/subscriptions.validator";

const router = Router();

router.get("/", validate(listAdminSubscriptionsSchema), listAdminSubscriptions);
router.patch(
  "/:subscriptionId/override",
  validate(adminSubscriptionOverrideSchema),
  updateAdminSubscriptionOverride,
);

export default router;
