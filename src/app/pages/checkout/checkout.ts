import { CommonModule, Location } from '@angular/common';
import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  serverTimestamp,
  updateDoc,
  writeBatch
} from 'firebase/firestore';
import {
  auth,
  db,
  functions
} from '../../core/services/firebase';

import { httpsCallable } from 'firebase/functions';
interface CheckoutItem {
  productId: string;
  name: string;
  brand?: string;
  image: string;
  variantId?: string;
  variantName?: string;
  options?: Record<string, string>;
  sku?: string;
  price: number;
  quantity: number;
}

interface CustomerAddress {
  id: string;
  fullName: string;
  email: string;
  phoneNumber: string;
  house: string;
  area: string;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
}

@Component({
  selector: 'app-checkout',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './checkout.html',
  styleUrl: './checkout.scss',
})
export class Checkout implements OnInit {
  processingPayment = false;

  private checkoutType: 'single' | 'cart' = 'single';
  items: CheckoutItem[] = [];
  addresses: CustomerAddress[] = [];

  selectedAddressId = '';
  editingAddressId: string | null = null;

  showAddressForm = false;
  loading = true;
  savingAddress = false;

  readonly deliveryCharge = 150;

  addressForm = {
    fullName: '',
    email: '',
    phoneNumber: '',
    house: '',
    area: '',
    city: '',
    state: '',
    pincode: '',
    makeDefault: false,
  };

  constructor(
    private router: Router,
    private location: Location,
    private cdr: ChangeDetectorRef,
  ) {}

  get subtotal(): number {
    return this.items.reduce((total, item) => total + item.price * item.quantity, 0);
  }

  get total(): number {
    return this.subtotal + this.deliveryCharge;
  }

  get selectedAddress(): CustomerAddress | undefined {
    return this.addresses.find((address) => address.id === this.selectedAddressId);
  }

  get isAddressValid(): boolean {
    return !!this.selectedAddress;
  }

  async ngOnInit(): Promise<void> {
    this.loadCheckoutDraft();
    this.cdr.detectChanges();

    await this.loadAddresses();

    this.loading = false;
    this.cdr.detectChanges();
  }

  private loadCheckoutDraft(): void {
    try {
      const draft = JSON.parse(sessionStorage.getItem('emporium_checkout_draft') || 'null');

      if (
        !draft ||
        !Array.isArray(draft.items) ||
        !draft.items.length ||
        !['single', 'cart'].includes(draft.type)
      ) {
        void this.router.navigate(['/cart']);
        return;
      }

      this.items = draft.items;
      this.checkoutType = draft.type;
    } catch {
      void this.router.navigate(['/cart']);
    }
  }

  async loadAddresses(): Promise<void> {
    // Wait until Firebase restores the saved authentication session.
    await auth.authStateReady();

    const user = auth.currentUser;

    if (!user) {
      await this.router.navigate(['/login']);
      return;
    }
    if (!user) {
      void this.router.navigate(['/login']);
      return;
    }

    try {
      const addressRef = collection(db, 'customers', user.uid, 'addresses');

      const snapshot = await getDocs(addressRef);

      this.addresses = snapshot.docs.map((item) => ({
        id: item.id,
        ...(item.data() as Omit<CustomerAddress, 'id'>),
      }));

      const defaultAddress = this.addresses.find((address) => address.isDefault);

      this.selectedAddressId = defaultAddress?.id || this.addresses[0]?.id || '';

      this.cdr.detectChanges();

      this.selectedAddressId = defaultAddress?.id || this.addresses[0]?.id || '';
    } catch (error) {
      console.error('Address loading error:', error);
      this.cdr.detectChanges();
    }
  }

  selectAddress(id: string): void {
    this.selectedAddressId = id;
  }

  openAddressForm(address?: CustomerAddress): void {
    this.editingAddressId = address?.id || null;

    this.addressForm = address
      ? {
          fullName: address.fullName || '',
          email: address.email || auth.currentUser?.email || '',
          phoneNumber: address.phoneNumber || '',
          house: address.house || '',
          area: address.area || '',
          city: address.city || '',
          state: address.state || '',
          pincode: address.pincode || '',
          makeDefault: address.isDefault || false,
        }
      : {
          fullName: '',
          email: auth.currentUser?.email || '',
          phoneNumber: '',
          house: '',
          area: '',
          city: '',
          state: '',
          pincode: '',
          makeDefault: false,
        };

    this.showAddressForm = true;
  }
  closeAddressForm(): void {
    this.showAddressForm = false;
    this.editingAddressId = null;
  }

  async saveAddress(): Promise<void> {
    const user = auth.currentUser;
    if (!user || this.savingAddress) return;

    const form = this.addressForm;

    if (
      !form.fullName.trim() ||
      !/^[0-9]{10}$/.test(form.phoneNumber) ||
      !form.email.trim() ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) ||
      !form.house.trim() ||
      !form.area.trim() ||
      !form.city.trim() ||
      !form.state.trim() ||
      !form.state.trim() ||
      !/^[0-9]{6}$/.test(form.pincode)
    ) {
      alert('Please enter all address details correctly.');
      return;
    }

    this.savingAddress = true;

