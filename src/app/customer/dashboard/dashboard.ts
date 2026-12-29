import {
  Component,
  OnDestroy,
  OnInit,
  NgZone,
  ChangeDetectorRef,
  ElementRef,
  HostListener,
  ViewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';

import { User, onAuthStateChanged, signOut } from 'firebase/auth';

import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';

import { auth, db } from '../../core/services/firebase';
import { CatalogService, StoreCategory } from '../../core/services/catalog.service';
import { CustomerCommunicationService } from '../../core/services/customer-communication.service';
import { RKIND_LABS_SUPPORT } from '../../core/config/rkind-support';
import { formatCustomerPrice, getCustomerFacingPrice } from '../../core/utils/pricing';

export interface StoreProduct {
  id: string;
  name: string;
  brand: string;
  category: string;
  categoryId?: string;
  status?: string;
  price: number | null;
  customerPrice: number | null;
  images: { url: string }[];
  isBestseller: boolean;
  isNewArrival: boolean;
  isTrending: boolean;
  hasVariants: boolean;
  stock?: number;
  variants: {
    price: number;
    customerPrice: number | null;
  }[];
}

interface SocialLink {
  platform: string;
  label: string;
  url: string;
  sortOrder: number;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.scss',
})
export class Dashboard implements OnInit, OnDestroy {
  showPrivacyPolicy = false;
  showCODInformation = false;
  private readonly homepageCategoryOrder = [
    'Flower Bags & Boxes',
    'Ribbons',
    'Bouquet Wrapping Sheets',
    'Decorative Accessories',
  ];

  showShippingPolicy = false;
  showReturnPolicy = false;
  showTerms = false;

  private unsubscribeAnnouncement?: () => void;
  private announcementTimer?: ReturnType<typeof setTimeout>;

  announcementVisible = false;
  announcementMessage = '';
  announcementBackground = '#B82025';
  announcementTextColor = '#FFFFFF';

  private announcementStartAt: Date | null = null;
  private announcementEndAt: Date | null = null;

  private unsubscribeHomepageBanner?: () => void;
  desktopBannerUrl = '';
  mobileBannerUrl = '';

  isHomepageBannerLoading = true;

  categories: StoreCategory[] = [];
  fixedCategories: StoreCategory[] = [];
  isLoadingCategories = true;

  private unsubscribeCategories?: Subscription;

  socialLinks: SocialLink[] = [];
  isLoadingSocialLinks = true;
  socialLinksUnavailable = false;
  readonly supportContact = RKIND_LABS_SUPPORT;
  isContactModalOpen = false;
  @ViewChild('contactModalClose') private contactModalClose?: ElementRef<HTMLButtonElement>;
  private previouslyFocusedElement: HTMLElement | null = null;
  private socialLinksSubscription?: Subscription;
  isLoggedIn = false;
  isAccountMenuOpen = false;
  isLoadingUser = true;

  currentUser: User | null = null;
  customerName = '';

  sliderPosition = 50;

  products: StoreProduct[] = [];
  bestsellers: StoreProduct[] = [];
  newArrivals: StoreProduct[] = [];
  trendingProducts: StoreProduct[] = [];

  featuredTab: 'new' | 'best' = 'new';

  get featuredProducts(): StoreProduct[] {
    return this.featuredTab === 'new'
      ? this.products.filter((p) => p.isNewArrival === true)
      : this.products.filter((p) => p.isBestseller === true);
  }

  isLoadingProducts = true;
  productLoadError = '';

  contactForm = {
    name: '',
    email: '',
    phone: '',
    message: '',
  };
  isSubmittingContact = false;
  contactSuccess = '';
  contactError = '';

  private unsubscribeAuth?: () => void;

  constructor(
    public router: Router,
    private zone: NgZone,
    private cdr: ChangeDetectorRef,
    readonly catalog: CatalogService,
    private communicationSettings: CustomerCommunicationService,
  ) {}

