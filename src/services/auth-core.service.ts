import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { Request } from "express";
import { randomInt, randomUUID } from "crypto";
import { Types } from "mongoose";
import { ENV } from "../config/env";
import { EmailVerificationTokenModel } from "../model/emailVerificationToken.model";
import { OtpChallengeModel } from "../model/otpChallenge.model";
import Session from "../model/session.model";
import { UserModel } from "../model/user.model";
import { IUser, UserRole, UserStatus } from "../types/userType";
import { AppError } from "../utils/AppError";
import {
  buildActionEmailTemplate,
  buildOtpEmailTemplate,
  getEmailAppUrl,
  getEmailBrandName,
} from "../utils/emailTemplate";
import { normalizeEmail, sha256, generateOpaqueToken } from "../utils/security";
import { createManagedUserService } from "./user.service";
import { sendMail } from "./mail.service";
import { getSignedReadUrl } from "./s3.service";

type AccessTokenPayload = {
  userId: string;
  sessionId: string;
  role: UserRole;
  restroId?: string;
  branchIds?: string[];
};

type RefreshTokenPayload = {
  userId: string;
  sessionId: string;
  jti: string;
};

const ACCESS_ISSUER = `${ENV.APP_NAME}-access`;
const REFRESH_ISSUER = `${ENV.APP_NAME}-refresh`;
const EMAIL_LINK_TTL_MINUTES = 30;

const getExpiryDate = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);
const getOtpExpiryDate = () => new Date(Date.now() + ENV.OTP_TTL_MINUTES * 60 * 1000);

const buildOtpCode = () => randomInt(0, 1_000_000).toString().padStart(6, "0");

const maskEmail = (email: string) => {
  const [localPart, domain] = email.split("@");
  if (!localPart || !domain) {
    return email;
  }

  if (localPart.length <= 2) {
    return `${localPart[0] ?? "*"}*@${domain}`;
  }

  return `${localPart[0]}${"*".repeat(Math.max(localPart.length - 2, 1))}${localPart.slice(-1)}@${domain}`;
};

const getScopedAvatarUrl = async (userId: string, s3Key?: string) => {
  const normalizedKey = s3Key?.trim();
  if (!normalizedKey || !normalizedKey.startsWith(`users/${userId}/avatar/`)) {
    return "";
  }

  return getSignedReadUrl(normalizedKey);
};

const normalizeJwtError = (
  error: unknown,
  messages: {
    expired: string;
    invalid: string;
  },
) => {
  if (error instanceof AppError) {
    return error;
  }

  if (error instanceof Error) {
    if (error.name === "TokenExpiredError") {
      return new AppError(messages.expired, 401);
    }

    if (error.name === "JsonWebTokenError" || error.name === "NotBeforeError") {
      return new AppError(messages.invalid, 401);
    }

    return error;
  }

  return new AppError(messages.invalid, 401);
};

const getRequestFingerprint = (req: Request) => ({
  userAgentHash: req.headers["user-agent"] ? sha256(String(req.headers["user-agent"])) : undefined,
  ipHash: req.ip ? sha256(req.ip) : undefined,
});

const sendOtpMail = async (input: {
  to: string;
  otp: string;
  subject: string;
  introText: string;
}) => {
  const brandName = getEmailBrandName();
  const expiresInText = `${ENV.OTP_TTL_MINUTES} minutes`;

  await sendMail({
    to: input.to,
    subject: input.subject || `Your ${brandName} verification code`,
    text: [
      `${brandName} verification code`,
      "",
      input.introText || "Use the one-time passcode below to continue.",
      "",
      `Code: ${input.otp}`,
      `Expires in: ${expiresInText}`,
      "",
      "If you did not request this code, you can safely ignore this email.",
      "",
      getEmailAppUrl(),
    ].join("\n"),
    html: buildOtpEmailTemplate({
      preheader: `${input.otp} is your ${brandName} verification code.`,
      eyebrow: "Account security",
      title: "Your verification code",
      intro:
        input.introText || "Use the one-time passcode below to continue securely.",
      code: input.otp,
      expiresInText,
      note: "If you did not request this code, you can safely ignore this email.",
    }),
  });
};

