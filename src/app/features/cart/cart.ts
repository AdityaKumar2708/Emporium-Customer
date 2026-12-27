import { CommonModule, Location } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';

interface CartItem {
  productId: string;
  name: string;
  brand?: string;
  category?: string;
  image?: string;
  variantId?: string;
  variantName?: string;
  options?: Record<string, string>;
  sku?: string;
  price: number;
  quantity: number;
}

@Component({
  selector: 'app-cart',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './cart.html',
  styleUrl: './cart.scss',
})
export class Cart implements OnInit {
  private readonly ADMIN_WHATSAPP_NUMBER = '918329212364';

  private readonly CART_STORAGE_KEY = 'emporium_cart';

  cartItems: CartItem[] = [];

  constructor(
    private router: Router,
    private location: Location,
  ) {}

  ngOnInit(): void {
    this.loadCart();
  }

  loadCart(): void {
    try {
      const storedCart = localStorage.getItem(this.CART_STORAGE_KEY);
      const parsedCart = storedCart ? JSON.parse(storedCart) : [];

      this.cartItems = Array.isArray(parsedCart)
        ? parsedCart
            .filter(
              (item: any) =>
                item &&
                typeof item.productId === 'string' &&
                Number.isFinite(Number(item.price)) &&
                Number(item.price) >= 0,
            )
            .map((item: any): CartItem => ({
              productId: item.productId,
              name: String(item.name || 'Unnamed Product'),
              brand: String(item.brand || ''),
              category: String(item.category || ''),
              image: String(item.image || ''),
              variantId: String(item.variantId || ''),
              variantName: String(item.variantName || ''),
              options: item.options && typeof item.options === 'object' ? item.options : {},
              sku: String(item.sku || ''),
              price: Number(item.price),
              quantity: Math.max(1, Math.floor(Number(item.quantity) || 1)),
            }))
        : [];

      this.saveCart(false);
    } catch (error) {
      console.error('Cart loading error:', error);
      this.cartItems = [];
    }
  }

  private saveCart(dispatchEvent = true): void {
    localStorage.setItem(this.CART_STORAGE_KEY, JSON.stringify(this.cartItems));

    if (dispatchEvent) {
      window.dispatchEvent(new Event('emporium-cart-updated'));
    }
  }

  increaseQuantity(index: number): void {
    const item = this.cartItems[index];

    if (!item) return;

    item.quantity++;
    this.saveCart();
  }

  decreaseQuantity(index: number): void {
    const item = this.cartItems[index];

    if (!item) return;

    if (item.quantity > 1) {
      item.quantity--;
      this.saveCart();
    }
  }

  removeItem(index: number): void {
    if (index < 0 || index >= this.cartItems.length) return;

    this.cartItems.splice(index, 1);
    this.saveCart();
  }

  get itemCount(): number {
    return this.cartItems.reduce((total, item) => total + item.quantity, 0);
  }

  get subtotal(): number {
    return this.cartItems.reduce((total, item) => total + item.price * item.quantity, 0);
  }

  get formattedSubtotal(): string {
    return this.formatPrice(this.subtotal);
  }

  get formattedTotal(): string {
    return this.formatPrice(this.subtotal);
  }

  get isCartEmpty(): boolean {
    return this.cartItems.length === 0;
  }

  getItemTotal(item: CartItem): string {
    return this.formatPrice(item.price * item.quantity);
  }

  formatPrice(price: number): string {
    return `₹${price.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  getVariantDetails(item: CartItem): string {
    if (item.options && Object.keys(item.options).length) {
      return Object.entries(item.options)
        .map(([key, value]) => `${key}: ${value}`)
        .join(' · ');
    }

    return item.variantName || '';
  }

  onImageError(event: Event): void {
    const image = event.target as HTMLImageElement;
    image.src = 'assets/images/product-placeholder.png';
  }

  goBack(): void {
    if (window.history.length > 1) {
      this.location.back();
    } else {
      void this.router.navigate(['/dashboard']);
    }
  }

  continueShopping(): void {
    void this.router.navigate(['/collections']);
  }

  buyAll(): void {
    if (this.isCartEmpty) return;

    // Save latest cart data.
    this.saveCart();

    // Prepare checkout data for the Checkout component.
    const checkoutDraft = {
      type: 'cart',
      items: this.cartItems.map((item) => ({
        productId: item.productId,
        name: item.name,
        brand: item.brand || '',
        image: item.image || '',
        variantId: item.variantId || '',
        variantName: item.variantName || '',
        options: item.options || {},
        sku: item.sku || '',
        price: Number(item.price),
        quantity: Number(item.quantity),
      })),
    };

    sessionStorage.setItem('emporium_checkout_draft', JSON.stringify(checkoutDraft));

    // Navigate to Checkout.
    void this.router.navigate(['/checkout']);
  }

  enquireOnWhatsApp(): void {
    if (this.isCartEmpty) return;

    const lines = this.cartItems.map((item, index) => {
      const variant = this.getVariantDetails(item);

      return [
        `${index + 1}. ${item.name}${variant ? ` (${variant})` : ''}`,
        item.sku ? `SKU: ${item.sku}` : '',
        `Qty: ${item.quantity} x ${this.formatPrice(item.price)} = ${this.getItemTotal(item)}`,
      ]
        .filter(Boolean)
        .join('\n');
    });

    const message = [
      'Hello, I want to enquire about Cash on Delivery for these items:',
      lines.join('\n\n'),
      `Total items: ${this.itemCount}\nSubtotal: ${this.formattedSubtotal} (delivery charges extra)`,
      'Please share the COD advance payment details.',
    ].join('\n\n');

    window.open(
      `https://wa.me/${this.ADMIN_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`,
      '_blank',
      'noopener,noreferrer',
    );
  }
}
