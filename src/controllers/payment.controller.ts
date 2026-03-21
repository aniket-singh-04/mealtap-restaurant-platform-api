import { Request, Response, NextFunction } from "express";
import { Types } from "mongoose";
import { PaymentModel } from "../model/payment.model";
import { OrderModel } from "../model/order.model";
import {
  PaymentProvider,
  PaymentStatus,
} from "../types/paymentTypes";
import { PaymentStatus as OrderPaymentStatus } from "../types/orderTypes";

/* =========================
   CREATE PAYMENT (INIT)
========================= */

interface CreatePaymentBody {
  orderId: string;
  provider: PaymentProvider;
  providerRefId: string;
  amount: number;
}

export const createPayment = async (
  req: Request<{}, {}, CreatePaymentBody>,
  res: Response,
  next: NextFunction
): Promise<Response | void> => {
  try {
    const { orderId, provider, providerRefId, amount } = req.body;

    if (
      !orderId ||
      !provider ||
      !providerRefId ||
      amount === undefined
    ) {
      return res.status(400).json({
        success: false,
        message: "Missing payment fields",
      });
    }

    if (!Types.ObjectId.isValid(orderId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid orderId",
      });
    }

    const order = await OrderModel.findById(orderId);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const payment = await PaymentModel.create({
      orderId,
      provider,
      providerRefId,
      amount,
      currency: "INR",
      status: PaymentStatus.INITIATED,
    });

    return res.status(201).json({
      success: true,
      data: payment,
    });
  } catch (error) {
    next(error);
  }
};


// confirm payment
interface ConfirmPaymentBody {
  providerRefId: string;
}

export const confirmPayment = async (
  req: Request<{ paymentId: string }, {}, ConfirmPaymentBody>,
  res: Response,
  next: NextFunction
): Promise<Response | void> => {
  try {
    const { paymentId } = req.params;

    const payment = await PaymentModel.findById(paymentId);
    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment not found",
      });
    }

    if (payment.status !== PaymentStatus.INITIATED) {
      return res.status(400).json({
        success: false,
        message: "Payment already processed",
      });
    }

    payment.status = PaymentStatus.SUCCESS;
    payment.capturedAt = new Date();
    await payment.save();

    await OrderModel.findByIdAndUpdate(payment.orderId, {
      paymentStatus: OrderPaymentStatus.FULL_PAID,
    });

    return res.status(200).json({
      success: true,
      message: "Payment confirmed",
    });
  } catch (error) {
    next(error);
  }
};


// refund payment
export const refundPayment = async (
  req: Request<{ paymentId: string }>,
  res: Response,
  next: NextFunction
): Promise<Response | void> => {
  try {
    const { paymentId } = req.params;

    const payment = await PaymentModel.findById(paymentId);
    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment not found",
      });
    }

    if (payment.status !== PaymentStatus.SUCCESS) {
      return res.status(400).json({
        success: false,
        message: "Only successful payments can be refunded",
      });
    }

    payment.status = PaymentStatus.REFUNDED;
    await payment.save();

    return res.status(200).json({
      success: true,
      message: "Payment refunded",
    });
  } catch (error) {
    next(error);
  }
};
