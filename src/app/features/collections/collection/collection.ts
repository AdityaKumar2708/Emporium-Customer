import {
  Component,
  OnDestroy,
  OnInit,
  ChangeDetectorRef
} from '@angular/core';

import {
  ActivatedRoute,
  Router,
  RouterLink
} from '@angular/router';

import { CommonModule } from '@angular/common';

import { collection, getDocs, query, where } from 'firebase/firestore';
import { Subscription } from 'rxjs';
import { getAuth } from 'firebase/auth';

import { db } from '../../../core/services/firebase';
import {
  CatalogService,
  StoreCategory
} from '../../../core/services/catalog.service';
import { getCustomerFacingPrice } from '../../../core/utils/pricing';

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
  categoryValues?: string[];
  brand?: string;
  price?: number | string;
  customerPrice?: number | string;
  stock?: number;
  hasVariants?: boolean;
  variants: ProductVariant[];
  images: { url: string }[];
  description?: string;
  status?: string;
}

interface CategoryValue {
  id?: string;
  categoryId?: string;
  documentId?: string;
  name?: string;
  slug?: string;
  title?: string;
  path?: string;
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

    this.categoriesSubscription =
      this.catalog.activeCategories$.subscribe({
        next: categories => {
          this.activeCategories = categories || [];
          this.applyCategoryFilter();
        },
        error: error => {
          console.error('Collection category loading failed:', error);
          this.errorMessage =
            'Unable to load collections. Please try again.';
          this.isLoading = false;
          this.cdr.markForCheck();
        }
      });

    this.routeSubscription =
      this.route.queryParamMap.subscribe(params => {
        this.selectedCategoryKey =
          this.normalizeCategory(params.get('category') || '');

        this.applyCategoryFilter();
      });

    await this.loadProducts();
  }


  private getCategoryValues(value: any): string[] {
  if (!value) return [];

  if (typeof value === 'string') {
    return [value.trim()].filter(Boolean);
  }

  if (typeof value === 'number') {
    return [String(value)];
  }

  if (Array.isArray(value)) {
    return value.flatMap(item => this.getCategoryValues(item));
  }

  if (typeof value === 'object') {
    const values = [
      value.id,
      value.categoryId,
      value.documentId,
      value.name,
      value.categoryName,
      value.slug,
      value.title,
      value.path
    ];

    if (value.ref?.id) values.push(value.ref.id);
    if (value._key) values.push(value._key);

    return values.flatMap(item => this.getCategoryValues(item));
  }

  return [];
}

