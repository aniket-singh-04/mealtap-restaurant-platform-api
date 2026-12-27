import type { Request } from "express";
import { Types } from "mongoose";
import { BranchModel } from "../model/branch.model";
import { CartItemModel } from "../model/cartItem.model";
import { MenuModel } from "../model/menu.model";
import { UserRole } from "../types/userType";
import { AppError } from "../utils/AppError";
import { MenuImage, MenuType, MenuVideo } from "../types/menuType";
import {
  deleteStoredObject,
  getSignedReadUrl,
  getSignedUploadUrl,
} from "./s3.service";
import { assertRestaurantOperationalSubscriptionAccessService } from "./subscription.service";
import { assertRestaurantPlatformOperationalService } from "./restaurant.service";
import { validateVideoFromS3 } from "./video-validation.service";

type ViewMenuOptions = {
  restaurantId?: string;
  branchId?: string;
  accessibleBranchIds?: Array<string | Types.ObjectId>;
};

const ALLOWED_IMAGE_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

const ALLOWED_VIDEO_CONTENT_TYPES = new Set([
  "video/mp4",
  "video/webm",
]);

const ALLOWED_UPLOAD_CONTENT_TYPES = new Set([
  ...ALLOWED_IMAGE_CONTENT_TYPES,
  ...ALLOWED_VIDEO_CONTENT_TYPES,
]);

