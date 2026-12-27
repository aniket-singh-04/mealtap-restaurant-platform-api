import { Request, Response } from "express";
import { UserRole } from "../types/userType";
import { asyncHandler } from "../utils/asyncHandler";
import {
  createMenuUploadUrlService,
  viewMenuService,
  createMenuService,
  deleteMenuService,
  updateMenuService,
  getMenuByIdService,
} from "../services/menu.service";
import {
  getMyMenuRatingService,
  upsertMenuRatingService,
} from "../services/rating.service";
import { MenuType } from "../types/menuType";

/* =====================
   VIEW MENU
===================== */
export const menuView = asyncHandler(
  async (
    req: Request<{}, {}, {}, { restaurantId?: string; branchId?: string }>,
    res: Response
  ) => {
    const { restaurantId, branchId } = req.query;
    const resolvedRestaurantId = restaurantId ?? req.user?.restroId?.toString?.();
    const menuList = await viewMenuService({
      ...(resolvedRestaurantId ? { restaurantId: resolvedRestaurantId } : {}),
      ...(branchId ? { branchId } : {}),
      accessibleBranchIds:
        req.user?.role === UserRole.BRANCH_OWNER || req.user?.role === UserRole.STAFF
          ? req.user.branchIds ?? []
          : [],
    });

    res.status(200).json({
      success: true,
      count: menuList.length,
      data: menuList,
    });
  }
);

export const getMenuByBranch = asyncHandler(
  async (req: Request<{ branchId: string }>, res: Response) => {
    const menuList = await viewMenuService({
      branchId: req.params.branchId,
    });

    res.status(200).json({
      success: true,
      count: menuList.length,
      data: menuList,
    });
  }
);

/* =====================
   CREATE MENU
===================== */
export const menuCreate = asyncHandler(
  async (req: Request<{}, {}, MenuType>, res: Response) => {
    const menu = await createMenuService(req, req.body);

    res.status(201).json({
      success: true,
      message: "Menu item created successfully",
      data: menu,
    });
  }
);

/* =====================
   GET MENU BY ID
===================== */
export const getMenuById = asyncHandler(
  async (req: Request<{ menuId: string }>, res: Response) => {
    const menu = await getMenuByIdService(req.params.menuId);

    res.status(200).json({
      success: true,
      data: menu,
    });
  }
);

/* =====================
  UPDATE MENU
===================== */
export const updateMenu = asyncHandler(
  async (req: Request<{ menuId: string }, {}, MenuType>, res: Response) => {
    const result = await updateMenuService(req, req.params.menuId, req.body);

    res.status(200).json({
      success: true,
      data: result.menu,
      ...(result.warning ? { warning: result.warning } : {}),
    });
  }
);

export const deleteMenu = asyncHandler(
  async (req: Request<{ menuId: string }>, res: Response) => {
    const result = await deleteMenuService(req, req.params.menuId);

    res.status(200).json({
      success: true,
      message: result.message,
      data: {
        menuId: result.menuId,
      },
    });
  },
);

export const createMenuUploadUrl = asyncHandler(
  async (
    req: Request<{}, {}, { restaurantId: string; branchId: string; fileName: string; contentType: string }>,
    res: Response,
  ) => {
    const data = await createMenuUploadUrlService(req, req.body);

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const getMyMenuRating = asyncHandler(
  async (req: Request<{ menuId: string }>, res: Response) => {
    const data = await getMyMenuRatingService(req.user, req.params.menuId);

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const upsertMenuRating = asyncHandler(
  async (
    req: Request<{ menuId: string }, {}, { rating: number; review?: string }>,
    res: Response,
  ) => {
    const data = await upsertMenuRatingService(req.user, req.params.menuId, req.body);

    res.status(200).json({
      success: true,
      message: "Rating saved successfully",
      data,
    });
  },
);
