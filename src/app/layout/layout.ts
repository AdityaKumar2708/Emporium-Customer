
import { Component, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet
} from '@angular/router';

import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth, db } from '../core/services/firebase';
import {
  collection,
  onSnapshot,
  getDocs,
  query,
  where
} from 'firebase/firestore';

interface StoreCategory {
  id: string;
  name: string;
  slug: string;
  sortOrder: number;
  isActive: boolean;
}

interface SearchProduct {
  id: string;
  name: string;
  category: string;
  brand?: string;
  price: number;
  customerPrice?: number | null;
  imageUrl: string;
}

@Component({
  selector: 'app-layout',
  standalone: true,
  imports: [
  CommonModule,
  FormsModule,
  RouterLink,
  RouterLinkActive,
  RouterOutlet
],
  templateUrl: './layout.html',
  styleUrl: './layout.scss'
})
export class Layout implements OnDestroy {

  cartCount = 0;

  isLoggedIn = false;
  isAccountMenuOpen = false;

  private unsubscribeAuth: (() => void) | null = null;
  private unsubscribeCategories: (() => void) | null = null;

  isSidebarCollapsed = false;
  isSidebarOpen = false;
  isCollectionsOpen = true;

  collections: StoreCategory[] = [];

  // Search
isSearchOpen = false;
searchQuery = '';
searchProducts: SearchProduct[] = [];
filteredSearchProducts: SearchProduct[] = [];
isSearchLoading = false;
private hasLoadedSearchProducts = false;

  constructor(private router: Router) {

    this.unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      this.isLoggedIn = !!user;

      if (!user) {
        this.isAccountMenuOpen = false;
      }
    });

    this.loadCollections();

    this.refreshCartCount();

    window.addEventListener(
      'emporium-cart-updated',
      this.cartUpdatedHandler
    );
  }

  // Load categories directly from Firestore.
  // Automatically updates when Admin adds, edits or deactivates a category.
  private loadCollections(): void {

    this.unsubscribeCategories = onSnapshot(
      collection(db, 'categories'),

      (snapshot) => {

        const loadedCategories: StoreCategory[] = snapshot.docs
          .map((categoryDoc) => {

            const data = categoryDoc.data();

            const name = String(data['name'] || '').trim();

            const slug = String(
              data['slug'] || this.createSlug(name)
            ).trim();

            const isActive =
              data['status'] !== undefined
                ? data['status'] === 'active'
                : data['isActive'] !== false;

            return {
              id: categoryDoc.id,
              name,
              slug,
              sortOrder: Number(data['sortOrder'] ?? 9999),
              isActive
            };

          })
          .filter((category: any) =>
            category.name &&
            category.slug &&
            category.isActive
          )
          .sort((a, b) =>
            a.sortOrder - b.sortOrder ||
            a.name.localeCompare(b.name)
          );

        this.collections = loadedCategories;

      },

      (error) => {
        console.error('Category loading error:', error);
      }
    );
  }

  private createSlug(name: string): string {
    return name
      .toLowerCase()
      .trim()
      .replace(/&/g, 'and')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  // Sidebar collapse / expand
  toggleSidebar(): void {
    this.isSidebarCollapsed = !this.isSidebarCollapsed;
  }

  refreshCartCount(): void {
    try {
      const cart = JSON.parse(
        localStorage.getItem('emporium_cart') || '[]'
      );

      this.cartCount = Array.isArray(cart)
        ? cart.reduce(
            (total: number, item: any) =>
              total + Math.max(0, Number(item.quantity) || 0),
            0
          )
        : 0;

    } catch {
      this.cartCount = 0;
    }
  }


  // Open / close search
async toggleSearch(event: MouseEvent): Promise<void> {
  event.stopPropagation();

  this.isSearchOpen = !this.isSearchOpen;

  if (this.isSearchOpen && !this.hasLoadedSearchProducts) {
    await this.loadSearchProducts();
  }
}

// Load all active products from Firestore
private async loadSearchProducts(): Promise<void> {
  this.isSearchLoading = true;

  try {
    const productsQuery = query(
      collection(db, 'products'),
      where('status', '==', 'active')
    );

    const snapshot = await getDocs(productsQuery);

    this.searchProducts = snapshot.docs.map((productDoc) => {
      const data = productDoc.data();

      const images = Array.isArray(data['images'])
        ? data['images']
        : [];

      const firstImage = images[0];

      const imageUrl =
        typeof firstImage === 'string'
          ? firstImage
          : firstImage?.url || '';

      return {
        id: productDoc.id,
        name: String(data['name'] || 'Untitled Product'),
        category: String(data['category'] || ''),
        brand: String(data['brand'] || ''),
        price: Number(data['price'] ?? 0),
        customerPrice:
          data['customerPrice'] != null
            ? Number(data['customerPrice'])
            : null,
        imageUrl
      };
    });

    this.hasLoadedSearchProducts = true;

    this.filterSearchProducts();

  } catch (error) {
    console.error('Search products loading failed:', error);
    this.searchProducts = [];
    this.filteredSearchProducts = [];

  } finally {
    this.isSearchLoading = false;
  }
}

// Filter products
filterSearchProducts(): void {
  const term = this.searchQuery.trim().toLowerCase();

  if (!term) {
    this.filteredSearchProducts = [];
    return;
  }

  this.filteredSearchProducts = this.searchProducts
    .filter(product => {
      return (
        product.name.toLowerCase().includes(term) ||
        product.category.toLowerCase().includes(term) ||
        (product.brand || '').toLowerCase().includes(term)
      );
    })
    .slice(0, 10);
}

// Display price
getSearchProductPrice(product: SearchProduct): string {
  const price = product.customerPrice ?? product.price;

  return price > 0
    ? new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 0
      }).format(price)
    : 'Price unavailable';
}