const createOtpChallenge = async (input: {
  userId?: Types.ObjectId;
  purpose: "REGISTER" | "LOGIN" | "PASSWORD_CHANGE";
  email: string;
  pendingUser?: {
    name: string;
    email: string;
    phone?: string;
    passwordHash: string;
    role: UserRole;
    gstNumber?: string;
  };
  metadata?: Record<string, unknown>;
}) => {
  const otp = buildOtpCode();
  await OtpChallengeModel.deleteMany({
    email: input.email,
    purpose: input.purpose,
    consumedAt: null,
  });

  const challenge = await OtpChallengeModel.create({
    ...(input.userId ? { userId: input.userId } : {}),
    purpose: input.purpose,
    email: input.email,
    codeHash: sha256(otp),
    expiresAt: getOtpExpiryDate(),
    ...(input.pendingUser ? { pendingUser: input.pendingUser } : {}),
    metadata: input.metadata ?? {},
  });

  return {
    challenge,
    otp,
  };
};

const consumeOtpChallenge = async (input: {
  challengeId: string;
  otp: string;
  purpose: "REGISTER" | "LOGIN" | "PASSWORD_CHANGE";
}) => {
  if (!Types.ObjectId.isValid(input.challengeId)) {
    throw new AppError("Invalid challengeId", 400);
  }

  const now = new Date();
  const codeHash = sha256(input.otp.trim());

  const consumedChallenge = await OtpChallengeModel.findOneAndUpdate(
    {
      _id: input.challengeId,
      purpose: input.purpose,
      consumedAt: null,
      expiresAt: { $gt: now },
      codeHash,
      attempts: { $lt: 5 },
    },
    {
      $set: { consumedAt: now },
      $inc: { attempts: 1 },
    },
    { new: true },
  );

  if (consumedChallenge) {
    return consumedChallenge;
  }

  const challenge = await OtpChallengeModel.findById(input.challengeId);

  if (!challenge || challenge.purpose !== input.purpose) {
    throw new AppError("OTP challenge not found", 404);
  }

  if (challenge.consumedAt) {
    throw new AppError("OTP already used", 400);
  }

  if (challenge.expiresAt.getTime() <= Date.now()) {
    throw new AppError("OTP has expired", 400);
  }

  const maxAttempts = challenge.maxAttempts ?? 5;
  if ((challenge.attempts ?? 0) >= maxAttempts) {
    throw new AppError("Too many invalid OTP attempts. Request a new code.", 429);
  }

  const incremented = await OtpChallengeModel.findOneAndUpdate(
    {
      _id: challenge._id,
      consumedAt: null,
      attempts: { $lt: maxAttempts },
    },
    {
      $inc: { attempts: 1 },
    },
    { new: true },
  );

  if (!incremented || (incremented.attempts ?? 0) > maxAttempts) {
    throw new AppError("Too many invalid OTP attempts. Request a new code.", 429);
  }

  throw new AppError("Invalid OTP", 400);
};

const buildAccessPayload = (user: {
  _id: Types.ObjectId;
  role: UserRole;
  restroId?: Types.ObjectId;
  branchIds?: Types.ObjectId[] | null;
}, sessionId: string): AccessTokenPayload => ({
  userId: user._id.toString(),
  sessionId,
  role: user.role,
  ...(user.restroId ? { restroId: user.restroId.toString() } : {}),
  ...(user.branchIds ? { branchIds: user.branchIds.map((id) => id.toString()) } : {}),
});

const signAccessToken = (payload: AccessTokenPayload) =>
  jwt.sign(payload, ENV.JWT_ACCESS_SECRET, {
    expiresIn: `${ENV.ACCESS_TOKEN_TTL_MINUTES}m`,
    issuer: ACCESS_ISSUER,
  });

const signRefreshToken = (payload: RefreshTokenPayload) =>
  jwt.sign(payload, ENV.JWT_REFRESH_SECRET, {
    expiresIn: `${ENV.REFRESH_TOKEN_TTL_DAYS}d`,
    issuer: REFRESH_ISSUER,
  });

