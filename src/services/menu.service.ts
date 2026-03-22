import { Types } from "mongoose";
import { MenuModel } from "../model/menu.model";
import { AppError } from "../utils/AppError";
import { MenuImage, MenuType } from "../types/menuType";
import { getSignedReadUrl, getSignedUploadUrl } from "./s3.service";

type ViewMenuOptions = {
  restaurantId?: string;
  branchId?: string;
  accessibleBranchIds?: Array<string | Types.ObjectId>;
};

const toObjectId = (value: string, fieldName: string) => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${fieldName}`, 400);
  }

  return new Types.ObjectId(value);
};

const normalizeBranchIds = (branchIds: string[]) => {
  const uniqueBranchIds = [...new Set(branchIds.filter(Boolean))];// Removes falsy values from the array , Falsy values in JavaScript: false, 0, "", null, undefined, NaN . set send only unique value 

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

const normalizeAddOns = (addOns: MenuType["addOns"] = []) =>
  addOns
    .filter((addOn) => addOn?.name?.trim())
    .map((addOn) => ({
      name: addOn.name.trim(),
      price: Number(addOn.price ?? 0),
      isAvailable: addOn.isAvailable ?? true,
    }));

const normalizeImages = (images: MenuImage[] = []) =>
  images
    .filter((image) => image?.s3Key?.trim() || image?.url?.trim())
    .map((image, index) => ({
      s3Key: (image.s3Key ?? image.url ?? "").trim(),
      mimeType: image.mimeType?.trim(),
      sizeBytes: image.sizeBytes,
      altText: image.altText?.trim(),
      isPrimary: image.isPrimary ?? index === 0,
      displayOrder: image.displayOrder ?? index,
    }))
    .sort((left, right) => (left.displayOrder ?? 0) - (right.displayOrder ?? 0));

const buildMenuDocument = (payload: MenuType, branchId: string) => ({
  restaurantId: toObjectId(payload.restaurantId, "restaurantId"),
  branchId: toObjectId(branchId, "branchId"),
  name: payload.name.trim(),
  description: payload.description?.trim() || undefined,
  price: Number(payload.price),
  addOns: normalizeAddOns(payload.addOns),
  category: payload.category.trim(),
  images: normalizeImages(payload.images ?? []),
  isVeg: payload.isVeg ?? true,
  isSpicy: payload.isSpicy ?? false,
  has3DModel: payload.has3DModel ?? false,
  isAvailable: payload.isAvailable ?? true,
  isDeleted: payload.isDeleted ?? false,
  preparationTimeMinutes: Number(payload.preparationTimeMinutes),
  rating: payload.rating ?? { average: 0, count: 0 },
});

const serializeMenu = async (menu: any) => {
  const images = await Promise.all(
    (menu.images ?? []).map(async (image: any) => ({
      ...image,
      url: await getSignedReadUrl(image.s3Key),
    })),
  );

  return {
    ...menu,
    _id: menu._id?.toString?.() ?? menu._id,
    restaurantId: menu.restaurantId?.toString?.() ?? menu.restaurantId,
    branchId: menu.branchId?.toString?.() ?? menu.branchId,
    branchIds: menu.branchId ? [menu.branchId.toString()] : [],
    images,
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

  return serializeMenu(menu);
};

/* =====================
   CREATE MENU
===================== */
export const createMenuService = async (payload: MenuType) => {
  const branchIds = normalizeBranchIds(payload.branchIds);
  const menusToCreate = branchIds.map((branchId) => ({
    ...buildMenuDocument(payload, branchId),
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
export const updateMenuService = async (menuId: string, payload: MenuType) => {
  const menuObjectId = toObjectId(menuId, "menuId");
  const branchIds = normalizeBranchIds(payload.branchIds);
  const nextBranchId = branchIds[0];

  if (!nextBranchId) {
    throw new AppError("At least one branch ID is required", 400);
  }

  const updatedMenu = await MenuModel.findOneAndUpdate(
    {
      _id: menuObjectId,
      isDeleted: false,
    },
    {
      $set: buildMenuDocument(payload, nextBranchId),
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

  return serializeMenu(updatedMenu);
};

export const createMenuUploadUrlService = async (input: {
  restaurantId: string;
  branchId: string;
  fileName: string;
  contentType: string;
}) => {
  const sanitizedFileName = input.fileName.replace(/[^a-zA-Z0-9.\-_]/g, "-");
  const key = `restaurants/${input.restaurantId}/branches/${input.branchId}/menu/${Date.now()}-${sanitizedFileName}`;

  return getSignedUploadUrl({
    key,
    contentType: input.contentType,
  });
};