// Open product detail
openSearchProduct(product: SearchProduct): void {
  this.isSearchOpen = false;
  this.searchQuery = '';
  this.filteredSearchProducts = [];

  void this.router.navigate(['/product', product.id]);
}

// Close search
closeSearch(): void {
  this.isSearchOpen = false;
  this.searchQuery = '';
  this.filteredSearchProducts = [];
}

  // Mobile sidebar
  toggleMobileSidebar(): void {
    if (window.innerWidth <= 768) {
      this.isSidebarOpen = !this.isSidebarOpen;
    } else {
      this.toggleSidebar();
    }
  }

  closeSidebar(): void {
    this.isSidebarOpen = false;
  }

  toggleAccountMenu(event: MouseEvent): void {
    event.stopPropagation();
    this.isAccountMenuOpen = !this.isAccountMenuOpen;
  }

  closeAccountMenu(): void {
    this.isAccountMenuOpen = false;
  }

  // Collections dropdown
  toggleCollections(): void {
    this.isCollectionsOpen = !this.isCollectionsOpen;
  }

  // Home
  goToHome(): void {
    this.router.navigate(['/dashboard']);
    this.closeSidebar();
  }

  // Bestseller
  goToBestsellers(): void {
    this.router.navigate(['/bestsellers']);
    this.closeSidebar();
  }

  // Collection category
  openCollection(slug: string): void {
    this.router.navigate(['/', slug]);
    this.closeSidebar();
  }

  // About Us
  goToAbout(): void {
    this.router.navigate(['/about']);
    this.closeSidebar();
  }

  // Blogs
  goToBlogs(): void {
    this.router.navigate(['/blogs']);
    this.closeSidebar();
  }

  private cartUpdatedHandler = () => {
    this.refreshCartCount();
  };

  // Logout
  async logout(): Promise<void> {
    try {
      await signOut(auth);
      this.closeSidebar();
      await this.router.navigate(['/login']);
    } catch (error) {
      console.error('Logout failed:', error);
    }
  }

  ngOnDestroy(): void {
    this.unsubscribeAuth?.();
    this.unsubscribeCategories?.();

    window.removeEventListener(
      'emporium-cart-updated',
      this.cartUpdatedHandler
    );
  }
}
