import { Component, OnDestroy, OnInit, NgZone } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import { User, onAuthStateChanged, signOut } from 'firebase/auth';

import { addDoc, collection, doc, getDoc, getDocs, query, serverTimestamp, where } from 'firebase/firestore';

import { auth, db } from '../../core/services/firebase';

interface StoreProduct {
  id: string;
  name: string;
  brand: string;
  category: string;
  price: number | null;
  images: { url: string }[];
  isBestseller: boolean;
  isNewArrival: boolean;
  hasVariants: boolean;
  variants: { price: number }[];
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.scss',
})
export class Dashboard implements OnInit, OnDestroy {
  isLoggedIn = false;
  isAccountMenuOpen = false;
  isLoadingUser = true;

  currentUser: User | null = null;
  customerName = '';

  products: StoreProduct[] = [];
  bestsellers: StoreProduct[] = [];
  newArrivals: StoreProduct[] = [];

isSidebarOpen = false;
activeSection = 'home';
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

  toggleSidebar(): void {
  this.isSidebarOpen = !this.isSidebarOpen;
}

closeSidebar(): void {
  this.isSidebarOpen = false;
}

setActiveSection(section: string): void {
  this.activeSection = section;
}

  private unsubscribeAuth?: () => void;

  constructor(
    private router: Router,
    private zone: NgZone,
  ) {}

  ngOnInit(): void {
    void this.loadProducts();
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


  // Load only active products published from the Admin catalogue.
  private async loadProducts(): Promise<void> {
  this.isLoadingProducts = true;
  this.productLoadError = '';

  try {
    const productsQuery = query(
      collection(db, 'products'),
      where('status', '==', 'active')
    );

    const snapshot = await getDocs(productsQuery);

    const loadedProducts: StoreProduct[] = snapshot.docs.map((item) => {
      const data = item.data();

      const storedImages = Array.isArray(data['images'])
        ? data['images']
        : [];

      const storedVariants = Array.isArray(data['variants'])
        ? data['variants']
        : [];

      const images = storedImages
        .map((image: any) => {
          if (typeof image === 'string') {
            return { url: image };
          }

          if (image && typeof image.url === 'string') {
            return { url: image.url };
          }

          return null;
        })
        .filter((image: { url: string } | null): image is { url: string } =>
          !!image && image.url.trim().length > 0
        );

      const variants = storedVariants
        .map((variant: any) => ({
          price: Number(variant?.price)
        }))
        .filter((variant: { price: number }) =>
          Number.isFinite(variant.price) && variant.price >= 0
        );

      const rawPrice = Number(data['price']);

      return {
        id: item.id,
        name: String(data['name'] || 'Unnamed Product'),
        brand: String(data['brand'] || ''),
        category: String(data['category'] || ''),
        price: data['price'] == null || !Number.isFinite(rawPrice)
          ? null
          : rawPrice,
        images,
        isBestseller: data['isBestseller'] === true,
        isNewArrival: data['isNewArrival'] === true,
        hasVariants: data['hasVariants'] === true,
        variants
      };
    });

    this.products = loadedProducts;
    this.bestsellers = loadedProducts.filter(product => product.isBestseller);
    this.newArrivals = loadedProducts.filter(product => product.isNewArrival);

  } catch (error) {
    console.error('Customer catalogue loading error:', error);

    this.products = [];
    this.bestsellers = [];
    this.newArrivals = [];

    this.productLoadError =
      'Products are temporarily unavailable. Please try again later.';
  } finally {
    this.isLoadingProducts = false;
  }
}

 getProductPrice(product: StoreProduct): string {
  if (!product.hasVariants) {
    if (product.price == null) return 'Price on request';

    return `₹${product.price.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  }

  const prices = product.variants
    .map(variant => variant.price)
    .filter(price => Number.isFinite(price) && price >= 0);

  if (prices.length === 0) return 'Price on request';

  const min = Math.min(...prices);
  const max = Math.max(...prices);

  const formatPrice = (price: number) =>
    `₹${price.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;

  return min === max
    ? formatPrice(min)
    : `${formatPrice(min)} – ${formatPrice(max)}`;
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
  }
}