export const serializeUser = async (user: {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  restroId?: Types.ObjectId;
  branchIds?: Array<Types.ObjectId | { _id: Types.ObjectId; name?: string }> | null;
  gstNumber?: string;
  avatar?: {
    s3Key?: string;
  };
  emailVerifiedAt?: Date | null;
  status?: UserStatus;
}) => ({
  id: user._id.toString(),
  _id: user._id.toString(),
  name: user.name,
  email: user.email,
  phone: user.phone ?? "",
  role: user.role,
  restroId: user.restroId?.toString() ?? null,
  branchIds: (user.branchIds ?? []).map((branch) =>
    branch instanceof Types.ObjectId
      ? { _id: branch.toString(), name: branch.toString() }
      : { _id: branch._id.toString(), name: branch.name ?? "Branch" },
  ),
  gstNumber: user.gstNumber,
  imageUrl: await getScopedAvatarUrl(user._id.toString(), user.avatar?.s3Key),
  emailVerifiedAt: user.emailVerifiedAt ?? null,
  status: user.status ?? UserStatus.ACTIVE,
});

const assertUniqueUserEmail = async (email: string, excludeUserId?: string) => {
  const existingUser = await UserModel.findOne({
    email,
    ...(excludeUserId ? { _id: { $ne: new Types.ObjectId(excludeUserId) } } : {}),
  }).lean();

  if (existingUser) {
    throw new AppError("Email already exists.", 400);
  }
};

const assertUniqueUserPhone = async (phone: string, excludeUserId?: string) => {
  if (!phone.trim()) {
    return;
  }

  const existingUser = await UserModel.findOne({
    phone: phone.trim(),
    ...(excludeUserId ? { _id: { $ne: new Types.ObjectId(excludeUserId) } } : {}),
  }).lean();

  if (existingUser) {
    throw new AppError("Phone number already exists.", 400);
  }
};

const loadUserForAuthPayload = (userId: string) => UserModel.findById(userId);

const sendVerificationEmail = async (input: {
  userId: string;
  email: string;
  purpose: "EMAIL_VERIFICATION" | "ACCOUNT_UPDATE" | "PASSWORD_RESET";
  subject: string;
  introText: string;
  pendingName?: string;
  pendingEmail?: string;
  pendingPhone?: string;
  pendingPasswordHash?: string;
}) => {
  const brandName = getEmailBrandName();
  const rawToken = generateOpaqueToken(24);
  await EmailVerificationTokenModel.deleteMany({
    userId: input.userId,
    consumedAt: null,
    purpose: input.purpose,
  });

  await EmailVerificationTokenModel.create({
    userId: input.userId,
    tokenHash: sha256(rawToken),
    expiresAt: new Date(Date.now() + EMAIL_LINK_TTL_MINUTES * 60 * 1000),
    purpose: input.purpose,
    ...(input.pendingName !== undefined ? { pendingName: input.pendingName } : {}),
    ...(input.pendingEmail !== undefined ? { pendingEmail: input.pendingEmail } : {}),
    ...(input.pendingPhone !== undefined ? { pendingPhone: input.pendingPhone } : {}),
    ...(input.pendingPasswordHash !== undefined
      ? { pendingPasswordHash: input.pendingPasswordHash }
      : {}),
  });

  const targetPath =
    input.purpose === "PASSWORD_RESET" ? "/reset-password" : "/verify-email";
  const verificationUrl = `${getEmailAppUrl(targetPath)}?userId=${input.userId}&token=${rawToken}`;
  const templateByPurpose = {
    EMAIL_VERIFICATION: {
      eyebrow: "Email verification",
      title: "Verify your email address",
      actionLabel: "Verify email",
      opensLabel: "Verification page",
      note: "If you did not create this account, you can safely ignore this email.",
    },
    ACCOUNT_UPDATE: {
      eyebrow: "Account security",
      title: "Approve your account changes",
      actionLabel: "Approve changes",
      opensLabel: "Verification page",
      note: "If you did not request these changes, reset your password and review your account activity.",
    },
    PASSWORD_RESET: {
      eyebrow: "Password reset",
      title: "Create a new password",
      actionLabel: "Reset password",
      opensLabel: "Password reset page",
      note: "If you did not request a password reset, your current password will remain unchanged.",
    },
  } as const;
  const emailTemplate = templateByPurpose[input.purpose];

  await sendMail({
    to: input.email,
    subject: input.subject || `${emailTemplate.title} - ${brandName}`,
    text: [
      `${emailTemplate.title} - ${brandName}`,
      "",
      input.introText || "Use the secure link below to continue.",
      "",
      verificationUrl,
      "",
      `This link expires in ${EMAIL_LINK_TTL_MINUTES} minutes.`,
      "",
      emailTemplate.note,
      "",
      getEmailAppUrl(),
    ].join("\n"),
    html: buildActionEmailTemplate({
      preheader: `${emailTemplate.title} with a secure link from ${brandName}.`,
      eyebrow: emailTemplate.eyebrow,
      title: emailTemplate.title,
      intro: input.introText || "Use the secure link below to continue.",
      details: [
        { label: "Link expires in", value: `${EMAIL_LINK_TTL_MINUTES} minutes` },
        { label: "Opens", value: emailTemplate.opensLabel },
      ],
      action: {
        label: emailTemplate.actionLabel,
        href: verificationUrl,
      },
      note: emailTemplate.note,
    }),
  });
};

