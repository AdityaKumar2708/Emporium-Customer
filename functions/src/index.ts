
import { setGlobalOptions } from "firebase-functions";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import Razorpay from "razorpay";
import * as crypto from "crypto";

setGlobalOptions({ maxInstances: 10 });

initializeApp();

const db = getFirestore();

const RAZORPAY_KEY_ID = defineSecret("RAZORPAY_KEY_ID");
const RAZORPAY_KEY_SECRET = defineSecret("RAZORPAY_KEY_SECRET");

interface CheckoutItem {
  productId: string;
  quantity: number;
  variantId?: string;
}

interface DeliveryAddress {
  fullName: string;
  phoneNumber: string;
  house: string;
  area: string;
  city: string;
  state: string;
  pincode: string;
}

const DELIVERY_CHARGE = 150;

function getRazorpay(): Razorpay {
  return new Razorpay({
    key_id: RAZORPAY_KEY_ID.value(),
    key_secret: RAZORPAY_KEY_SECRET.value()
  });
}

function validateAddress(address: DeliveryAddress): void {
  if (
    !address ||
    !address.fullName?.trim() ||
    !/^[0-9]{10}$/.test(address.phoneNumber || "") ||
    !address.house?.trim() ||
    !address.area?.trim() ||
    !address.city?.trim() ||
    !address.state?.trim() ||
    !/^[0-9]{6}$/.test(address.pincode || "")
  ) {
    throw new HttpsError(
      "invalid-argument",
      "Please provide a valid delivery address."
    );
  }
}

async function calculateServerTotal(
  items: CheckoutItem[]
): Promise<{ items: object[]; subtotal: number; total: number }> {
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    throw new HttpsError("invalid-argument", "Invalid checkout items.");
  }

  const verifiedItems: object[] = [];
  let subtotal = 0;

  for (const item of items) {
    if (
      !item.productId ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 99
    ) {
      throw new HttpsError("invalid-argument", "Invalid product or quantity.");
    }

    // Variant pricing is not enabled until the Admin variant schema is verified.
    if (item.variantId) {
      throw new HttpsError(
        "failed-precondition",
        "Variant checkout is temporarily unavailable."
      );
    }

    const productDoc = await db
      .collection("products")
      .doc(item.productId)
      .get();

    if (!productDoc.exists) {
      throw new HttpsError("not-found", "A selected product was not found.");
    }

    const product = productDoc.data()!;

    if (product.status !== "active") {
      throw new HttpsError(
        "failed-precondition",
        `${product.name || "A product"} is no longer available.`
      );
    }

    const basePrice = Number(product.price);
    const savedCustomerPrice = Number(product.customerPrice);

    if (!Number.isFinite(basePrice) || basePrice <= 0) {
      throw new HttpsError(
        "failed-precondition",
        "A product has an invalid price."
      );
    }

    const unitPrice =
      Number.isFinite(savedCustomerPrice) && savedCustomerPrice > 0
        ? savedCustomerPrice
        : Math.round(basePrice * 1.03 * 100) / 100;

    if (
      typeof product.stock === "number" &&
      product.stock < item.quantity
    ) {
      throw new HttpsError(
        "failed-precondition",
        `${product.name || "A product"} does not have enough stock.`
      );
    }

    const lineTotal = Math.round(unitPrice * item.quantity * 100) / 100;

    subtotal += lineTotal;

    verifiedItems.push({
      productId: item.productId,
      name: String(product.name || "Product"),
      brand: String(product.brand || ""),
      image: Array.isArray(product.images)
        ? typeof product.images[0] === "string"
          ? product.images[0]
          : String(product.images[0]?.url || "")
        : "",
      price: unitPrice,
      quantity: item.quantity,
      lineTotal
    });
  }

  subtotal = Math.round(subtotal * 100) / 100;

  const total = Math.round((subtotal + DELIVERY_CHARGE) * 100) / 100;

  return {
    items: verifiedItems,
    subtotal,
    total
  };
}

/**
 * Creates a Razorpay order using prices verified from Firestore.
 */
