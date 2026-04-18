import crypto from "crypto";

export const sha256 = (value: string) =>
  crypto.createHash("sha256").update(value).digest("hex");

export const generateOpaqueToken = (size = 48) =>
  crypto.randomBytes(size).toString("hex");

export const normalizeEmail = (email: string) =>
  email.trim().toLowerCase();

export const normalizeWhitespace = (value: string) =>
  // eslint-disable-next-line no-control-regex
  value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();

export const normalizeOptionalText = (value?: string | null) => {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = normalizeWhitespace(value);
  return normalized || undefined;
};

export const normalizeAlphaNumericCode = (value: string) =>
  normalizeWhitespace(value).toUpperCase();

export const normalizeDigits = (value: string) =>
  value.replace(/\D/g, "");

export const slugify = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
