import { CommonModule, Location } from '@angular/common';
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';

import { auth, db } from '../../core/services/firebase';
import { onAuthStateChanged, Unsubscribe } from 'firebase/auth';
import { FormsModule } from '@angular/forms';

interface OrderItem {
  productId: string;
  name: string;
  brand?: string;
  image?: string;
  price: number;
  quantity: number;
  variantName?: string;
}

interface OrderCancellation {
  reason?: string;
  refundStatus?: string;
  refundId?: string;
  shipmentCancelStatus?: string;
}

interface OrderReturnRequest {
  id?: string;
  type?: 'return' | 'exchange';
  reason?: string;
  status?: string;
  requestedAt?: any;
  refundStatus?: string;
  adminNote?: string;
  reverseAwbNumber?: string;
  reverseCourierName?: string;
  reverseTrackingUrl?: string;
  reverseShipmentStatus?: string;
}

interface OrderAddress {
  fullName: string;
  phoneNumber: string;
  house: string;
  area: string;
  city: string;
  state: string;
  pincode: string;
}

interface OrderShipping {
  provider?: string;
  trackingNumber?: string;
  awbNumber?: string;
  trackingUrl?: string;
  shipmozoOrderId?: string;
  referenceId?: string;
  courierName?: string;
  bookingStatus?: string;
  shippingStatus?: string;
  estimatedDelivery?: string;
  dispatchedAt?: any;
  bookedAt?: any;
  shippedAt?: any;
}

interface CustomerOrder {
  id: string;
  userId: string;
  items: OrderItem[];
  address: OrderAddress;
  subtotal: number;
  deliveryCharge: number;
  total: number;
  paymentStatus: string;
  orderStatus: string;
  razorpayPaymentId?: string;
  createdAt?: any;
  paidAt?: any;
  shipping?: OrderShipping;
  deliveredAt?: any;
  cancellation?: OrderCancellation;
  returnRequest?: OrderReturnRequest;

  cancellationRequest?: {
    status?: string;
    reason?: string;
    adminComment?: string;
    requestedAt?: any;
    reviewedAt?: any;
    reviewedBy?: string;
  };
}

@Component({
  selector: 'app-orders',
  standalone: true,
  imports: [CommonModule, RouterLink, FormsModule],
  templateUrl: './orders.html',
  styleUrl: './orders.scss',
})
export class Orders implements OnInit, OnDestroy {
  private authUnsubscribe?: Unsubscribe;
  private ordersUnsubscribe?: Unsubscribe;
  orders: CustomerOrder[] = [];
  loading = true;
  errorMessage = '';

  // Cancellation modal
  showCancelModal = false;
  selectedCancelOrder: CustomerOrder | null = null;
  selectedCancelReason = '';
  cancelSubmitting = false;
  showReturnModal = false;
  returnSubmitting = false;
  selectedReturnOrder: CustomerOrder | null = null;
  selectedReturnType: 'return' | 'exchange' = 'return';
  selectedReturnReason = '';

  readonly ADMIN_WHATSAPP_NUMBER = '918329212364';

  constructor(
    private location: Location,
    private cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    this.authUnsubscribe = onAuthStateChanged(auth, (user) => {
      if (user) {
        console.log('Customer logged in:', user.uid);
        this.loadOrders();
        this.loadMyReviews(user.uid);
      } else {
        this.loading = false;
        this.errorMessage = 'Please login to view your orders.';
        this.cdr.detectChanges();
      }
    });
  }