export const createRazorpayOrder = onCall(
  {
  secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET],
  cors: [
    "http://localhost:4200",
    "http://10.143.157.94:4200"
  ]
},
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Please log in first.");
    }

    const uid = request.auth.uid;

    const {
      items,
      address,
      checkoutType
    } = request.data || {};

    if (!["single", "cart"].includes(checkoutType)) {
      throw new HttpsError("invalid-argument", "Invalid checkout type.");
    }

    if (checkoutType === "single" && (!Array.isArray(items) || items.length !== 1)) {
      throw new HttpsError(
        "invalid-argument",
        "Single-item checkout must contain exactly one product."
      );
    }

    validateAddress(address);

    const calculated = await calculateServerTotal(items);

    const amountInPaise = Math.round(calculated.total * 100);

    if (!Number.isSafeInteger(amountInPaise) || amountInPaise <= 0) {
      throw new HttpsError("invalid-argument", "Invalid payment amount.");
    }

    try {

      console.log('RAZORPAY CONFIG CHECK:', {
  keyIdPrefix: RAZORPAY_KEY_ID.value().slice(0, 12),
  keySecretLength: RAZORPAY_KEY_SECRET.value().length,
  isTestKey: RAZORPAY_KEY_ID.value().startsWith('rzp_test_')
});
      const razorpay = getRazorpay();

      const razorpayOrder = await razorpay.orders.create({
        amount: amountInPaise,
        currency: "INR",
        receipt: `emp_${Date.now()}`,
        notes: {
          userId: uid,
          checkoutType
        }
      });

      // The Razorpay order ID is also the Firestore document ID.
      await db.collection("orders").doc(razorpayOrder.id).set({
        userId: uid,
        items: calculated.items,
        address,
        checkoutType,
        subtotal: calculated.subtotal,
        deliveryCharge: DELIVERY_CHARGE,
        total: calculated.total,
        currency: "INR",
        razorpayOrderId: razorpayOrder.id,
        paymentStatus: "pending",
        orderStatus: "payment_pending",
        createdAt: FieldValue.serverTimestamp()
      });

      return {
        success: true,
        keyId: RAZORPAY_KEY_ID.value(),
        razorpayOrderId: razorpayOrder.id,
        amount: amountInPaise,
        currency: "INR"
      };
    } catch (error: any) {
  console.error("RAZORPAY_ORDER_ERROR:", {
    message: error?.message,
    statusCode: error?.statusCode,
    description: error?.error?.description,
    code: error?.error?.code,
    stack: error?.stack
  });

  throw new HttpsError(
    "internal",
    error?.error?.description ||
    error?.message ||
    "Unable to create payment order."
  );
}
  }
);

/**
 * Verifies Razorpay's payment signature and confirms the Firestore order.
 */
export const verifyRazorpayPayment = onCall(
  {
  secrets: [RAZORPAY_KEY_SECRET],
  cors: [
    "http://localhost:4200",
    "http://10.143.157.94:4200"
   ]
},
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Please log in first.");
    }

    const uid = request.auth.uid;

    const {
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature
    } = request.data || {};

    if (
      !razorpayOrderId ||
      !razorpayPaymentId ||
      !razorpaySignature
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Payment verification details are missing."
      );
    }

    const orderRef = db.collection("orders").doc(razorpayOrderId);

    const orderSnapshot = await orderRef.get();

    if (!orderSnapshot.exists) {
      throw new HttpsError("not-found", "Payment order not found.");
    }

    const orderData = orderSnapshot.data()!;

    if (orderData.userId !== uid) {
      throw new HttpsError("permission-denied", "This order does not belong to you.");
    }

    // Already verified: do not create another order.
    if (orderData.paymentStatus === "paid") {
      if (orderData.razorpayPaymentId === razorpayPaymentId) {
        return { success: true, alreadyVerified: true };
      }

      throw new HttpsError(
        "already-exists",
        "This order has already been paid."
      );
    }

    const body = `${razorpayOrderId}|${razorpayPaymentId}`;

    const expectedSignature = crypto
      .createHmac("sha256", RAZORPAY_KEY_SECRET.value())
      .update(body)
      .digest("hex");

    const received = Buffer.from(razorpaySignature, "hex");
    const expected = Buffer.from(expectedSignature, "hex");

    if (
      received.length !== expected.length ||
      !crypto.timingSafeEqual(received, expected)
    ) {
      throw new HttpsError(
        "permission-denied",
        "Payment signature verification failed."
      );
    }

    try {
      // Also check the payment directly with Razorpay.
      const razorpay = getRazorpay();

      const payment = await razorpay.payments.fetch(razorpayPaymentId);

      if (
        payment.order_id !== razorpayOrderId ||
        payment.status !== "captured"
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Payment has not been captured yet."
        );
      }

      if (Number(payment.amount) !== Math.round(Number(orderData.total) * 100)) {
        throw new HttpsError(
          "failed-precondition",
          "Payment amount does not match the order."
        );
      }

      await db.runTransaction(async (transaction) => {
        const latestOrder = await transaction.get(orderRef);

        if (!latestOrder.exists) {
          throw new HttpsError("not-found", "Order not found.");
        }

        const latestData = latestOrder.data()!;

        if (latestData.userId !== uid) {
          throw new HttpsError("permission-denied", "Order ownership mismatch.");
        }

        if (latestData.paymentStatus === "paid") {
          if (latestData.razorpayPaymentId !== razorpayPaymentId) {
            throw new HttpsError(
              "already-exists",
              "This order has already been paid."
            );
          }
          return;
        }

        transaction.update(orderRef, {
          razorpayPaymentId,
          razorpaySignature,
          paymentStatus: "paid",
          orderStatus: "confirmed",
          paidAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });
      });

      return { success: true };
    } catch (error) {
      if (error instanceof HttpsError) {
        throw error;
      }

      console.error("Payment verification error:", error);

      throw new HttpsError(
        "internal",
        "Unable to verify payment. Please contact support if money was deducted."
      );
    }
  }
);
