import { CommonModule, Location } from '@angular/common';
import { Component, OnDestroy, OnInit, ChangeDetectorRef } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';

import { db } from '../../core/services/firebase';
import { formatCustomerPrice, getCustomerFacingPrice } from '../../core/utils/pricing';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { auth } from '../../core/services/firebase';

interface ProductImage {
  url: string;
}

interface ProductVariant {
  id?: string;
  options: Record<string, string>;
  sku?: string;
  price: number;
  customerPrice: number | null;
  stock: number;
  imageUrl?: string;
  imagePath?: string;

  // Display helpers
  name: string;
  label: string;
  color: string;
  size: string;
  packSize: string;

  weight?: number | null;
  length?: number | null;
  width?: number | null;
  height?: number | null;
}

interface ProductReview {
  userName: string;
  rating: number;
  comment: string;
  createdAt?: any;
}

interface Product {
  id: string;
  name: string;
  sku: string;
  brand: string;
  category: string;
  description: string;
  price: number | null;
  customerPrice: number | null;
  stock: number;
  images: ProductImage[];
  status: string;
  isNewArrival: boolean;
  isBestseller: boolean;
  isTrending: boolean;
  hasVariants: boolean;
  variants: ProductVariant[];

  weight?: number | null;
  length?: number | null;
  width?: number | null;
  height?: number | null;
}

@Component({
  selector: 'app-product-detail',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './product-detail.html',
  styleUrl: './product-detail.scss',
})
export class ProductDetail implements OnInit, OnDestroy {
  product: Product | null = null;
  relatedProducts: Product[] = [];

  // Product Ratings & Reviews
  reviews: ProductReview[] = [];
  averageRating = 0;
  totalReviews = 0;

  defaultAddress: any = null;
  expectedDeliveryDate = '';
  isCheckingDelivery = false;
  deliveryError = '';

  selectedVariant: ProductVariant | null = null;
  selectedImage = '';

  quantity = 1;

  isLoading = true;
  loadError = '';

  // Replace with the admin's WhatsApp number.
  // Country code included, without + or spaces.
  private readonly adminWhatsAppNumber = '918329212364';

  // Keep this key consistent when the Cart page is implemented.
  private readonly CART_STORAGE_KEY = 'emporium_cart';