  async loadOrders(): Promise<void> {
    const user = auth.currentUser;

    if (!user) {
      this.loading = false;
      this.errorMessage = 'Please login to view your orders.';
      this.cdr.detectChanges();
      return;
    }

    this.loading = true;
    this.errorMessage = '';
    this.cdr.detectChanges();

    try {
      const ordersRef = collection(db, 'orders');

      const ordersQuery = query(ordersRef, where('userId', '==', user.uid));

      this.ordersUnsubscribe?.();
      this.ordersUnsubscribe = onSnapshot(
        ordersQuery,
        (snapshot) => {
          this.orders = snapshot.docs.map((orderDoc) => {
            const data = orderDoc.data();

            const shippingData = data['shipping'] || {};

            return {
              id: orderDoc.id,
              userId: data['userId'],
              items: Array.isArray(data['items']) ? data['items'] : [],
              address: data['address'] || ({} as OrderAddress),
              subtotal: Number(data['subtotal'] || 0),
              deliveryCharge: Number(data['deliveryCharge'] || 0),
              total: Number(data['total'] || 0),
              paymentStatus: data['paymentStatus'] || 'pending',
              orderStatus: data['orderStatus'] || 'processing',
              razorpayPaymentId: data['razorpayPaymentId'] || '',
              createdAt: data['createdAt'],
              paidAt: data['paidAt'],

              deliveredAt: data['deliveredAt'] || null,
              cancellation: data['cancellation'] || null,
              cancellationRequest: data['cancellationRequest'] || null,
              returnRequest: data['returnRequest'] || null,

              shipping: {
                ...shippingData,
                trackingNumber: shippingData['trackingNumber'] || shippingData['awbNumber'] || '',
                estimatedDelivery: shippingData['estimatedDelivery'] || '',
              },
            } as CustomerOrder;
          });

          this.orders.sort((a, b) => {
            return this.getTimestamp(b.createdAt) - this.getTimestamp(a.createdAt);
          });
          this.loading = false;
          this.cdr.detectChanges();
        },
        (error: any) => {
          this.errorMessage = `${error?.code || 'Unknown error'}: ${error?.message || 'Unable to load orders'}`;
          this.loading = false;
          this.cdr.detectChanges();
        },
      );
    } catch (error: any) {
      console.error('ORDERS ERROR:', error);
      console.error('ERROR CODE:', error?.code);
      console.error('ERROR MESSAGE:', error?.message);

      this.errorMessage = `${error?.code || 'Unknown error'}: ${error?.message || 'Unable to load orders'}`;
    } finally {
      if (!this.ordersUnsubscribe) this.loading = false;
      this.cdr.detectChanges();
    }
  }

  private getTimestamp(value: any): number {
    if (value?.toDate) return value.toDate().getTime();
    if (value instanceof Date) return value.getTime();
    return 0;
  }

  formatDate(value: any): string {
    if (!value) return 'Date unavailable';

    const date = value?.toDate ? value.toDate() : new Date(value);

    if (isNaN(date.getTime())) return 'Date unavailable';

    return date.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  formatPrice(value: number): string {
    return Number(value || 0).toLocaleString('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2,
    });
  }

  // ======================================================
  // CUSTOMER CANCEL + RETURN / EXCHANGE
  // ======================================================

  private functions = getFunctions();
  private cancellationFunctions = getFunctions(undefined, 'asia-south1');

  cancelReasons = ['Changed my mind', 'Ordered by mistake', 'Delivery taking too long', 'Other'];

  returnReasons = [
    'Received a damaged item',
    'Wrong item delivered',
    'Item is defective',
    'Item does not match the description',
    'Other',
  ];

  private normalizeStatus(status: string): string {
    return String(status || '')
      .toLowerCase()
      .replace(/[\s-]/g, '_');
  }

  canCancelOrder(order: CustomerOrder): boolean {
    const cancellationStatus = String(order.cancellationRequest?.status || '').toLowerCase();

    if (['processing', 'pending', 'requested', 'accepted'].includes(cancellationStatus)) {
      return false;
    }

    const status = this.normalizeStatus(order.orderStatus);

    const blockedStatuses = [
      'cancelled',
      'canceled',
      'dispatched',
      'shipped',
      'out_for_delivery',
      'delivered',
      'failed',
    ];

    const courierStatus = this.normalizeStatus(order.shipping?.shippingStatus || '');
    if (['picked_up', 'in_transit', 'out_for_delivery', 'delivered'].includes(courierStatus))
      return false;

    if (blockedStatuses.includes(status)) {
      return false;
    }

    if (order.shipping?.dispatchedAt || order.shipping?.shippedAt) {
      return false;
    }

    if (order.cancellation?.refundStatus === 'processing') {
      return false;
    }

    return true;
  }

  openCancelModal(order: CustomerOrder): void {
    if (!this.canCancelOrder(order)) {
      alert('Your order has been dispatched, cannot be cancelled.');
      return;
    }

    this.selectedCancelOrder = order;
    this.selectedCancelReason = '';
    this.showCancelModal = true;
  }

  closeCancelModal(): void {
    if (this.cancelSubmitting) return;

    this.showCancelModal = false;
    this.selectedCancelOrder = null;
    this.selectedCancelReason = '';
  }

