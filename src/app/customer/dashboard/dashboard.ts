import {
  Component,
  OnDestroy,
  OnInit,
  NgZone,
  ChangeDetectorRef
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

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
  where
} from 'firebase/firestore';

import { auth, db } from '../../core/services/firebase';

import { DEMO_PRODUCTS } from './demo-products';

export interface StoreProduct {
  id: string;
  name: string;
  brand: string;
  category: string;
  price: number | null;
  customerPrice: number | null;
  images: { url: string }[];
  isBestseller: boolean;
  isNewArrival: boolean;
  isTrending: boolean;
  hasVariants: boolean;
  variants: {
    price: number;
    customerPrice: number | null;
  }[];
}

interface SocialLink {
  platform: string;
  url: string;
}

interface DashboardCategory {
  name: string;
  slug: string;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.scss',
})
export class Dashboard implements OnInit, OnDestroy {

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

  dashboardCategories: DashboardCategory[] = [];

private unsubscribeCategories?: () => void;
  

  collections = [
  { name: 'Pipe Cleaner', slug: 'pipe-cleaner', keyword: 'pipe' },
  { name: 'Ribbon', slug: 'ribbon', keyword: 'ribbon' },
  { name: 'Wrapping Sheets', slug: 'wrapping-sheets', keyword: 'wrapping' },
  { name: 'Flower Card', slug: 'flower-card', keyword: 'card' },
  { name: 'Flower Bags', slug: 'flower-bags', keyword: 'bag' },
  { name: 'Packaging Material', slug: 'packaging-material', keyword: 'packaging' },
  { name: 'DIY Kit', slug: 'diy-kit', keyword: 'diy' },
  { name: 'Bouquet and Hampers', slug: 'bouquet-and-hampers', keyword: 'bouquet' },
  { name: 'Home Decor', slug: 'home-decor', keyword: 'home decor' },
  { name: 'Decorative Accessories', slug: 'decorative-accessories', keyword: 'accessor' },
  { name: 'Crochet Material', slug: 'crochet-material', keyword: 'crochet' },
  { name: 'Other', slug: 'other', keyword: 'other' }
];

  socialLinks: SocialLink[] = [];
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
  isLoadingProducts = true;
  productLoadError = '';

  contactForm = {
    name: '',
    email: '',
    phone: '',
    message: ''
  };
  isSubmittingContact = false;
  contactSuccess = '';
  contactError = '';


  private unsubscribeAuth?: () => void;

  constructor(
  private router: Router,
  private zone: NgZone,
  private cdr: ChangeDetectorRef
) {}

  ngOnInit(): void {
  this.loadDashboardCategories();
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

// TEMPORARY DEMO METHOD - DELETE AFTER CLIENT DEMO
private loadProducts(): void {
  this.isLoadingProducts = true;
  this.productLoadError = '';

  this.products = DEMO_PRODUCTS;

  this.bestsellers = DEMO_PRODUCTS.filter(
    product => product.isBestseller
  );

  this.newArrivals = DEMO_PRODUCTS.filter(
    product => product.isNewArrival
  );

  this.trendingProducts = DEMO_PRODUCTS.filter(
    product => product.isTrending
  );

  this.isLoadingProducts = false;
  this.cdr.detectChanges();
}

// ANNOUNCEMENT BAR FROM FIRESTORE
private loadAnnouncement(): void {
  const announcementRef = doc(
    db,
    'siteSettings',
    'announcementBar'
  );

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

        this.announcementMessage =
          String(data['message'] || '').trim();

        this.announcementBackground =
          String(data['backgroundColor'] || '#B82025');

        this.announcementTextColor =
          String(data['textColor'] || '#FFFFFF');

        this.announcementStartAt =
          this.convertAnnouncementDate(data['startAt']);

        this.announcementEndAt =
          this.convertAnnouncementDate(data['endAt']);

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
    }
  );
}

// Convert Firestore Timestamp / Date / string to Date
private convertAnnouncementDate(value: any): Date | null {
  if (!value) return null;

  if (typeof value.toDate === 'function') {
    return value.toDate();
  }

  const date = value instanceof Date
    ? value
    : new Date(value);

  return Number.isNaN(date.getTime()) ? null : date;
}

