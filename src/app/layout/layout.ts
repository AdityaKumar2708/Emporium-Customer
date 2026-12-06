import { Component, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';

import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet
} from '@angular/router';

import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from '../core/services/firebase';

@Component({
  selector: 'app-layout',
  standalone: true,
  imports: [
    CommonModule,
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

  isSidebarCollapsed = false;
  isSidebarOpen = false;
  isCollectionsOpen = true;

  collections = [
    { name: 'Pipe Cleaner', slug: 'pipe-cleaner' },
    { name: 'Ribbon', slug: 'ribbon' },
    { name: 'Wrapping Sheets', slug: 'wrapping-sheets' },
    { name: 'Flower Card', slug: 'flower-card' },
    { name: 'Flower Bags', slug: 'flower-bags' },
    { name: 'Packaging Material', slug: 'packaging-material' },
    { name: 'DIY Kit', slug: 'diy-kit' },
    { name: 'Bouquet and Hampers', slug: 'bouquet-and-hampers' },
    { name: 'Home Decor', slug: 'home-decor' },
    { name: 'Decorative Accessories', slug: 'decorative-accessories' },
    { name: 'Crochet Material', slug: 'crochet-material' },
    { name: 'Other', slug: 'other' }
  ];

  constructor(private router: Router) {
  this.unsubscribeAuth = onAuthStateChanged(auth, (user) => {
    this.isLoggedIn = !!user;

    if (!user) {
      this.isAccountMenuOpen = false;
    }
  });

  this.refreshCartCount();

  window.addEventListener(
    'emporium-cart-updated',
    this.cartUpdatedHandler
  );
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

  // Mobile sidebar
  toggleMobileSidebar(): void {
    this.isSidebarOpen = !this.isSidebarOpen;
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

  window.removeEventListener(
    'emporium-cart-updated',
    this.cartUpdatedHandler
  );
}
}
