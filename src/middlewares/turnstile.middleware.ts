import type { Request, Response, NextFunction } from "express";
import { ENV } from "../config/env";
import { AppError } from "../utils/AppError";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Express middleware that verifies a Cloudflare Turnstile token.
 *
 * Expects `req.body.turnstileToken` to contain the token string generated
 * by the frontend widget.  Calls the Turnstile Site-Verify API and rejects
 * the request with 403 if the token is missing, invalid, or expired.
 *
 * When `TURNSTILE_SECRET_KEY` is not set the check is skipped so local
 * development works without a Cloudflare account.
 */
export const verifyTurnstile = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  /* Skip in environments where Turnstile is not configured. */
  if (!ENV.TURNSTILE_SECRET_KEY) {
    return next();
  }

  const token: unknown = req.body?.turnstileToken;

  if (!token || typeof token !== "string" || token.trim().length === 0) {
    throw new AppError(
      "Bot verification is required. Please complete the security challenge.",
      403,
    );
  }

  try {
    const response = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: ENV.TURNSTILE_SECRET_KEY,
        response: token.trim(),
        remoteip: req.ip,
      }),
    });

    const result = (await response.json()) as { success: boolean; "error-codes"?: string[] };

    if (!result.success) {
      console.warn(
        "[Turnstile] verification failed:",
        result["error-codes"]?.join(", ") ?? "unknown",
      );
      throw new AppError(
        "Bot verification failed. Please refresh the page and try again.",
        403,
      );
    }
  } catch (error) {
    if (error instanceof AppError) throw error;

    console.error("[Turnstile] network error:", error);
    throw new AppError(
      "Could not verify bot protection. Please try again shortly.",
      502,
    );
  }

  next();
};