  private destroyed = false;
  private readonly functions = getFunctions(undefined, 'asia-south1');
  private deliveryRequestId = 0;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private location: Location,
    private cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    this.route.paramMap.subscribe((params) => {
      const productId = params.get('id');

      if (productId) {
        void this.loadProduct(productId);
      } else {
        this.isLoading = false;
        this.loadError = 'Product ID is missing.';
      }
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
  }

  // --------------------------------
  // Load Product
  // --------------------------------

  private async loadDefaultAddress(): Promise<void> {
    const user = auth.currentUser;

    this.defaultAddress = null;
    this.expectedDeliveryDate = '';
    this.deliveryError = '';

    if (!user) {
      this.deliveryError = 'Login to check delivery estimate.';
      return;
    }

    try {
      const addressQuery = query(
        collection(db, 'customers', user.uid, 'addresses'),
        where('isDefault', '==', true),
      );

      const snapshot = await getDocs(addressQuery);

      if (snapshot.empty) {
        this.deliveryError = 'Add a default address to check delivery.';
        return;
      }

      this.defaultAddress = snapshot.docs[0].data();

      await this.checkDeliveryEstimate();
    } catch (error) {
      console.error('Default address loading error:', error);
      this.deliveryError = 'Unable to load your default address.';
    }

    if (!this.destroyed) {
      this.cdr.detectChanges();
    }
  }

  async checkDeliveryEstimate(): Promise<void> {
    if (!this.product || !this.defaultAddress) return;

    const requestId = ++this.deliveryRequestId;

    this.isCheckingDelivery = true;
    this.expectedDeliveryDate = '';
    this.deliveryError = '';

    try {
      const estimate = httpsCallable(this.functions, 'getProductDeliveryEstimate');

      const response: any = await estimate({
        productId: this.product.id,
        variantId: this.selectedVariant?.id || '',
        quantity: this.quantity,
      });

      if (requestId !== this.deliveryRequestId) return;

      const data = response.data;

      this.expectedDeliveryDate = this.formatDeliveryDate(data.estimatedDelivery);
    } catch (error: any) {
      if (requestId !== this.deliveryRequestId) return;

      console.error('Delivery estimate error:', error);

      this.deliveryError =
        error?.message?.replace('Firebase: ', '') || 'Delivery estimate is currently unavailable.';
    } finally {
      if (requestId === this.deliveryRequestId) {
        this.isCheckingDelivery = false;

        if (!this.destroyed) {
          this.cdr.detectChanges();
        }
      }
    }
  }

  private formatDeliveryDate(dateValue: string): string {
    const date = new Date(`${dateValue}T00:00:00`);

    if (Number.isNaN(date.getTime())) {
      return dateValue;
    }

    return date.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  private async loadProduct(productId: string): Promise<void> {
    this.isLoading = true;
    this.cdr.detectChanges();
    this.loadError = '';

    this.product = null;
    this.selectedVariant = null;
    this.selectedImage = '';
    this.quantity = 1;

    try {
      const productRef = doc(db, 'products', productId);
      const snapshot = await getDoc(productRef);

      if (!snapshot.exists()) {
        this.loadError = 'Product not found.';
        return;
      }

      const data = snapshot.data();

      // Customer website must only show active products.
      if (data['status'] !== 'active') {
        this.loadError = 'This product is currently unavailable.';
        return;
      }

      this.product = this.mapProduct(snapshot.id, data);

      this.selectedImage = this.product.images[0]?.url || '';

      await this.loadProductReviews(this.product.id);

      if (this.product.hasVariants && this.product.variants.length > 0) {
        this.selectedVariant =
          this.product.variants.find((variant) => variant.stock > 0) || this.product.variants[0];

        if (this.selectedVariant.imageUrl) {
          this.selectedImage = this.selectedVariant.imageUrl;
        }
      }

      await this.loadRelatedProducts(this.product.category, this.product.id);

      await this.loadDefaultAddress();
    } catch (error) {
      console.error('Product detail loading error:', error);
      this.loadError = 'Unable to load this product. Please try again.';
    } finally {
      if (!this.destroyed) {
        this.isLoading = false;
        this.cdr.detectChanges();
      }
    }
  }

  private mapProduct(id: string, data: any): Product {
    const storedImages = Array.isArray(data['images']) ? data['images'] : [];

    const images: ProductImage[] = storedImages
      .map((image: any) => {
        if (typeof image === 'string') {
          return { url: image };
        }

        if (image && typeof image.url === 'string') {
          return { url: image.url };
        }

        return null;
      })
      .filter(
        (image: ProductImage | null): image is ProductImage =>
          !!image && image.url.trim().length > 0,
      );

    const storedVariants = Array.isArray(data['variants']) ? data['variants'] : [];

    const variants: ProductVariant[] = storedVariants
      .map((variant: any) => {
        const options =
          variant?.options && typeof variant.options === 'object' ? variant.options : {};

        const optionValues = Object.values(options)
          .filter((value) => value != null && String(value).trim())
          .map((value) => String(value));

        const rawPrice = Number(variant?.price);
        const rawStock = Number(variant?.stock);

        return {
          id: String(variant?.id || ''),
          options,
          sku: String(variant?.sku || ''),
          price: rawPrice,
          customerPrice:
            variant?.customerPrice != null && Number.isFinite(Number(variant.customerPrice))
              ? Number(variant.customerPrice)
              : null,
          stock: Number.isFinite(rawStock) ? rawStock : 0,
          imageUrl: String(variant?.imageUrl || ''),
          imagePath: String(variant?.imagePath || ''),
          weight: variant?.weight ?? null,
          length: variant?.length ?? null,
          width: variant?.width ?? null,
          height: variant?.height ?? null,

          name: optionValues.join(' / ') || 'Standard',
          label: optionValues.join(' / ') || 'Standard',
          color: this.getOptionValue(options, ['color', 'colour']),
          size: this.getOptionValue(options, ['size']),
          packSize: this.getOptionValue(options, ['pack size', 'packSize', 'pack']),
        };
      })
      .filter((variant: ProductVariant) => Number.isFinite(variant.price) && variant.price >= 0);

    const rawPrice = Number(data['price']);
    const rawStock = Number(data['stock']);

    return {
      id,
      name: String(data['name'] || 'Unnamed Product'),
      sku: String(data['sku'] || ''),
      brand: String(data['brand'] || ''),
      category: String(data['category'] || ''),
      description: String(data['description'] || ''),
      price: data['price'] == null || !Number.isFinite(rawPrice) ? null : rawPrice,
      customerPrice:
        data['customerPrice'] != null && Number.isFinite(Number(data['customerPrice']))
          ? Number(data['customerPrice'])
          : null,
      stock: Number.isFinite(rawStock) ? rawStock : 0,
      images,
      status: String(data['status'] || ''),
      isNewArrival: data['isNewArrival'] === true,
      isBestseller: data['isBestseller'] === true,
      isTrending: data['isTrending'] === true,
      hasVariants: data['hasVariants'] === true,
      weight: data['weight'] ?? null,
      length: data['length'] ?? null,
      width: data['width'] ?? null,
      height: data['height'] ?? null,
      variants,
    };
  }

  private getOptionValue(options: Record<string, string>, possibleKeys: string[]): string {
    const key = Object.keys(options).find((optionKey) =>
      possibleKeys.includes(optionKey.toLowerCase()),
    );

    return key ? String(options[key] || '') : '';
  }

  // --------------------------------
  // Related Products
  // --------------------------------

  private async loadRelatedProducts(category: string, currentProductId: string): Promise<void> {
    if (!category) {
      this.relatedProducts = [];
      return;
    }

    try {
      const productsQuery = query(
        collection(db, 'products'),
        where('status', '==', 'active'),
        where('category', '==', category),
      );

      const snapshot = await getDocs(productsQuery);

      this.relatedProducts = snapshot.docs
        .filter((item) => item.id !== currentProductId)
        .slice(0, 4)
        .map((item) => this.mapProduct(item.id, item.data()));

      if (!this.destroyed) {
        this.cdr.detectChanges();
      }
    } catch (error) {
      console.error('Related products loading error:', error);
      this.relatedProducts = [];
    }
  }

  private calculateCustomerPrice(price: number): number {
    return getCustomerFacingPrice(price);
  }

  private getDisplayPrice(price: number, customerPrice: number | null): number {
    return getCustomerFacingPrice(price, customerPrice);
  }

  private formatPrice(price: number): string {
    return formatCustomerPrice(price);
  }

  getProductPrice(product: Product): string {
    if (!product.hasVariants) {
      if (product.price === null) {
        return 'Price on request';
      }

      const price = this.getDisplayPrice(product.price, product.customerPrice);

      return price > 0 ? this.formatPrice(price) : 'Price on request';
    }

    const prices = product.variants
      .map((variant) => this.getDisplayPrice(variant.price, variant.customerPrice))
      .filter((price) => price > 0);

    if (!prices.length) {
      return 'Price on request';
    }

    const min = Math.min(...prices);
    const max = Math.max(...prices);

    return min === max
      ? this.formatPrice(min)
      : `${this.formatPrice(min)} – ${this.formatPrice(max)}`;
  }

  getVariantPrice(variant: ProductVariant): string {
    const price = this.getDisplayPrice(variant.price, variant.customerPrice);

    return price > 0 ? this.formatPrice(price) : 'Price on request';
  }

  private getCurrentUnitPrice(): number {
    if (!this.product) {
      return 0;
    }

    if (this.product.hasVariants) {
      if (!this.selectedVariant) {
        return 0;
      }

      return this.getDisplayPrice(this.selectedVariant.price, this.selectedVariant.customerPrice);
    }

    if (this.product.price === null) {
      return 0;
    }

    return this.getDisplayPrice(this.product.price, this.product.customerPrice);
  }

  getOrderTotal(): string {
    const total = this.getCurrentUnitPrice() * this.quantity;
    return this.formatPrice(total);
  }

  // --------------------------------
  // Variant Selection
  // --------------------------------

  selectVariant(variant: ProductVariant): void {
    this.selectedVariant = variant;
    this.quantity = 1;

    if (variant.imageUrl) {
      this.selectedImage = variant.imageUrl;
    }

    this.cdr.detectChanges();
    void this.checkDeliveryEstimate();
  }

  // --------------------------------
  // Image Gallery
  // --------------------------------

  selectImage(imageUrl: string): void {
    this.selectedImage = imageUrl;
    this.cdr.detectChanges();
  }

  onImageError(event: Event): void {
    const image = event.target as HTMLImageElement;
    image.src = 'assets/images/product-placeholder.png';
  }

  // --------------------------------
  // Quantity
  // --------------------------------

  private getAvailableStock(): number {
    if (!this.product) {
      return 0;
    }

    if (this.product.hasVariants) {
      return this.selectedVariant?.stock ?? 0;
    }

    return this.product.stock;
  }

  increaseQuantity(): void {
    if (this.quantity < this.getAvailableStock()) {
      this.quantity++;
      this.cdr.detectChanges();
      void this.checkDeliveryEstimate();
    }
  }

  decreaseQuantity(): void {
    if (this.quantity > 1) {
      this.quantity--;
      this.cdr.detectChanges();
      void this.checkDeliveryEstimate();
    }
  }

  canPurchase(): boolean {
    if (!this.product) {
      return false;
    }

    if (this.getCurrentUnitPrice() <= 0) {
      return false;
    }

    if (this.product.hasVariants && !this.selectedVariant) {
      return false;
    }

    return this.getAvailableStock() >= this.quantity;
  }

  // --------------------------------
  // Cart
  // --------------------------------

  private getCartItems(): any[] {
    try {
      const storedCart = localStorage.getItem(this.CART_STORAGE_KEY);
      const parsed = storedCart ? JSON.parse(storedCart) : [];

      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private saveCartItems(items: any[]): void {
    localStorage.setItem(this.CART_STORAGE_KEY, JSON.stringify(items));

    this.cdr.detectChanges();
  }

  private createCartItem(): any {
    if (!this.product) {
      return null;
    }

    const variant = this.selectedVariant;

    return {
      productId: this.product.id,
      name: this.product.name,
      brand: this.product.brand,
      category: this.product.category,
      image: variant?.imageUrl || this.selectedImage || this.product.images[0]?.url || '',
      variantId: variant?.id || '',
      variantName: variant?.name || '',
      options: variant?.options || {},
      sku: variant?.sku || this.product.sku,
      price: this.getCurrentUnitPrice(),
      quantity: this.quantity,
    };
  }

  addToCart(): void {
    if (!this.canPurchase()) {
      return;
    }

    const newItem = this.createCartItem();

    if (!newItem) {
      return;
    }

    const cart = this.getCartItems();

    const existingIndex = cart.findIndex(
      (item) => item.productId === newItem.productId && item.variantId === newItem.variantId,
    );

    if (existingIndex >= 0) {
      const updatedQuantity = Number(cart[existingIndex].quantity || 0) + this.quantity;

      if (updatedQuantity > this.getAvailableStock()) {
        window.alert('Requested quantity exceeds available stock.');
        return;
      }

      cart[existingIndex].quantity = updatedQuantity;
      cart[existingIndex].price = newItem.price;
    } else {
      cart.push(newItem);
    }

    this.saveCartItems(cart);

    window.alert('Product added to cart successfully.');
  }

  buyNow(): void {
    if (!this.canPurchase()) return;

    const item = this.createCartItem();

    if (!item) return;

    // Selected product and quantity ko separate checkout draft mein save karo
    sessionStorage.setItem(
      'emporium_checkout_draft',
      JSON.stringify({
        type: 'single',
        items: [item],
      }),
    );

    // Direct checkout page par navigate karo
    void this.router.navigate(['/checkout']);
  }

  // --------------------------------
  // WhatsApp Enquiry
  // --------------------------------

  shareOnWhatsApp(): void {
    if (!this.product) {
      return;
    }

    if (!this.adminWhatsAppNumber || this.adminWhatsAppNumber.includes('X')) {
      window.alert('Please configure the admin WhatsApp number in product-detail.ts.');
      return;
    }

    const product = this.product;
    const variant = this.selectedVariant;

    const unitPrice = this.getCurrentUnitPrice();
    const totalPrice = unitPrice * this.quantity;

    const productUrl = window.location.href;

    const imageUrl = variant?.imageUrl || this.selectedImage || product.images[0]?.url || '';

    const variantDetails = variant
      ? Object.entries(variant.options)
          .map(([key, value]) => `${key}: ${value}`)
          .join('\n')
      : 'Standard Product';

    const message = [
      'Hello, I am interested in this product.',
      '',
      `Product: ${product.name}`,
      `Product ID: ${product.id}`,
      `SKU: ${variant?.sku || product.sku || 'N/A'}`,
      `Category: ${product.category || 'N/A'}`,
      '',
      'Selected Variant:',
      variantDetails,
      '',
      `Quantity: ${this.quantity}`,
      `Unit Price: ${this.formatPrice(unitPrice)}`,
      `Total Price: ${this.formatPrice(totalPrice)}`,
      '',
      `Product Image: ${imageUrl || 'Not available'}`,
      `Product Link: ${productUrl}`,
      '',
      'Please share more details about ordering.',
    ].join('\n');

    const whatsappUrl = `https://wa.me/${this.adminWhatsAppNumber}?text=${encodeURIComponent(message)}`;

    window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
  }

  // --------------------------------
  // Navigation
  // --------------------------------

  goBack(): void {
    if (window.history.length > 1) {
      this.location.back();
    } else {
      void this.router.navigate(['/products']);
    }
  }

  openProduct(product: Product): void {
    void this.router.navigate(['/product', product.id]);
  }

  // --------------------------------
  // Product Ratings & Reviews
  // --------------------------------

  private async loadProductReviews(productId: string): Promise<void> {
    this.reviews = [];
    this.averageRating = 0;
    this.totalReviews = 0;

    try {
      const reviewsRef = collection(db, 'productReviews', productId, 'reviews');

      const snapshot = await getDocs(reviewsRef);

      this.reviews = snapshot.docs
        .map((reviewDoc) => {
          const data = reviewDoc.data();
          return {
            userName: String(data['userName'] || 'Customer'),
            rating: Number(data['rating'] || 0),
            comment: String(data['comment'] || ''),
            createdAt: data['createdAt'] || null,
          };
        })
        .filter((review) => review.rating >= 1 && review.rating <= 5);

      this.totalReviews = this.reviews.length;

      if (this.totalReviews > 0) {
        const totalStars = this.reviews.reduce((sum, review) => sum + review.rating, 0);

        this.averageRating = Number((totalStars / this.totalReviews).toFixed(1));
      }
    } catch (error) {
      console.error('Product reviews loading error:', error);
      this.reviews = [];
      this.averageRating = 0;
      this.totalReviews = 0;
    }

    if (!this.destroyed) {
      this.cdr.detectChanges();
    }
  }

  getStarCount(star: number): number {
    return this.reviews.filter((r) => Math.round(Number(r.rating)) === star).length;
  }
}
