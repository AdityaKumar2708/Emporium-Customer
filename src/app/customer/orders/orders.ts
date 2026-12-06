
import { CommonModule, Location } from '@angular/common';
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  collection,
  getDocs,
  query,
  where
} from 'firebase/firestore';

import { auth, db } from '../../core/services/firebase';
import { onAuthStateChanged, Unsubscribe } from 'firebase/auth';

interface OrderItem {
  productId: string;
  name: string;
  brand?: string;
  image?: string;
  price: number;
  quantity: number;
  variantName?: string;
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
  trackingUrl?: string;
  dispatchedAt?: any;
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
}

@Component({
  selector: 'app-orders',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './orders.html',
  styleUrl: './orders.scss'
})
export class Orders implements OnInit, OnDestroy {

  private authUnsubscribe?: Unsubscribe;
  orders: CustomerOrder[] = [];
  loading = true;
  errorMessage = '';

  constructor(
    private location: Location,
    private cdr: ChangeDetectorRef
  ) {}

 ngOnInit(): void {
  this.authUnsubscribe = onAuthStateChanged(auth, (user) => {
    if (user) {
      console.log('Customer logged in:', user.uid);
      this.loadOrders();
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

      const ordersQuery = query(
        ordersRef,
        where('userId', '==', user.uid)
      );

      const snapshot = await getDocs(ordersQuery);

      this.orders = snapshot.docs.map(orderDoc => {
        const data = orderDoc.data();

        return {
          id: orderDoc.id,
          userId: data['userId'],
          items: Array.isArray(data['items']) ? data['items'] : [],
          address: data['address'] || {} as OrderAddress,
          subtotal: Number(data['subtotal'] || 0),
          deliveryCharge: Number(data['deliveryCharge'] || 0),
          total: Number(data['total'] || 0),
          paymentStatus: data['paymentStatus'] || 'pending',
          orderStatus: data['orderStatus'] || 'processing',
          razorpayPaymentId: data['razorpayPaymentId'] || '',
          createdAt: data['createdAt'],
          paidAt: data['paidAt'],
          shipping: data['shipping'] || {}
        } as CustomerOrder;
      });

      this.orders.sort((a, b) => {
        return this.getTimestamp(b.createdAt) -
          this.getTimestamp(a.createdAt);
      });

    } catch (error: any) {
  console.error('ORDERS ERROR:', error);
  console.error('ERROR CODE:', error?.code);
  console.error('ERROR MESSAGE:', error?.message);

  this.errorMessage =
    `${error?.code || 'Unknown error'}: ${error?.message || 'Unable to load orders'}`;
} finally {
      this.loading = false;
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
      year: 'numeric'
    });
  }

  formatPrice(value: number): string {
    return Number(value || 0).toLocaleString('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2
    });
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
      failed: 'Payment Failed'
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
      shipmozo: 'Shipmozo'
    };

    return providers[provider || ''] || provider || 'Courier';
  }

  hasTracking(order: CustomerOrder): boolean {
    return !!(
      order.shipping?.trackingNumber &&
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
}

  trackShipment(order: CustomerOrder): void {
    const shipping = order.shipping;

    if (!shipping?.trackingNumber || !shipping.provider) return;

    // Prefer an explicit URL saved by Admin.
    if (shipping.trackingUrl) {
      window.open(shipping.trackingUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    const trackingNumber = encodeURIComponent(shipping.trackingNumber);

    let url = '';

    switch (shipping.provider) {
      case 'delhivery':
        url = `https://www.delhivery.com/tracking?waybill=${trackingNumber}`;
        break;

      case 'amazon_shipping':
        // Amazon's official page accepts the tracking ID in its tracking form.
        url = `https://track.amazon.in/`;
        break;

      case 'shipmozo':
        url = `https://panel.shipmozo.com/track-order`;
        break;

      default:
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
}