const createSessionPair = async (req: Request, user: {
  _id: Types.ObjectId;
  role: UserRole;
  restroId?: Types.ObjectId;
  branchIds?: Types.ObjectId[] | null;
}) => {
  const activeSessions = await Session.find({
    userId: user._id,
    revokedAt: null,
  }).sort({ createdAt: 1 });

  if (activeSessions.length >= 5) {
    const excessSessionIds = activeSessions
      .slice(0, activeSessions.length - 4)
      .map((s) => s._id);
    if (excessSessionIds.length > 0) {
      await Session.updateMany(
        { _id: { $in: excessSessionIds } },
        { $set: { revokedAt: new Date() } },
      );
    }
  }

  const jti = randomUUID();
  const expiresAt = getExpiryDate(ENV.REFRESH_TOKEN_TTL_DAYS);
  const session = await Session.create({
    userId: user._id,
    refreshTokenHash: "pending",
    jti,
    expiresAt,
    ...getRequestFingerprint(req),
  });

  const refreshToken = signRefreshToken({
    userId: user._id.toString(),
    sessionId: session._id.toString(),
    jti,
  });

  session.refreshTokenHash = sha256(refreshToken);
  await session.save();

  const accessToken = signAccessToken(buildAccessPayload(user, session._id.toString()));

  return {
    sessionId: session._id.toString(),
    accessToken,
    refreshToken,
  };
};

export const generateToken = (payload: { userId: string; sessionId: string }) =>
  signAccessToken({
    ...payload,
    role: UserRole.CUSTOMER,
  });

export const verifyAccessToken = (token: string) => {
  try {
    return jwt.verify(token, ENV.JWT_ACCESS_SECRET, {
      issuer: ACCESS_ISSUER,
    }) as AccessTokenPayload;
  } catch (error) {
    throw normalizeJwtError(error, {
      expired: "Unauthorized",
      invalid: "Unauthorized",
    });
  }
};

export const verifyRefreshToken = (token: string) => {
  try {
    return jwt.verify(token, ENV.JWT_REFRESH_SECRET, {
      issuer: REFRESH_ISSUER,
    }) as RefreshTokenPayload;
  } catch (error) {
    throw normalizeJwtError(error, {
      expired: "Session expired",
      invalid: "Session invalidated",
    });
  }
};

export const verifyToken = verifyAccessToken;

