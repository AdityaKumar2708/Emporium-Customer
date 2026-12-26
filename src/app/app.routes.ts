import { Routes } from '@angular/router';
import { Layout } from './layout/layout';

export const routes: Routes = [
  // Authentication pages - without sidebar
  {
    path: 'login',
    loadComponent: () => import('./customer/auth/login/login').then((m) => m.LoginComponent),
  },
  {
    path: 'register',
    loadComponent: () => import('./customer/auth/register/register').then((m) => m.Register),
  },
  {
    path: 'forgot-password',
    loadComponent: () =>
      import('./customer/auth/forgot-password/forgot-password').then((m) => m.ForgotPassword),
  },

  {
    path: 'cart',
    loadComponent: () => import('./features/cart/cart').then((m) => m.Cart),
  },
  // Checkout
  {
    path: 'checkout',
    loadComponent: () => import('./pages/checkout/checkout').then((m) => m.Checkout),
  },

  {
    path: 'orders',
    loadComponent: () => import('./customer/orders/orders').then((m) => m.Orders),
  },

  // Customer layout
  {
    path: '',
    component: Layout,
    children: [
      // Default page
      {
        path: '',
        redirectTo: 'dashboard',
        pathMatch: 'full',
      },

      // Dashboard
      {
        path: 'dashboard',
        loadComponent: () => import('./customer/dashboard/dashboard').then((m) => m.Dashboard),
      },

      // Bestseller
      {
        path: 'bestsellers',
        loadComponent: () =>
          import('./features/bestsellers/bestsellers').then((m) => m.Bestsellers),
      },

      // New Arrivals
      {
        path: 'new-arrivals',
        loadComponent: () =>
          import('./features/new-arrivals/new-arrivals').then((m) => m.NewArrivals),
      },

      {
        path: 'category',
        loadComponent: () => import('./features/category/category').then((m) => m.Category),
      },

      {
        path: 'noor-gallery',
        loadComponent: () =>
          import('./features/noor-gallery/noor-gallery').then((m) => m.NoorGallery),
      },
      // Product Details
      {
        path: 'product/:id',
        loadComponent: () =>
          import('./pages/product-detail/product-detail').then((m) => m.ProductDetail),
      },

      // All Collections - Single Component
      {
        path: 'collections',
        loadComponent: () =>
          import('./features/collections/collection/collection').then((m) => m.Collection),
      },

      // About Us
      {
        path: 'about',
        loadComponent: () => import('./features/about/about').then((m) => m.About),
      },

      // Blogs
      {
        path: 'blogs',
        loadComponent: () => import('./features/blogs/blogs').then((m) => m.Blogs),
      },

      // Customer Account
      {
        path: 'profile',
        loadComponent: () => import('./customer/profile/profile').then((m) => m.Profile),
      },

      {
        path: 'addresses',
        loadComponent: () => import('./customer/addresses/addresses').then((m) => m.Addresses),
      },
      {
        path: 'settings',
        loadComponent: () => import('./customer/settings/settings').then((m) => m.Settings),
      },
    ],
  },

  // Unknown routes
  {
    path: '**',
    redirectTo: 'dashboard',
  },
];
