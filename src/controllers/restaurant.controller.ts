import { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import {
  completeRestaurantPaymentConnectionService,
  createRestaurantService,
  getRestaurantPaymentConnectionService,
  getRestaurantByIdService,
  getAllRestaurantsService,
  manageRestaurantPaymentConnectionLifecycleService,
  previewRestaurantPaymentConnectionService,
  startRestaurantPaymentConnectionService,
  updateRestaurantService,
  toggleRestaurantStatusService,
} from "../services/restaurant.service";


const mapRestaurantResponse = (restaurant: any) => {
  if (!restaurant) {
    return null;
  }

  return {
    id: restaurant._id?.toString(),
    name: restaurant.name ?? "",
    legalName: restaurant.legalName ?? "",
    gstNumber: restaurant.gstNumber ?? "",
    supportEmail: restaurant.supportEmail ?? "",
    supportPhone: restaurant.supportPhone ?? "",
    isActive: restaurant.isActive ?? false,
    isVerified: restaurant.isVerified ?? false,
    createdAt: restaurant.createdAt ?? null,
    updatedAt: restaurant.updatedAt ?? null,
  };
};




/* =====================
   CREATE RESTAURANT
===================== */
export const createRestaurant = asyncHandler(
  async (req: Request, res: Response) => {
    const restaurant = await createRestaurantService(req, req.body);

    res.status(201).json({
      success: true,
      message: "Restaurant created successfully",
      data: mapRestaurantResponse(restaurant),
    });
  }
);

/* =====================
   GET RESTAURANT BY ID
===================== */
export const getRestaurantById = asyncHandler(
  async (req: Request<{ restaurantId: string }>, res: Response) => {
    const restaurant = await getRestaurantByIdService(
      req,
      req.params.restaurantId
    );

    res.status(200).json({
      success: true,
      data: mapRestaurantResponse(restaurant),
    });
  }
);

/* =====================
   GET ALL RESTAURANTS
===================== */
export const getAllRestaurants = asyncHandler(
  async (_req: Request, res: Response) => {
    const restaurants = await getAllRestaurantsService();

    res.status(200).json({
      success: true,
      count: restaurants.length,
      data: restaurants.map(mapRestaurantResponse),
    });
  }
);

/* =====================
   UPDATE RESTAURANT
===================== */
export const updateRestaurant = asyncHandler(
  async (
    req: Request<{ restaurantId: string }>,
    res: Response
  ) => {
    const restaurant = await updateRestaurantService(
      req,
      req.params.restaurantId,
      req.body
    );

    res.status(200).json({
      success: true,
      data: mapRestaurantResponse(restaurant),
    });
  }
);

/* =====================
   TOGGLE STATUS
===================== */
export const toggleRestaurantStatus = asyncHandler(
  async (
    req: Request<{ restaurantId: string }, {}, { isActive: boolean }>,
    res: Response
  ) => {
    const restaurant = await toggleRestaurantStatusService(
      req,
      req.params.restaurantId,
      req.body.isActive
    );

    res.status(200).json({
      success: true,
      message: `Restaurant ${
        restaurant.isActive ? "activated" : "deactivated"
      }`,
      data: {
        id: restaurant._id.toString(),
        isActive: restaurant.isActive,
        updatedAt: restaurant.updatedAt,
      },
    });
  }
);

export const getRestaurantPaymentConnection = asyncHandler(
  async (req: Request<{ restaurantId: string }>, res: Response) => {
    const data = await getRestaurantPaymentConnectionService(req, req.params.restaurantId);

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const startRestaurantPaymentConnection = asyncHandler(
  async (req: Request<{ restaurantId: string }>, res: Response) => {
    const data = await startRestaurantPaymentConnectionService(
      req,
      req.params.restaurantId,
      req.body,
    );

    res.status(200).json({
      success: true,
      message: "Razorpay Route onboarding submitted",
      data,
    });
  },
);

export const previewRestaurantPaymentConnection = asyncHandler(
  async (req: Request<{ restaurantId: string }>, res: Response) => {
    const data = await previewRestaurantPaymentConnectionService(
      req,
      req.params.restaurantId,
      req.body,
    );

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const completeRestaurantPaymentConnection = asyncHandler(
  async (req: Request<{ restaurantId: string }>, res: Response) => {
    const data = await completeRestaurantPaymentConnectionService(req, req.params.restaurantId);

    res.status(200).json({
      success: true,
      message: "Razorpay Route activation status synced",
      data,
    });
  },
);

export const manageRestaurantPaymentConnectionLifecycle = asyncHandler(
  async (
    req: Request<
      { restaurantId: string },
      {},
      { action: "INACTIVATE" | "REACTIVATE" | "DELETE"; reason?: string }
    >,
    res: Response,
  ) => {
    const data = await manageRestaurantPaymentConnectionLifecycleService(
      req,
      req.params.restaurantId,
      req.body,
    );

    const actionMessageMap = {
      INACTIVATE: "Razorpay Route connection marked inactive",
      REACTIVATE: "Razorpay Route connection reactivated",
      DELETE: "Razorpay Route connection removed from this restaurant",
    } as const;

    res.status(200).json({
      success: true,
      message: actionMessageMap[req.body.action],
      data,
    });
  },
);






// | Generic   | Represents                     | Example                 |
// | --------- | ------------------------------ | ----------------------- |
// | `Params`  | `req.params` (path parameters) | `/restaurants/:id`      |
// | `ResBody` | `res.json()` type (response)   | `{ success: boolean }`  |
// | `ReqBody` | `req.body` (POST/PATCH body)   | `{ isActive: boolean }` |
// | `Query`   | `req.query` (URL query string) | `?sort=rating&limit=10` |




// | Place                        | Purpose                                                                                               |
// | ---------------------------- | ----------------------------------------------------------------------------------------------------- |
// | `Request<..., ResBody, ...>` | Hint to TypeScript what **response shape** is expected when using `res.json()` inside this controller |
// | `Response<ResBody>`          | Actually enforces the **shape of the JSON you send** with `res.json()`                                |