export const registerService = async (payload: IUser) => {
  const email = normalizeEmail(payload.email);
  await assertUniqueUserEmail(email);
  await assertUniqueUserPhone(payload.phone?.trim() ?? "");

  if (![UserRole.CUSTOMER, UserRole.RESTRO_OWNER].includes(payload.role)) {
    throw new AppError("Only customers and restaurant owners can self-register", 403);
  }

  const password = await bcrypt.hash(payload.password, 12);
  return {
    ...(await (async () => {
      const { challenge, otp } = await createOtpChallenge({
        purpose: "REGISTER",
        email,
        pendingUser: {
          name: payload.name.trim(),
          email,
          phone: payload.phone?.trim(),
          passwordHash: password,
          role: payload.role,
          gstNumber: payload.gstNumber?.trim(),
        },
      });

      await sendOtpMail({
        to: email,
        otp,
        subject: "Verify your registration",
        introText: "Use this OTP to finish creating your account",
      });

      return {
        challengeId: challenge._id.toString(),
        maskedEmail: maskEmail(email),
      };
    })()),
    requiresOtp: true,
    message: `We sent a verification code to ${maskEmail(email)}.`,
  };
};

export const loginService = async (
  email: string | undefined,
  password: string,
  phone?: string,
) => {
  const query: Record<string, string> = {};
  if (email?.trim()) query.email = normalizeEmail(email);
  if (phone?.trim()) query.phone = phone.trim();

  if (!query.email && !query.phone) {
    throw new AppError("Email or phone is required", 400);
  }

  const user = await UserModel.findOne(query).select("+password").populate({
    path: "branchIds",
    select: "name _id",
  });
  if (!user) {
    throw new AppError("Invalid credentials", 401);
  }
  if (
    !user.isActive ||
    user.status === UserStatus.DISABLED ||
    user.deletedAt ||
    user.blockedAt
  ) {
    throw new AppError("Account is disabled", 403);
  }

  const isMatch = await bcrypt.compare(password, user.password);
  if (!isMatch) {
    throw new AppError("Invalid credentials", 401);
  }

  return {
    ...(await (async () => {
      const { challenge, otp } = await createOtpChallenge({
        userId: user._id,
        purpose: "LOGIN",
        email: user.email,
        metadata: {
          via: query.email ? "email" : "phone",
          query,
        },
      });

      await sendOtpMail({
        to: user.email,
        otp,
        subject: "Verify your login",
        introText: "Use this OTP to complete your sign-in",
      });

      return {
        challengeId: challenge._id.toString(),
        maskedEmail: maskEmail(user.email),
      };
    })()),
    requiresOtp: true,
    message: `We sent a verification code to ${maskEmail(user.email)}.`,
  };
};

export const verifyRegistrationOtpService = async (
  req: Request,
  challengeId: string,
  otp: string,
) => {
  const challenge = await consumeOtpChallenge({
    challengeId,
    otp,
    purpose: "REGISTER",
  });

  const pendingUser = challenge.get("pendingUser") as {
    name?: string;
    email?: string;
    phone?: string;
    passwordHash?: string;
    role?: UserRole;
    gstNumber?: string;
  } | null;

  if (
    !pendingUser?.name ||
    !pendingUser.email ||
    !pendingUser.passwordHash ||
    !pendingUser.role
  ) {
    throw new AppError("Registration payload is incomplete. Please register again.", 400);
  }

  await assertUniqueUserEmail(pendingUser.email);
  await assertUniqueUserPhone(pendingUser.phone?.trim() ?? "");

  const user = await UserModel.create({
    name: pendingUser.name.trim(),
    email: pendingUser.email,
    phone: pendingUser.phone?.trim(),
    password: pendingUser.passwordHash,
    role: pendingUser.role,
    gstNumber: pendingUser.gstNumber?.trim(),
    isActive: true,
    status: UserStatus.ACTIVE,
  });

  await requestEmailVerificationService(user._id.toString()).catch((error) => {
    console.error("Failed to send post-registration verification email:", error);
  });

  const sessionPair = await createSessionPair(req, user);

  return {
    ...sessionPair,
    user: await serializeUser(user),
  };
};

