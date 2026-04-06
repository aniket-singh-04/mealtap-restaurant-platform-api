import { ENV } from "../config/env";
import { AppError } from "../utils/AppError";
import { normalizeEmail } from "../utils/security";
import { sendMail } from "./mail.service";

type SubmitPlatformContactPayload = {
  email: string;
  phone: string;
  message: string;
};

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const submitPlatformContactService = async (
  payload: SubmitPlatformContactPayload,
) => {
  if (!ENV.PLATFORM_OWNER_EMAIL) {
    throw new AppError("Platform owner email is not configured.", 500);
  }

  const email = normalizeEmail(payload.email);
  const phone = payload.phone.trim();
  const message = payload.message.trim();
  const submittedAt = new Date().toISOString();

  const html = `
    <div style="font-family: Arial, sans-serif; color: #2f241c; line-height: 1.6;">
      <h2 style="margin-bottom: 12px;">New platform contact request</h2>
      <p style="margin: 0 0 16px;">
        A restaurant owner submitted a new message from the platform contact page.
      </p>
      <table cellpadding="0" cellspacing="0" border="0" style="width: 100%; max-width: 640px; border-collapse: collapse;">
        <tr>
          <td style="padding: 10px 0; font-weight: bold; width: 140px;">Sender email</td>
          <td style="padding: 10px 0;">${escapeHtml(email)}</td>
        </tr>
        <tr>
          <td style="padding: 10px 0; font-weight: bold;">Phone number</td>
          <td style="padding: 10px 0;">${escapeHtml(phone)}</td>
        </tr>
        <tr>
          <td style="padding: 10px 0; font-weight: bold;">Submitted at</td>
          <td style="padding: 10px 0;">${escapeHtml(submittedAt)}</td>
        </tr>
      </table>
      <div style="margin-top: 20px; padding: 16px; border: 1px solid #ead8c3; border-radius: 12px; background: #fff7ef;">
        <p style="margin: 0 0 8px; font-weight: bold;">Message</p>
        <p style="margin: 0; white-space: pre-wrap;">${escapeHtml(message)}</p>
      </div>
    </div>
  `;

  const text = [
    "New platform contact request",
    "",
    `Sender email: ${email}`,
    `Phone number: ${phone}`,
    `Submitted at: ${submittedAt}`,
    "",
    "Message:",
    message,
  ].join("\n");

  await sendMail({
    to: ENV.PLATFORM_OWNER_EMAIL,
    subject: `Platform contact request from ${email}`,
    html,
    text,
    replyTo: email,
  });
};
