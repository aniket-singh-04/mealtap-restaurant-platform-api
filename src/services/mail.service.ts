import nodemailer from "nodemailer";
import { ENV } from "../config/env";

const transport = ENV.SMTP_HOST
  ? nodemailer.createTransport({
      host: ENV.SMTP_HOST,
      port: ENV.SMTP_PORT,
      secure: ENV.SMTP_PORT === 465,
      auth: ENV.SMTP_USER
        ? {
            user: ENV.SMTP_USER,
            pass: ENV.SMTP_PASS,
          }
        : undefined,
    })
  : nodemailer.createTransport({
      jsonTransport: true,
    });

export const sendMail = async (payload: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
}) =>
  transport.sendMail({
    from: ENV.EMAIL_FROM,
    ...payload,
  });