    try {
      const addressRef = collection(db, 'customers', user.uid, 'addresses');

      const addressData = {
        fullName: form.fullName.trim(),
        email: form.email.trim().toLowerCase(),
        phoneNumber: form.phoneNumber.trim(),
        house: form.house.trim(),
        area: form.area.trim(),
        city: form.city.trim(),
        state: form.state.trim(),
        pincode: form.pincode.trim(),
      };

      let savedAddressId = this.editingAddressId;

      if (this.editingAddressId) {
        await updateDoc(doc(addressRef, this.editingAddressId), addressData);
      } else {
        const newAddress = await addDoc(addressRef, {
          ...addressData,
          isDefault: false,
          createdAt: serverTimestamp(),
        });

        savedAddressId = newAddress.id;
      }

      if (!savedAddressId) return;

      if (form.makeDefault || this.addresses.length === 0) {
        const snapshot = await getDocs(addressRef);
        const batch = writeBatch(db);

        snapshot.docs.forEach((addressDoc) => {
          batch.update(addressDoc.ref, {
            isDefault: addressDoc.id === savedAddressId,
          });
        });

        await batch.commit();
      }

      await this.loadAddresses();
      this.selectedAddressId = savedAddressId;
      this.closeAddressForm();
    } catch (error) {
      console.error('Address save error:', error);
      alert('Unable to save address. Please try again.');
    } finally {
      this.savingAddress = false;
      this.cdr.detectChanges();
    }
  }

  goBack(): void {
    this.location.back();
  }

  async payAndPlaceOrder(): Promise<void> {
    if (this.processingPayment || !this.selectedAddress || !this.items.length) {
      return;
    }

    const user = auth.currentUser;

    if (!user) {
      await this.router.navigate(['/login']);
      return;
    }

    this.processingPayment = true;
    this.cdr.detectChanges();

    try {
      // Load Razorpay Checkout SDK
      await this.loadRazorpayScript();

      // Create Razorpay order through Firebase Cloud Function
      const createOrder = httpsCallable(functions, 'createRazorpayOrder');

      const result: any = await createOrder({
        checkoutType: this.checkoutType,
        items: this.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          ...(item.variantId ? { variantId: item.variantId } : {}),
        })),
        address: {
          fullName: this.selectedAddress.fullName,
          email: this.selectedAddress.email,
          phoneNumber: this.selectedAddress.phoneNumber,
          house: this.selectedAddress.house,
          area: this.selectedAddress.area,
          city: this.selectedAddress.city,
          state: this.selectedAddress.state,
          pincode: this.selectedAddress.pincode,
        },
      });

      const orderData = result.data as {
        success: boolean;
        keyId: string;
        razorpayOrderId: string;
        amount: number;
        currency: string;
      };

      if (!orderData.success) {
        throw new Error('Unable to create payment order.');
      }

      const options = {
        key: orderData.keyId,
        amount: orderData.amount,
        currency: orderData.currency,
        name: 'THE EMPORIUM',
        description: 'Order Payment',
        order_id: orderData.razorpayOrderId,

          prefill: {
            name: this.selectedAddress.fullName,
            contact: this.selectedAddress.phoneNumber,
            email: this.selectedAddress.email || user.email || ''
          },

        theme: {
          color: '#164E49',
        },

        modal: {
          ondismiss: () => {
            this.processingPayment = false;
            this.cdr.detectChanges();
          },
        },

        handler: async (response: any) => {
          await this.verifyPayment(response, orderData.razorpayOrderId);
        },
      };

      const razorpay = new (window as any).Razorpay(options);

      razorpay.on('payment.failed', (response: any) => {
        console.error('Payment failed:', response.error);

        this.processingPayment = false;
        this.cdr.detectChanges();

        alert(
          response.error?.description ||
            'Payment failed. Your cart and checkout details are محفوظ. You can try again.',
        );
      });

      razorpay.open();
    } catch (error: any) {
  console.error('Checkout payment error:', error);
  console.error('Firebase error code:', error?.code);
  console.error('Firebase error message:', error?.message);
  console.error('Firebase error details:', error?.details);

  this.processingPayment = false;
  this.cdr.detectChanges();

  alert(
    `Code: ${error?.code || 'unknown'}\n` +
    `Message: ${error?.message || 'No message'}\n` +
    `Details: ${JSON.stringify(error?.details || {})}`
  );
}
  }
  private async loadRazorpayScript(): Promise<void> {
    if ((window as any).Razorpay) return;

    return new Promise((resolve, reject) => {
      const script = document.createElement('script');

      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;

      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Unable to load Razorpay Checkout.'));

      document.body.appendChild(script);
    });
  }

  private async verifyPayment(response: any, razorpayOrderId: string): Promise<void> {
    try {
      const verifyPayment = httpsCallable(functions, 'verifyRazorpayPayment');

      const result: any = await verifyPayment({
        razorpayOrderId,
        razorpayPaymentId: response.razorpay_payment_id,
        razorpaySignature: response.razorpay_signature,
      });

      if (!result.data?.success) {
        throw new Error('Payment verification could not be confirmed.');
      }

      // Clear cart only when the customer purchased the entire cart.
      if (this.checkoutType === 'cart') {
        localStorage.removeItem('emporium_cart');
        window.dispatchEvent(new Event('emporium-cart-updated'));
      }

      // Preserve the cart for Buy Now / single-item checkout.
      sessionStorage.removeItem('emporium_checkout_draft');

      this.processingPayment = false;
      this.cdr.detectChanges();

      alert('Payment successful! Your order has been confirmed.');

      // Replace checkout in history so Back from Orders lands on Dashboard,
      // while keeping Orders as the next history entry for Forward navigation.
      await this.router.navigate(['/dashboard'], { replaceUrl: true });
      await this.router.navigate(['/orders']);
    } catch (error: any) {
  console.error('CHECKOUT ERROR:', error);
  console.error('ERROR CODE:', error?.code);
  console.error('ERROR MESSAGE:', error?.message);
  console.error('ERROR DETAILS:', error?.details);

  alert(
    error?.message ||
    error?.details ||
    'Payment checkout failed'
  );
}
  }
}