export const verifyLoginOtpService = async (
  req: Request,
  challengeId: string,
  otp: string,
) => {
  const challenge = await consumeOtpChallenge({
    challengeId,
    otp,
    purpose: "LOGIN",
  });

  const userId = challenge.userId?.toString();
  if (!userId) {
    throw new AppError("Login challenge is invalid", 400);
  }

  const user = await UserModel.findById(userId).populate({
    path: "branchIds",
    select: "name _id",
  });

  if (
    !user ||
    !user.isActive ||
    user.status === UserStatus.DISABLED ||
    user.deletedAt ||
    user.blockedAt
  ) {
    throw new AppError("Account is disabled", 403);
  }

  user.lastLoginAt = new Date();
  await user.save();

  const sessionPair = await createSessionPair(req, user);

  return {
    ...sessionPair,
    user: await serializeUser(user),
  };
};

export const refreshSessionService = async (refreshToken: string) => {
  const decoded = verifyRefreshToken(refreshToken);

  const session = await Session.findById(decoded.sessionId);
  if (!session || session.revokedAt) {
    throw new AppError("Session expired", 401);
  }
  if (session.jti !== decoded.jti || session.refreshTokenHash !== sha256(refreshToken)) {
    session.revokedAt = new Date();
    await session.save();
    throw new AppError("Session invalidated", 401);
  }
  if (session.expiresAt.getTime() <= Date.now()) {
    session.revokedAt = new Date();
    await session.save();
    throw new AppError("Session expired", 401);
  }

  const user = await UserModel.findById(decoded.userId).populate({
    path: "branchIds",
    select: "name _id",
  });
  if (
    !user ||
    !user.isActive ||
    user.status === UserStatus.DISABLED ||
    user.deletedAt ||
    user.blockedAt
  ) {
    throw new AppError("User not found", 401);
  }

  const nextJti = randomUUID();
  const nextRefreshToken = signRefreshToken({
    userId: decoded.userId,
    sessionId: decoded.sessionId,
    jti: nextJti,
  });

  session.jti = nextJti;
  session.refreshTokenHash = sha256(nextRefreshToken);
  session.rotatedAt = new Date();
  await session.save();

  return {
    accessToken: signAccessToken(buildAccessPayload(user, session._id.toString())),
    refreshToken: nextRefreshToken,
    user: await serializeUser(user),
  };
};

export const authMeService = async (accessToken: string) => {
  const decoded = verifyAccessToken(accessToken);
  const session = await Session.findById(decoded.sessionId)
    .select("revokedAt expiresAt")
    .lean();
  if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
    throw new AppError("Unauthorized", 401);
  }

  const user = await UserModel.findById(decoded.userId)
    .select("-password")
    .populate({ path: "branchIds", select: "name _id" });

  if (
    !user ||
    !user.isActive ||
    user.status === UserStatus.DISABLED ||
    user.deletedAt ||
    user.blockedAt
  ) {
    throw new AppError("Unauthorized", 401);
  }

  return await serializeUser(user);
};

export const logoutService = async (token: string, isRefreshToken = false) => {
  const decoded = isRefreshToken ? verifyRefreshToken(token) : verifyAccessToken(token);
  await Session.findByIdAndUpdate(decoded.sessionId, { revokedAt: new Date() });
  return { message: "Logged out successfully" };
};

export const requestEmailVerificationService = async (userId: string) => {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError("Invalid userId", 400);
  }

  const user = await UserModel.findById(userId);
  if (!user) {
    throw new AppError("User not found", 404);
  }
  if (user.emailVerifiedAt) {
    return { message: "Email already verified" };
  }

  await sendVerificationEmail({
    userId: user._id.toString(),
    email: user.email,
    purpose: "EMAIL_VERIFICATION",
    subject: "Verify your account",
    introText: "Verify your account",
  });

  return { message: "Verification email sent" };
};