private getProductCategoryValues(data: any): string[] {
  const values = [
    data['category'],
    data['categoryId'],
    data['categoryID'],
    data['category_id'],
    data['categoryRef'],
    data['categoryName'],
    data['categorySlug'],
    data['category_name'],
    data['collection'],
    data['collectionId'],
    data['collectionName'],
    data['categories']
  ];

  return values
    .flatMap(value => this.getCategoryValues(value))
    .map(value => this.normalizeCategory(value))
    .filter(Boolean);
}

  async loadProducts(): Promise<void> {
    this.isLoading = true;
    this.errorMessage = '';
    this.cdr.markForCheck();

    try {
      // Keep the same active-products query used by the Dashboard. This avoids
      // loading unrelated records and applying a second, different status gate.
      const productSnapshot = await getDocs(query(
        collection(db, 'products'),
        where('status', '==', 'active'),
      ));

      console.log('[Collections] Firestore product documents:',
        productSnapshot.docs.map(document => ({ id: document.id, ...document.data() })));

      this.activeProducts = productSnapshot.docs
        .map(document => {
          const data = document.data();

          const rawStatus = String(
            data['status'] ??
            data['productStatus'] ??
            'active'
          ).trim().toLowerCase();

          const normalizedStatus = rawStatus.replace(/[\s_-]/g, '');

          const images: { url: string }[] =
            this.normalizeImages(
              data['images'] ??
              data['image'] ??
              data['imageUrl'] ??
              data['imageURL'] ??
              data['thumbnail'] ??
              data['photo']
            );

          const categoryValues = this.getProductCategoryValues(data);

const category = String(
  data['categoryName'] ??
  data['category_name'] ??
  data['category']?.name ??
  data['category']?.categoryName ??
  (typeof data['category'] === 'string' ? data['category'] : '') ??
  ''
).trim();

const categoryId = String(
  data['categoryId'] ??
  data['categoryID'] ??
  data['category_id'] ??
  data['collectionId'] ??
  data['categoryRef']?.id ??
  data['category']?.id ??
  data['category']?.categoryId ??
  ''
).trim();

          const variants: ProductVariant[] =
            Array.isArray(data['variants'])
              ? data['variants'].map(
                  (variant: any, index: number) => ({
                    ...variant,
                    id: String(
                      variant?.id ??
                      variant?.variantId ??
                      index
                    ),
                    options:
                      variant?.options &&
                      typeof variant.options === 'object'
                        ? variant.options
                        : {},
                  })
                )
              : [];

          return {
            id: document.id,
            name:
              data['name'] ??
              data['productName'] ??
              data['title'] ??
              'Untitled Product',

            category: String(category),
            categoryId,
            categoryValues,
            brand:
              data['brand'] ??
              data['brandName'] ??
              data['vendor'] ??
              '',

            price:
              data['price'] ??
              data['sellingPrice'] ??
              data['mrp'] ??
              0,

            customerPrice:
              data['customerPrice'] ??
              data['customer_price'] ??
              data['salePrice'] ??
              null,

            stock:
              data['stock'] == null &&
              data['quantity'] == null
                ? undefined
                : Number(
                    data['stock'] ??
                    data['quantity']
                  ),

            hasVariants:
              data['hasVariants'] === true ||
              data['has_variants'] === true,

            variants,
            images,

            description:
              data['description'] ??
              data['details'] ??
              '',

            status: normalizedStatus,
          };
        });

      console.log('[Collections] Products after mapping:', this.activeProducts);

      console.log(
        'Collection products loaded:',
        this.activeProducts.length
      );

      console.log(
        'Collection categories:',
        this.activeCategories
      );

      this.applyCategoryFilter();

    } catch (error) {
      console.error('Collection loading failed:', error);

      this.activeProducts = [];
      this.categories = [];

      this.errorMessage =
        'Unable to load collections. Please try again.';

    } finally {
      this.isLoading = false;
      this.cdr.markForCheck();
    }
  }

  private normalizeImages(value: any): { url: string }[] {
    if (!value) {
      return [];
    }

    const values = Array.isArray(value) ? value : [value];

    return values
      .map((image: any): { url: string } | null => {
        if (typeof image === 'string' && image.trim()) {
          return { url: image.trim() };
        }

        if (image && typeof image === 'object') {
          const url =
            image['url'] ??
            image['imageUrl'] ??
            image['imageURL'] ??
            image['src'] ??
            image['downloadURL'] ??
            image['downloadUrl'] ??
            image['path'] ??
            '';

          if (typeof url === 'string' && url.trim()) {
            return { url: url.trim() };
          }
        }

        return null;
      })
      .filter(
        (image): image is { url: string } =>
          image !== null
      );
  }

 private applyCategoryFilter(): void {
  console.log('[Collections] Selected category:', {
    name: this.activeCategories.find(category =>
      [category.categoryId, category.documentId, category.slug, category.name]
        .some(value => this.normalizeCategory(value) === this.selectedCategoryKey)
    )?.name,
    id: this.selectedCategoryKey,
    routeParam: this.route.snapshot.queryParamMap.get('category'),
  });
  console.log('[Collections] Products before category filtering:', this.activeProducts);

  const allCategories: Category[] = this.activeCategories.map(category => {
    const categoryValues = [
      category.categoryId,
      category.documentId,
      category.slug,
      category.name
    ]
      .flatMap(value => this.getCategoryValues(value))
      .map(value => this.normalizeCategory(value))
      .filter(Boolean);

    const uniqueCategoryValues = [...new Set(categoryValues)];

    const products = this.activeProducts.filter(product => {
      const productValues = [
        ...(product.categoryValues || []),
        product.categoryId,
        product.category
      ]
        .flatMap(value => this.getCategoryValues(value))
        .map(value => this.normalizeCategory(value))
        .filter(Boolean);

      const productCategoryName = this.normalizeCategory(product.category);
      const categoryName = this.normalizeCategory(category.name);

      // Admin product documents store the selected category's display name in
      // `category`; IDs and slugs remain supported for older/alternate records.
      return productCategoryName === categoryName ||
        productValues.some(value => uniqueCategoryValues.includes(value));
    });

    return {
      ...category,
      products
    };
  });

  this.categories = this.selectedCategoryKey
    ? allCategories.filter(category => {
        const categoryValues = [
          category.categoryId,
          category.documentId,
          category.slug,
          category.name
        ]
          .flatMap(value => this.getCategoryValues(value))
          .map(value => this.normalizeCategory(value));

        return categoryValues.includes(this.selectedCategoryKey);
      })
    : allCategories;

  this.categoryNotFound = Boolean(
    this.selectedCategoryKey && !this.categories.length
  );

  console.log(
    'Collection category product counts:',
    this.categories.map(category => ({
      name: category.name,
      ids: [category.categoryId, category.documentId, category.slug],
      count: category.products.length,
      products: category.products.map(product => product.name)
    }))
  );
  console.log('[Collections] Products after category filtering:',
    this.categories.flatMap(category => category.products));
  console.log('[Collections] Final array rendered by collection.html:',
    this.categories.map(category => ({ name: category.name, products: category.products })));

  this.cdr.markForCheck();
}

  get selectedCategoryName(): string {
    return this.categories.length === 1
      ? this.categories[0].name
      : '';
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
      .replace(/(ches|shes|xes|zes)$/, match =>
        match.slice(0, -2)
      )
      .replace(/(?<!s)s$/, '');
  }

  private calculateCustomerPrice(
    price: number | string
  ): number {
    return getCustomerFacingPrice(price);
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
      return getCustomerFacingPrice(price, customerPrice);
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
    return (
      product.hasVariants === true ||
      (
        Array.isArray(product.variants) &&
        product.variants.length > 0
      )
    );
  }

  getAvailableStock(product: Product): number {
    if (
      product.stock === undefined ||
      product.stock === null
    ) {
      return Number.MAX_SAFE_INTEGER;
    }

    const stock = Number(product.stock);

    return Number.isFinite(stock)
      ? Math.max(0, Math.floor(stock))
      : Number.MAX_SAFE_INTEGER;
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
    localStorage.setItem(
      this.cartKey,
      JSON.stringify(cart)
    );

    window.dispatchEvent(
      new Event('emporium-cart-updated')
    );

    this.cdr.detectChanges();
  }

  getCartQuantity(productId: string): number {
    const item = this.getCart().find(
      item =>
        item.productId === productId &&
        !item.variantId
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

    if (price <= 0) {
      window.alert(
        'Price is currently unavailable for this product.'
      );
      return;
    }

    const cart = this.getCart();

    const currentQuantity =
      cart.find(
        item =>
          item.productId === product.id &&
          !item.variantId
      )?.quantity || 0;

    if (
      currentQuantity >=
      this.getAvailableStock(product)
    ) {
      window.alert(
        'Requested quantity exceeds available stock.'
      );
      return;
    }

    const existing = cart.find(
      item =>
        item.productId === product.id &&
        !item.variantId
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
        image:
          this.getProductImage(product) ||
          'assets/images/product-placeholder.png',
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

    const index = cart.findIndex(
      item =>
        item.productId === product.id &&
        !item.variantId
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

    if (price <= 0) {
      window.alert(
        'Price is currently unavailable for this product.'
      );
      return;
    }

    if (this.getAvailableStock(product) <= 0) {
      window.alert(
        'This product is currently out of stock.'
      );
      return;
    }

    const item: CartItem = {
      productId: product.id,
      name: product.name,
      brand: product.brand,
      category: product.category,
      image:
        this.getProductImage(product) ||
        'assets/images/product-placeholder.png',
      price,
      quantity: 1,
    };

    sessionStorage.setItem(
      'emporium_checkout_draft',
      JSON.stringify({
        type: 'single',
        items: [item],
      })
    );

    void this.router.navigate(['/checkout']);
  }

  trackByCategory(
    index: number,
    category: Category | null | undefined
  ): string | number {
    if (!category) return index;
    return category.categoryId || category.documentId || category.slug || `category-${index}`;
  }

  trackByProduct(
    _index: number,
    product: Product
  ): string {
    return product.id;
  }

  ngOnDestroy(): void {
    this.categoriesSubscription?.unsubscribe();
    this.routeSubscription?.unsubscribe();
  }
}
