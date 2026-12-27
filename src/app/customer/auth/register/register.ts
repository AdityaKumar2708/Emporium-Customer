import { ChangeDetectorRef, Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, NgForm } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import { createUserWithEmailAndPassword, updateProfile, User } from 'firebase/auth';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { FirebaseError } from 'firebase/app';

import { auth, db } from '../../../core/services/firebase';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './register.html',
  styleUrl: './register.scss',
})
export class Register {
  constructor(
    private router: Router,
    private cdr: ChangeDetectorRef,
  ) {}

  // Registration steps
  currentStep = 1;

  // Personal details
  name = '';
  email = '';
  phoneNumber = '';
  password = '';
  confirmPassword = '';

  // Address details
  house = '';
  area = '';
  city = '';
  state = '';
  pincode = '';

  // UI states
  isLoading = false;
  errorMessage = '';
  successMessage = '';

  // Kept so the customer can retry if the account is created but saving fails
  private createdUser: User | null = null;

  // STEP 1: Validate personal details
  goToAddress(form: NgForm): void {
    this.errorMessage = '';

    if (form.invalid) {
      form.control.markAllAsTouched();
      return;
    }

    if (this.password !== this.confirmPassword) {
      this.errorMessage = 'Passwords do not match.';
      return;
    }

    if (this.password.length < 6) {
      this.errorMessage = 'Password must contain at least 6 characters.';
      return;
    }

    if (!/^[6-9][0-9]{9}$/.test(this.phoneNumber)) {
      this.errorMessage = 'Please enter a valid 10-digit mobile number.';
      return;
    }

    this.currentStep = 2;
  }

  // Return to personal details
  goBack(): void {
    if (this.isLoading) return;

    this.errorMessage = '';
    this.currentStep = 1;
  }

  // STEP 2: Create account, then save profile and default address
  async onRegister(): Promise<void> {
    if (this.isLoading) return;

    this.errorMessage = '';
    this.successMessage = '';

    const fullName = this.name.trim();
    const email = this.email.trim().toLowerCase();
    const phoneNumber = this.phoneNumber.trim();
    const address = {
      house: this.house.trim(),
      area: this.area.trim(),
      city: this.city.trim(),
      state: this.state.trim(),
      pincode: this.pincode.trim(),
    };

    if (!fullName || !email || !phoneNumber || !this.password || !this.confirmPassword) {
      this.errorMessage = 'Please complete all personal details.';
      this.currentStep = 1;
      return;
    }

    if (this.password !== this.confirmPassword) {
      this.errorMessage = 'Passwords do not match.';
      this.currentStep = 1;
      return;
    }

    if (
      !address.house ||
      !address.area ||
      !address.city ||
      !address.state ||
      !/^[0-9]{6}$/.test(address.pincode)
    ) {
      this.errorMessage = 'Please enter a valid delivery address.';
      return;
    }

    this.isLoading = true;

    try {
      // 1. Create the account (skipped when retrying after a failed save)
      let user = this.createdUser;

      if (!user || user.email !== email) {
        user = (await createUserWithEmailAndPassword(auth, email, this.password)).user;
        this.createdUser = user;
      }

      // 2. Update the Firebase profile
      await updateProfile(user, { displayName: fullName });

      // 3. Save the profile and default address together
      const batch = writeBatch(db);

      batch.set(doc(db, 'customers', user.uid), {
        uid: user.uid,
        fullName,
        email: user.email,
        phoneNumber,
        phoneVerified: false,
        address: { ...address, country: 'India' },
        accountStatus: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'customers', user.uid, 'addresses', 'primary'), {
        fullName,
        email: user.email,
        phoneNumber,
        ...address,
        isDefault: true,
        createdAt: serverTimestamp(),
      });

      await batch.commit();

      this.successMessage = 'Your account has been created successfully!';
      await this.router.navigate(['/dashboard']);
    } catch (error: unknown) {
      console.error('Registration error:', error);
      this.handleError(error);
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  private handleError(error: unknown): void {
    const code = error instanceof FirebaseError ? error.code : '';

    switch (code) {
      case 'auth/email-already-in-use':
        this.errorMessage = 'This email is already registered.';
        this.currentStep = 1;
        break;

      case 'auth/invalid-email':
        this.errorMessage = 'Please enter a valid email address.';
        this.currentStep = 1;
        break;

      case 'auth/weak-password':
        this.errorMessage = 'Please choose a stronger password.';
        this.currentStep = 1;
        break;

      case 'auth/network-request-failed':
        this.errorMessage = 'Network error. Please try again.';
        break;

      case 'permission-denied':
        this.errorMessage = 'Database permission denied. Please contact support.';
        break;

      default:
        this.errorMessage = this.createdUser
          ? 'Your account was created, but your details were not saved. Please press Register again.'
          : 'Registration failed. Please try again.';
    }
  }
}
