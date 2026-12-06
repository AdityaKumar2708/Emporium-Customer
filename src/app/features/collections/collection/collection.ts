import {
  Component,
  OnInit,
  ChangeDetectorRef
} from '@angular/core';

import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';
import {
  collection,
  getDocs,
  query,
  where
} from 'firebase/firestore';

import { getAuth } from 'firebase/auth';

import { db } from '../../../core/services/firebase';

interface ProductVariant {
  id?: string;
  price?: number | string;
  customerPrice?: number | string;
  stock?: number;
  sku?: string;
  options?: Record<string, string>;
  imageUrl?: string;
}

interface Product {
  id: string;
  name: string;
  category: string;
  brand?: string;
  price?: number | string;
  customerPrice?: number | string;
  stock?: number;
  hasVariants?: boolean;
  variants: ProductVariant[];
  images: { url: string }[];
  description?: string;
}

interface Category {
  name: string;
  slug: string;
  products: Product[];
}

interface CartItem {
  productId: string;
  name: string;
  brand?: string;
  category?: string;
  image: string;
  variantId?: string;
  variantName?: string;
  options?: Record<string, string>;
  sku?: string;
  price: number;
  quantity: number;
}

@Component({
  selector: 'app-collection',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './collection.html',
  styleUrl: './collection.scss'
})
export class Collection implements OnInit {

  isLoading = true;
  errorMessage = '';

  private readonly cartKey = 'emporium_cart';

  categories: Category[] = [
    { name: 'Pipe Cleaner', slug: 'pipe-cleaner', products: [] },
    { name: 'Ribbon', slug: 'ribbon', products: [] },
    { name: 'Wrapping Sheets', slug: 'wrapping-sheets', products: [] },
    { name: 'Flower Card', slug: 'flower-card', products: [] },
    { name: 'Flower Bags', slug: 'flower-bags', products: [] },
    { name: 'Packaging Material', slug: 'packaging-material', products: [] },
    { name: 'DIY Kit', slug: 'diy-kit', products: [] },
    { name: 'Bouquet and Hampers', slug: 'bouquet-and-hampers', products: [] },
    { name: 'Home Decor', slug: 'home-decor', products: [] },
    { name: 'Decorative Accessories', slug: 'decorative-accessories', products: [] },
    { name: 'Crochet Material', slug: 'crochet-material', products: [] },
    { name: 'Other', slug: 'other', products: [] }
  ];

  constructor(
  private router: Router,
  private route: ActivatedRoute,
  private cdr: ChangeDetectorRef
) {}

  ngOnInit(): void {
  this.loadProducts();
  this.scrollToSelectedCategory();
}