// Check announcement schedule
private updateAnnouncementVisibility(enabled: boolean): void {
  this.clearAnnouncementTimer();

  const now = new Date();

  const beforeStart =
    this.announcementStartAt !== null &&
    now < this.announcementStartAt;

  const afterEnd =
    this.announcementEndAt !== null &&
    now > this.announcementEndAt;

  this.announcementVisible =
    enabled &&
    !!this.announcementMessage &&
    !beforeStart &&
    !afterEnd;

  // Automatically update when scheduled start/end time arrives
  const nextTimes = [
    this.announcementStartAt,
    this.announcementEndAt
  ].filter(
    (date): date is Date =>
      date !== null && date.getTime() > now.getTime()
  );

  if (enabled && nextTimes.length > 0) {
    const nextTime = Math.min(
      ...nextTimes.map(date => date.getTime())
    );

    this.announcementTimer = setTimeout(() => {
      this.zone.run(() => {
        this.updateAnnouncementVisibility(enabled);
      });
    }, Math.min(nextTime - now.getTime() + 100, 2147483647));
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
            typeof data['desktopBannerUrl'] === 'string'
              ? data['desktopBannerUrl'].trim()
              : '';

          this.mobileBannerUrl =
            typeof data['mobileBannerUrl'] === 'string'
              ? data['mobileBannerUrl'].trim()
              : '';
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
    }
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

private loadDashboardCategories(): void {

  this.unsubscribeCategories = onSnapshot(
    collection(db, 'categories'),

    (snapshot) => {

      const fixedSlugs = [
        'flower-bags-boxes',
        'ribbons',
        'bouquet-wrapping-sheets',
        'decorative-accessories'
      ];

      this.dashboardCategories = snapshot.docs
        .map(item => {
          const data = item.data();

          return {
            name: String(data['name'] || ''),
            slug: String(data['slug'] || '')
          };
        })
        .filter(category =>
          fixedSlugs.includes(category.slug)
        );

      this.cdr.detectChanges();
    },

    error => {
      console.error('Dashboard category loading error:', error);
    }
  );
}

getDashboardCategoryName(slug: string): string {

  const category = this.dashboardCategories.find(
    item => item.slug === slug
  );

  return category?.name || '';
}

private async loadSocialLinks(): Promise<void> {
  try {
    const socialRef = doc(db, 'appSettings', 'store');
    const snapshot = await getDoc(socialRef);

    console.log('SOCIAL SETTINGS EXISTS:', snapshot.exists());

    if (!snapshot.exists()) {
      this.socialLinks = [];
      return;
    }

    const data = snapshot.data();

    console.log('SOCIAL LINKS DATA:', data['socialLinks']);

    this.socialLinks = Array.isArray(data['socialLinks'])
      ? data['socialLinks'].filter(
          (item: any) => item?.platform && item?.url
        )
      : [];

  } catch (error) {
    
    console.error('SOCIAL LINKS ERROR:', error);
    this.socialLinks = [];
    this.trendingProducts = [];
  }
}

 
private calculateCustomerPrice(price: number): number {
  if (!Number.isFinite(price) || price <= 0) {
    return 0;
  }

  return Math.round(
    (price * 1.03 + Number.EPSILON) * 100
  ) / 100;
}

getProductPrice(product: StoreProduct): string {
  const getDisplayPrice = (
    price: number,
    customerPrice: number | null
  ): number => {
    if (
      customerPrice !== null &&
      Number.isFinite(customerPrice) &&
      customerPrice > 0
    ) {
      return customerPrice;
    }

    return this.calculateCustomerPrice(price);
  };

  const formatPrice = (price: number): string =>
    `₹${price.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;

  if (!product.hasVariants) {
    if (product.price == null) {
      return 'Price on request';
    }

    const displayPrice = getDisplayPrice(
      product.price,
      product.customerPrice
    );

    return displayPrice > 0
      ? formatPrice(displayPrice)
      : 'Price on request';
  }

  const prices = product.variants
    .map(variant =>
      getDisplayPrice(
        variant.price,
        variant.customerPrice
      )
    )
    .filter(price => price > 0);

  if (prices.length === 0) {
    return 'Price on request';
  }

  const min = Math.min(...prices);
  const max = Math.max(...prices);

  return min === max
    ? formatPrice(min)
    : `${formatPrice(min)} – ${formatPrice(max)}`;
}


  getCategoryProducts(keyword: string): StoreProduct[] {
    const term = keyword.toLowerCase();
    return this.products.filter(product =>
      `${product.category} ${product.name} ${product.brand}`.toLowerCase().includes(term)
    ).slice(0, 8);
  }

  getBrandProducts(keyword: string): StoreProduct[] {
    const term = keyword.toLowerCase();
    return this.products.filter(product =>
      `${product.brand} ${product.category}`.toLowerCase().includes(term)
    ).slice(0, 8);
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
        createdAt: serverTimestamp()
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
  this.unsubscribeCategories?.();
  this.unsubscribeHomepageBanner?.();
  this.unsubscribeAnnouncement?.();
  this.clearAnnouncementTimer();
}
}
