import { setGlobalOptions } from 'firebase-functions';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { defineSecret } from 'firebase-functions/params';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import Razorpay from 'razorpay';
import * as crypto from 'crypto';

setGlobalOptions({ maxInstances: 10 });

initializeApp();

const db = getFirestore();

const RAZORPAY_KEY_ID = defineSecret('RAZORPAY_KEY_ID');
const RAZORPAY_KEY_SECRET = defineSecret('RAZORPAY_KEY_SECRET');

// Shipmozo secrets — existing Razorpay secrets ko mat hatana.
const SHIPMOZO_PUBLIC_KEY = defineSecret('SHIPMOZO_PUBLIC_KEY');
const SHIPMOZO_PRIVATE_KEY = defineSecret('SHIPMOZO_PRIVATE_KEY');

const SHIPMOZO_WAREHOUSE_PINCODE = '444805';

const SHIPMOZO_WAREHOUSE_ID = '158639';

export async function createShipmozoShipment(
  razorpayOrderId: string,
  orderData: any,
): Promise<any> {
  const orderRef = db.collection('orders').doc(razorpayOrderId);
  console.info('SHIPMENT_BOOKING_ATTEMPT_STARTED', {
    orderId: razorpayOrderId,
    documentPath: orderRef.path,
    paymentStatus: orderData?.paymentStatus || 'not-present-in-argument',
  });

  // Stable 20-character ID: retries always use the same Shipmozo order ID.
  const shipmozoReferenceId = crypto
    .createHash('sha256')
    .update(razorpayOrderId)
    .digest('hex')
    .slice(0, 20);

  let pushRequestStarted = false;
  try {
    // Claim booking safely before making external API calls.
    console.info('SHIPMENT_FIRESTORE_CLAIM_STARTED', {
      orderId: razorpayOrderId,
      documentPath: orderRef.path,
    });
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
        'shipping.estimatedDelivery':
          shipping.estimatedDelivery || orderData?.shipping?.estimatedDelivery || null,
        'shipping.lastError': FieldValue.delete(),
        'shipping.processingStartedAt': FieldValue.serverTimestamp(),
        'shipping.lastAttemptAt': FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      return {
        alreadyAssigned: false,
        shipmozoOrderId: shipping.shipmozoOrderId || '',
      };
    });
    console.info('SHIPMENT_FIRESTORE_CLAIM_SUCCEEDED', {
      orderId: razorpayOrderId,
      documentPath: orderRef.path,
      alreadyAssigned: booking.alreadyAssigned,
      bookingStatus: booking.shipping?.bookingStatus || 'processing',
    });

    if (booking.alreadyAssigned) {
      console.info('SHIPMENT_BOOKING_ALREADY_ASSIGNED', {
        orderId: razorpayOrderId,
        shipmozoOrderId: booking.shipping.shipmozoOrderId || null,
      });
      return booking.shipping;
    }
    console.info('SHIPMENT_BOOKING_CLAIMED', {
      orderId: razorpayOrderId,
      shipmozoOrderId: booking.shipmozoOrderId || null,
      bookingStatus: 'processing',
    });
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
        pickup_pincode: Number(SHIPMOZO_WAREHOUSE_PINCODE),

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

      console.info('SHIPMENT_FIRESTORE_UPDATE_STARTED', {
        orderId: razorpayOrderId,
        stage: 'push_started',
      });
      await orderRef.update({
        'shipping.bookingStatus': 'push_started',
        'shipping.referenceId': shipmozoReferenceId,
        'shipping.pushStartedAt': FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      console.info('SHIPMENT_FIRESTORE_UPDATE_SUCCEEDED', {
        orderId: razorpayOrderId,
        stage: 'push_started',
      });

      pushRequestStarted = true;
      const pushResult = await shipmozoRequest('push-order', pushPayload);

      shipmozoOrderId = String(pushResult.data?.order_id || '');

      if (!shipmozoOrderId) {
        throw new Error('Shipmozo did not return an internal order ID.');
      }

      // Persist immediately so courier-assignment retries skip push-order.
      console.info('SHIPMENT_FIRESTORE_UPDATE_STARTED', {
        orderId: razorpayOrderId,
        stage: 'order_created',
      });
      await orderRef.update({
        'shipping.shipmozoOrderId': shipmozoOrderId,
        'shipping.referenceId': shipmozoReferenceId,
        'shipping.bookingStatus': 'order_created',
        updatedAt: FieldValue.serverTimestamp(),
      });
      console.info('SHIPMENT_FIRESTORE_UPDATE_SUCCEEDED', {
        orderId: razorpayOrderId,
        stage: 'order_created',
        shipmozoOrderId,
      });
    }

    // Assign courier using the saved Shipmozo internal order ID.
    const assignResult = await shipmozoRequest('auto-assign-order', {
      order_id: shipmozoOrderId,
    });

    // Persist carrier-assigned data immediately. A later pickup scheduling failure
    // must not discard the real AWB and courier assignment returned by Shipmozo.
    const assignedData = assignResult.data || {};
    const awbNumber = String(assignedData.awb_number || assignedData.awb || '');
    const shippingData: Record<string, any> = {
      ...(orderData.shipping || {}),
      provider: 'Shipmozo',
      shipmozoOrderId,
      estimatedDelivery: orderData.shipping?.estimatedDelivery || '',
      referenceId: String(assignedData.reference_id || shipmozoReferenceId),
      bookingStatus: 'assigned',
      ...(awbNumber ? { awbNumber } : {}),
      ...(assignedData.courier_company || assignedData.courier_name
        ? { courierName: String(assignedData.courier_company || assignedData.courier_name) }
        : {}),
      ...(assignedData.status ? { shippingStatus: String(assignedData.status) } : {}),
      ...(assignedData.tracking_url || assignedData.tracking_link
        ? { trackingUrl: String(assignedData.tracking_url || assignedData.tracking_link) }
        : awbNumber
          ? {
              trackingUrl: `https://panel.shipmozo.com/track-order?uid=8nf63KAIgWu0XtSPTwsq&awb=${encodeURIComponent(awbNumber)}`,
            }
          : {}),
      bookedAt: FieldValue.serverTimestamp(),
    };

    console.info('SHIPMENT_FIRESTORE_UPDATE_STARTED', {
      orderId: razorpayOrderId,
      stage: 'courier_assigned',
    });
    await orderRef.update({
      shipping: shippingData,
      updatedAt: FieldValue.serverTimestamp(),
    });
    console.info('SHIPMENT_FIRESTORE_UPDATE_SUCCEEDED', {
      orderId: razorpayOrderId,
      stage: 'courier_assigned',
      shipmozoOrderId,
      awbPresent: Boolean(awbNumber),
      courierPresent: Boolean(assignedData.courier_company || assignedData.courier_name),
      estimatedDelivery: shippingData.estimatedDelivery || null,
    });

    // Explicitly request first-mile pickup so courier collection is scheduled at the warehouse.
    const pickupResult = await shipmozoRequest('schedule-pickup', { order_id: shipmozoOrderId });
    const pickupStatus = pickupResult.data?.status;
    console.info('SHIPMENT_FIRESTORE_UPDATE_STARTED', {
      orderId: razorpayOrderId,
      stage: 'pickup_scheduled',
    });
    await orderRef.update({
      'shipping.bookingStatus': 'assigned',
      ...(pickupStatus ? { 'shipping.pickupStatus': String(pickupStatus) } : {}),
      'shipping.pickupRequestedAt': FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    console.info('SHIPMENT_FIRESTORE_UPDATE_SUCCEEDED', {
      orderId: razorpayOrderId,
      stage: 'pickup_scheduled',
      shipmozoOrderId,
    });

    return {
      ...shippingData,
      bookedAt: new Date().toISOString(),
    };
  } catch (error: any) {
    console.error('SHIPMENT_BOOKING_FAILED', {
      orderId: razorpayOrderId,
      documentPath: orderRef.path,
      message: error?.message || String(error),
      stack: error?.stack,
      pushRequestStarted,
    });
    const latestOrder = await orderRef.get();
    const latestShipping = latestOrder.data()?.shipping || {};

    const pushOutcomeUnknown =
      !latestShipping.shipmozoOrderId &&
      (pushRequestStarted || latestShipping.bookingStatus === 'push_unknown');

    console.info('SHIPMENT_FIRESTORE_FAILURE_UPDATE_STARTED', {
      orderId: razorpayOrderId,
      documentPath: orderRef.path,
    });
    await orderRef.update({
      'shipping.bookingStatus': pushOutcomeUnknown ? 'push_unknown' : 'failed',
      'shipping.estimatedDelivery':
        latestShipping.estimatedDelivery || orderData?.shipping?.estimatedDelivery || null,
      'shipping.lastError': error?.message || 'Unknown shipping error',
      'shipping.lastFailedAt': FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    console.info('SHIPMENT_FIRESTORE_FAILURE_UPDATE_SUCCEEDED', {
      orderId: razorpayOrderId,
      bookingStatus: pushOutcomeUnknown ? 'push_unknown' : 'failed',
      estimatedDelivery:
        latestShipping.estimatedDelivery || orderData?.shipping?.estimatedDelivery || null,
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

class ShipmozoApiError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
    readonly responseBody: ShipmozoResponse,
  ) {
    super(message);
    this.name = 'ShipmozoApiError';
  }
}

function redactShipmozoResponse(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactShipmozoResponse);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, child]) => {
      return [
        key,
        /consignee|customer|recipient|full_?name|phone|mobile|email|address|pincode|pin_code/i.test(
          key,
        )
          ? '[REDACTED]'
          : redactShipmozoResponse(child),
      ];
    }),
  );
}