const toObjectId = (value: string, fieldName: string) => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${fieldName}`, 400);
  }

  return new Types.ObjectId(value);
};

const normalizeBranchIds = (branchIds: string[]) => {
  const uniqueBranchIds = [...new Set(branchIds.filter(Boolean))];

  if (!uniqueBranchIds.length) {
    throw new AppError("At least one branch ID is required", 400);
  }

  uniqueBranchIds.forEach((branchId) => {
    if (!Types.ObjectId.isValid(branchId)) {
      throw new AppError("Invalid branchId", 400);
    }
  });

  return uniqueBranchIds;
};

const assertRestaurantBranchRelation = async (
  restaurantId: string,
  branchIds: string[],
) => {
  const restaurantObjectId = toObjectId(restaurantId, "restaurantId");
  const branchObjectIds = branchIds.map((branchId) => toObjectId(branchId, "branchId"));

  const matchingBranchCount = await BranchModel.countDocuments({
    _id: { $in: branchObjectIds },
    restaurantId: restaurantObjectId,
  });

  if (matchingBranchCount !== branchObjectIds.length) {
    throw new AppError("One or more branches do not belong to this restaurant.", 400);
  }
};

const assertMenuWriteAccess = (
  req: Request,
  restaurantId: string,
  branchIds: string[],
) => {
  const actorRole = req.user?.role;
  if (!actorRole) {
    throw new AppError("Unauthorized", 401);
  }

  if (actorRole === UserRole.ADMIN) {
    return;
  }

  const currentRestaurantId = req.user?.restroId?.toString();
  if (!currentRestaurantId || currentRestaurantId !== restaurantId) {
    throw new AppError("You do not have access to this restaurant.", 403);
  }

  if (actorRole === UserRole.RESTRO_OWNER) {
    return;
  }

  if (actorRole === UserRole.BRANCH_OWNER) {
    const allowedBranchIds = new Set(
      (req.user?.branchIds ?? []).map((branchId) => branchId.toString()),
    );

    const hasForbiddenBranch = branchIds.some(
      (branchId) => !allowedBranchIds.has(branchId),
    );

    if (hasForbiddenBranch) {
      throw new AppError("You can only manage menu items for your own branches.", 403);
    }

    return;
  }

  throw new AppError("Forbidden", 403);
};

const normalizeAddOns = (addOns: MenuType["addOns"] = []) =>
  addOns
    .filter((addOn) => addOn?.name?.trim())
    .map((addOn) => ({
      name: addOn.name.trim(),
      price: Number(addOn.price ?? 0),
      isAvailable: addOn.isAvailable ?? true,
    }));

const normalizeContentType = (value: string) => value.trim().toLowerCase();

const isHttpAssetUrl = (value: string) => /^https?:\/\//i.test(value);

const isInlineAssetUrl = (value: string) => /^data:/i.test(value);

const assertAllowedUploadContentType = (contentType: string) => {
  const normalized = normalizeContentType(contentType);
  if (!ALLOWED_UPLOAD_CONTENT_TYPES.has(normalized)) {
    throw new AppError(
      "Only JPEG, PNG, WebP, GIF, AVIF images and MP4, WebM videos are allowed.",
      400,
    );
  }

  return normalized;
};

const assertMenuImageReference = (restaurantId: string, reference: string) => {
  const trimmedReference = reference.trim();
  if (!trimmedReference) {
    throw new AppError("Image key is required.", 400);
  }

  if (isInlineAssetUrl(trimmedReference)) {
    throw new AppError("Inline image data is not allowed for menu images.", 400);
  }

  if (isHttpAssetUrl(trimmedReference)) {
    return trimmedReference;
  }

  const allowedPrefix = `restaurants/${restaurantId}/`;
  if (!trimmedReference.startsWith(allowedPrefix)) {
    throw new AppError("Invalid menu image key for this restaurant.", 400);
  }

  return trimmedReference;
};

const normalizeImages = (images: MenuImage[] = [], restaurantId?: string) =>
  images
    .filter((image) => image?.s3Key?.trim() || image?.url?.trim())
    .map((image, index) => ({
      s3Key: restaurantId
        ? assertMenuImageReference(restaurantId, image.s3Key ?? image.url ?? "")
        : (image.s3Key ?? image.url ?? "").trim(),
      mimeType: image.mimeType?.trim(),
      sizeBytes: image.sizeBytes,
      altText: image.altText?.trim(),
      isPrimary: image.isPrimary ?? index === 0,
      displayOrder: image.displayOrder ?? index,
    }))
    .sort((left, right) => (left.displayOrder ?? 0) - (right.displayOrder ?? 0));

const normalizeVideo = (
  video: MenuVideo | null | undefined,
  restaurantId?: string,
): { s3Key: string; mimeType?: string; sizeBytes?: number } | null => {
  if (!video) return null;

  const s3Key = (video.s3Key ?? video.url ?? "").trim();
  if (!s3Key) return null;

  const validatedKey = restaurantId
    ? assertMenuImageReference(restaurantId, s3Key)
    : s3Key;

  return {
    s3Key: validatedKey,
    mimeType: video.mimeType?.trim(),
    sizeBytes: video.sizeBytes,
  };
};

const getStorageKeys = (
  images: Array<{ s3Key?: string; url?: string }> = [],
) =>
  Array.from(
    new Set(
      images
        .map((image) => image.s3Key ?? image.url ?? "")
        .map((value) => value.trim())
        .filter(
          (value) =>
            Boolean(value) &&
            !value.startsWith("http://") &&
            !value.startsWith("https://") &&
            !value.startsWith("data:"),
        ),
    ),
  );

const cleanupOrphanedStorageKeys = async (
  keys: string[],
  restaurantId: string,
  excludeMenuId?: string,
) => {
  if (!keys.length) {
    return [] as string[];
  }

  const failedKeys: string[] = [];

  for (const key of keys) {
    if (!key.startsWith(`restaurants/${restaurantId}/`)) {
      failedKeys.push(key);
      continue;
    }

    const stillReferenced = await MenuModel.exists({
      $or: [{ "images.s3Key": key }, { "video.s3Key": key }],
      ...(excludeMenuId ? { _id: { $ne: new Types.ObjectId(excludeMenuId) } } : {}),
    });

    if (stillReferenced) {
      continue;
    }

    try {
      await deleteStoredObject(key);
    } catch (error) {
      console.error(`Unable to delete menu asset ${key}:`, error);
      failedKeys.push(key);
    }
  }

  return failedKeys;
};

const buildMenuDocument = (
  payload: MenuType,
  branchId: string,
  images = normalizeImages(payload.images ?? []),
  ratingState?: {
    rating?: { average?: number; count?: number };
    avgRating?: number;
    totalRatings?: number;
    ratingSum?: number;
  },
) => ({
  restaurantId: toObjectId(payload.restaurantId, "restaurantId"),
  branchId: toObjectId(branchId, "branchId"),
  name: payload.name.trim(),
  description: payload.description?.trim() || undefined,
  price: Number(payload.price),
  addOns: normalizeAddOns(payload.addOns),
  category: payload.category.trim(),
  images,
  video: normalizeVideo(payload.video, payload.restaurantId),
  isVeg: payload.isVeg ?? true,
  isSpicy: payload.isSpicy ?? false,
  has3DModel: payload.has3DModel ?? false,
  isAvailable: payload.isAvailable ?? true,
  isDeleted: payload.isDeleted ?? false,
  preparationTimeMinutes: Number(payload.preparationTimeMinutes),
  rating: ratingState?.rating ?? {
    average: ratingState?.avgRating ?? 0,
    count: ratingState?.totalRatings ?? 0,
  },
  avgRating: ratingState?.avgRating ?? ratingState?.rating?.average ?? 0,
  totalRatings: ratingState?.totalRatings ?? ratingState?.rating?.count ?? 0,
  ratingSum: ratingState?.ratingSum ?? 0,
});

const resolveMenuImageUrl = async (restaurantId: string, s3Key?: string) => {
  const normalizedKey = s3Key?.trim();
  if (!normalizedKey) {
    return "";
  }

  if (isHttpAssetUrl(normalizedKey)) {
    return normalizedKey;
  }

  if (!normalizedKey.startsWith(`restaurants/${restaurantId}/`)) {
    return "";
  }

  return getSignedReadUrl(normalizedKey);
};

const serializeMenu = async (menu: any) => {
  const restaurantId = menu.restaurantId?.toString?.() ?? menu.restaurantId ?? "";
  const images = await Promise.all(
    (menu.images ?? []).map(async (image: any) => ({
      ...image,
      url: await resolveMenuImageUrl(restaurantId, image.s3Key),
    })),
  );

  const video = menu.video?.s3Key
    ? {
        s3Key: menu.video.s3Key,
        mimeType: menu.video.mimeType,
        sizeBytes: menu.video.sizeBytes,
        url: await resolveMenuImageUrl(restaurantId, menu.video.s3Key),
      }
    : null;

  return {
    ...menu,
    _id: menu._id?.toString?.() ?? menu._id,
    restaurantId,
    branchId: menu.branchId?.toString?.() ?? menu.branchId,
    branchIds: menu.branchId ? [menu.branchId.toString()] : [],
    avgRating: menu.avgRating ?? menu.rating?.average ?? 0,
    totalRatings: menu.totalRatings ?? menu.rating?.count ?? 0,
    images,
    video,
    image: images?.[0]?.url ?? "",
  };
};

/* =====================
   VIEW MENU
===================== */
export const viewMenuService = async ({
  restaurantId,
  branchId,
  accessibleBranchIds = [],
}: ViewMenuOptions) => {
  const filter: Record<string, unknown> = {
    isDeleted: false,
  };

  if (restaurantId) {
    filter.restaurantId = toObjectId(restaurantId, "restaurantId");
  }

  if (branchId) {
    filter.branchId = toObjectId(branchId, "branchId");
  } else {
    const branchObjectIds = [...new Set(accessibleBranchIds.map((id) => String(id)).filter(Boolean))]
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));

    if (branchObjectIds.length) {
      filter.branchId = { $in: branchObjectIds };
    }
  }

  if (!filter.restaurantId && !filter.branchId) {
    throw new AppError("Restaurant or branch filter is required", 400);
  }

  const menuList = await MenuModel.find(filter)
    .sort({ category: 1, name: 1 })
    .lean();

  if (menuList[0]?.restaurantId) {
    await assertRestaurantPlatformOperationalService(menuList[0].restaurantId);
    await assertRestaurantOperationalSubscriptionAccessService(menuList[0].restaurantId);
  }

  return Promise.all(menuList.map(serializeMenu));
};

/* =====================
   GET MENU BY ID
===================== */
export const getMenuByIdService = async (menuId: string) => {
  const menuObjectId = toObjectId(menuId, "menuId");

  const menu = await MenuModel.findOne({
    _id: menuObjectId,
    isDeleted: false,
  }).lean();

  if (!menu) {
    throw new AppError("Menu item not found", 404);
  }

  await assertRestaurantPlatformOperationalService(menu.restaurantId);
  await assertRestaurantOperationalSubscriptionAccessService(menu.restaurantId);

  return serializeMenu(menu);
};

/* =====================
   CREATE MENU
===================== */
export const createMenuService = async (req: Request, payload: MenuType) => {
  const branchIds = normalizeBranchIds(payload.branchIds);
  await assertRestaurantBranchRelation(payload.restaurantId, branchIds);
  assertMenuWriteAccess(req, payload.restaurantId, branchIds);
  const normalizedImages = normalizeImages(payload.images ?? [], payload.restaurantId);

  /* ── Video: server-side validation ──────────────────────────────── */
  const normalizedVideo = normalizeVideo(payload.video, payload.restaurantId);
  if (normalizedVideo?.s3Key && !isHttpAssetUrl(normalizedVideo.s3Key)) {
    await validateVideoFromS3(normalizedVideo.s3Key, normalizedVideo.mimeType);
  }

  const menusToCreate = branchIds.map((branchId) => ({
    ...buildMenuDocument(payload, branchId, normalizedImages),
    menuVersion: 1,
  }));

  const createdMenus = await MenuModel.insertMany(menusToCreate);
  const serializedMenus = await Promise.all(
    createdMenus.map((menu) => serializeMenu(menu.toObject())),
  );

  return serializedMenus.length === 1 ? serializedMenus[0] : serializedMenus;
};

/* =====================
   UPDATE MENU
===================== */
export const updateMenuService = async (
  req: Request,
  menuId: string,
  payload: MenuType,
) => {
  const menuObjectId = toObjectId(menuId, "menuId");
  const branchIds = normalizeBranchIds(payload.branchIds);
  const nextBranchId = branchIds[0];
  const nextImages = normalizeImages(payload.images ?? [], payload.restaurantId);

  if (!nextBranchId) {
    throw new AppError("At least one branch ID is required", 400);
  }

  const existingMenu = await MenuModel.findOne({
    _id: menuObjectId,
    isDeleted: false,
  }).lean();

  if (!existingMenu) {
    throw new AppError("Menu item not found", 404);
  }

  const existingRestaurantId = existingMenu.restaurantId.toString();
  const existingBranchId = existingMenu.branchId.toString();
  assertMenuWriteAccess(req, existingRestaurantId, [existingBranchId]);

  if (payload.restaurantId !== existingRestaurantId) {
    throw new AppError("Menu restaurant cannot be changed.", 400);
  }

  await assertRestaurantBranchRelation(payload.restaurantId, branchIds);
  assertMenuWriteAccess(req, payload.restaurantId, branchIds);

  /* ── Video: server-side validation BEFORE saving (only if changed) ── */
  const nextVideo = normalizeVideo(payload.video, payload.restaurantId);
  if (
    nextVideo?.s3Key &&
    !isHttpAssetUrl(nextVideo.s3Key) &&
    nextVideo.s3Key !== existingMenu.video?.s3Key
  ) {
    await validateVideoFromS3(nextVideo.s3Key, nextVideo.mimeType);
  }

  const updatedMenu = await MenuModel.findOneAndUpdate(
    {
      _id: menuObjectId,
      isDeleted: false,
    },
    {
      $set: buildMenuDocument(payload, nextBranchId, nextImages, {
        rating: existingMenu.rating,
        avgRating: existingMenu.avgRating,
        totalRatings: existingMenu.totalRatings,
        ratingSum: existingMenu.ratingSum,
      }),
      $inc: { menuVersion: 1 },
    },
    {
      new: true,
      runValidators: true,
    },
  ).lean();

  if (!updatedMenu) {
    throw new AppError("Menu item not found", 404);
  }

  /* ── Cleanup orphaned image keys ─────────────────────────────── */
  const removedKeys = getStorageKeys(existingMenu.images ?? []).filter(
    (key) => !getStorageKeys(nextImages).includes(key),
  );

  /* ── Cleanup orphaned video key ──────────────────────────────── */
  const oldVideoKey = existingMenu.video?.s3Key;
  if (oldVideoKey && oldVideoKey !== nextVideo?.s3Key && !isHttpAssetUrl(oldVideoKey)) {
    removedKeys.push(oldVideoKey);
  }

  const failedKeys = await cleanupOrphanedStorageKeys(removedKeys, existingRestaurantId);

  return {
    menu: await serializeMenu(updatedMenu),
    ...(failedKeys.length
      ? {
          warning:
            "Menu was updated, but one or more old assets could not be removed from storage.",
        }
      : {}),
  };
};

export const deleteMenuService = async (req: Request, menuId: string) => {
  const menuObjectId = toObjectId(menuId, "menuId");
  const menu = await MenuModel.findOne({
    _id: menuObjectId,
    isDeleted: false,
  }).lean();

  if (!menu) {
    throw new AppError("Menu item not found", 404);
  }

  assertMenuWriteAccess(req, menu.restaurantId.toString(), [menu.branchId.toString()]);

  const imageKeys = getStorageKeys(menu.images ?? []);
  const videoKey = menu.video?.s3Key?.trim();
  const allAssetKeys = videoKey ? [...imageKeys, videoKey] : imageKeys;

  await Promise.all([
    CartItemModel.deleteMany({ menuId: menuObjectId }),
    MenuModel.deleteOne({ _id: menuObjectId }),
  ]);

  const failedKeys = await cleanupOrphanedStorageKeys(
    allAssetKeys,
    menu.restaurantId.toString(),
    menuId,
  );

  return {
    menuId,
    message: "Menu item deleted successfully.",
    ...(failedKeys.length
      ? {
          warning:
            "Menu was deleted, but one or more assets could not be removed from storage.",
        }
      : {}),
  };
};

export const createMenuUploadUrlService = async (
  req: Request,
  input: {
    restaurantId: string;
    branchId: string;
    fileName: string;
    contentType: string;
  },
) => {
  toObjectId(input.restaurantId, "restaurantId");
  toObjectId(input.branchId, "branchId");
  await assertRestaurantBranchRelation(input.restaurantId, [input.branchId]);
  assertMenuWriteAccess(req, input.restaurantId, [input.branchId]);

  const contentType = assertAllowedUploadContentType(input.contentType);

  const sanitizedFileName = input.fileName.replace(/[^a-zA-Z0-9.\-_]/g, "-");
  const key = `restaurants/${input.restaurantId}/branches/${input.branchId}/menu/${Date.now()}-${sanitizedFileName}`;

  return getSignedUploadUrl({
    key,
    contentType,
  });
};