  async submitCancelRequest(): Promise<void> {
    const order = this.selectedCancelOrder;
    const reason = this.selectedCancelReason;

    if (!order || !reason) {
      alert('Please select a cancellation reason.');
      return;
    }

    if (!this.canCancelOrder(order)) {
      alert('Your order has been dispatched, cannot be cancelled.');
      this.closeCancelModal();
      return;
    }

    try {
      this.cancelSubmitting = true;

      const callable = httpsCallable<
        { razorpayOrderId: string; reason: string },
        { success: boolean; message: string; refundStatus?: string; shipmentCancelled?: boolean }
      >(this.cancellationFunctions, 'customerCancelOrder');

      const result = await callable({
        razorpayOrderId: order.id,
        reason,
      });

      this.showCancelModal = false;

      alert(result.data.message || 'Cancellation request submitted.');

      const message =
        `Hello Admin,\n\n` +
        `${result.data.shipmentCancelled ? 'My shipment has been cancelled in Shipmozo.' : 'I have requested order cancellation.'}\n\n` +
        `Order ID: ${order.id}\n` +
        `Reason: ${reason}\n` +
        `Order Total: ${this.formatPrice(order.total)}\n\n` +
        `Please confirm the cancellation and refund status.`;

      const whatsappUrl = `https://wa.me/${this.ADMIN_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;

      window.location.href = whatsappUrl;
    } catch (error: any) {
      console.error('CANCEL REQUEST ERROR:', error);
      console.error('ERROR CODE:', error?.code);
      console.error('ERROR MESSAGE:', error?.message);
      console.error('ERROR DETAILS:', error?.details);

      if (error?.code === 'functions/already-exists') {
        alert(
          'Cancellation request is already being processed. The app will show the confirmed shipment status once Shipmozo reports it.',
        );
        return;
      }

      alert(
        `Cancellation Failed\n\n` +
          `Code: ${error?.code || 'Unknown'}\n` +
          `Message: ${error?.message || 'Unknown error'}\n` +
          `Details: ${JSON.stringify(error?.details || null)}`,
      );
    } finally {
      this.cancelSubmitting = false;
      this.cdr.detectChanges();
    }
  }

  // Delivered order check
  isDelivered(order: CustomerOrder): boolean {
    return this.normalizeStatus(order.orderStatus) === 'delivered';
  }

  // Return eligibility based on deliveredAt
  isReturnEligible(order: CustomerOrder): boolean {
    if (!this.isDelivered(order)) {
      return false;
    }

    const deliveredAt = order.deliveredAt;

    if (!deliveredAt) {
      return false;
    }

    const deliveredDate = deliveredAt.toDate ? deliveredAt.toDate() : new Date(deliveredAt);

    if (isNaN(deliveredDate.getTime())) {
      return false;
    }

    const deadline = new Date(deliveredDate);
    deadline.setDate(deadline.getDate() + 5);

    return new Date() <= deadline;
  }

  // Check if a return / exchange request already exists
  hasReturnRequest(order: CustomerOrder): boolean {
    const status = String(order.returnRequest?.status || '')
      .trim()
      .toLowerCase();

    // Any existing request blocks another submission,
    // including pending, accepted, rejected, and completed.
    return status.length > 0;
  }

  // Cancel order
  async cancelOrder(order: CustomerOrder): Promise<void> {
    if (!this.canCancelOrder(order)) {
      alert('Your order has been dispatched, cannot be cancelled.');
      return;
    }

    const reasonText = this.cancelReasons
      .map((reason, index) => `${index + 1}. ${reason}`)
      .join('\n');

    const choice = prompt(
      `Select cancellation reason:\n\n${reasonText}\n\nEnter 1-${this.cancelReasons.length}`,
    );

    if (choice === null) {
      return;
    }

    const index = Number(choice) - 1;

    if (!Number.isInteger(index) || index < 0 || index >= this.cancelReasons.length) {
      alert('Invalid cancellation reason.');
      return;
    }

    const reason = this.cancelReasons[index];

    if (!confirm(`Cancel order ${order.id}?\nReason: ${reason}`)) {
      return;
    }

    try {
      this.loading = true;
      this.cdr.detectChanges();

      const callable = httpsCallable<
        { razorpayOrderId: string; reason: string },
        { success: boolean; message: string; refundStatus?: string; shipmentCancelled?: boolean }
      >(this.cancellationFunctions, 'customerCancelOrder');

      const result = await callable({
        razorpayOrderId: order.id,
        reason,
      });

      alert(result.data.message || 'Order cancellation request processed.');

      await this.loadOrders();
    } catch (error: any) {
      console.error('CANCEL ORDER ERROR:', error);

      alert(error?.message || 'Unable to cancel order. Please try again.');
    } finally {
      this.loading = false;
      this.cdr.detectChanges();
    }
  }

  // Return / Exchange request
  async requestReturnExchange(order: CustomerOrder, type: 'return' | 'exchange'): Promise<void> {
    if (!this.isReturnEligible(order)) {
      alert('Return window has expired. Returns are only accepted within 5 days of delivery.');
      return;
    }

    if (this.hasReturnRequest(order)) {
      alert('A Return / Exchange request already exists.');
      return;
    }

    this.selectedReturnOrder = order;
    this.selectedReturnType = type;
    this.selectedReturnReason = '';
    this.showReturnModal = true;
  }

  closeReturnModal(): void {
    if (this.returnSubmitting) return;
    this.showReturnModal = false;
    this.selectedReturnOrder = null;
    this.selectedReturnReason = '';
  }

  async submitReturnRequest(): Promise<void> {
    const order = this.selectedReturnOrder;
    const reason = this.selectedReturnReason;
    const type = this.selectedReturnType;
    if (!order || !reason) {
      alert('Please select a reason.');
      return;
    }
    try {
      this.returnSubmitting = true;
      this.cdr.detectChanges();

      const callable = httpsCallable<
        {
          orderId: string;
          reason: string;
          type: 'return' | 'exchange';
        },
        {
          success: boolean;
          requestId: string;
          message: string;
        }
      >(this.functions, 'customerCreateReturnRequest');

      const result = await callable({
        orderId: order.id,
        reason,
        type,
      });
      this.returnSubmitting = false;
      this.closeReturnModal();
      const message = `Hello Admin,\n\nI am requesting a ${type} for my delivered order.\n\nOrder ID: ${order.id}\nReason: ${reason}\nOrder total: ${this.formatPrice(order.total)}\n\nPlease review this request and update me on approval and reverse pickup.`;
      window.location.href = `https://wa.me/${this.ADMIN_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
    } catch (error: any) {
      console.error('RETURN REQUEST ERROR:', error);

      alert(error?.message || 'Unable to submit request. Please try again.');
    } finally {
      this.returnSubmitting = false;
      this.cdr.detectChanges();
    }
  }