export const requestAccountUpdateVerificationService = async (
  userId: string,
  pendingChanges: {
    name?: string;
    email?: string;
    phone?: string;
    passwordHash?: string;
  },
) => {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError("Invalid userId", 400);
  }

  const user = await UserModel.findById(userId);
  if (!user) {
    throw new AppError("User not found", 404);
  }

  const targetEmail = pendingChanges.email ?? user.email;
  await sendVerificationEmail({
    userId: user._id.toString(),
    email: targetEmail,
    purpose: "ACCOUNT_UPDATE",
    subject: "Confirm your account changes",
    introText: "Confirm your account changes",
    ...(pendingChanges.name !== undefined ? { pendingName: pendingChanges.name } : {}),
    ...(pendingChanges.email !== undefined ? { pendingEmail: pendingChanges.email } : {}),
    ...(pendingChanges.phone !== undefined ? { pendingPhone: pendingChanges.phone } : {}),
    ...(pendingChanges.passwordHash !== undefined
      ? { pendingPasswordHash: pendingChanges.passwordHash }
      : {}),
  });

  return {
    message: `We sent a verification link to ${targetEmail}. Open that email to finish updating your account.`,
    targetEmail,
  };
};

export const confirmEmailVerificationService = async (userId: string, token: string) => {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError("Invalid userId", 400);
  }

  const verification = await EmailVerificationTokenModel.findOne({
    userId,
    tokenHash: sha256(token),
    consumedAt: null,
  });

  if (!verification || verification.expiresAt.getTime() <= Date.now()) {
    throw new AppError("Verification token is invalid or expired", 400);
  }

  const purpose = verification.get("purpose") as
    | "EMAIL_VERIFICATION"
    | "ACCOUNT_UPDATE"
    | "PASSWORD_RESET";

  if (purpose === "PASSWORD_RESET") {
    throw new AppError("Use the reset-password flow to apply this token", 400);
  }

  const user = await loadUserForAuthPayload(userId);
  if (!user) {
    throw new AppError("User not found", 404);
  }

  if (purpose === "ACCOUNT_UPDATE") {
    const nextEmail = verification.get("pendingEmail") as string | undefined;
    const nextPhone = verification.get("pendingPhone") as string | undefined;

    if (nextEmail && nextEmail !== user.email) {
      await assertUniqueUserEmail(nextEmail, userId);
    }
    if (nextPhone && nextPhone !== (user.phone ?? "")) {
      await assertUniqueUserPhone(nextPhone, userId);
    }

    const consumed = await EmailVerificationTokenModel.findOneAndUpdate(
      { _id: verification._id, consumedAt: null },
      { $set: { consumedAt: new Date() } },
      { new: true },
    );
    if (!consumed) {
      throw new AppError("Verification token is invalid or expired", 400);
    }

    if (verification.get("pendingName")) {
      user.name = String(verification.get("pendingName")).trim();
    }
    if (nextEmail) {
      user.email = nextEmail;
      user.emailVerifiedAt = new Date();
    }
    if (nextPhone !== undefined) {
      user.phone = nextPhone;
    }
    if (verification.get("pendingPasswordHash")) {
      user.password = String(verification.get("pendingPasswordHash"));
    }

    await user.save();

    return {
      message: "Your account changes have been verified and applied.",
      user: await serializeUser(user),
      action: "ACCOUNT_UPDATE",
    };
  }

  const consumed = await EmailVerificationTokenModel.findOneAndUpdate(
    { _id: verification._id, consumedAt: null },
    { $set: { consumedAt: new Date() } },
    { new: true },
  );
  if (!consumed) {
    throw new AppError("Verification token is invalid or expired", 400);
  }

  user.emailVerifiedAt = new Date();
  await user.save();

  return {
    message: "Email verified.",
    user: await serializeUser(user),
    action: "EMAIL_VERIFICATION",
  };
};

export const requestPasswordResetService = async (payload: {
  email?: string;
  phone?: string;
}) => {
  const email = payload.email?.trim() ? normalizeEmail(payload.email) : undefined;
  const phone = payload.phone?.trim() || undefined;

  if (!email && !phone) {
    throw new AppError("Email or phone is required", 400);
  }

  const user = await UserModel.findOne({
    ...(email ? { email } : {}),
    ...(phone ? { phone } : {}),
  });

  if (
    !user ||
    !user.isActive ||
    user.status === UserStatus.DISABLED ||
    user.deletedAt ||
    user.blockedAt
  ) {
    return {
      message: "If an active account matches the provided details, we sent a password reset link.",
    };
  }

  await sendVerificationEmail({
    userId: user._id.toString(),
    email: user.email,
    purpose: "PASSWORD_RESET",
    subject: "Reset your password",
    introText: "Reset your password by opening this secure link",
  });

  return {
    message: "If an active account matches the provided details, we sent a password reset link.",
  };
};

