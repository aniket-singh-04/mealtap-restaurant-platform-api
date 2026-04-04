import crypto from "crypto";
import { ENV } from "../config/env";
import { AppError } from "./AppError";

const safeCompare = (left: string, right: string) => {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
};

const digest = (payload: string, secret: string) =>
  crypto.createHmac("sha256", secret).update(payload).digest("hex");

const requireSecret = (secret: string | undefined, message: string) => {
  if (!secret) {
    throw new AppError(message, 503);
  }

  return secret;
};

export const verifyRazorpayPaymentSignature = (input: {
  orderId: string;
  paymentId: string;
  signature: string;
  secret?: string;
}) => {
  const secret = requireSecret(
    input.secret ?? ENV.RAZORPAY_SECRET,
    "Razorpay payment verification is not configured.",
  );

  const expectedSignature = digest(
    `${input.orderId}|${input.paymentId}`,
    secret,
  );

  return safeCompare(expectedSignature, input.signature);
};

export const verifyRazorpaySubscriptionSignature = (input: {
  subscriptionId: string;
  paymentId: string;
  signature: string;
  secret?: string;
}) => {
  const secret = requireSecret(
    input.secret ?? ENV.RAZORPAY_SECRET,
    "Razorpay subscription verification is not configured.",
  );

  const expectedSignature = digest(
    `${input.paymentId}|${input.subscriptionId}`,
    secret,
  );

  return safeCompare(expectedSignature, input.signature);
};

export const verifyRazorpayWebhookSignaturePayload = (input: {
  rawBody: string;
  signature: string;
  secret?: string;
}) => {
  const secret = requireSecret(
    input.secret ?? ENV.RAZORPAY_WEBHOOK_SECRET,
    "Razorpay webhook verification is not configured.",
  );

  const expectedSignature = digest(input.rawBody, secret);
  return safeCompare(expectedSignature, input.signature);
};
