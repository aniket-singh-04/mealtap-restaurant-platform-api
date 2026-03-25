import crypto from "crypto";
import { ENV } from "../config/env";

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

export const verifyRazorpayPaymentSignature = (input: {
  orderId: string;
  paymentId: string;
  signature: string;
  secret?: string;
}) => {
  const secret = input.secret ?? ENV.RAZORPAY_SECRET;
  if (!secret) {
    return true;
  }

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
  const secret = input.secret ?? ENV.RAZORPAY_SECRET;
  if (!secret) {
    return true;
  }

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
  const secret = input.secret ?? ENV.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    return true;
  }

  const expectedSignature = digest(input.rawBody, secret);
  return safeCompare(expectedSignature, input.signature);
};
