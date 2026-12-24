import { Component, OnDestroy, OnInit, ChangeDetectorRef } from '@angular/core';

import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';

import { collection, getDocs, query, where } from 'firebase/firestore';
import { Subscription } from 'rxjs';

import { getAuth } from 'firebase/auth';
import { db } from '../../../core/services/firebase';
import { CatalogService, StoreCategory } from '../../../core/services/catalog.service';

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
  categoryId?: string;
  brand?: string;
  price?: number | string;
  customerPrice?: number | string;
  stock?: number;
  hasVariants?: boolean;
  variants: ProductVariant[];
  images: { url: string }[];
  description?: string;
}

interface Category extends StoreCategory {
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
  styleUrl: './collection.scss',
})
export class Collection implements OnInit, OnDestroy {
  isLoading = true;
  errorMessage = '';

  private readonly cartKey = 'emporium_cart';

  categories: Category[] = [];
  private activeCategories: StoreCategory[] = [];
  private activeProducts: Product[] = [];
  private selectedCategoryKey = '';
  categoryNotFound = false;
  private categoriesSubscription?: Subscription;
  private routeSubscription?: Subscription;

  constructor(
    private router: Router,
    private route: ActivatedRoute,
    private cdr: ChangeDetectorRef,
    readonly catalog: CatalogService,
  ) {}

  async ngOnInit(): Promise<void> {
    try {
      await getAuth().authStateReady();
    } catch (error) {
      console.warn('Auth state restoration failed:', error);
    }

    this.categoriesSubscription = this.catalog.activeCategories$.subscribe({
      next: categories => {
        this.activeCategories = categories;
        this.applyCategoryFilter();
      },
      error: error => {
        console.error('Collection category loading failed:', error);
        this.errorMessage = 'Unable to load collections. Please try again.';
        this.isLoading = false;
        this.cdr.detectChanges();
      },
    });
    this.routeSubscription = this.route.queryParamMap.subscribe(params => {
      this.selectedCategoryKey = params.get('category') || '';
      this.applyCategoryFilter();
    });
    await this.loadProducts();
  }

  async loadProducts(): Promise<void> {
    this.isLoading = true;
    this.errorMessage = '';
    this.cdr.detectChanges();

    try {
      const productSnapshot = await getDocs(query(
        collection(db, 'products'),
        where('status', '==', 'active'),
      ));

      this.activeProducts = productSnapshot.docs.map((document) => {
        const data = document.data();

        const images: { url: string }[] = Array.isArray(data['images'])
          ? data['images']
              .map((image: any): { url: string } | null => {
                if (typeof image === 'string' && image.trim()) {
                  return { url: image };
                }

                if (image && typeof image.url === 'string' && image.url.trim()) {
                  return { url: image.url };
                }

                return null;
              })
              .filter((image): image is { url: string } => image !== null)
          : [];

        return {
          id: document.id,
          name: data['name'] || 'Untitled Product',
          category: data['category'] || '',
          categoryId: typeof data['categoryId'] === 'string' ? data['categoryId'] : '',
          brand: data['brand'] || '',
          price: data['price'] ?? 0,
          customerPrice: data['customerPrice'] ?? null,
          stock: data['stock'] == null ? undefined : Number(data['stock']),
          hasVariants: data['hasVariants'] === true,

          variants: Array.isArray(data['variants'])
            ? data['variants'].map((variant: any, index: number) => ({
                ...variant,
                id: String(variant?.id || variant?.variantId || index),
                options:
                  variant?.options && typeof variant.options === 'object' ? variant.options : {},
              }))
            : [],

          images,
          description: data['description'] || '',
        };
      });
      this.applyCategoryFilter();
      console.log('ACTIVE PRODUCTS:', this.activeProducts.length);
    } catch (error) {
      console.error('Collection loading failed:', error);

      this.activeProducts = [];
      this.categories = [];
      this.errorMessage = 'Unable to load collections. Please try again.';
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  private applyCategoryFilter(): void {
    const allCategories: Category[] = this.activeCategories.map(category => {
      const adminCategoryId = category.categoryId || category.documentId;
      const categoryName = this.normalizeCategory(category.name);
      const categorySlug = this.normalizeCategory(category.slug);

      return {
        ...category,
        products: this.activeProducts.filter(product => {
          if (product.categoryId) {
            return product.categoryId === adminCategoryId || product.categoryId === category.documentId;
          }

          const productCategory = this.normalizeCategory(product.category);
          return productCategory === categoryName || productCategory === categorySlug;
        }),
      };
    });

    this.categories = this.selectedCategoryKey
      ? allCategories.filter(category =>
          category.categoryId === this.selectedCategoryKey ||
          category.documentId === this.selectedCategoryKey ||
          category.slug === this.selectedCategoryKey
        )
      : allCategories;
    this.categoryNotFound = Boolean(this.selectedCategoryKey && !this.categories.length);
    this.cdr.detectChanges();
  }

  get selectedCategoryName(): string {
    return this.categories.length === 1 ? this.categories[0].name : '';
  }

  private normalizeCategory(value: string): string {
    return String(value || '')
      .normalize('NFKC')
      .toLowerCase()
      .trim()
      .replace(/&/g, ' and ')
      .replace(/[-_]+/g, ' ')
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/ies$/, 'y')
      .replace(/(ches|shes|xes|zes)$/, (match) => match.slice(0, -2))
      .replace(/(?<!s)s$/, '');
  }

  private calculateCustomerPrice(price: number | string): number {
    const amount = Number(price);

    if (!Number.isFinite(amount) || amount <= 0) {
      return 0;
    }

    return Math.round((amount * 1.03 + Number.EPSILON) * 100) / 100;
  }

  private getDisplayAmount(price?: number | string, customerPrice?: number | string): number {
    if (customerPrice !== undefined && customerPrice !== null && customerPrice !== '') {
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
      maximumFractionDigits: 2,
    }).format(price);
  }

