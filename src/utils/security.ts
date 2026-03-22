import crypto from "crypto";

export const sha256 = (value: string) =>
  crypto.createHash("sha256").update(value).digest("hex");

export const generateOpaqueToken = (size = 48) =>
  crypto.randomBytes(size).toString("hex");

export const normalizeEmail = (email: string) =>
  email.trim().toLowerCase();

export const slugify = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
