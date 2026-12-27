import bcrypt from "bcryptjs";
import type { Request } from "express";
import { Types } from "mongoose";
import { BranchModel } from "../model/branch.model";
import { EmailVerificationTokenModel } from "../model/emailVerificationToken.model";
import { UserModel } from "../model/user.model";
import type { IBranchOwner, IStaffId } from "../types/branchTypes";
import { UserRole, UserStatus } from "../types/userType";
import { AppError } from "../utils/AppError";
import {
  buildActionEmailTemplate,
  getEmailAppUrl,
  getEmailBrandName,
} from "../utils/emailTemplate";
import {
  generateOpaqueToken,
  normalizeEmail,
  sha256,
} from "../utils/security";
import { sendMail } from "./mail.service";
import {
  deleteStoredObject,
  getSignedReadUrl,
  getSignedUploadUrl,
} from "./s3.service";

const MANAGED_ROLES = [UserRole.BRANCH_OWNER, UserRole.STAFF] as const;
type ManagedRole = (typeof MANAGED_ROLES)[number];
const EMAIL_LINK_TTL_MINUTES = 30;
const ALLOWED_IMAGE_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

export interface ManagedUserResponse {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: ManagedRole;
  restroId: string | null;
  branchIds: string[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpdateManagedUserPayload {
  name?: string;
  email?: string;
  phone?: string;
  role?: ManagedRole;
  branchIds?: string[];
  password?: string;
  isActive?: boolean;
}

export interface CreateManagedUserPayload {
  name: string;
  email: string;
  phone: string;
  password: string;
  role: ManagedRole;
  branchIds?: string[];
  restroId?: string;
  isActive?: boolean;
}

export interface UpdateOwnAccountPayload {
  name?: string;
  email?: string;
  phone?: string;
}

export interface UpdateOwnAccountResult {
  verificationRequired: boolean;
  message: string;
  user: {
    id: string;
    _id: string;
    name: string;
    email: string;
    phone: string;
    role: UserRole;
    restroId: string | null;
    branchIds: { _id: string; name: string }[];
    gstNumber?: string;
    imageUrl?: string;
    emailVerifiedAt?: Date | null;
    status?: string;
  };
  targetEmail?: string;
}

const isManagedRole = (role: UserRole): role is ManagedRole =>
  role === UserRole.BRANCH_OWNER || role === UserRole.STAFF;

const getRestaurantObjectId = (restaurantId: string) => {
  if (!Types.ObjectId.isValid(restaurantId)) {
    throw new AppError("Invalid restaurantId", 400);
  }

  return new Types.ObjectId(restaurantId);
};

const normalizeName = (name: string) => {
  const trimmedName = name.trim();
  if (trimmedName.length < 2) {
    throw new AppError("Name must be at least 2 characters.", 400);
  }

  return trimmedName;
};

const normalizePhone = (phone: string) => {
  const trimmedPhone = phone.trim();
  if (!/^[0-9]{10}$/.test(trimmedPhone)) {
    throw new AppError("Phone number must be exactly 10 digits.", 400);
  }

  return trimmedPhone;
};

const normalizeContentType = (value: string) => value.trim().toLowerCase();

const assertAllowedImageContentType = (contentType: string) => {
  const normalized = normalizeContentType(contentType);
  if (!ALLOWED_IMAGE_CONTENT_TYPES.has(normalized)) {
    throw new AppError(
      "Only JPEG, PNG, WebP, GIF, and AVIF image uploads are allowed.",
      400,
    );
  }

  return normalized;
};

const assertAvatarStorageKey = (userId: string, s3Key: string) => {
  const normalizedKey = s3Key.trim();
  const allowedPrefix = `users/${userId}/avatar/`;
  if (!normalizedKey.startsWith(allowedPrefix)) {
    throw new AppError("Invalid avatar object key.", 400);
  }

  return normalizedKey;
};

const getScopedAvatarUrl = async (userId: string, s3Key?: string) => {
  const normalizedKey = s3Key?.trim();
  if (!normalizedKey || !normalizedKey.startsWith(`users/${userId}/avatar/`)) {
    return "";
  }

  return getSignedReadUrl(normalizedKey);
};

const validatePasswordStrength = (password: string) => {
  if (password.trim().length < 6) {
    throw new AppError("Password must be at least 6 characters.", 400);
  }
};

const ensureUserEmailAvailable = async (email: string, excludeUserId?: string) => {
  const existingUser = await UserModel.findOne({
    email,
    ...(excludeUserId ? { _id: { $ne: new Types.ObjectId(excludeUserId) } } : {}),
  }).lean();

  if (existingUser) {
    throw new AppError("Email already exists.", 400);
  }
};

const ensureUserPhoneAvailable = async (phone: string, excludeUserId?: string) => {
  const existingUser = await UserModel.findOne({
    phone,
    ...(excludeUserId ? { _id: { $ne: new Types.ObjectId(excludeUserId) } } : {}),
  }).lean();

  if (existingUser) {
    throw new AppError("Phone number already exists.", 400);
  }
};

const assertManagedUserCreationAccess = (
  req: Request,
  role: ManagedRole,
  branchIds: Types.ObjectId[],
) => {
  const actorRole = req.user?.role;
  if (!actorRole) {
    throw new AppError("Unauthorized", 401);
  }

  if (actorRole === UserRole.ADMIN) {
    return;
  }

  if (actorRole === UserRole.RESTRO_OWNER) {
    return;
  }

  if (actorRole === UserRole.BRANCH_OWNER) {
    if (role !== UserRole.STAFF) {
      throw new AppError("Branch owners can only create staff accounts.", 403);
    }

    const allowedBranchIds = new Set(
      (req.user?.branchIds ?? []).map((branchId) => branchId.toString()),
    );

    if (!branchIds.length) {
      throw new AppError("Select at least one branch for the staff member.", 400);
    }

    const hasInvalidBranch = branchIds.some(
      (branchId) => !allowedBranchIds.has(branchId.toString()),
    );

    if (hasInvalidBranch) {
      throw new AppError("You can only assign staff to your own branches.", 403);
    }

    return;
  }

  throw new AppError("Forbidden", 403);
};

const serializeAuthenticatedUser = async (user: {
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
  status?: string;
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
  status: user.status,
});

const requestOwnAccountUpdateVerification = async (
  userId: string,
  currentEmail: string,
  pendingChanges: {
    name?: string;
    email?: string;
    phone?: string;
  },
) => {
  const brandName = getEmailBrandName();
  const rawToken = generateOpaqueToken(24);
  const targetEmail = pendingChanges.email ?? currentEmail;

  await EmailVerificationTokenModel.deleteMany({
    userId: new Types.ObjectId(userId),
    consumedAt: null,
    purpose: "ACCOUNT_UPDATE",
  });

  await EmailVerificationTokenModel.create({
    userId: new Types.ObjectId(userId),
    tokenHash: sha256(rawToken),
    expiresAt: new Date(Date.now() + EMAIL_LINK_TTL_MINUTES * 60 * 1000),
    purpose: "ACCOUNT_UPDATE",
    ...(pendingChanges.name !== undefined ? { pendingName: pendingChanges.name } : {}),
    ...(pendingChanges.email !== undefined ? { pendingEmail: pendingChanges.email } : {}),
    ...(pendingChanges.phone !== undefined ? { pendingPhone: pendingChanges.phone } : {}),
  });

  const verificationUrl = `${getEmailAppUrl("/verify-email")}?userId=${userId}&token=${rawToken}`;

  await sendMail({
    to: targetEmail,
    subject: `Confirm your account changes - ${brandName}`,
    text: [
      `${brandName} account update`,
      "",
      "We received a request to update your account details.",
      "",
      "Review and approve the changes with the secure link below:",
      verificationUrl,
      "",
      `This link expires in ${EMAIL_LINK_TTL_MINUTES} minutes.`,
      "",
      "If you did not request this change, reset your password and review your account activity immediately.",
      "",
      getEmailAppUrl(),
    ].join("\n"),
    html: buildActionEmailTemplate({
      preheader: `Review the pending changes to your ${brandName} account.`,
      eyebrow: "Account security",
      title: "Approve your account changes",
      intro: "We received a request to update your account details.",
      body: ["Review and approve the changes with the secure link below."],
      details: [
        { label: "Link expires in", value: `${EMAIL_LINK_TTL_MINUTES} minutes` },
        { label: "Opens", value: "Verification page" },
      ],
      action: {
        label: "Approve changes",
        href: verificationUrl,
      },
      note: "If you did not request this change, reset your password and review your account activity immediately.",
    }),
  });

  return targetEmail;
};

const assertRestaurantAccess = (req: Request, restaurantId: string) => {
  getRestaurantObjectId(restaurantId);

  if (req.user?.role === UserRole.ADMIN) {
    return;
  }

  const currentRestaurantId = req.user?.restroId?.toString();
  if (!currentRestaurantId || currentRestaurantId !== restaurantId) {
    throw new AppError("Forbidden", 403);
  }
};

const getManagedRestaurantId = (
  req: Request,
  requestedRestaurantId?: string,
) => {
  if (req.user?.role === UserRole.ADMIN) {
    if (!requestedRestaurantId) {
      throw new AppError("restaurantId is required", 400);
    }

    assertRestaurantAccess(req, requestedRestaurantId);
    return requestedRestaurantId;
  }

  const currentRestaurantId = req.user?.restroId?.toString();
  if (!currentRestaurantId) {
    throw new AppError("Restaurant not found for current user", 400);
  }

  if (requestedRestaurantId && requestedRestaurantId !== currentRestaurantId) {
    throw new AppError("Forbidden", 403);
  }

  return currentRestaurantId;
};

const normalizeBranchIds = async (
  restaurantId: string,
  branchIds: string[] = [],
) => {
  const uniqueBranchIds = [...new Set(branchIds.filter(Boolean))];

  for (const branchId of uniqueBranchIds) {
    if (!Types.ObjectId.isValid(branchId)) {
      throw new AppError("Invalid branchId", 400);
    }
  }

  if (!uniqueBranchIds.length) {
    return [] as Types.ObjectId[];
  }

  const restaurantObjectId = getRestaurantObjectId(restaurantId);
  const objectIds = uniqueBranchIds.map((branchId) => new Types.ObjectId(branchId));

  const matchingBranchesCount = await BranchModel.countDocuments({
    _id: { $in: objectIds },
    restaurantId: restaurantObjectId,
  });

  if (matchingBranchesCount !== objectIds.length) {
    throw new AppError("One or more branches do not belong to this restaurant", 400);
  }

  return objectIds;
};

const mapManagedUser = (user: any): ManagedUserResponse => {
  if (!isManagedRole(user.role)) {
    throw new AppError("Unsupported user role for account management", 400);
  }

  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    phone: user.phone ?? "",
    role: user.role,
    restroId: user.restroId?.toString() ?? null,
    branchIds: (user.branchIds ?? []).map((branchId: Types.ObjectId) => branchId.toString()),
    isActive: user.isActive ?? true,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
};

const clearOwnerConflicts = async (
  userId: string,
  branchIds: Types.ObjectId[],
) => {
  if (!branchIds.length) return;

  await UserModel.updateMany(
    {
      _id: { $ne: new Types.ObjectId(userId) },
      role: UserRole.BRANCH_OWNER,
      branchIds: { $in: branchIds },
    },
    {
      $pull: { branchIds: { $in: branchIds } },
    },
  );
};

export const syncBranchAssignmentsForRestaurant = async (restaurantId: string) => {
  const restaurantObjectId = getRestaurantObjectId(restaurantId);

  const [users, branches] = await Promise.all([
    UserModel.find({
      restroId: restaurantObjectId,
      role: { $in: MANAGED_ROLES },
      isActive: true,
      deletedAt: null,
      blockedAt: null,
      status: { $ne: UserStatus.DISABLED },
    }).sort({ createdAt: 1 }),
    BranchModel.find({ restaurantId: restaurantObjectId }),
  ]);

  const branchIds = new Set(branches.map((branch) => branch._id.toString()));
  const ownersByBranch = new Map<string, IBranchOwner>();
  const staffByBranch = new Map<string, IStaffId[]>();

  for (const user of users) {
    const assignedBranchIds = (user.branchIds ?? [])
      .map((branchId) => branchId.toString())
      .filter((branchId) => branchIds.has(branchId));

    for (const branchId of assignedBranchIds) {
      if (user.role === UserRole.BRANCH_OWNER && !ownersByBranch.has(branchId)) {
        ownersByBranch.set(branchId, {
          ownerId: user._id,
          name: user.name,
          email: user.email,
          ...(user.phone ? { phone: user.phone } : {}),
        });
        continue;
      }

      if (user.role === UserRole.STAFF) {
        const existingStaff = staffByBranch.get(branchId) ?? [];
        existingStaff.push({
          staffId: user._id,
          role: user.role,
          name: user.name,
          email: user.email,
        });
        staffByBranch.set(branchId, existingStaff);
      }
    }
  }

  for (const branch of branches) {
    const branchId = branch._id.toString();
    const branchOwner = ownersByBranch.get(branchId);
    const branchStaff = staffByBranch.get(branchId) ?? [];
    branch.set("branchOwner", branchOwner ?? undefined);
    branch.set("branchStaffId", branchStaff);
    branch.set("ownerUserIds", branchOwner ? [branchOwner.ownerId] : []);
    branch.set("staffUserIds", branchStaff.map((member) => member.staffId));
    await branch.save();
  }
};

export const listManagedUsersByRestaurantService = async (
  req: Request,
  restaurantId?: string,
) => {
  const resolvedRestaurantId = getManagedRestaurantId(req, restaurantId);

  const users = await UserModel.find({
    restroId: getRestaurantObjectId(resolvedRestaurantId),
    role: { $in: MANAGED_ROLES },
  }).sort({ createdAt: -1 });

  return users.map(mapManagedUser);
};

export const createManagedUserService = async (
  req: Request,
  payload: CreateManagedUserPayload,
) => {
  const restaurantId = getManagedRestaurantId(req, payload.restroId);
  const email = normalizeEmail(payload.email);
  const phone = normalizePhone(payload.phone);
  validatePasswordStrength(payload.password);
  await ensureUserEmailAvailable(email);
  await ensureUserPhoneAvailable(phone);

  const branchIds = await normalizeBranchIds(restaurantId, payload.branchIds ?? []);
  assertManagedUserCreationAccess(req, payload.role, branchIds);
  const hashedPassword = await bcrypt.hash(payload.password, 12);
  const createData = {
    name: normalizeName(payload.name),
    email,
    phone,
    password: hashedPassword,
    role: payload.role,
    restroId: getRestaurantObjectId(restaurantId),
    branchIds,
    isActive: payload.isActive ?? true,
    ...(req.user?._id ? { createdBy: req.user._id } : {}),
  };

  const user = await UserModel.create(createData);

  if (payload.role === UserRole.BRANCH_OWNER) {
    await clearOwnerConflicts(user._id.toString(), branchIds);
  }

  await syncBranchAssignmentsForRestaurant(restaurantId);

  return mapManagedUser(user);
};

export const updateManagedUserService = async (
  req: Request,
  userId: string,
  payload: UpdateManagedUserPayload,
) => {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError("Invalid userId", 400);
  }

  const user = await UserModel.findById(userId);
  if (!user) {
    throw new AppError("User not found", 404);
  }
  if (!isManagedRole(user.role)) {
    throw new AppError("Only branch owners and staff can be managed here", 400);
  }

  const restaurantId = user.restroId?.toString();
  if (!restaurantId) {
    throw new AppError("User is not linked to a restaurant", 400);
  }

  assertRestaurantAccess(req, restaurantId);

  const nextRole = payload.role ?? user.role;
  if (!isManagedRole(nextRole)) {
    throw new AppError("Invalid user role", 400);
  }

  const nextBranchIds =
    payload.branchIds !== undefined
      ? await normalizeBranchIds(restaurantId, payload.branchIds)
      : ((user.branchIds ?? []) as Types.ObjectId[]);

  if (payload.email !== undefined) {
    const email = normalizeEmail(payload.email);
    await ensureUserEmailAvailable(email, user._id.toString());
  }

  if (payload.phone !== undefined) {
    const phone = normalizePhone(payload.phone);
    await ensureUserPhoneAvailable(phone, user._id.toString());
  }

  const updateData: Record<string, unknown> = {};

  if (payload.name !== undefined) updateData.name = normalizeName(payload.name);
  if (payload.email !== undefined) updateData.email = normalizeEmail(payload.email);
  if (payload.phone !== undefined) updateData.phone = normalizePhone(payload.phone);
  if (payload.role !== undefined) updateData.role = payload.role;
  if (payload.branchIds !== undefined) updateData.branchIds = nextBranchIds;
  if (payload.isActive !== undefined) updateData.isActive = payload.isActive;

  if (payload.password && payload.password.trim()) {
    validatePasswordStrength(payload.password);
    updateData.password = await bcrypt.hash(payload.password, 12);
  }

  const updatedUser = await UserModel.findByIdAndUpdate(userId, updateData, {
    new: true,
    runValidators: true,
  });

  if (!updatedUser) {
    throw new AppError("User not found", 404);
  }

  if (nextRole === UserRole.BRANCH_OWNER) {
    await clearOwnerConflicts(userId, nextBranchIds);
  }

  await syncBranchAssignmentsForRestaurant(restaurantId);

  return mapManagedUser(updatedUser);
};

export const updateOwnAccountService = async (
  req: Request,
  payload: UpdateOwnAccountPayload,
): Promise<UpdateOwnAccountResult> => {
  const currentUserId = req.user?._id?.toString();
  if (!currentUserId) {
    throw new AppError("Unauthorized", 401);
  }

  const user = await UserModel.findById(currentUserId).populate({
    path: "branchIds",
    select: "name _id",
  });
  if (!user) {
    throw new AppError("User not found", 404);
  }

  const nextName = payload.name !== undefined ? normalizeName(payload.name) : undefined;
  const nextEmail = payload.email !== undefined ? normalizeEmail(payload.email) : undefined;
  const nextPhone = payload.phone !== undefined ? normalizePhone(payload.phone) : undefined;
  if (nextEmail && nextEmail !== user.email) {
    await ensureUserEmailAvailable(nextEmail, currentUserId);
  }
  if (nextPhone && nextPhone !== (user.phone ?? "")) {
    await ensureUserPhoneAvailable(nextPhone, currentUserId);
  }

  const updateData: Record<string, unknown> = {};
  if (nextName !== undefined && nextName !== user.name) {
    updateData.name = nextName;
  }
  if (nextPhone !== undefined && nextPhone !== (user.phone ?? "")) {
    updateData.phone = nextPhone;
  }

  const hasSensitiveChanges = nextEmail !== undefined && nextEmail !== user.email;

  if (!hasSensitiveChanges) {
    if (!Object.keys(updateData).length) {
      throw new AppError("No changes detected.", 400);
    }

    const updatedUser = await UserModel.findByIdAndUpdate(currentUserId, updateData, {
      new: true,
      runValidators: true,
    }).populate({
      path: "branchIds",
      select: "name _id",
    });

    if (!updatedUser) {
      throw new AppError("User not found", 404);
    }

    return {
      verificationRequired: false,
      message: "Your profile was updated successfully.",
      user: await serializeAuthenticatedUser(updatedUser),
    };
  }

  const targetEmail = await requestOwnAccountUpdateVerification(currentUserId, user.email, {
    ...(nextName !== undefined ? { name: nextName } : {}),
    ...(nextEmail !== undefined && nextEmail !== user.email ? { email: nextEmail } : {}),
    ...(nextPhone !== undefined ? { phone: nextPhone } : {}),
  });

  return {
    verificationRequired: true,
    message: `We sent a verification link to ${targetEmail}. Open that email to finish updating your account.`,
    user: await serializeAuthenticatedUser(user),
    targetEmail,
  };
};

export const createUserAvatarUploadUrlService = async (
  req: Request,
  input: {
    fileName: string;
    contentType: string;
  },
) => {
  const currentUserId = req.user?._id?.toString();
  if (!currentUserId) {
    throw new AppError("Unauthorized", 401);
  }

  const contentType = assertAllowedImageContentType(input.contentType);

  const sanitizedFileName = input.fileName.replace(/[^a-zA-Z0-9.\-_]/g, "-");
  const key = `users/${currentUserId}/avatar/${Date.now()}-${sanitizedFileName}`;

  return getSignedUploadUrl({
    key,
    contentType,
  });
};

export const saveUserAvatarService = async (
  req: Request,
  input: {
    s3Key: string;
  },
) => {
  const currentUserId = req.user?._id?.toString();
  if (!currentUserId) {
    throw new AppError("Unauthorized", 401);
  }

  if (!input.s3Key.trim()) {
    throw new AppError("s3Key is required", 400);
  }

  const nextAvatarKey = assertAvatarStorageKey(currentUserId, input.s3Key);

  const user = await UserModel.findById(currentUserId).populate({
    path: "branchIds",
    select: "name _id",
  });

  if (!user) {
    throw new AppError("User not found", 404);
  }

  const previousKey = user.avatar?.s3Key?.trim();
  user.avatar = {
    s3Key: nextAvatarKey,
    updatedAt: new Date(),
  };
  await user.save();

  if (
    previousKey &&
    previousKey !== nextAvatarKey &&
    previousKey.startsWith(`users/${currentUserId}/avatar/`)
  ) {
    await deleteStoredObject(previousKey).catch(() => undefined);
  }

  return await serializeAuthenticatedUser(user);
};
