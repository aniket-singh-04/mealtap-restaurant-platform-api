import type { Request, Response } from "express";
import { submitPlatformContactService } from "../services/contact.service";
import { asyncHandler } from "../utils/asyncHandler";

type SubmitPlatformContactRequest = {
  email: string;
  phone: string;
  message: string;
};

export const submitPlatformContact = asyncHandler(
  async (
    req: Request<Record<string, never>, Record<string, never>, SubmitPlatformContactRequest>,
    res: Response,
  ) => {
    await submitPlatformContactService(req.body);

    res.status(200).json({
      success: true,
      message: "Your message has been sent to the platform owner.",
    });
  },
);