async function shipmozoRequest(
  endpoint: string,
  payload: Record<string, any>,
): Promise<ShipmozoResponse> {
  console.info('SHIPMOZO_REQUEST_STARTED', {
    endpoint,
    method: 'POST',
    url: `${SHIPMOZO_BASE_URL}/${endpoint}`,
    payloadFieldNames: Object.keys(payload),
  });
  const response = await fetch(`${SHIPMOZO_BASE_URL}/${endpoint}`, {
    method: 'POST',
    headers: {
      'public-key': SHIPMOZO_PUBLIC_KEY.value(),
      'private-key': SHIPMOZO_PRIVATE_KEY.value(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  });
  const responseText = await response.text();
  let result: ShipmozoResponse;
  try {
    result = JSON.parse(responseText) as ShipmozoResponse;
  } catch {
    console.error('SHIPMOZO_RESPONSE_RECEIVED', {
      endpoint,
      httpStatus: response.status,
      httpOk: response.ok,
      body: '[non-JSON response omitted]',
      bodyLength: responseText.length,
    });
    throw new Error(`Shipmozo ${endpoint} returned non-JSON response (HTTP ${response.status}).`);
  }

  console.info('SHIPMOZO_RESPONSE_RECEIVED', {
    endpoint,
    httpStatus: response.status,
    httpOk: response.ok,
    body: redactShipmozoResponse(result),
  });

  if (!response.ok || String(result.result) !== '1') {
    throw new ShipmozoApiError(
      result.message || `Shipmozo ${endpoint} request failed`,
      response.status,
      result,
    );
  }

  return result;
}

async function getShipmozoShipmentStatus(shipping: Record<string, any>): Promise<string | null> {
  const shipmozoOrderId = String(shipping.shipmozoOrderId || '').trim();
  const awbNumber = String(shipping.awbNumber || shipping.trackingNumber || '').trim();
  const detailUrl = shipmozoOrderId
    ? `${SHIPMOZO_BASE_URL}/get-order-detail/${encodeURIComponent(shipmozoOrderId)}`
    : '';
  const trackUrl = awbNumber
    ? `${SHIPMOZO_BASE_URL}/track-order?awb_number=${encodeURIComponent(awbNumber)}`
    : '';
  const url = trackUrl || detailUrl;
  if (!url) throw new Error('Shipmozo order ID or AWB is required to verify shipment status.');

  console.info('SHIPMOZO_STATUS_CHECK_STARTED', {
    shipmozoOrderId: shipmozoOrderId || null,
    awbPresent: Boolean(awbNumber),
    endpoint: trackUrl ? 'track-order' : 'get-order-detail',
    method: 'GET',
  });
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'public-key': SHIPMOZO_PUBLIC_KEY.value(),
      'private-key': SHIPMOZO_PRIVATE_KEY.value(),
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(20000),
  });
  const responseText = await response.text();
  let body: any;
  try {
    body = JSON.parse(responseText);
  } catch {
    console.error('SHIPMOZO_STATUS_CHECK_RESPONSE', {
      httpStatus: response.status,
      httpOk: response.ok,
      body: '[non-JSON response omitted]',
      bodyLength: responseText.length,
    });
    throw new Error(`Shipmozo status check returned non-JSON response (HTTP ${response.status}).`);
  }
  console.info('SHIPMOZO_STATUS_CHECK_RESPONSE', {
    httpStatus: response.status,
    httpOk: response.ok,
    body: redactShipmozoResponse(body),
  });
  if (!response.ok || (body.result !== undefined && String(body.result) !== '1')) {
    throw new ShipmozoApiError(
      body.message || 'Shipmozo status check failed.',
      response.status,
      body,
    );
  }

  const observedStatuses: Array<{ key: string; value: string }> = [];
  const statusKeys = new Set([
    'status',
    'order_status',
    'shipment_status',
    'shipping_status',
    'current_status',
    'tracking_status',
    'status_description',
    'status_text',
    'shipment_state',
  ]);
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(collect);
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (statusKeys.has(key.toLowerCase()) && typeof child === 'string')
          observedStatuses.push({ key: key.toLowerCase(), value: child });
        collect(child);
      }
    }
  };
  collect(body);
  console.info('SHIPMOZO_STATUS_CHECK_PARSED', {
    shipmozoOrderId: shipmozoOrderId || null,
    awbPresent: Boolean(awbNumber),
    observedStatuses,
  });
  const primaryStatuses = observedStatuses.filter(({ key }) =>
    [
      'current_status',
      'shipment_status',
      'shipping_status',
      'order_status',
      'shipment_state',
    ].includes(key),
  );
  const candidates = primaryStatuses.length ? primaryStatuses : observedStatuses;
  const isCancelled = (status: string) =>
    /\b(cancelled|canceled)\b/i.test(status.replace(/[_-]/g, ' '));
  const verified =
    candidates.find(({ value }) => isCancelled(value)) || candidates[candidates.length - 1];
  return verified?.value || null;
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
    key_secret: RAZORPAY_KEY_SECRET.value(),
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
  items: CheckoutItem[],
): Promise<{ items: object[]; subtotal: number; total: number }> {
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    throw new HttpsError('invalid-argument', 'Invalid checkout items.');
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
      throw new HttpsError('invalid-argument', 'Invalid product or quantity.');
    }

    // Variant pricing is not enabled until the Admin variant schema is verified.
    if (item.variantId) {
      throw new HttpsError('failed-precondition', 'Variant checkout is temporarily unavailable.');
    }

    const productDoc = await db.collection('products').doc(item.productId).get();

    if (!productDoc.exists) {
      throw new HttpsError('not-found', 'A selected product was not found.');
    }

    const product = productDoc.data()!;

    if (product.status !== 'active') {
      throw new HttpsError(
        'failed-precondition',
        `${product.name || 'A product'} is no longer available.`,
      );
    }

    const basePrice = Number(product.price);
    const savedCustomerPrice = Number(product.customerPrice);

    if (!Number.isFinite(basePrice) || basePrice <= 0) {
      throw new HttpsError('failed-precondition', 'A product has an invalid price.');
    }

    const unitPrice =
      Number.isFinite(savedCustomerPrice) && savedCustomerPrice > 0
        ? savedCustomerPrice
        : Math.round(basePrice * 1.03 * 100) / 100;

    if (typeof product.stock === 'number' && product.stock < item.quantity) {
      throw new HttpsError(
        'failed-precondition',
        `${product.name || 'A product'} does not have enough stock.`,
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
    total,
  };
}

