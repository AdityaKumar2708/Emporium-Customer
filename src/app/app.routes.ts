
import { Routes } from '@angular/router';

export const routes: Routes = [

  // Dashboard - Default Page
  {
    path: 'dashboard',
    loadComponent: () =>
      import('./customer/dashboard/dashboard')
        .then(m => m.Dashboard)
  },

  // Customer Login
  {
    path: 'login',
    loadComponent: () =>
      import('./customer/auth/login/login')
        .then(m => m.LoginComponent)
  },

  // Customer Registration
  {
    path: 'register',
    loadComponent: () =>
      import('./customer/auth/register/register')
        .then(m => m.Register)
  },

  // Forgot Password
  {
    path: 'forgot-password',
    loadComponent: () =>
      import('./customer/auth/forgot-password/forgot-password')
        .then(m => m.ForgotPassword)
  },


  // Customer Profile
  {
    path: 'profile',
    loadComponent: () =>
      import('./customer/profile/profile')
        .then(m => m.Profile)
  },

  // Customer Orders
  {
    path: 'orders',
    loadComponent: () =>
      import('./customer/orders/orders')
        .then(m => m.Orders)
  },

  // Customer Addresses
  {
    path: 'addresses',
    loadComponent: () =>
      import('./customer/addresses/addresses')
        .then(m => m.Addresses)
  },

  // Account Settings
  {
    path: 'settings',
    loadComponent: () =>
      import('./customer/settings/settings')
        .then(m => m.Settings)
  },


  // Default Route
  {
    path: '',
    redirectTo: 'dashboard',
    pathMatch: 'full'
  },

  // Unknown Routes
  {
    path: '**',
    redirectTo: 'dashboard'
  }

];