  // Display request status
  getReturnStatus(order: CustomerOrder): string {
    const request = order.returnRequest;

    if (!request?.status) {
      return '';
    }

    const labels: Record<string, string> = {
      pending: 'Request Pending Admin Approval',
      accepted: 'Request Accepted',
      rejected: 'Request Rejected',
      pickup_booked: 'Reverse Pickup Booked',
      pickup_pending: 'Waiting for Courier Pickup',
      picked_up: 'Item Picked Up',
      refund_processing: 'Refund Processing',
      refunded: 'Refund Completed',
      exchanged: 'Exchange Completed',
    };

    return labels[request.status] || request.status.replace(/_/g, ' ');
  }

  // Refund status display
  getRefundStatus(order: CustomerOrder): string {
    const status = order.cancellation?.refundStatus;

    if (!status) {
      return '';
    }

    const labels: Record<string, string> = {
      processing: 'Refund Processing',
      initiated: 'Refund Initiated',
      created: 'Refund Initiated',
      processed: 'Refund Completed',
      failed: 'Refund Failed',
      not_required: 'No Refund Required',
    };

    return labels[status] || status.replace(/_/g, ' ');
  }

  getStatusLabel(status: string): string {
    const labels: Record<string, string> = {
      payment_pending: 'Payment Pending',
      confirmed: 'Order Confirmed',
      processing: 'Processing',
      dispatched: 'Dispatched',
      shipped: 'Shipped',
      delivered: 'Delivered',
      cancelled: 'Cancelled',
      failed: 'Payment Failed',
    };

    return labels[status] || status.replace(/_/g, ' ');
  }

  getStatusClass(status: string): string {
    if (['confirmed', 'delivered'].includes(status)) return 'success';
    if (['cancelled', 'failed'].includes(status)) return 'danger';
    if (['dispatched', 'shipped'].includes(status)) return 'shipping';
    return 'pending';
  }

  getProviderLabel(provider?: string): string {
    const providers: Record<string, string> = {
      delhivery: 'Delhivery',
      amazon_shipping: 'Amazon Shipping',
      shipmozo: 'Shipmozo',
    };

    return providers[provider || ''] || provider || 'Courier';
  }