export const resetPasswordWithTokenService = async (input: {
  userId: string;
  token: string;
  password: string;
}) => {
  if (!Types.ObjectId.isValid(input.userId)) {
    throw new AppError("Invalid userId", 400);
  }

  if (input.password.trim().length < 6) {
    throw new AppError("Password must be at least 6 characters", 400);
  }

  const passwordHash = await bcrypt.hash(input.password, 12);

  const verification = await EmailVerificationTokenModel.findOneAndUpdate(
    {
      userId: input.userId,
      tokenHash: sha256(input.token),
      consumedAt: null,
      purpose: "PASSWORD_RESET",
      expiresAt: { $gt: new Date() },
    },
    {
      $set: { consumedAt: new Date() },
    },
    { new: true },
  );

  if (!verification) {
    throw new AppError("Reset token is invalid or expired", 400);
  }

  const user = await UserModel.findById(input.userId).select("+password");
  if (!user) {
    throw new AppError("User not found", 404);
  }

  user.password = passwordHash;
  await user.save();

  await Session.updateMany(
    {
      userId: user._id,
      revokedAt: null,
    },
    {
      $set: { revokedAt: new Date() },
    },
  );

  return {
    message: "Password reset successful. Please sign in again.",
  };
};

export const requestPasswordChangeOtpService = async (userId: string) => {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError("Invalid userId", 400);
  }

  const user = await UserModel.findById(userId);
  if (!user) {
    throw new AppError("User not found", 404);
  }

  const { challenge, otp } = await createOtpChallenge({
    userId: user._id,
    purpose: "PASSWORD_CHANGE",
    email: user.email,
  });

  await sendOtpMail({
    to: user.email,
    otp,
    subject: "Verify your password change",
    introText: "Use this OTP to confirm your password change request",
  });

  return {
    challengeId: challenge._id.toString(),
    maskedEmail: maskEmail(user.email),
    message: `We sent a verification code to ${maskEmail(user.email)}.`,
  };
};

export const confirmPasswordChangeOtpService = async (input: {
  userId: string;
  challengeId: string;
  otp: string;
  newPassword: string;
}) => {
  if (!Types.ObjectId.isValid(input.userId)) {
    throw new AppError("Invalid userId", 400);
  }

  if (input.newPassword.trim().length < 6) {
    throw new AppError("Password must be at least 6 characters", 400);
  }

  const challenge = await consumeOtpChallenge({
    challengeId: input.challengeId,
    otp: input.otp,
    purpose: "PASSWORD_CHANGE",
  });

  if (challenge.userId?.toString() !== input.userId) {
    throw new AppError("OTP challenge does not belong to this user", 403);
  }

  const user = await UserModel.findById(input.userId).select("+password");
  if (!user) {
    throw new AppError("User not found", 404);
  }

  user.password = await bcrypt.hash(input.newPassword, 12);
  await user.save();

  await Session.updateMany(
    {
      userId: user._id,
      revokedAt: null,
    },
    {
      $set: { revokedAt: new Date() },
    },
  );

  return {
    message: "Password updated successfully.",
    user: await serializeUser(user),
  };
};

export const createUserService = async (req: Request, payload: IUser) => {
  if (payload.role !== UserRole.BRANCH_OWNER && payload.role !== UserRole.STAFF) {
    throw new AppError("Only branch owners and staff can be created here", 400);
  }

  return createManagedUserService(req, {
    name: payload.name,
    email: payload.email,
    phone: payload.phone ?? "",
    password: payload.password,
    role: payload.role,
    ...(payload.branchIds
      ? { branchIds: payload.branchIds.map((branchId) => branchId.toString()) }
      : {}),
    ...(payload.restroId ? { restroId: payload.restroId.toString() } : {}),
    ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
  });
};
