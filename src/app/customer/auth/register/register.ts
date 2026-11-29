import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, NgForm } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import { createUserWithEmailAndPassword, updateProfile } from 'firebase/auth';

import { doc, setDoc, serverTimestamp } from 'firebase/firestore';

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
  constructor(private router: Router) {}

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

  // STEP 2: Create Firebase account and save customer
  async onRegister(): Promise<void> {
    if (this.isLoading) return;

    this.errorMessage = '';
    this.successMessage = '';

    // Validate personal details
    if (
      !this.name.trim() ||
      !this.email.trim() ||
      !this.phoneNumber.trim() ||
      !this.password ||
      !this.confirmPassword
    ) {
      this.errorMessage = 'Please complete all personal details.';
      this.currentStep = 1;
      return;
    }

    if (this.password !== this.confirmPassword) {
      this.errorMessage = 'Passwords do not match.';
      this.currentStep = 1;
      return;
    }

    // Validate address
    if (
      !this.house.trim() ||
      !this.area.trim() ||
      !this.city.trim() ||
      !this.state.trim() ||
      !/^[0-9]{6}$/.test(this.pincode.trim())
    ) {
      this.errorMessage = 'Please enter a valid delivery address.';
      return;
    }

    this.isLoading = true;

    let accountCreated = false;

    try {
      // 1. Create Firebase Authentication account

      const userCredential = await createUserWithEmailAndPassword(
        auth,
        this.email.trim().toLowerCase(),
        this.password,
      );

      const user = userCredential.user;
      accountCreated = true;

      // 2. Update Firebase user profile

      await updateProfile(user, {
        displayName: this.name.trim(),
      });

      // 3. Prepare customer information

      const customerData = {
        uid: user.uid,

        fullName: this.name.trim(),

        email: user.email,

        phoneNumber: this.phoneNumber.trim(),

        phoneVerified: false,

        address: {
          house: this.house.trim(),
          area: this.area.trim(),
          city: this.city.trim(),
          state: this.state.trim(),
          pincode: this.pincode.trim(),
          country: 'India',
        },

        accountStatus: 'active',

        createdAt: serverTimestamp(),

        updatedAt: serverTimestamp(),
      };

      // 4. Save customer data in Cloud Firestore
      // Document ID = Firebase Authentication UID

      await setDoc(doc(db, 'customers', user.uid), customerData);

      // Registration successful
      this.successMessage = 'Account created successfully!';

      console.log('Customer registered:', user.uid);

      // Redirect to dashboard
      await this.router.navigate(['/dashboard']);
      // 5. Registration successful

      this.successMessage = 'Your account has been created successfully!';

      console.log('Customer registered:', user.uid);
    } catch (error: unknown) {
      console.error('Registration error:', error);

      if (accountCreated) {
        this.errorMessage =
          'Your Firebase account was created, but saving your profile failed. Please contact support.';
      } else if (error instanceof FirebaseError) {
        switch (error.code) {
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
          case 'firestore/permission-denied':
            this.errorMessage =
              'Database permission denied. Please check Firestore security rules.';
            break;

          default:
            this.errorMessage = 'Registration failed. Please try again.';
        }
      } else {
        this.errorMessage = 'Something went wrong. Please try again.';
      }
    } finally {
      this.isLoading = false;
    }
  }
}