  async loadProducts(): Promise<void> {
    this.isLoading = true;
    this.errorMessage = '';
    this.cdr.detectChanges();

    try {
      const productsQuery = query(
        collection(db, 'products'),
        where('status', '==', 'active')
      );

      const snapshot = await getDocs(productsQuery);

      const allProducts: Product[] = snapshot.docs.map(document => {
        const data = document.data();

        const images: { url: string }[] = Array.isArray(data['images'])
  ? data['images']
      .map((image: any): { url: string } | null => {
        if (typeof image === 'string') {
          return { url: image };
        }

        if (image && typeof image.url === 'string' && image.url.trim()) {
          return { url: image.url };
        }

        return null;
      })
      .filter(
        (image): image is { url: string } => image !== null
      )
  : [];

        return {
          id: document.id,
          name: data['name'] || 'Untitled Product',
          category: data['category'] || '',
          brand: data['brand'] || '',
          price: data['price'] ?? 0,
          customerPrice: data['customerPrice'] ?? null,
          stock: Number(data['stock'] ?? 0),
          hasVariants: data['hasVariants'] === true,
          variants: Array.isArray(data['variants'])
            ? data['variants']
            : [],
          images,
          description: data['description'] || ''
        };
      });

      this.categories.forEach(category => {
        const normalizedCategory = this.normalizeCategory(category.name);

        category.products = allProducts.filter(product =>
          this.normalizeCategory(product.category) === normalizedCategory
        );
      });

    } catch (error) {
      console.error('Collection loading failed:', error);
      this.errorMessage = 'Unable to load collections. Please try again.';
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  private normalizeCategory(value: string): string {
    return (value || '')
      .toLowerCase()
      .trim()
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/s$/, '');
  }

  private calculateCustomerPrice(price: number | string): number {
    const amount = Number(price);

    if (!Number.isFinite(amount) || amount <= 0) {
      return 0;
    }

    return Math.round(
      (amount * 1.03 + Number.EPSILON) * 100
    ) / 100;
  }

  private getDisplayAmount(
    price?: number | string,
    customerPrice?: number | string
  ): number {
    if (
      customerPrice !== undefined &&
      customerPrice !== null &&
      customerPrice !== ''
    ) {
      const savedPrice = Number(customerPrice);

      if (Number.isFinite(savedPrice) && savedPrice > 0) {
        return savedPrice;
      }
    }

    return this.calculateCustomerPrice(price ?? 0);
  }

  private formatCurrency(price: number): string {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(price);
  }

  getProductPrice(product: Product): string {
    if (this.hasVariants(product)) {
      const prices = product.variants
        .map(variant =>
          this.getDisplayAmount(
            variant.price,
            variant.customerPrice
          )
        )
        .filter(price => price > 0);

      if (prices.length) {
        const min = Math.min(...prices);
        const max = Math.max(...prices);

        return min === max
          ? this.formatCurrency(min)
          : `${this.formatCurrency(min)} - ${this.formatCurrency(max)}`;
      }

      return 'Price unavailable';
    }

    const price = this.getDisplayAmount(
      product.price,
      product.customerPrice
    );

    return price > 0
      ? this.formatCurrency(price)
      : 'Price unavailable';
  }

  getProductImage(product: Product): string {
    return product.images?.[0]?.url || '';
  }

  onImageError(event: Event): void {
    const image = event.target as HTMLImageElement;
    image.onerror = null;
    image.src = 'assets/images/product-placeholder.png';
  }

  hasVariants(product: Product): boolean {
    return product.hasVariants === true ||
      (Array.isArray(product.variants) && product.variants.length > 0);
  }

  openProduct(product: Product): void {
    void this.router.navigate(['/product', product.id]);
  }

  // Authentication
  private isLoggedIn(): boolean {
    return !!getAuth().currentUser;
  }

  private redirectToLogin(product: Product): void {
    const returnUrl = `/product/${product.id}`;

    void this.router.navigate(['/login'], {
      queryParams: {
        returnUrl
      }
    });
  }

  // Cart
  private getCart(): CartItem[] {
    try {
      const stored = localStorage.getItem(this.cartKey);
      const parsed = stored ? JSON.parse(stored) : [];

      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private saveCart(cart: CartItem[]): void {
    localStorage.setItem(this.cartKey, JSON.stringify(cart));
    this.cdr.detectChanges();
  }

  getCartQuantity(productId: string): number {
    const item = this.getCart().find(
      item => item.productId === productId && !item.variantId
    );

    return item?.quantity || 0;
  }

  addToCart(product: Product): void {
    if (!this.isLoggedIn()) {
      this.redirectToLogin(product);
      return;
    }

    if (this.hasVariants(product)) {
      this.openProduct(product);
      return;
    }

    const price = this.getDisplayAmount(
      product.price,
      product.customerPrice
    );

    if (price <= 0) return;

    const cart = this.getCart();

    const existing = cart.find(
      item => item.productId === product.id && !item.variantId
    );

    if (existing) {
      existing.quantity += 1;
      existing.price = price;
    } else {
      cart.push({
        productId: product.id,
        name: product.name,
        brand: product.brand,
        category: product.category,
        image: this.getProductImage(product) ||
          'assets/images/product-placeholder.png',
        price,
        quantity: 1
      });
    }

    this.saveCart(cart);
  }

  increaseQuantity(product: Product): void {
    this.addToCart(product);
  }

  decreaseQuantity(product: Product): void {
    if (!this.isLoggedIn()) {
      this.redirectToLogin(product);
      return;
    }

    const cart = this.getCart();

    const index = cart.findIndex(
      item => item.productId === product.id && !item.variantId
    );

    if (index === -1) return;

    cart[index].quantity -= 1;

    if (cart[index].quantity <= 0) {
      cart.splice(index, 1);
    }

    this.saveCart(cart);
  }

  buyNow(product: Product): void {
    if (!this.isLoggedIn()) {
      this.redirectToLogin(product);
      return;
    }

    if (this.hasVariants(product)) {
      this.openProduct(product);
      return;
    }

    const price = this.getDisplayAmount(
      product.price,
      product.customerPrice
    );

    if (price <= 0) return;

    const cart = this.getCart();

    const existing = cart.find(
      item => item.productId === product.id && !item.variantId
    );

    if (existing) {
      existing.quantity = 1;
      existing.price = price;
    } else {
      cart.push({
        productId: product.id,
        name: product.name,
        brand: product.brand,
        category: product.category,
        image: this.getProductImage(product) ||
          'assets/images/product-placeholder.png',
        price,
        quantity: 1
      });
    }

    this.saveCart(cart);
    void this.router.navigate(['/checkout']);
  }

  trackByCategory(_index: number, category: Category): string {
    return category.slug;
  }

  trackByProduct(_index: number, product: Product): string {
    return product.id;
  }

  private scrollToSelectedCategory(): void {
  this.route.queryParamMap.subscribe(params => {
    const categorySlug = params.get('category');

    if (!categorySlug) return;

    setTimeout(() => {
      const section = document.getElementById(categorySlug);

      section?.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
      });
    }, 300);
  });
}
}