/**
 * Creates a Razorpay order using prices verified from Firestore.
 */
export const createRazorpayOrder = onCall(
  {
    secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET],
    cors: [
      'http://localhost:4200',
      'http://10.143.157.94:4200',
      'https://justemporium.in',
      'https://www.justemporium.in',
    ],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Please log in first.');
    }

    const uid = request.auth.uid;

    const { items, address, checkoutType } = request.data || {};

    if (!['single', 'cart'].includes(checkoutType)) {
      throw new HttpsError('invalid-argument', 'Invalid checkout type.');
    }

    if (checkoutType === 'single' && (!Array.isArray(items) || items.length !== 1)) {
      throw new HttpsError(
        'invalid-argument',
        'Single-item checkout must contain exactly one product.',
      );
    }

    validateAddress(address);

    const calculated = await calculateServerTotal(items);

    const amountInPaise = Math.round(calculated.total * 100);

    if (!Number.isSafeInteger(amountInPaise) || amountInPaise <= 0) {
      throw new HttpsError('invalid-argument', 'Invalid payment amount.');
    }

    try {
      console.log('RAZORPAY CONFIG CHECK:', {
        keyIdPrefix: RAZORPAY_KEY_ID.value().slice(0, 12),
        keySecretLength: RAZORPAY_KEY_SECRET.value().length,
        isTestKey: RAZORPAY_KEY_ID.value().startsWith('rzp_test_'),
      });
      const razorpay = getRazorpay();

      const razorpayOrder = await razorpay.orders.create({
        amount: amountInPaise,
        currency: 'INR',
        receipt: `emp_${Date.now()}`,
        notes: {
          userId: uid,
          checkoutType,
        },
      });

      // The Razorpay order ID is also the Firestore document ID.
      await db.collection('orders').doc(razorpayOrder.id).set({
        userId: uid,
        items: calculated.items,
        address,
        checkoutType,
        subtotal: calculated.subtotal,
        deliveryCharge: DELIVERY_CHARGE,
        total: calculated.total,
        currency: 'INR',
        razorpayOrderId: razorpayOrder.id,
        paymentStatus: 'pending',
        orderStatus: 'payment_pending',
        createdAt: FieldValue.serverTimestamp(),
      });

      return {
        success: true,
        keyId: RAZORPAY_KEY_ID.value(),
        razorpayOrderId: razorpayOrder.id,
        amount: amountInPaise,
        currency: 'INR',
      };
    } catch (error: any) {
      const razorpayError = error?.error || error?.response?.data || {};

      console.error('CREATE_RAZORPAY_ORDER_FAILED', {
        message: error?.message,
        statusCode: error?.statusCode || error?.response?.status,
        razorpayCode: razorpayError?.code,
        razorpayDescription: razorpayError?.description,
        errorJson: JSON.stringify(error, Object.getOwnPropertyNames(error)),
      });

      if (error instanceof HttpsError) {
        throw error;
      }

      throw new HttpsError(
        'internal',
        razorpayError?.description ||
          error?.message ||
          'Order creation failed. Check Firebase function logs.',
        {
          razorpayCode: razorpayError?.code || null,
          statusCode: error?.statusCode || error?.response?.status || null,
        },
      );
    }
  },
);

