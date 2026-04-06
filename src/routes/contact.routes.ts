import { Router } from "express";
import rateLimit from "express-rate-limit";
import { submitPlatformContact } from "../controllers/contact.controller";
import { validate } from "../middlewares/validate";
import { submitPlatformContactSchema } from "../validators/contact.validator";
import { normalizeEmail } from "../utils/security";

const router = Router();

const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email =
      typeof req.body?.email === "string" && req.body.email.trim()
        ? normalizeEmail(req.body.email)
        : "anonymous";
    const phone =
      typeof req.body?.phone === "string" && req.body.phone.trim()
        ? req.body.phone.replace(/\D/g, "")
        : "phone";

    return `${req.ip ?? "unknown"}:${email}:${phone}`;
  },
});

router.post("/platform-owner", contactLimiter, validate(submitPlatformContactSchema), submitPlatformContact);

export default router;