  ngOnInit(): void {
    this.unsubscribeCategories = this.catalog.activeCategories$.subscribe({
      next: (categories) => {
        this.zone.run(() => {
          this.categories = categories;
          this.fixedCategories = this.homepageCategoryOrder
            .map((name) =>
              categories.find(
                (category) =>
                  category.isFixed &&
                  category.isActive &&
                  this.normalizeCategoryName(category.name) === this.normalizeCategoryName(name),
              ),
            )
            .filter((category): category is StoreCategory => !!category);
          this.isLoadingCategories = false;
          this.cdr.detectChanges();
        });
      },
      error: (error) => {
        console.error('Dashboard category loading error:', error);
        this.categories = [];
        this.isLoadingCategories = false;
      },
    });
    this.loadHomepageBanner();
    this.loadAnnouncement();

    void this.loadProducts();
    void this.loadSocialLinks();

    this.unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      this.zone.run(async () => {
        this.currentUser = user;
        this.isLoggedIn = !!user;
        this.isAccountMenuOpen = false;
        this.customerName = user?.displayName || '';

        if (user) {
          await this.loadCustomerProfile(user);
        }

        this.isLoadingUser = false;
      });
    });
  }

  private async loadProducts(): Promise<void> {
    this.isLoadingProducts = true;
    this.productLoadError = '';
    try {
      const snapshot = await getDocs(
        query(collection(db, 'products'), where('status', '==', 'active')),
      );
      this.products = snapshot.docs
        .map((item) => {
          const data = item.data();
          const images = Array.isArray(data['images'])
            ? data['images']
                .map((image: any) => {
                  const url = typeof image === 'string' ? image : image?.url;
                  return typeof url === 'string' && url.trim() ? { url: url.trim() } : null;
                })
                .filter((image: { url: string } | null): image is { url: string } => image !== null)
            : [];
          const variants = Array.isArray(data['variants'])
            ? data['variants'].map((variant: any) => ({
                price: Number(variant?.price ?? 0),
                customerPrice:
                  variant?.customerPrice == null ? null : Number(variant.customerPrice),
              }))
            : [];

          return {
            id: item.id,
            name: String(data['name'] || 'Unnamed Product'),
            brand: String(data['brand'] || ''),
            category: String(data['category'] || ''),
            categoryId: typeof data['categoryId'] === 'string' ? data['categoryId'] : undefined,
            status: String(data['status'] || 'active'),
            price: data['price'] == null ? null : Number(data['price']),
            customerPrice: data['customerPrice'] == null ? null : Number(data['customerPrice']),
            stock:
              data['stock'] == null && data['quantity'] == null
                ? undefined
                : Number(data['stock'] ?? data['quantity']),
            images,
            isBestseller: data['isBestseller'] === true,
            isNewArrival: data['isNewArrival'] === true,
            isTrending: data['isTrending'] === true,
            hasVariants: data['hasVariants'] === true,
            variants,
          } satisfies StoreProduct;
        })
        .filter((product) => product.name && product.status !== 'inactive');
      this.bestsellers = this.products.filter((product) => product.isBestseller);
      this.newArrivals = this.products.filter((product) => product.isNewArrival);
      this.trendingProducts = this.products.filter((product) => product.isTrending);
    } catch (error) {
      console.error('Customer product loading error:', error);
      this.products = [];
      this.bestsellers = [];
      this.newArrivals = [];
      this.trendingProducts = [];
      this.productLoadError = 'Products are temporarily unavailable. Please try again later.';
    } finally {
      this.isLoadingProducts = false;
      this.cdr.detectChanges();
    }
  }

  // ANNOUNCEMENT BAR FROM FIRESTORE
  private loadAnnouncement(): void {
    const announcementRef = doc(db, 'siteSettings', 'announcementBar');

    this.unsubscribeAnnouncement = onSnapshot(
      announcementRef,
      { includeMetadataChanges: true },

      (snapshot) => {
        // Ignore cached data
        if (snapshot.metadata.fromCache) {
          return;
        }

        this.zone.run(() => {
          if (!snapshot.exists()) {
            this.announcementVisible = false;
            this.clearAnnouncementTimer();
            this.cdr.detectChanges();
            return;
          }

          const data = snapshot.data();

          this.announcementMessage = String(data['message'] || '').trim();

          this.announcementBackground = String(data['backgroundColor'] || '#B82025');

          this.announcementTextColor = String(data['textColor'] || '#FFFFFF');

          this.announcementStartAt = this.convertAnnouncementDate(data['startAt']);

          this.announcementEndAt = this.convertAnnouncementDate(data['endAt']);

          const enabled = data['enabled'] === true;

          this.updateAnnouncementVisibility(enabled);
        });
      },

      (error) => {
        console.error('Announcement listener error:', error);

        this.zone.run(() => {
          this.announcementVisible = false;
          this.clearAnnouncementTimer();
          this.cdr.detectChanges();
        });
      },
    );
  }

  // Convert Firestore Timestamp / Date / string to Date
  private convertAnnouncementDate(value: any): Date | null {
    if (!value) return null;

    if (typeof value.toDate === 'function') {
      return value.toDate();
    }

    const date = value instanceof Date ? value : new Date(value);

    return Number.isNaN(date.getTime()) ? null : date;
  }

  // Check announcement schedule
  private updateAnnouncementVisibility(enabled: boolean): void {
    this.clearAnnouncementTimer();

    const now = new Date();

    const beforeStart = this.announcementStartAt !== null && now < this.announcementStartAt;

    const afterEnd = this.announcementEndAt !== null && now > this.announcementEndAt;

    this.announcementVisible = enabled && !!this.announcementMessage && !beforeStart && !afterEnd;

    // Automatically update when scheduled start/end time arrives
    const nextTimes = [this.announcementStartAt, this.announcementEndAt].filter(
      (date): date is Date => date !== null && date.getTime() > now.getTime(),
    );

    if (enabled && nextTimes.length > 0) {
      const nextTime = Math.min(...nextTimes.map((date) => date.getTime()));

      this.announcementTimer = setTimeout(
        () => {
          this.zone.run(() => {
            this.updateAnnouncementVisibility(enabled);
          });
        },
        Math.min(nextTime - now.getTime() + 100, 2147483647),
      );
    }

    this.cdr.detectChanges();
  }

  private clearAnnouncementTimer(): void {
    if (this.announcementTimer) {
      clearTimeout(this.announcementTimer);
      this.announcementTimer = undefined;
    }
  }

  // REAL-TIME HOMEPAGE BANNER FROM FIRESTORE
  private loadHomepageBanner(): void {
    const bannerRef = doc(db, 'siteSettings', 'homepageBanner');

    this.isHomepageBannerLoading = true;

    this.unsubscribeHomepageBanner = onSnapshot(
      bannerRef,
      { includeMetadataChanges: true },

      (snapshot) => {
        // Ignore locally cached data.
        // Wait until Firestore confirms data from the server.
        if (snapshot.metadata.fromCache) {
          return;
        }

        this.zone.run(() => {
          if (snapshot.exists()) {
            const data = snapshot.data();

            this.desktopBannerUrl =
              typeof data['desktopBannerUrl'] === 'string' ? data['desktopBannerUrl'].trim() : '';

            this.mobileBannerUrl =
              typeof data['mobileBannerUrl'] === 'string' ? data['mobileBannerUrl'].trim() : '';
          } else {
            this.desktopBannerUrl = '';
            this.mobileBannerUrl = '';
          }

          this.isHomepageBannerLoading = false;
          this.cdr.detectChanges();
        });
      },

      (error) => {
        this.zone.run(() => {
          console.error('Homepage banner listener error:', error);

          this.desktopBannerUrl = '';
          this.mobileBannerUrl = '';
          this.isHomepageBannerLoading = false;

          this.cdr.detectChanges();
        });
      },
    );
  }

  // Load only active products published from the Admin catalogue.
  //   private async loadProducts(): Promise<void> {
  //   this.isLoadingProducts = true;
  //   this.productLoadError = '';

  //   try {
  //     const productsQuery = query(
  //       collection(db, 'products'),
  //       where('status', '==', 'active')
  //     );

  //     const snapshot = await getDocs(productsQuery);

  // console.log('FIRESTORE PRODUCTS COUNT:', snapshot.size);
  // console.log('FIRESTORE PRODUCTS:', snapshot.docs.map(doc => ({
  //   id: doc.id,
  //   ...doc.data()
  // })));

  //     const loadedProducts: StoreProduct[] = snapshot.docs.map((item) => {
  //       const data = item.data();

  //       const storedImages = Array.isArray(data['images'])
  //         ? data['images']
  //         : [];

  //       const storedVariants = Array.isArray(data['variants'])
  //         ? data['variants']
  //         : [];

  //       const images = storedImages
  //         .map((image: any) => {
  //           if (typeof image === 'string') {
  //             return { url: image };
  //           }

  //           if (image && typeof image.url === 'string') {
  //             return { url: image.url };
  //           }

  //           return null;
  //         })
  //         .filter((image: { url: string } | null): image is { url: string } =>
  //           !!image && image.url.trim().length > 0
  //         );

  //       const variants = storedVariants
  //   .map((variant: any) => ({
  //     price: Number(variant?.price),
  //     customerPrice:
  //       variant?.customerPrice != null
  //         ? Number(variant.customerPrice)
  //         : null
  //   }))
  //   .filter((variant: { price: number; customerPrice: number | null }) =>
  //     Number.isFinite(variant.price) && variant.price >= 0
  //   );

  //       const rawPrice = Number(data['price']);

  //       return {
  //         id: item.id,
  //         name: String(data['name'] || 'Unnamed Product'),
  //         brand: String(data['brand'] || ''),
  //         category: String(data['category'] || ''),
  //         price: data['price'] == null || !Number.isFinite(rawPrice)
  //           ? null
  //           : rawPrice,

  //           customerPrice:
  //   data['customerPrice'] != null &&
  //   Number.isFinite(Number(data['customerPrice']))
  //     ? Number(data['customerPrice'])
  //     : null,
  //         images,
  //         isBestseller: data['isBestseller'] === true,
  // isNewArrival: data['isNewArrival'] === true,
  // isTrending: data['isTrending'] === true,
  //         hasVariants: data['hasVariants'] === true,
  //         variants
  //       };
  //     });

  //     this.trendingProducts = loadedProducts.filter(
  //   product => product.isTrending
  // );
  //     this.products = loadedProducts;
  // this.bestsellers = loadedProducts.filter(product => product.isBestseller);
  // this.newArrivals = loadedProducts.filter(product => product.isNewArrival);
  // this.trendingProducts = loadedProducts.filter(product => product.isTrending);

  // this.cdr.detectChanges();

  //   } catch (error) {
  //     console.error('Customer catalogue loading error:', error);

  //     this.products = [];
  //     this.bestsellers = [];
  //     this.newArrivals = [];
  //     this.cdr.detectChanges();

  //     this.productLoadError =
  //       'Products are temporarily unavailable. Please try again later.';
  //   } finally {
  //   this.isLoadingProducts = false;
  //   this.cdr.detectChanges();
  // }
  // }

  private loadSocialLinks(): void {
    this.socialLinksSubscription = this.communicationSettings.storeSettings$.subscribe({
      next: (settings) => {
        const storedLinks = settings.socialLinks;
        this.socialLinks = storedLinks
          .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
          .filter((item) => item['enabled'] === true && typeof item['url'] === 'string')
          .map((item, index) => {
            const platform =
              typeof item['platform'] === 'string'
                ? item['platform'].trim().toLowerCase()
                : 'other';
            const customLabel = typeof item['label'] === 'string' ? item['label'].trim() : '';
            const url = this.normalizeSocialUrl(String(item['url']));
            return url
              ? {
                  platform,
                  label: customLabel || this.getSocialPlatformLabel(platform),
                  url,
                  sortOrder: Number.isFinite(Number(item['sortOrder']))
                    ? Number(item['sortOrder'])
                    : index + 1,
                }
              : null;
          })
          .filter((link): link is SocialLink => link !== null)
          .sort((a, b) => a.sortOrder - b.sortOrder);
        this.isLoadingSocialLinks = false;
        this.socialLinksUnavailable = false;
        this.cdr.detectChanges();
      },
      error: (error) => {
        console.error('Social media settings listener failed:', error);
        this.socialLinks = [];
        this.isLoadingSocialLinks = false;
        this.socialLinksUnavailable = true;
        this.cdr.detectChanges();
      },
    });
  }

  private normalizeSocialUrl(value: string): string | null {
    try {
      const url = new URL(value.trim());
      return url.protocol === 'https:' && url.hostname.includes('.') ? url.toString() : null;
    } catch {
      return null;
    }
  }

  private getSocialPlatformLabel(platform: string): string {
    const labels: Record<string, string> = {
      instagram: 'Instagram',
      facebook: 'Facebook',
      whatsapp: 'WhatsApp',
      youtube: 'YouTube',
      pinterest: 'Pinterest',
      x: 'X',
      linkedin: 'LinkedIn',
    };
    return labels[platform] || platform || 'Social profile';
  }

  openContactModal(event?: Event): void {
    event?.preventDefault();
    this.previouslyFocusedElement =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.isContactModalOpen = true;
    this.cdr.detectChanges();
    setTimeout(() => this.contactModalClose?.nativeElement.focus());
  }

  closeContactModal(): void {
    if (!this.isContactModalOpen) return;
    this.isContactModalOpen = false;
    this.cdr.detectChanges();
    this.previouslyFocusedElement?.focus();
    this.previouslyFocusedElement = null;
  }

  onContactModalBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.closeContactModal();
  }

  @HostListener('document:keydown.escape')
  onContactModalEscape(): void {
    this.closeContactModal();
  }

  get supportWhatsAppUrl(): string {
    const number = this.supportContact.whatsapp.replace(/\D/g, '');
    return number.length >= 8 && number.length <= 15 ? `https://wa.me/${number}` : '';
  }

  private calculateCustomerPrice(price: number): number {
    return getCustomerFacingPrice(price);
  }

  onCategoryImageError(category: StoreCategory): void {
    category.imageUrl = '';
    this.cdr.detectChanges();
  }

  getProductPrice(product: StoreProduct): string {
    const getDisplayPrice = (price: number, customerPrice: number | null): number => {
      return getCustomerFacingPrice(price, customerPrice);
    };

    if (!product.hasVariants) {
      if (product.price == null) {
        return 'Price on request';
      }

      const displayPrice = getDisplayPrice(product.price, product.customerPrice);

      return displayPrice > 0 ? formatCustomerPrice(displayPrice) : 'Price on request';
    }

    const prices = product.variants
      .map((variant) => getDisplayPrice(variant.price, variant.customerPrice))
      .filter((price) => price > 0);

    if (prices.length === 0) {
      return 'Price on request';
    }

    const min = Math.min(...prices);
    const max = Math.max(...prices);

    return min === max
      ? formatCustomerPrice(min)
      : `${formatCustomerPrice(min)} – ${formatCustomerPrice(max)}`;
  }

  getBrandProducts(keyword: string): StoreProduct[] {
    const term = keyword.toLowerCase();
    return this.products
      .filter((product) => `${product.brand} ${product.category}`.toLowerCase().includes(term))
      .slice(0, 8);
  }

  getFixedCategoryProducts(category: StoreCategory): StoreProduct[] {
    const categoryName = this.normalizeCategoryName(category.name);
    return this.products.filter(
      (product) => this.normalizeCategoryName(product.category) === categoryName,
    );
  }

  private readonly cartKey = 'emporium_cart';

  private isCartLoggedIn(): boolean {
    return !!auth.currentUser;
  }

  private redirectCartProductToLogin(product: StoreProduct): void {
    void this.router.navigate(['/login'], {
      queryParams: {
        returnUrl: `/product/${product.id}`,
      },
    });
  }

  private getCartItems(): any[] {
    try {
      const stored = localStorage.getItem(this.cartKey);
      const parsed = stored ? JSON.parse(stored) : [];

      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private saveCartItems(cart: any[]): void {
    localStorage.setItem(this.cartKey, JSON.stringify(cart));
    window.dispatchEvent(new Event('emporium-cart-updated'));
    this.cdr.detectChanges();
  }

  getCartQuantity(product: StoreProduct): number {
    const item = this.getCartItems().find(
      (item) => item.productId === product.id && !item.variantId,
    );

    return item?.quantity || 0;
  }

  getAvailableStock(product: StoreProduct): number {
    if (product.stock == null) {
      return Number.MAX_SAFE_INTEGER;
    }

    const stock = Number(product.stock);

    return Number.isFinite(stock) ? Math.max(0, Math.floor(stock)) : Number.MAX_SAFE_INTEGER;
  }

  isOutOfStock(product: StoreProduct): boolean {
    return this.getAvailableStock(product) <= 0;
  }

  hasProductVariants(product: StoreProduct): boolean {
    return product.hasVariants || (Array.isArray(product.variants) && product.variants.length > 0);
  }

  addToCart(product: StoreProduct): void {
    if (!this.isCartLoggedIn()) {
      this.redirectCartProductToLogin(product);
      return;
    }

    if (this.hasProductVariants(product)) {
      void this.router.navigate(['/product', product.id]);
      return;
    }

    const price = getCustomerFacingPrice(product.price ?? 0, product.customerPrice);

    if (price <= 0) {
      window.alert('Price is currently unavailable for this product.');
      return;
    }

    const cart = this.getCartItems();

    const existing = cart.find((item) => item.productId === product.id && !item.variantId);

    const currentQuantity = existing?.quantity || 0;

    if (currentQuantity >= this.getAvailableStock(product)) {
      window.alert('Requested quantity exceeds available stock.');
      return;
    }

    if (existing) {
      existing.quantity += 1;
      existing.price = price;
    } else {
      cart.push({
        productId: product.id,
        name: product.name,
        brand: product.brand,
        category: product.category,
        image: product.images?.[0]?.url || 'assets/images/product-placeholder.png',
        price,
        quantity: 1,
      });
    }

    this.saveCartItems(cart);
  }

  increaseQuantity(product: StoreProduct): void {
    this.addToCart(product);
  }

  decreaseQuantity(product: StoreProduct): void {
    if (!this.isCartLoggedIn()) {
      this.redirectCartProductToLogin(product);
      return;
    }

    const cart = this.getCartItems();

    const index = cart.findIndex((item) => item.productId === product.id && !item.variantId);

    if (index === -1) return;

    cart[index].quantity -= 1;

    if (cart[index].quantity <= 0) {
      cart.splice(index, 1);
    }

    this.saveCartItems(cart);
  }

  buyNow(product: StoreProduct): void {
    if (!this.isCartLoggedIn()) {
      this.redirectCartProductToLogin(product);
      return;
    }

    if (this.hasProductVariants(product)) {
      void this.router.navigate(['/product', product.id]);
      return;
    }

    const price = getCustomerFacingPrice(product.price ?? 0, product.customerPrice);

    if (price <= 0) {
      window.alert('Price is currently unavailable for this product.');
      return;
    }

    if (this.getAvailableStock(product) <= 0) {
      window.alert('This product is currently out of stock.');
      return;
    }

    const item = {
      productId: product.id,
      name: product.name,
      brand: product.brand,
      category: product.category,
      image: product.images?.[0]?.url || 'assets/images/product-placeholder.png',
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

  private normalizeCategoryName(value: string): string {
    return String(value || '')
      .normalize('NFKC')
      .trim()
      .toLocaleLowerCase()
      .replace(/\s+/g, ' ');
  }

  openProductListing(): void {
    void this.router.navigate(['/products']);
  }

  async submitContactForm(): Promise<void> {
    this.contactSuccess = '';
    this.contactError = '';

    const name = this.contactForm.name.trim();
    const email = this.contactForm.email.trim();
    const message = this.contactForm.message.trim();

    if (!name || !email || !message) {
      this.contactError = 'Please fill in your name, email and message.';
      return;
    }

    this.isSubmittingContact = true;
    try {
      await addDoc(collection(db, 'contactEnquiries'), {
        name,
        email,
        phone: this.contactForm.phone.trim(),
        message,
        status: 'new',
        source: 'website',
        createdAt: serverTimestamp(),
      });

      this.contactForm = { name: '', email: '', phone: '', message: '' };
      this.contactSuccess = 'Your message has been submitted. We will contact you soon.';
    } catch (error) {
      console.error('Contact form submission error:', error);
      this.contactError = 'Your message could not be submitted. Please try again.';
    } finally {
      this.isSubmittingContact = false;
    }
  }

  // Load customer name from Firestore
  private async loadCustomerProfile(user: User): Promise<void> {
    try {
      const customerRef = doc(db, 'customers', user.uid);
      const customerSnapshot = await getDoc(customerRef);

      if (customerSnapshot.exists()) {
        const customerData = customerSnapshot.data();

        this.customerName = customerData['fullName'] || user.displayName || 'My Account';
      } else {
        this.customerName = user.displayName || 'My Account';
      }
    } catch (error) {
      console.error('Customer profile loading error:', error);

      this.customerName = user.displayName || 'My Account';
    }
  }

  // Toggle account dropdown
  toggleAccountMenu(): void {
    this.isAccountMenuOpen = !this.isAccountMenuOpen;
  }

  // Close dropdown
  closeAccountMenu(): void {
    this.isAccountMenuOpen = false;
  }

  // Logout
  async logout(): Promise<void> {
    try {
      await signOut(auth);

      this.isAccountMenuOpen = false;
      this.currentUser = null;
      this.isLoggedIn = false;
      this.customerName = '';

      await this.router.navigate(['/dashboard']);
    } catch (error) {
      console.error('Logout error:', error);
    }
  }

  ngOnDestroy(): void {
    this.unsubscribeAuth?.();
    this.unsubscribeCategories?.unsubscribe();
    this.unsubscribeHomepageBanner?.();
    this.unsubscribeAnnouncement?.();
    this.socialLinksSubscription?.unsubscribe();
    this.clearAnnouncementTimer();
  }

  openCategories(): void {
    void this.router.navigate(['/category']);
  }

  openShippingPolicy(): void {
    this.showShippingPolicy = true;
  }

  closeShippingPolicy(): void {
    this.showShippingPolicy = false;
  }

  openReturnPolicy(): void {
    this.showReturnPolicy = true;
  }

  closeReturnPolicy(): void {
    this.showReturnPolicy = false;
  }

  openTerms(): void {
    this.showTerms = true;
    console.log('SHOW TERMS:', this.showTerms);
  }

  closeTerms(): void {
    this.showTerms = false;
  }

  navigateToProduct(product: any): void {
    this.router.navigate(['/product', product.id]);
  }

  onTermsBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.closeTerms();
    }
  }

  openPrivacyPolicy(): void {
    this.showPrivacyPolicy = true;
  }

  closePrivacyPolicy(): void {
    this.showPrivacyPolicy = false;
  }

  openCODInformation(): void {
    this.showCODInformation = true;
  }

  closeCODInformation(): void {
    this.showCODInformation = false;
  }
}
