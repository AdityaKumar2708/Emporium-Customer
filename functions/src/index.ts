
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

const RAZORPAY_KEY_ID = defineSecret('RAZORPAY_KEY_ID');
const RAZORPAY_KEY_SECRET = defineSecret('RAZORPAY_KEY_SECRET');

// Shipmozo secrets — existing Razorpay secrets ko mat hatana.
const SHIPMOZO_PUBLIC_KEY = defineSecret("SHIPMOZO_PUBLIC_KEY");
const SHIPMOZO_PRIVATE_KEY = defineSecret("SHIPMOZO_PRIVATE_KEY");

const SHIPMOZO_WAREHOUSE_PINCODE = "444805";

const SHIPMOZO_WAREHOUSE_ID = '158639';



async function createShipmozoShipment(razorpayOrderId: string, orderData: any): Promise<any> {
  const orderRef = db.collection('orders').doc(razorpayOrderId);

  // Stable 20-character ID: retries always use the same Shipmozo order ID.
  const shipmozoReferenceId = crypto
    .createHash('sha256')
    .update(razorpayOrderId)
    .digest('hex')
    .slice(0, 20);

  // Claim booking safely before making external API calls.
  const booking = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(orderRef);

    if (!snapshot.exists) {
      throw new Error('Order not found.');
    }

    const current = snapshot.data()!;
    const shipping = current.shipping || {};

    if (
      ['push_started', 'push_unknown'].includes(shipping.bookingStatus) &&
      !shipping.shipmozoOrderId
    ) {
      throw new Error(
        'Previous Shipmozo push result is unknown. Manual reconciliation is required.',
      );
    }

    if (current.paymentStatus !== 'paid') {
      throw new Error('Payment is not confirmed.');
    }

    if (shipping.bookingStatus === 'assigned') {
      return {
        alreadyAssigned: true,
        shipping,
      };
    }

    const startedAt = shipping.processingStartedAt?.toMillis?.() || 0;
    const lockIsActive =
      shipping.bookingStatus === 'processing' && Date.now() - startedAt < 5 * 60 * 1000;

    if (lockIsActive) {
      throw new Error('Shipment booking is already in progress. Retry later.');
    }

    transaction.update(orderRef, {
      'shipping.bookingStatus': 'processing',
      'shipping.processingStartedAt': FieldValue.serverTimestamp(),
      'shipping.lastAttemptAt': FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return {
      alreadyAssigned: false,
      shipmozoOrderId: shipping.shipmozoOrderId || '',
    };
  });

  if (booking.alreadyAssigned) {
    return booking.shipping;
  }

  let pushRequestStarted = false;

  try {
    const address = orderData.address;
    const items = orderData.items;

    if (!address || !Array.isArray(items) || items.length === 0) {
      throw new Error('Order address or items are missing.');
    }

    const requiredAddressFields = [
      address.fullName,
      address.phoneNumber,
      address.house,
      address.city,
      address.state,
      address.pincode,
    ];

    if (requiredAddressFields.some((value) => !String(value || '').trim())) {
      throw new Error('Incomplete delivery address.');
    }

    const totalWeight = items.reduce(
      (sum: number, item: any) => sum + Number(item.weight || 0) * Number(item.quantity || 0),
      0,
    );

    if (!Number.isFinite(totalWeight) || totalWeight <= 0) {
      throw new Error('Valid product weight is missing.');
    }

    // Combined dimensions for one carton.
    // Packing assumption: products are stacked vertically.
    const length = Math.max(...items.map((item: any) => Number(item.length || 0)));

    const width = Math.max(...items.map((item: any) => Number(item.width || 0)));

    const height = items.reduce(
      (sum: number, item: any) => sum + Number(item.height || 0) * Number(item.quantity || 0),
      0,
    );

    if (![length, width, height].every((value) => Number.isFinite(value) && value > 0)) {
      throw new Error('Valid product dimensions are missing.');
    }

    let shipmozoOrderId = booking.shipmozoOrderId;

    // Create the Shipmozo order only if no internal ID was saved earlier.
    if (!shipmozoOrderId) {
      const pushPayload = {
        order_id: shipmozoReferenceId,
        order_date: new Date().toISOString().slice(0, 10),
        order_type: 'ESSENTIALS',

        consignee_name: address.fullName,
        consignee_phone: Number(address.phoneNumber),
        consignee_email: address.email || undefined,
        consignee_address_line_one: `${address.house}, ${address.area || ''}`.trim(),
        consignee_address_line_two: undefined,
        consignee_pin_code: Number(address.pincode),
        consignee_city: address.city,
        consignee_state: address.state,

        product_detail: items.map((item: any) => ({
          name: String(item.name || 'Product'),
          sku_number: String(item.sku || item.productId),
          quantity: Number(item.quantity),
          hsn: item.hsn || undefined,
          unit_price: Number(item.price),
          product_category: String(item.category || 'Other'),
        })),

        payment_type: 'PREPAID',
        weight: totalWeight,
        length,
        width,
        height,
        warehouse_id: SHIPMOZO_WAREHOUSE_ID,
        type_of_package: 'SPS',
      };

      await orderRef.update({
        'shipping.bookingStatus': 'push_started',
        'shipping.referenceId': shipmozoReferenceId,
        'shipping.pushStartedAt': FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      pushRequestStarted = true;
      const pushResult = await shipmozoRequest('push-order', pushPayload);

      shipmozoOrderId = String(pushResult.data?.order_id || '');

      if (!shipmozoOrderId) {
        throw new Error('Shipmozo did not return an internal order ID.');
      }

      // Persist immediately so courier-assignment retries skip push-order.
      await orderRef.update({
        'shipping.shipmozoOrderId': shipmozoOrderId,
        'shipping.referenceId': shipmozoReferenceId,
        'shipping.bookingStatus': 'order_created',
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    // Assign courier using the saved Shipmozo internal order ID.
    const assignResult = await shipmozoRequest('auto-assign-order', {
      order_id: shipmozoOrderId,
    });

    const shippingData = {
      provider: 'Shipmozo',
      shipmozoOrderId,
      estimatedDelivery: (() => {
        const date = new Date();
        date.setDate(date.getDate() + 5);
        return date.toISOString().split('T')[0];
      })(),
      referenceId: assignResult.data?.reference_id || shipmozoReferenceId,
      awbNumber: assignResult.data?.awb_number || '',
      courierName: assignResult.data?.courier_company || '',
      trackingUrl: assignResult.data?.awb_number
        ? `https://panel.shipmozo.com/track-order?uid=8nf63KAIgWu0XtSPTwsq&awb=${assignResult.data.awb_number}`
        : '',
      shippingStatus: 'assigned',
      bookingStatus: 'assigned',
      bookedAt: FieldValue.serverTimestamp(),
    };

    await orderRef.update({
      shipping: shippingData,
      updatedAt: FieldValue.serverTimestamp(),
    });

    return {
      ...shippingData,
      bookedAt: new Date().toISOString(),
    };
  } catch (error: any) {
    const latestOrder = await orderRef.get();
    const latestShipping = latestOrder.data()?.shipping || {};

    const pushOutcomeUnknown = pushRequestStarted && !latestShipping.shipmozoOrderId;

    await orderRef.update({
      'shipping.bookingStatus': pushOutcomeUnknown ? 'push_unknown' : 'failed',
      'shipping.lastError': error?.message || 'Unknown shipping error',
      'shipping.lastFailedAt': FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    throw error;
  }
}



const SHIPMOZO_BASE_URL = 'https://shipping-api.com/app/api/v1';
interface ShipmozoResponse {
  result: string | number;
  message?: string;
  data?: any;
}

async function shipmozoRequest(
  endpoint: string,
  payload: Record<string, any>
): Promise<ShipmozoResponse> {

  const response = await fetch(
    `${SHIPMOZO_BASE_URL}/${endpoint}`,
    {
      method: 'POST',
      headers: {
        'public-key': SHIPMOZO_PUBLIC_KEY.value(),
        'private-key': SHIPMOZO_PRIVATE_KEY.value(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000)
    }
  );

  const result = await response.json() as ShipmozoResponse;

  if (!response.ok || String(result.result) !== '1') {
    throw new Error(
      result.message || `Shipmozo ${endpoint} request failed`
    );
  }

  return result;
}

interface CheckoutItem {
  productId: string;
  quantity: number;
  variantId?: string;
}

interface DeliveryAddress {
  fullName: string;
  email: string;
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
    !/^[0-9]{10}$/.test(address.phoneNumber || '') ||
    !address.email?.trim() ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.email.trim()) ||
    !address.house?.trim() ||
    !address.area?.trim() ||
    !address.city?.trim() ||
    !address.state?.trim() ||
    !/^[0-9]{6}$/.test(address.pincode || '')
  ) {
    throw new HttpsError('invalid-argument', 'Please provide a valid delivery address.');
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
      name: String(product.name || 'Product'),
      brand: String(product.brand || ''),
      image: Array.isArray(product.images)
        ? typeof product.images[0] === 'string'
          ? product.images[0]
          : String(product.images[0]?.url || '')
        : '',
      price: unitPrice,
      quantity: item.quantity,
      lineTotal,

      // Shipping details from Admin product listing
      sku: String(product.sku || product.skuNumber || item.productId),
      hsn: String(product.hsn || ''),
      weight: Number(product.weight || 0),
      length: Number(product.length || 0),
      width: Number(product.width || 0),
      height: Number(product.height || 0),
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


export const verifyRazorpayPayment = onCall(
  {
    secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, SHIPMOZO_PUBLIC_KEY, SHIPMOZO_PRIVATE_KEY],

    cors: ['http://localhost:4200', 'http://10.143.157.94:4200'],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Please log in first.');
    }

    const uid = request.auth.uid;

    const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = request.data || {};

    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      throw new HttpsError('invalid-argument', 'Payment verification details are missing.');
    }

    const orderRef = db.collection('orders').doc(razorpayOrderId);

    const orderSnapshot = await orderRef.get();

    if (!orderSnapshot.exists) {
      throw new HttpsError('not-found', 'Payment order not found.');
    }

    const orderData = orderSnapshot.data()!;

    if (orderData.userId !== uid) {
      throw new HttpsError('permission-denied', 'This order does not belong to you.');
    }

    // Already paid: allow verification to continue so pending
    // Shipmozo booking can be retried safely.
    if (orderData.paymentStatus === 'paid' && orderData.razorpayPaymentId !== razorpayPaymentId) {
      throw new HttpsError('already-exists', 'This order has already been paid.');
    }
    const body = `${razorpayOrderId}|${razorpayPaymentId}`;

    const expectedSignature = crypto
      .createHmac('sha256', RAZORPAY_KEY_SECRET.value())
      .update(body)
      .digest('hex');

    const received = Buffer.from(razorpaySignature, 'hex');
    const expected = Buffer.from(expectedSignature, 'hex');

    if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
      throw new HttpsError('permission-denied', 'Payment signature verification failed.');
    }

    try {
      // Also check the payment directly with Razorpay.
      const razorpay = getRazorpay();

      const payment = await razorpay.payments.fetch(razorpayPaymentId);

      if (payment.order_id !== razorpayOrderId || payment.status !== 'captured') {
        throw new HttpsError('failed-precondition', 'Payment has not been captured yet.');
      }

      if (Number(payment.amount) !== Math.round(Number(orderData.total) * 100)) {
        throw new HttpsError('failed-precondition', 'Payment amount does not match the order.');
      }

      await db.runTransaction(async (transaction) => {
        const latestOrder = await transaction.get(orderRef);

        if (!latestOrder.exists) {
          throw new HttpsError('not-found', 'Order not found.');
        }

        const latestData = latestOrder.data()!;

        if (latestData.userId !== uid) {
          throw new HttpsError('permission-denied', 'Order ownership mismatch.');
        }

        if (latestData.paymentStatus === 'paid') {
          if (latestData.razorpayPaymentId !== razorpayPaymentId) {
            throw new HttpsError('already-exists', 'This order has already been paid.');
          }
          return;
        }

        transaction.update(orderRef, {
          razorpayPaymentId,
          razorpaySignature,
          paymentStatus: 'paid',
          orderStatus: 'confirmed',
          paidAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      });

      // Payment is verified. Now create the Shipmozo shipment.
      try {
        const shipping = await createShipmozoShipment(razorpayOrderId, orderData);

        return {
          success: true,
          shippingCreated: true,
          shipping,
        };
      } catch (shippingError: any) {
        console.error('SHIPMOZO_BOOKING_ERROR:', {
          razorpayOrderId,
          message: shippingError?.message,
        });

        // Payment remains paid even if shipping fails.
        return {
          success: true,
          shippingCreated: false,
          shippingStatus: 'failed',
          message: 'Payment successful. Shipping booking is pending retry.',
        };
      }
    } catch (error) {
      if (error instanceof HttpsError) {
        throw error;
      }

      console.error('Payment verification error:', error);

      throw new HttpsError(
        'internal',
        'Unable to verify payment. Please contact support if money was deducted.',
      );
    }
  },
);

interface ProductDeliveryEstimateRequest {
  productId: string;
  variantId?: string;
  quantity: number;
}

export const getProductDeliveryEstimate = onCall(
  {
    region: 'asia-south1',
    secrets: [SHIPMOZO_PUBLIC_KEY, SHIPMOZO_PRIVATE_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Please log in to check delivery.');
    }

    const { productId, variantId, quantity } = request.data as ProductDeliveryEstimateRequest;

    if (
      typeof productId !== 'string' ||
      !productId.trim() ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 99
    ) {
      throw new HttpsError('invalid-argument', 'Invalid product or quantity.');
    }

    try {
      // 1. Get customer's default address from Firestore.
      const addressSnapshot = await db
        .collection('customers')
        .doc(request.auth.uid)
        .collection('addresses')
        .where('isDefault', '==', true)
        .limit(1)
        .get();

      if (addressSnapshot.empty) {
        throw new HttpsError('failed-precondition', 'Please add a default delivery address.');
      }

      const address = addressSnapshot.docs[0].data();
      const deliveryPincode = String(address.pincode || '').trim();

      if (!/^[0-9]{6}$/.test(deliveryPincode)) {
        throw new HttpsError('failed-precondition', 'Default address has an invalid pincode.');
      }

      // 2. Get trusted product data.
      const productSnapshot = await db.collection('products').doc(productId).get();

      if (!productSnapshot.exists) {
        throw new HttpsError('not-found', 'Product not found.');
      }

      const product = productSnapshot.data()!;

      if (product.status !== 'active') {
        throw new HttpsError('failed-precondition', 'This product is unavailable.');
      }

      // 3. Resolve selected variant, if applicable.
      let selectedVariant: any = null;

      if (product.hasVariants === true) {
        if (!variantId) {
          throw new HttpsError('failed-precondition', 'Please select a product variant.');
        }

        const variants = Array.isArray(product.variants) ? product.variants : [];

        selectedVariant = variants.find((variant: any) => String(variant.id || '') === variantId);

        if (!selectedVariant) {
          throw new HttpsError('not-found', 'Selected variant not found.');
        }

        if (Number(selectedVariant.stock) < quantity) {
          throw new HttpsError(
            'failed-precondition',
            'Selected variant does not have enough stock.',
          );
        }
      } else if (typeof product.stock === 'number' && product.stock < quantity) {
        throw new HttpsError('failed-precondition', 'Product does not have enough stock.');
      }

      // 4. Calculate trusted customer price.
      const rawUnitPrice = Number(selectedVariant ? selectedVariant.price : product.price);

      const savedCustomerPrice = Number(
        selectedVariant ? selectedVariant.customerPrice : product.customerPrice,
      );

      const unitPrice =
        Number.isFinite(savedCustomerPrice) && savedCustomerPrice > 0
          ? savedCustomerPrice
          : Number.isFinite(rawUnitPrice) && rawUnitPrice > 0
            ? Math.round(rawUnitPrice * 1.03 * 100) / 100
            : 0;

      if (unitPrice <= 0) {
        throw new HttpsError('failed-precondition', 'Product price is invalid.');
      }

      const orderAmount = Math.round(unitPrice * quantity * 100) / 100;

      // 5. Variant dimensions override product dimensions.
      // Missing variant dimensions inherit product dimensions.
      const getDimension = (key: string): number => {
        const variantValue = selectedVariant?.[key];

        const rawValue =
          variantValue !== null && variantValue !== undefined && variantValue !== ''
            ? variantValue
            : product[key];

        const value = Number(rawValue);

        if (!Number.isFinite(value) || value <= 0) {
          throw new HttpsError(
            'failed-precondition',
            `Please configure valid product ${key} for shipping.`,
          );
        }

        return value;
      };

      const weight = getDimension('weight') * quantity;
      const length = getDimension('length');
      const width = getDimension('width');
      const height = getDimension('height');

      if (weight > 70000) {
        throw new HttpsError(
          'failed-precondition',
          "Shipment weight exceeds Shipmozo's SPS limit.",
        );
      }

      // 6. Request Shipmozo rate calculator.
      const shipmozoResponse = await fetch(`${SHIPMOZO_BASE_URL}/rate-calculator`, {
        method: 'POST',
        headers: {
          'public-key': SHIPMOZO_PUBLIC_KEY.value(),
          'private-key': SHIPMOZO_PRIVATE_KEY.value(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          pickup_pincode: Number(SHIPMOZO_WAREHOUSE_PINCODE),
          delivery_pincode: Number(deliveryPincode),
          payment_type: 'PREPAID',
          shipment_type: 'FORWARD',
          order_amount: orderAmount,
          type_of_package: 'SPS',
          rov_type: 'ROV_OWNER',
          weight,
          dimensions: [
            {
              no_of_box: '1',
              length: String(length),
              width: String(width),
              height: String(height),
            },
          ],
        }),
        signal: AbortSignal.timeout(15000),
      });

      if (!shipmozoResponse.ok) {
        throw new HttpsError(
          'unavailable',
          'Shipmozo delivery service is temporarily unavailable.',
        );
      }

      const result: any = await shipmozoResponse.json();

      if (
        String(result.result) !== '1' ||
        !Array.isArray(result.data) ||
        result.data.length === 0
      ) {
        throw new HttpsError(
          'failed-precondition',
          result.message || 'Delivery is not available for this pincode.',
        );
      }

      // 7. Choose the cheapest available courier.
      const couriers = result.data
        .filter(
          (courier: any) =>
            Number.isFinite(Number(courier.total_charges)) && courier.estimated_delivery,
        )
        .sort((a: any, b: any) => Number(a.total_charges) - Number(b.total_charges));

      if (couriers.length === 0) {
        throw new HttpsError('unavailable', 'No courier estimate is available.');
      }

      const cheapestCourier = couriers[0];

      return {
        success: true,
        estimatedDelivery: String(cheapestCourier.estimated_delivery),
        courierName: String(cheapestCourier.name || ''),
        shippingCharge: Number(cheapestCourier.total_charges),
        city: String(address.city || ''),
        pincode: deliveryPincode,
      };
    } catch (error: any) {
      console.error('SHIPMOZO_DELIVERY_ESTIMATE_ERROR:', {
        message: error?.message,
        code: error?.code,
        stack: error?.stack,
      });

      if (error instanceof HttpsError) {
        throw error;
      }

      throw new HttpsError('internal', error?.message || 'Unable to calculate delivery estimate.');
    }
  },
);

export const customerCancelOrder = onCall(
  {
    secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, SHIPMOZO_PUBLIC_KEY, SHIPMOZO_PRIVATE_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Please log in first.');
    }

    const { razorpayOrderId, reason } = request.data || {};

    if (!razorpayOrderId || !reason) {
      throw new HttpsError('invalid-argument', 'Order ID and cancellation reason are required.');
    }

    const orderRef = db.collection('orders').doc(razorpayOrderId);
    const snapshot = await orderRef.get();

    if (!snapshot.exists) {
      throw new HttpsError('not-found', 'Order not found.');
    }

    const order = snapshot.data()!;

    if (order.userId !== request.auth.uid) {
      throw new HttpsError('permission-denied', 'You cannot cancel this order.');
    }

    if (order.paymentStatus !== 'paid') {
      throw new HttpsError(
        'failed-precondition',
        'Only paid orders can be cancelled through this request.',
      );
    }

    if (
      ['cancelled', 'delivered', 'returned'].includes(String(order.orderStatus || '').toLowerCase())
    ) {
      throw new HttpsError('failed-precondition', 'This order cannot be cancelled.');
    }

    const shipping = order.shipping || {};

    if (
      ['picked_up', 'in_transit', 'delivered'].includes(
        String(shipping.shippingStatus || '').toLowerCase(),
      )
    ) {
      throw new HttpsError(
        'failed-precondition',
        'Order has already been picked up. Cancellation is unavailable.',
      );
    }

    await orderRef.update({
      cancellation: {
        requested: true,
        reason: String(reason),
        status: 'requested',
        requestedAt: FieldValue.serverTimestamp(),
      },
      orderStatus: 'cancellation_requested',
      updatedAt: FieldValue.serverTimestamp(),
    });

    return {
      success: true,
      message:
        'Cancellation request submitted. Refund and shipment cancellation require processing.',
    };
  },
);
