import { ChangeDetectorRef, Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import {
  signInWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
} from 'firebase/auth';

import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';

import { FirebaseError } from 'firebase/app';

import { auth, db } from '../../../core/services/firebase';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './login.html',
  styleUrl: './login.scss',
})
export class LoginComponent {
  constructor(
    private router: Router,
    private cdr: ChangeDetectorRef,
  ) {}

  email = '';
  password = '';

  showPassword = false;
  isLoading = false;

  errorMessage = '';

  // EMAIL AND PASSWORD LOGIN
  async onLogin(): Promise<void> {
    if (this.isLoading) return;

    this.errorMessage = '';

    if (!this.email.trim() || !this.password) {
      this.errorMessage = 'Please enter your email and password.';
      return;
    }

    this.isLoading = true;

    try {
      const credential = await signInWithEmailAndPassword(
        auth,
        this.email.trim().toLowerCase(),
        this.password,
      );

      const user = credential.user;

      // Check customer profile in Firestore
      const customerRef = doc(db, 'customers', user.uid);
      const customerSnapshot = await getDoc(customerRef);

      if (!customerSnapshot.exists()) {
        await signOut(auth);

        this.errorMessage = 'Customer profile not found. Please contact support.';

        return;
      }

      console.log('Customer logged in:', user.uid);

      await this.router.navigate(['/dashboard']);
    } catch (error: unknown) {
      console.error('Login error:', error);

      if (error instanceof FirebaseError) {
        switch (error.code) {
          case 'auth/invalid-credential':
          case 'auth/wrong-password':
          case 'auth/user-not-found':
            this.errorMessage = 'Incorrect email or password.';
            break;

          case 'auth/invalid-email':
            this.errorMessage = 'Please enter a valid email address.';
            break;

          case 'auth/user-disabled':
            this.errorMessage = 'This account has been disabled.';
            break;

          case 'auth/too-many-requests':
            this.errorMessage = 'Too many attempts. Please try again later.';
            break;

          case 'auth/network-request-failed':
            this.errorMessage = 'Network error. Please try again.';
            break;

          default:
            this.errorMessage = 'Login failed. Please try again.';
        }
      } else {
        this.errorMessage = 'Something went wrong. Please try again.';
      }
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  // GOOGLE LOGIN
  async loginWithGoogle(): Promise<void> {
    if (this.isLoading) return;

    this.errorMessage = '';
    this.isLoading = true;

    try {
      const provider = new GoogleAuthProvider();

      provider.setCustomParameters({
        prompt: 'select_account',
      });

      const result = await signInWithPopup(auth, provider);

      const user = result.user;

      // Check whether customer profile already exists
      const customerRef = doc(db, 'customers', user.uid);
      const customerSnapshot = await getDoc(customerRef);

      if (!customerSnapshot.exists()) {
        // Create basic customer profile for Google users
        await setDoc(customerRef, {
          uid: user.uid,
          fullName: user.displayName || '',
          email: user.email || '',
          phoneNumber: '',
          phoneVerified: false,

          address: {
            house: '',
            area: '',
            city: '',
            state: '',
            pincode: '',
            country: 'India',
          },

          accountStatus: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      console.log('Google login successful:', user.uid);

      await this.router.navigate(['/dashboard']);
    } catch (error: unknown) {
      console.error('Google login error:', error);

      if (error instanceof FirebaseError) {
        switch (error.code) {
          case 'auth/popup-closed-by-user':
            this.errorMessage = 'Google sign-in was cancelled.';
            break;

          case 'auth/popup-blocked':
            this.errorMessage = 'Popup blocked. Please allow popups and try again.';
            break;

          case 'auth/account-exists-with-different-credential':
            this.errorMessage =
              'An account already exists with this email using another login method.';
            break;

          case 'auth/network-request-failed':
            this.errorMessage = 'Network error. Please try again.';
            break;

          case 'auth/unauthorized-domain':
            this.errorMessage =
              'Google sign-in isn’t available on this address. Please use email and password.';
            break;

          default:
            this.errorMessage = 'Google login failed. Please try again.';
        }
      } else {
        this.errorMessage = 'Something went wrong. Please try again.';
      }
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }
}
