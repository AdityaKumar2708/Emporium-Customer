
import { Component, OnDestroy, OnInit, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import { User, onAuthStateChanged, sendPasswordResetEmail, signOut } from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  serverTimestamp
} from 'firebase/firestore';

import { auth, db } from '../../core/services/firebase';

@Component({
  selector: 'app-settings',
  standalone: true,
imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './settings.html',
  styleUrl: './settings.scss'
})
export class Settings implements OnInit, OnDestroy {

  currentUser: User | null = null;

  isLoading = true;
  isSaving = false;
  isSendingReset = false;

  successMessage = '';
  errorMessage = '';

  preferences = {
    orderUpdates: true,
    promotionalEmails: false,
    language: 'English'
  };

  private unsubscribeAuth?: () => void;

  constructor(
    private cdr: ChangeDetectorRef,
    private router: Router
  ) {}

  ngOnInit(): void {
    this.unsubscribeAuth = onAuthStateChanged(auth, async user => {
      this.currentUser = user;
      this.cdr.detectChanges();

      if (!user) {
        this.isLoading = false;
        this.cdr.detectChanges();
        await this.router.navigate(['/login']);
        return;
      }

      await this.loadSettings(user);
    });
  }

  private async loadSettings(user: User): Promise<void> {
    this.isLoading = true;
    this.errorMessage = '';

    try {
      const settingsRef = doc(
        db,
        'customers',
        user.uid,
        'settings',
        'preferences'
      );

      const snapshot = await getDoc(settingsRef);

      if (snapshot.exists()) {
        const data = snapshot.data();

        this.preferences = {
          orderUpdates: data['orderUpdates'] ?? true,
          promotionalEmails: data['promotionalEmails'] ?? false,
          language: data['language'] || 'English'
        };
      }

    } catch (error) {
      console.error('Settings loading error:', error);
      this.errorMessage = 'Unable to load your settings.';
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  async savePreferences(): Promise<void> {
    const user = this.currentUser;
    if (!user) return;

    this.isSaving = true;
    this.successMessage = '';
    this.errorMessage = '';
    this.cdr.detectChanges();

    try {
      const settingsRef = doc(
        db,
        'customers',
        user.uid,
        'settings',
        'preferences'
      );

      await setDoc(settingsRef, {
        orderUpdates: this.preferences.orderUpdates,
        promotionalEmails: this.preferences.promotionalEmails,
        language: this.preferences.language,
        updatedAt: serverTimestamp()
      }, { merge: true });

      this.successMessage = 'Your preferences have been saved.';

    } catch (error) {
      console.error('Settings saving error:', error);
      this.errorMessage = 'Unable to save your preferences. Please try again.';
    } finally {
      this.isSaving = false;
      this.cdr.detectChanges();
    }
  }

  async sendPasswordReset(): Promise<void> {
    const email = this.currentUser?.email;

    if (!email) {
      this.errorMessage = 'No email address is associated with this account.';
      return;
    }

    this.isSendingReset = true;
    this.successMessage = '';
    this.errorMessage = '';
    this.cdr.detectChanges();

    try {
      await sendPasswordResetEmail(auth, email);
      this.successMessage = `Password reset link sent to ${email}. Please check your inbox.`;

    } catch (error) {
      console.error('Password reset error:', error);
      this.errorMessage = 'Unable to send password reset email. Please try again.';
    } finally {
      this.isSendingReset = false;
      this.cdr.detectChanges();
    }
  }

  async logout(): Promise<void> {
    if (!confirm('Are you sure you want to logout?')) return;

    try {
      await signOut(auth);
      await this.router.navigate(['/login']);
    } catch (error) {
      console.error('Logout error:', error);
      this.errorMessage = 'Unable to logout. Please try again.';
      this.cdr.detectChanges();
    }
  }

  ngOnDestroy(): void {
    this.unsubscribeAuth?.();
  }
}