  getShippingStatus(order: CustomerOrder): string {
    const status =
      order.shipping?.shippingStatus || order.shipping?.bookingStatus || 'Shipment Booked';

    return status.replace(/_/g, ' ');
  }

  getEstimatedDelivery(order: CustomerOrder): string {
    const date = order.shipping?.estimatedDelivery;

    if (!date || date === '-') {
      return 'Not available yet';
    }

    return date;
  }

  formatExpectedDelivery(value: string | any): string {
    if (!value) return 'Date unavailable';

    // Handle Firestore Timestamp, Date, or an ETA date string.
    const date = value?.toDate ? value.toDate() : value instanceof Date ? value : new Date(value);

    if (isNaN(date.getTime())) {
      // If Shipmozo returns a human-readable ETA string, display it as received.
      return String(value);
    }

    return date.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      weekday: 'long',
    });
  }

  hasTracking(order: CustomerOrder): boolean {
    return !!(
      (order.shipping?.trackingNumber || order.shipping?.awbNumber) &&
      order.shipping?.provider
    );
  }

  async copyTrackingNumber(number?: string): Promise<void> {
    if (!number) return;

    try {
      await navigator.clipboard.writeText(number);
      alert('Tracking number copied.');
    } catch {
      alert(`Tracking Number: ${number}`);
    }
  }

  ngOnDestroy(): void {
    this.authUnsubscribe?.();
    this.ordersUnsubscribe?.();
    this.reviewsUnsubscribe?.();
  }

  trackShipment(order: CustomerOrder): void {
    const shipping = order.shipping;

    const awb = shipping?.trackingNumber || shipping?.awbNumber;

    if (!awb || !shipping?.provider) {
      alert('Tracking number is not available yet.');
      return;
    }

    let url = shipping.trackingUrl || '';

    if (!url && shipping.provider.toLowerCase() === 'shipmozo') {
      url = `https://panel.shipmozo.com/track-order?uid=8nf63KAIgWu0XtSPTwsq&awb=${encodeURIComponent(awb)}`;
    }

    if (!url && shipping.provider.toLowerCase() === 'delhivery') {
      url = `https://www.delhivery.com/tracking?waybill=${encodeURIComponent(awb)}`;
    }

    if (!url && shipping.provider.toLowerCase() === 'amazon_shipping') {
      url = 'https://track.amazon.in/';
    }

    if (!url) {
      alert('Tracking link is not available for this courier.');
      return;
    }

    window.open(url, '_blank', 'noopener,noreferrer');
  }

  goBack(): void {
    this.location.back();
  }

  trackByOrderId(index: number, order: CustomerOrder): string {
    return order.id;
  }

  private reviewsUnsubscribe?: Unsubscribe;
  myRatings: Record<string, number> = {};
  reviewTarget: { orderId: string; productId: string; name: string } | null = null;
  reviewRating = 0;
  reviewComment = '';
  reviewSubmitting = false;

  private loadMyReviews(uid: string): void {
    this.reviewsUnsubscribe?.();
    this.reviewsUnsubscribe = onSnapshot(
      query(collection(db, 'reviews'), where('userId', '==', uid)),
      (snapshot) => {
        this.myRatings = {};
        snapshot.docs.forEach((d) => (this.myRatings[d.id] = Number(d.data()['rating'])));
        this.cdr.detectChanges();
      },
      (error) => console.error('REVIEWS ERROR:', error),
    );
  }

  openReview(order: CustomerOrder, item: OrderItem, rating: number): void {
    this.reviewTarget = { orderId: order.id, productId: item.productId, name: item.name };
    this.reviewRating = rating;
    this.reviewComment = '';
  }

  async submitReview(): Promise<void> {
    if (!this.reviewTarget || !this.reviewRating) return;
    this.reviewSubmitting = true;
    try {
      await httpsCallable(
        this.cancellationFunctions,
        'submitProductReview',
      )({
        orderId: this.reviewTarget.orderId,
        productId: this.reviewTarget.productId,
        rating: this.reviewRating,
        comment: this.reviewComment,
      });
      this.reviewTarget = null;
    } catch (error: any) {
      alert(error?.message || 'Unable to submit review.');
    } finally {
      this.reviewSubmitting = false;
      this.cdr.detectChanges();
    }
  }
}