/** Calculate and persist an ETA for a paid order without booking a shipment. */
async function calculateAndSaveOrderEta(
  orderRef: FirebaseFirestore.DocumentReference,
  orderData: any,
): Promise<void> {
  console.info('SHIPMOZO_ETA_REQUEST_STARTED', {
    orderId: orderRef.id,
    documentPath: orderRef.path,
  });
  const address = orderData.address;
  const items = orderData.items;

  if (!address?.pincode || !Array.isArray(items) || items.length === 0) {
    throw new Error('Order address pincode or items are missing for ETA calculation.');
  }

  const totalWeight = items.reduce(
    (sum: number, item: any) => sum + Number(item.weight || 0) * Number(item.quantity || 0),
    0,
  );
  const length = Math.max(...items.map((item: any) => Number(item.length || 0)));
  const width = Math.max(...items.map((item: any) => Number(item.width || 0)));
  const height = items.reduce(
    (sum: number, item: any) => sum + Number(item.height || 0) * Number(item.quantity || 0),
    0,
  );

  if (![totalWeight, length, width, height].every((v) => Number.isFinite(v) && v > 0)) {
    throw new Error('Product weight/dimensions missing or invalid; cannot request Shipmozo ETA.');
  }

  const etaPayload = {
    pickup_pincode: Number(SHIPMOZO_WAREHOUSE_PINCODE),
    delivery_pincode: Number(address.pincode),
    payment_type: 'PREPAID',
    shipment_type: 'FORWARD',
    order_amount: Number(orderData.total || 0),
    type_of_package: 'SPS',
    rov_type: 'ROV_OWNER',
    weight: totalWeight,
    dimensions: [
      { no_of_box: '1', length: String(length), width: String(width), height: String(height) },
    ],
  };
  console.info('SHIPMOZO_ETA_REQUEST_DETAILS', {
    orderId: orderRef.id,
    url: `${SHIPMOZO_BASE_URL}/rate-calculator`,
    method: 'POST',
    payloadFieldNames: Object.keys(etaPayload),
    itemCount: items.length,
    totalWeight,
    dimensions: etaPayload.dimensions,
    destinationPincodePresent: Boolean(address.pincode),
  });
  const response = await fetch(`${SHIPMOZO_BASE_URL}/rate-calculator`, {
    method: 'POST',
    headers: {
      'public-key': SHIPMOZO_PUBLIC_KEY.value(),
      'private-key': SHIPMOZO_PRIVATE_KEY.value(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(etaPayload),
    signal: AbortSignal.timeout(15000),
  });

  const responseText = await response.text();
  let result: any;
  try {
    result = JSON.parse(responseText);
  } catch {
    console.error('SHIPMOZO_ETA_RESPONSE_RECEIVED', {
      orderId: orderRef.id,
      httpStatus: response.status,
      httpOk: response.ok,
      body: '[non-JSON response omitted]',
      bodyLength: responseText.length,
    });
    throw new Error(
      `Shipmozo rate-calculator returned non-JSON response (HTTP ${response.status}).`,
    );
  }
  console.info('SHIPMOZO_ETA_RESPONSE_RECEIVED', {
    orderId: orderRef.id,
    httpStatus: response.status,
    httpOk: response.ok,
    body: redactShipmozoResponse(result),
  });
  if (!response.ok) throw new Error(`Shipmozo rate calculator HTTP ${response.status}`);
  if (String(result.result) !== '1' || !Array.isArray(result.data) || !result.data.length) {
    throw new Error(result.message || 'Shipmozo returned no ETA options.');
  }

  const couriers = result.data
    .filter((c: any) => c.estimated_delivery)
    .sort((a: any, b: any) => Number(a.total_charges || 0) - Number(b.total_charges || 0));
  if (!couriers.length)
    throw new Error('Shipmozo courier response has no estimated_delivery value.');

  const courier = couriers[0];
  const rawEta = String(courier.estimated_delivery).trim();
  let etaDate: Date | null = null;
  const parsed = new Date(rawEta);
  if (!Number.isNaN(parsed.getTime()) && /\d{4}/.test(rawEta)) {
    etaDate = parsed;
  } else {
    // Shipmozo may return transit text such as "3-5 days" instead of a calendar date.
    const range = rawEta.match(/(\d+)\s*[-–]\s*(\d+)\s*day/i);
    const single = rawEta.match(/(\d+)\s*day/i);
    const days = range ? Number(range[2]) : single ? Number(single[1]) : NaN;
    if (Number.isFinite(days) && days > 0 && days <= 30) {
      etaDate = new Date();
      etaDate.setDate(etaDate.getDate() + days);
    }
  }
  if (!etaDate) throw new Error(`Cannot convert Shipmozo ETA to a date: ${rawEta}`);

  const estimatedDelivery = etaDate.toISOString().slice(0, 10);
  console.info('SHIPMOZO_ETA_FIRESTORE_UPDATE_STARTED', {
    orderId: orderRef.id,
    estimatedDelivery,
  });
  await orderRef.update({
    'shipping.estimatedDelivery': estimatedDelivery,
    'shipping.etaCourierName': String(courier.name || ''),
    'shipping.etaSource': 'shipmozo_rate_calculator',
    'shipping.etaCalculatedAt': FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  console.info('SHIPMOZO_ETA_FIRESTORE_UPDATE_SUCCEEDED', {
    orderId: orderRef.id,
    estimatedDelivery,
    courierName: String(courier.name || ''),
    rawEta,
  });
}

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
    console.info('PAYMENT_VERIFICATION_STARTED', {
      orderId: razorpayOrderId,
      documentPath: orderRef.path,
    });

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
      console.info('RAZORPAY_PAYMENT_CAPTURE_CONFIRMED', {
        orderId: razorpayOrderId,
        razorpayPaymentId,
        amountPaise: Number(payment.amount),
      });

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
      console.info('PAYMENT_CONFIRMED_IN_FIRESTORE', {
        orderId: razorpayOrderId,
        documentPath: orderRef.path,
      });

      // Post-payment fulfillment failures must never change the successful payment result.
      let finalShipping: any = {};
      try {
        const latestOrderSnapshot = await orderRef.get();
        const latestOrderData = latestOrderSnapshot.data();
        if (latestOrderData?.paymentStatus === 'paid') {
          console.info('POST_PAYMENT_SHIPPING_FLOW_STARTED', {
            orderId: razorpayOrderId,
            documentPath: orderRef.path,
            itemCount: Array.isArray(latestOrderData.items) ? latestOrderData.items.length : 0,
            addressFieldNames: Object.keys(latestOrderData.address || {}),
          });
          try {
            await calculateAndSaveOrderEta(orderRef, latestOrderData);
          } catch (etaError: any) {
            console.error('ORDER_ETA_CALCULATION_FAILED:', {
              orderId: razorpayOrderId,
              message: etaError?.message,
            });
          }
          try {
            const orderAfterEta = (await orderRef.get()).data();
            console.info('SHIPMENT_BOOKING_CALL_STARTED', {
              orderId: razorpayOrderId,
              documentPath: orderRef.path,
              paymentStatus: orderAfterEta?.paymentStatus,
              estimatedDelivery: orderAfterEta?.shipping?.estimatedDelivery || null,
            });
            await createShipmozoShipment(razorpayOrderId, orderAfterEta);
            console.info('SHIPMENT_BOOKING_CALL_SUCCEEDED', {
              orderId: razorpayOrderId,
              documentPath: orderRef.path,
            });
          } catch (bookingError: any) {
            // Payment stays paid/confirmed; the order stores bookingStatus and lastError.
            console.error('SHIPMENT_BOOKING_FAILED:', {
              orderId: razorpayOrderId,
              message: bookingError?.message,
            });
          }
        }
        finalShipping = (await orderRef.get()).data()?.shipping || {};
      } catch (fulfillmentError: any) {
        console.error('POST_PAYMENT_FULFILLMENT_FAILED:', {
          orderId: razorpayOrderId,
          message: fulfillmentError?.message,
        });
      }

      return {
        success: true,
        shippingCreated: Boolean(finalShipping.shipmozoOrderId),
        shippingBookingStatus: finalShipping.bookingStatus || null,
        shippingStatus: finalShipping.shippingStatus || null,
        message: 'Payment successful. Shipment booking was attempted.',
      };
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
    region: 'asia-south1',
    secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, SHIPMOZO_PUBLIC_KEY, SHIPMOZO_PRIVATE_KEY],
  },
  async (request) => {
    if (!request.auth) {
      console.error('CUSTOMER_CANCELLATION_REJECTED', {
        stage: 'authentication',
        reason: 'unauthenticated',
      });
      throw new HttpsError('unauthenticated', 'Please log in first.');
    }

    const { razorpayOrderId, reason } = request.data || {};
    let stage = 'request-validation';
    console.info('CUSTOMER_CANCELLATION_STARTED', {
      orderId: typeof razorpayOrderId === 'string' ? razorpayOrderId : null,
      hasReason: typeof reason === 'string' && Boolean(reason.trim()),
      requestFieldNames: Object.keys(request.data || {}),
    });

    if (!razorpayOrderId || !reason) {
      console.error('CUSTOMER_CANCELLATION_REJECTED', {
        stage,
        orderId: razorpayOrderId || null,
        reason: 'missing_order_id_or_reason',
      });
      throw new HttpsError('invalid-argument', 'Order ID and cancellation reason are required.');
    }

    const orderRef = db.collection('orders').doc(razorpayOrderId);
    try {
      stage = 'firestore-claim-transaction';
      console.info('CUSTOMER_CANCELLATION_TRANSACTION_STARTED', {
        orderId: razorpayOrderId,
        documentPath: orderRef.path,
      });
      let transactionAttempt = 0;
      let transactionStage = 'not-started';
      let claim: {
        alreadyPending?: boolean;
        alreadyVerified?: boolean;
        shipping: Record<string, any>;
        cancellation: Record<string, any>;
      };
      try {
        claim = await db.runTransaction(async (transaction) => {
          transactionAttempt += 1;
          transactionStage = 'order-read';
          stage = 'firestore-order-read';
          const snapshot = await transaction.get(orderRef);
          console.info('CUSTOMER_CANCELLATION_ORDER_READ', {
            orderId: razorpayOrderId,
            transactionAttempt,
            exists: snapshot.exists,
          });
          if (!snapshot.exists) throw new HttpsError('not-found', 'Order not found.');
          const order = snapshot.data()!;
          transactionStage = 'order-ownership-validation';
          stage = 'order-ownership-validation';
          console.info('CUSTOMER_CANCELLATION_ORDER_VALIDATION', {
            orderId: razorpayOrderId,
            transactionAttempt,
            ownershipMatches: order.userId === request.auth!.uid,
            paymentStatus: order.paymentStatus || null,
            orderStatus: order.orderStatus || null,
            cancellationStatus: order.cancellationRequest?.status || null,
            hasShipmozoOrderId: Boolean(order.shipping?.shipmozoOrderId),
            hasAwb: Boolean(order.shipping?.awbNumber || order.shipping?.trackingNumber),
          });
          if (order.userId !== request.auth!.uid)
            throw new HttpsError('permission-denied', 'You cannot cancel this order.');
          transactionStage = 'payment-eligibility-validation';
          stage = 'payment-eligibility-validation';
          if (order.paymentStatus !== 'paid')
            throw new HttpsError(
              'failed-precondition',
              'Only paid orders can be cancelled through this request.',
            );

          const shipping = order.shipping || {};
          const cancellation = order.cancellationRequest || {};
          if (
            cancellation.status === 'accepted' &&
            (cancellation.shipmentVerifiedAt ||
              (cancellation.shipmentCancelled === false && !shipping.shipmozoOrderId))
          ) {
            console.info('CUSTOMER_CANCELLATION_ALREADY_CONFIRMED', { orderId: razorpayOrderId });
            return { alreadyVerified: true, shipping, cancellation };
          }
          if (['processing', 'requested'].includes(String(cancellation.status || ''))) {
            console.info('CUSTOMER_CANCELLATION_ALREADY_PENDING', {
              orderId: razorpayOrderId,
              cancellationStatus: cancellation.status,
            });
            return { alreadyPending: true, shipping, cancellation };
          }

          transactionStage = 'pickup-eligibility-validation';
          stage = 'pickup-eligibility-validation';
          const courierStatus = String(shipping.shippingStatus || '')
            .toLowerCase()
            .replace(/[ -]/g, '_');
          const orderStatus = String(order.orderStatus || '')
            .toLowerCase()
            .replace(/[ -]/g, '_');
          const pickedUp =
            ['picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'rto_in_transit'].includes(
              courierStatus,
            ) ||
            ['dispatched', 'shipped', 'out_for_delivery', 'delivered'].includes(orderStatus) ||
            Boolean(shipping.pickedUpAt || shipping.dispatchedAt || shipping.shippedAt);
          if (pickedUp)
            throw new HttpsError(
              'failed-precondition',
              'Order has already been picked up. Cancellation is unavailable.',
            );
          if (['cancelled', 'delivered', 'returned'].includes(orderStatus))
            throw new HttpsError('failed-precondition', 'This order cannot be cancelled.');

          transactionStage = 'cancellation-claim-write';
          stage = 'firestore-cancellation-claim-write';
          console.info('CUSTOMER_CANCELLATION_CLAIM_WRITE_STARTED', {
            orderId: razorpayOrderId,
            transactionAttempt,
          });
          transaction.update(orderRef, {
            cancellationRequest: {
              reason: String(reason).slice(0, 300),
              status: 'processing',
              requestedAt: FieldValue.serverTimestamp(),
            },
            updatedAt: FieldValue.serverTimestamp(),
          });
          transactionStage = 'callback-complete-awaiting-commit';
          return { alreadyPending: false, alreadyVerified: false, shipping, cancellation };
        });
      } catch (transactionError: any) {
        console.error('CUSTOMER_CANCELLATION_TRANSACTION_FAILED', {
          orderId: razorpayOrderId,
          documentPath: orderRef.path,
          transactionAttempt,
          stage: transactionStage,
          message: transactionError?.message || String(transactionError),
          stack: transactionError?.stack,
        });
        throw transactionError;
      }
      console.info('CUSTOMER_CANCELLATION_TRANSACTION_SUCCEEDED', {
        orderId: razorpayOrderId,
        alreadyPending: Boolean(claim.alreadyPending),
        alreadyVerified: Boolean(claim.alreadyVerified),
        hasShipmozoOrderId: Boolean(claim.shipping.shipmozoOrderId),
        hasAwb: Boolean(claim.shipping.awbNumber || claim.shipping.trackingNumber),
      });

      if (claim.alreadyVerified) {
        console.info('CUSTOMER_CANCELLATION_RETURNING_PREVIOUS_VERIFIED_RESULT', {
          orderId: razorpayOrderId,
        });
        return {
          success: true,
          shipmentCancelled: Boolean(claim.shipping.shipmozoOrderId),
          message: claim.shipping.shipmozoOrderId
            ? 'Shipment Cancelled'
            : 'Order cancelled; no Shipmozo shipment existed.',
        };
      }

      const verifyAndPersistCancellation = async (verifiedStatus: string | null) => {
        stage = 'shipmozo-status-result-validation';
        const cancelled = Boolean(
          verifiedStatus && /\b(cancelled|canceled)\b/i.test(verifiedStatus.replace(/[_-]/g, ' ')),
        );
        console.info('CUSTOMER_CANCELLATION_STATUS_RESULT', {
          orderId: razorpayOrderId,
          verifiedStatus,
          cancellationConfirmed: cancelled,
        });
        if (!cancelled) return false;
        stage = 'firestore-confirmed-cancellation-write';
        console.info('CUSTOMER_CANCELLATION_FINAL_WRITE_STARTED', {
          orderId: razorpayOrderId,
          documentPath: orderRef.path,
          shipmentCancelled: Boolean(claim.shipping.shipmozoOrderId),
          paymentStatusWillRemainUnchanged: true,
        });
        await orderRef.update({
          orderStatus: 'cancelled',
          cancellationRequest: {
            reason: String(claim.cancellation.reason || reason).slice(0, 300),
            status: 'accepted',
            requestedAt: claim.cancellation.requestedAt || FieldValue.serverTimestamp(),
            shipmentCancelled: Boolean(claim.shipping.shipmozoOrderId),
            shipmentVerifiedStatus: verifiedStatus,
            shipmentVerifiedAt: FieldValue.serverTimestamp(),
          },
          ...(claim.shipping.shipmozoOrderId
            ? {
                'shipping.bookingStatus': 'cancelled',
                'shipping.shippingStatus': verifiedStatus,
                'shipping.cancellationResponse': verifiedStatus,
                'shipping.cancellationVerifiedAt': FieldValue.serverTimestamp(),
              }
            : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });
        console.info('CUSTOMER_CANCELLATION_FINAL_WRITE_SUCCEEDED', {
          orderId: razorpayOrderId,
          documentPath: orderRef.path,
          finalOrderStatus: 'cancelled',
          shipmentCancelled: Boolean(claim.shipping.shipmozoOrderId),
          paymentStatusUnchanged: true,
        });
        console.info('SHIPMOZO_CANCELLATION_CONFIRMED_IN_FIRESTORE', {
          orderId: razorpayOrderId,
          shipmozoOrderId: claim.shipping.shipmozoOrderId || null,
          awbPresent: Boolean(claim.shipping.awbNumber || claim.shipping.trackingNumber),
          verifiedStatus,
          paymentStatusUnchanged: true,
        });
        return true;
      };

      if (claim.alreadyPending) {
        stage = 'shipmozo-status-verification-for-pending-request';
        console.info('CUSTOMER_CANCELLATION_STATUS_VERIFICATION_STARTED', {
          orderId: razorpayOrderId,
          reason: 'existing_request',
          hasShipmozoOrderId: Boolean(claim.shipping.shipmozoOrderId),
          hasAwb: Boolean(claim.shipping.awbNumber || claim.shipping.trackingNumber),
        });
        let verifiedStatus: string | null = null;
        try {
          verifiedStatus = await getShipmozoShipmentStatus(claim.shipping);
          console.info('CUSTOMER_CANCELLATION_STATUS_VERIFICATION_SUCCEEDED', {
            orderId: razorpayOrderId,
            verifiedStatus,
          });
        } catch (error: any) {
          console.error('SHIPMOZO_DUPLICATE_CANCELLATION_STATUS_CHECK_FAILED', {
            orderId: razorpayOrderId,
            stage,
            message: error?.message,
            stack: error?.stack,
          });
        }
        if (await verifyAndPersistCancellation(verifiedStatus)) {
          return { success: true, shipmentCancelled: true, message: 'Shipment Cancelled' };
        }
        throw new HttpsError(
          'already-exists',
          'Cancellation request is already being processed; shipment status is not yet confirmed.',
        );
      }

      const shipping = claim.shipping;
      if (!shipping.shipmozoOrderId) {
        stage = 'firestore-cancel-order-without-shipment';
        console.info('CUSTOMER_CANCELLATION_NO_SHIPMENT_WRITE_STARTED', {
          orderId: razorpayOrderId,
          documentPath: orderRef.path,
        });
        await orderRef.update({
          orderStatus: 'cancelled',
          cancellationRequest: {
            reason: String(reason).slice(0, 300),
            status: 'accepted',
            requestedAt: FieldValue.serverTimestamp(),
            shipmentCancelled: false,
          },
          updatedAt: FieldValue.serverTimestamp(),
        });
        console.info('CUSTOMER_CANCELLATION_NO_SHIPMENT_WRITE_SUCCEEDED', {
          orderId: razorpayOrderId,
          documentPath: orderRef.path,
          paymentStatusUnchanged: true,
        });
        return {
          success: true,
          shipmentCancelled: false,
          message: 'Order cancelled; no Shipmozo shipment existed.',
        };
      }

      let cancellationError: any = null;
      try {
        const awbNumber = String(shipping.awbNumber || shipping.trackingNumber || '').trim();
        if (!awbNumber)
          throw new Error(
            'AWB is missing; Shipmozo requires order_id and awb_number to cancel an order.',
          );
        stage = 'shipmozo-cancel-request';
        console.info('CUSTOMER_CANCELLATION_SHIPMOZO_REQUEST_STARTED', {
          orderId: razorpayOrderId,
          shipmozoOrderId: shipping.shipmozoOrderId,
          awbPresent: Boolean(awbNumber),
        });
        await shipmozoRequest('cancel-order', {
          order_id: String(shipping.shipmozoOrderId),
          awb_number: awbNumber,
        });
        console.info('CUSTOMER_CANCELLATION_SHIPMOZO_REQUEST_SUCCEEDED', {
          orderId: razorpayOrderId,
          shipmozoOrderId: shipping.shipmozoOrderId,
        });
      } catch (error: any) {
        cancellationError = error;
        console.warn('SHIPMOZO_CANCELLATION_REQUEST_ERROR', {
          orderId: razorpayOrderId,
          shipmozoOrderId: shipping.shipmozoOrderId,
          stage,
          httpStatus: error instanceof ShipmozoApiError ? error.httpStatus : null,
          message: error?.message,
          stack: error?.stack,
        });
      }

      let verifiedStatus: string | null = null;
      try {
        stage = 'shipmozo-status-verification-after-cancel';
        console.info('CUSTOMER_CANCELLATION_STATUS_VERIFICATION_STARTED', {
          orderId: razorpayOrderId,
          shipmozoOrderId: shipping.shipmozoOrderId,
          hasAwb: Boolean(shipping.awbNumber || shipping.trackingNumber),
        });
        verifiedStatus = await getShipmozoShipmentStatus(shipping);
        console.info('CUSTOMER_CANCELLATION_STATUS_VERIFICATION_SUCCEEDED', {
          orderId: razorpayOrderId,
          shipmozoOrderId: shipping.shipmozoOrderId,
          verifiedStatus,
        });
      } catch (statusError: any) {
        console.error('SHIPMOZO_CANCELLATION_STATUS_CHECK_FAILED', {
          orderId: razorpayOrderId,
          shipmozoOrderId: shipping.shipmozoOrderId,
          stage,
          cancelHttpStatus:
            cancellationError instanceof ShipmozoApiError ? cancellationError.httpStatus : null,
          cancelMessage: cancellationError?.message || null,
          statusCheckMessage: statusError?.message,
          stack: statusError?.stack,
        });
      }

      if (await verifyAndPersistCancellation(verifiedStatus)) {
        return { success: true, shipmentCancelled: true, message: 'Shipment Cancelled' };
      }

      const pendingMessage =
        cancellationError?.message ||
        `Shipmozo did not confirm cancellation; current status: ${verifiedStatus || 'unavailable'}.`;
      stage = 'firestore-pending-cancellation-write';
      console.info('CUSTOMER_CANCELLATION_PENDING_WRITE_STARTED', {
        orderId: razorpayOrderId,
        documentPath: orderRef.path,
        verifiedStatus,
        hasCancellationError: Boolean(cancellationError),
      });
      await orderRef.update({
        'cancellationRequest.status': 'requested',
        'cancellationRequest.lastError': pendingMessage,
        'cancellationRequest.lastCheckedAt': FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      console.info('CUSTOMER_CANCELLATION_PENDING_WRITE_SUCCEEDED', {
        orderId: razorpayOrderId,
        documentPath: orderRef.path,
        requestStatus: 'requested',
      });
      throw new HttpsError(
        'unavailable',
        `Shipment cancellation is not confirmed yet. ${pendingMessage}`,
      );
    } catch (error: any) {
      console.error('CUSTOMER_CANCELLATION_UNHANDLED_ERROR', {
        orderId: razorpayOrderId,
        documentPath: orderRef.path,
        stage,
        code: error?.code || null,
        message: error?.message || String(error),
        stack: error?.stack,
      });
      throw error;
    }
  },
);

/** Records a return request for the admin workflow; shipment creation begins only after admin acceptance. */
export const customerCreateReturnRequest = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Please log in first.');
  const { orderId, reason, type = 'return' } = request.data || {};
  if (
    typeof orderId !== 'string' ||
    !orderId ||
    typeof reason !== 'string' ||
    !reason.trim() ||
    !['return', 'exchange'].includes(type)
  ) {
    throw new HttpsError('invalid-argument', 'Order, reason, and request type are required.');
  }
  const orderRef = db.collection('orders').doc(orderId);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(orderRef);
    if (!snapshot.exists) throw new HttpsError('not-found', 'Order not found.');
    const order = snapshot.data()!;
    if (order.userId !== request.auth!.uid)
      throw new HttpsError('permission-denied', 'This order does not belong to you.');
    if (String(order.orderStatus).toLowerCase() !== 'delivered' || !order.deliveredAt)
      throw new HttpsError('failed-precondition', 'Only delivered orders can be returned.');
    const deliveredAt = order.deliveredAt.toDate
      ? order.deliveredAt.toDate()
      : new Date(order.deliveredAt);
    if (
      !Number.isFinite(deliveredAt.getTime()) ||
      Date.now() > deliveredAt.getTime() + 5 * 86400000
    )
      throw new HttpsError('failed-precondition', 'The 5-day return window has expired.');
    if (order.returnRequest?.status)
      throw new HttpsError('already-exists', 'A return request already exists.');
    transaction.update(orderRef, {
      returnRequest: {
        id: crypto.randomUUID(),
        type,
        reason: reason.trim().slice(0, 300),
        status: 'pending',
        requestedAt: FieldValue.serverTimestamp(),
        reverseShipmentStatus: 'awaiting_admin_approval',
      },
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
  return { success: true, message: 'Return request sent to the admin for review.' };
});

/** Keep the customer's order record in sync when courier status is changed by the admin workflow. */
export const syncOrderStatusFromShipping = onDocumentUpdated(
  {
    document: 'orders/{orderId}',
    secrets: [SHIPMOZO_PUBLIC_KEY, SHIPMOZO_PRIVATE_KEY],
  },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!after || !before) return;
    const status = String(after.shipping?.shippingStatus || '')
      .toLowerCase()
      .replace(/[ -]/g, '_');
    const orderRef = event.data!.after.ref;
    const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
    const mapped: Record<string, string> = {
      picked_up: 'shipped',
      in_transit: 'shipped',
      out_for_delivery: 'out_for_delivery',
      delivered: 'delivered',
      cancelled: 'cancelled',
      rto_delivered: 'returned',
    };
    if (mapped[status] && after.orderStatus !== mapped[status])
      updates.orderStatus = mapped[status];
    if (status === 'delivered' && !after.deliveredAt)
      updates.deliveredAt = FieldValue.serverTimestamp();
    if (Object.keys(updates).length > 1) await orderRef.update(updates);

    const previousReturn = before.returnRequest || {};
    const currentReturn = after.returnRequest || {};
    if (
      previousReturn.status !== 'accepted' &&
      currentReturn.status === 'accepted' &&
      currentReturn.type === 'return'
    ) {
      if (!after.shipping?.shipmozoOrderId) {
        await orderRef.update({
          'returnRequest.reverseShipmentStatus': 'failed',
          'returnRequest.adminNote': 'Original Shipmozo order ID is missing.',
          updatedAt: FieldValue.serverTimestamp(),
        });
        return;
      }
      try {
        const returnReferenceId = crypto
          .createHash('sha256')
          .update(`${event.params.orderId}:return`)
          .digest('hex')
          .slice(0, 20);
        const reverse = await shipmozoRequest('push-return-order', {
          order_id: after.shipping.shipmozoOrderId,
          return_order_id: returnReferenceId,
          return_reason: String(currentReturn.reason || 'Customer return'),
        });
        const reverseOrderId = String(reverse.data?.order_id || '');
        let assigned: any = {};
        if (reverseOrderId)
          assigned =
            (await shipmozoRequest('auto-assign-order', { order_id: reverseOrderId })).data || {};
        await orderRef.update({
          'returnRequest.reverseShipmentStatus': reverseOrderId ? 'pickup_booked' : 'failed',
          'returnRequest.reverseShipmentOrderId': reverseOrderId,
          'returnRequest.reverseAwbNumber': String(
            assigned.awb_number || reverse.data?.awb_number || '',
          ),
          'returnRequest.reverseCourierName': String(assigned.courier_company || ''),
          'returnRequest.reverseTrackingUrl': assigned.awb_number
            ? `https://panel.shipmozo.com/track-order?uid=8nf63KAIgWu0XtSPTwsq&awb=${assigned.awb_number}`
            : '',
          'returnRequest.reverseShipmentCreatedAt': FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } catch (error: any) {
        await orderRef.update({
          'returnRequest.reverseShipmentStatus': 'failed',
          'returnRequest.reverseShipmentError': String(
            error?.message || 'Reverse shipment booking failed',
          ).slice(0, 300),
          updatedAt: FieldValue.serverTimestamp(),
        });
        console.error('SHIPMOZO_REVERSE_BOOKING_FAILED', {
          orderId: event.params.orderId,
          message: error?.message,
        });
      }
    }
  },
);

/** Pull courier status from Shipmozo. syncOrderStatusFromShipping then marks the order delivered. */
export const pollShipmozoStatus = onSchedule(
  {
    schedule: 'every 30 minutes',
    timeoutSeconds: 540,
    secrets: [SHIPMOZO_PUBLIC_KEY, SHIPMOZO_PRIVATE_KEY],
  },
  async () => {
    const snapshot = await db
      .collection('orders')
      .where('orderStatus', 'in', ['confirmed', 'shipped', 'out_for_delivery'])
      .get();

    for (const doc of snapshot.docs) {
      const shipping = doc.data().shipping || {};
      if (!shipping.awbNumber && !shipping.shipmozoOrderId) continue;
      try {
        const status = await getShipmozoShipmentStatus(shipping);
        if (status && status !== shipping.shippingStatus) {
          await doc.ref.update({ 'shipping.shippingStatus': status });
        }
      } catch (error: any) {
        console.error('SHIPMOZO_POLL_FAILED', { orderId: doc.id, message: error?.message });
      }
    }
  },
);

/** One review per product per delivered order. */
export const submitProductReview = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Please log in first.');

  const { orderId, productId, rating, comment = '' } = request.data || {};
  if (
    typeof orderId !== 'string' ||
    !orderId ||
    typeof productId !== 'string' ||
    !productId ||
    !Number.isInteger(rating) ||
    rating < 1 ||
    rating > 5 ||
    typeof comment !== 'string'
  ) {
    throw new HttpsError('invalid-argument', 'Please choose a rating from 1 to 5.');
  }

  const order = (await db.collection('orders').doc(orderId).get()).data();
  if (!order || order.userId !== request.auth.uid)
    throw new HttpsError('permission-denied', 'You cannot review this order.');
  if (order.orderStatus !== 'delivered')
    throw new HttpsError('failed-precondition', 'You can review after delivery.');
  if (!order.items?.some((item: any) => item.productId === productId))
    throw new HttpsError('invalid-argument', 'Product is not part of this order.');

  try {
    await db
      .collection('reviews')
      .doc(`${orderId}_${productId}`)
      .create({
        orderId,
        productId,
        userId: request.auth.uid,
        userName: String(order.address?.fullName || 'Customer')
          .trim()
          .split(' ')[0],
        rating,
        comment: comment.trim().slice(0, 500),
        createdAt: FieldValue.serverTimestamp(),
      });
  } catch (error: any) {
    if (error?.code === 6)
      throw new HttpsError('already-exists', 'You already reviewed this item.');
    throw error;
  }
  return { success: true };
});
