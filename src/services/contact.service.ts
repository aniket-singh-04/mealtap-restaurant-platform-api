import { ENV } from "../config/env";
import { AppError } from "../utils/AppError";
import {
  buildNotificationEmailTemplate,
  escapeEmailHtml,
  getEmailAppUrl,
  getEmailBrandName,
} from "../utils/emailTemplate";
import { normalizeEmail } from "../utils/security";
import { sendMail } from "./mail.service";

type SubmitPlatformContactPayload = {
  email: string;
  phone: string;
  message: string;
};

export const submitPlatformContactService = async (
  payload: SubmitPlatformContactPayload,
) => {
  if (!ENV.PLATFORM_OWNER_EMAIL) {
    throw new AppError("Platform owner email is not configured.", 500);
  }

  const email = normalizeEmail(payload.email);
  const phone = payload.phone.trim();
  const message = payload.message.trim();
  const brandName = getEmailBrandName();
  const submittedAt = new Date();
  const submittedAtLabel = new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(submittedAt);
  const safeEmail = escapeEmailHtml(email);
  const safePhone = escapeEmailHtml(phone);

  const html = buildNotificationEmailTemplate({
    preheader: `New platform contact request from ${email}.`,
    eyebrow: "Platform inbox",
    title: "New contact request",
    intro: "A restaurant owner submitted a message from the platform contact form.",
    details: [
      {
        label: "Sender email",
        valueHtml: `<a href="mailto:${safeEmail}" style="color: #26435F; text-decoration: none;">${safeEmail}</a>`,
      },
      {
        label: "Phone",
        valueHtml: `<a href="tel:${safePhone}" style="color: #26435F; text-decoration: none;">${safePhone}</a>`,
      },
      {
        label: "Received",
        value: submittedAtLabel,
      },
    ],
    messageTitle: "Customer message",
    message,
    action: {
      label: "Reply to sender",
      href: `mailto:${email}`,
    },
    note: "Replies will go directly to the sender's email address.",
    footerNote: `${brandName} platform notification.`,
  });

  const text = [
    "New platform contact request",
    "",
    `Sender email: ${email}`,
    `Phone number: ${phone}`,
    `Received at: ${submittedAtLabel}`,
    "",
    "Message:",
    message,
    "",
    `Platform: ${getEmailAppUrl()}`,
  ].join("\n");

  await sendMail({
    to: ENV.PLATFORM_OWNER_EMAIL,
    subject: `Platform contact request from ${email}`,
    html,
    text,
    replyTo: email,
  });
};
