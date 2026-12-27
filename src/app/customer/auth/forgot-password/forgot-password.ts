import { ChangeDetectorRef, Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { sendPasswordResetEmail } from 'firebase/auth';
import { FirebaseError } from 'firebase/app';

import { auth } from '../../../core/services/firebase';

@Component({
  selector: 'app-forgot-password',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './forgot-password.html',
  styleUrl: './forgot-password.scss',
})
export class ForgotPassword {
  email = '';
  isLoading = false;
  errorMessage = '';
  successMessage = '';

  constructor(private cdr: ChangeDetectorRef) {}

  async onReset(): Promise<void> {
    if (this.isLoading) return;

    this.errorMessage = '';
    this.successMessage = '';
    const email = this.email.trim().toLowerCase();

    if (!email) {
      this.errorMessage = 'Please enter your email address.';
      return;
    }

    this.isLoading = true;

    try {
      await sendPasswordResetEmail(auth, email);
      this.showSuccess();
    } catch (error: unknown) {
      console.error('Password reset error:', error);
      const code = error instanceof FirebaseError ? error.code : '';

      if (code === 'auth/user-not-found') {
        // Same message, so nobody can check which emails are registered
        this.showSuccess();
      } else if (code === 'auth/invalid-email') {
        this.errorMessage = 'Please enter a valid email address.';
      } else if (code === 'auth/too-many-requests') {
        this.errorMessage = 'Too many attempts. Please try again later.';
      } else if (code === 'auth/network-request-failed') {
        this.errorMessage = 'Network error. Please try again.';
      } else {
        this.errorMessage = 'Unable to send the reset link. Please try again.';
      }
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  private showSuccess(): void {
    this.successMessage =
      'If an account exists for this email, a reset link has been sent. Please check your inbox and spam folder.';
  }
}