  getProductPrice(product: Product): string {
    if (this.hasVariants(product)) {
      const prices = product.variants
        .map((variant) => this.getDisplayAmount(variant.price, variant.customerPrice))
        .filter((price) => price > 0);

      if (prices.length) {
        const min = Math.min(...prices);
        const max = Math.max(...prices);

        return min === max
          ? this.formatCurrency(min)
          : `${this.formatCurrency(min)} - ${this.formatCurrency(max)}`;
      }

      return 'Price unavailable';
    }

    const price = this.getDisplayAmount(product.price, product.customerPrice);

    return price > 0 ? this.formatCurrency(price) : 'Price unavailable';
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
    return (
      product.hasVariants === true ||
      (Array.isArray(product.variants) && product.variants.length > 0)
    );
  }

  getAvailableStock(product: Product): number {
    if (product.stock === undefined || product.stock === null) {
      return Number.MAX_SAFE_INTEGER;
    }

    const stock = Number(product.stock);

    return Number.isFinite(stock) ? Math.max(0, Math.floor(stock)) : Number.MAX_SAFE_INTEGER;
  }

  isOutOfStock(product: Product): boolean {
    return this.getAvailableStock(product) <= 0;
  }

  openProduct(product: Product): void {
    void this.router.navigate(['/product', product.id]);
  }

  private isLoggedIn(): boolean {
    return !!getAuth().currentUser;
  }

  private redirectToLogin(product: Product): void {
    const returnUrl = `/product/${product.id}`;

    void this.router.navigate(['/login'], {
      queryParams: {
        returnUrl,
      },
    });
  }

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

    window.dispatchEvent(new Event('emporium-cart-updated'));

    this.cdr.detectChanges();
  }

  getCartQuantity(productId: string): number {
    const item = this.getCart().find((item) => item.productId === productId && !item.variantId);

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

    const price = this.getDisplayAmount(product.price, product.customerPrice);

    if (price <= 0) {
      window.alert('Price is currently unavailable for this product.');
      return;
    }

    const cart = this.getCart();

    const currentQuantity =
      cart.find((item) => item.productId === product.id && !item.variantId)?.quantity || 0;

    if (currentQuantity >= this.getAvailableStock(product)) {
      window.alert('Requested quantity exceeds available stock.');
      return;
    }

    const existing = cart.find((item) => item.productId === product.id && !item.variantId);

    if (existing) {
      existing.quantity += 1;
      existing.price = price;
    } else {
      cart.push({
        productId: product.id,
        name: product.name,
        brand: product.brand,
        category: product.category,
        image: this.getProductImage(product) || 'assets/images/product-placeholder.png',
        price,
        quantity: 1,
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

    const index = cart.findIndex((item) => item.productId === product.id && !item.variantId);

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

    const price = this.getDisplayAmount(product.price, product.customerPrice);

    if (price <= 0) {
      window.alert('Price is currently unavailable for this product.');
      return;
    }

    if (this.getAvailableStock(product) <= 0) {
      window.alert('This product is currently out of stock.');
      return;
    }

    const item: CartItem = {
      productId: product.id,
      name: product.name,
      brand: product.brand,
      category: product.category,
      image: this.getProductImage(product) || 'assets/images/product-placeholder.png',
      price,
      quantity: 1,
    };

    sessionStorage.setItem(
      'emporium_checkout_draft',
      JSON.stringify({
        type: 'single',
        items: [item],
      }),
    );

    void this.router.navigate(['/checkout']);
  }

  trackByCategory(_index: number, category: Category): string {
    return this.catalog.categoryKey(category);
  }

  trackByProduct(_index: number, product: Product): string {
    return product.id;
  }

  ngOnDestroy(): void {
    this.categoriesSubscription?.unsubscribe();
    this.routeSubscription?.unsubscribe();
  }
}
