
import { Component, OnDestroy, ChangeDetectorRef, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import { User, onAuthStateChanged, updateProfile } from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';

import { auth, db } from '../../core/services/firebase';

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './profile.html',
  styleUrl: './profile.scss'
})
export class Profile implements OnInit, OnDestroy {

  currentUser: User | null = null;
  isLoading = true;
  isSaving = false;

  successMessage = '';
  errorMessage = '';

  profile = {
    fullName: '',
    phoneNumber: '',
    house: '',
    area: '',
    city: '',
    state: '',
    pincode: ''
  };

  private unsubscribeAuth?: () => void;

  constructor(
  private cdr: ChangeDetectorRef,
  private router: Router
) {}

  ngOnInit(): void {
    this.unsubscribeAuth = onAuthStateChanged(auth, async user => {
      this.currentUser = user;
      this.currentUser = user;
this.cdr.detectChanges();

      if (!user) {
        this.isLoading = false;
        await this.router.navigate(['/login']);
        return;
      }

      await this.loadProfile(user);
    });
  }

  get email(): string {
    return this.currentUser?.email || '';
  }

  get initials(): string {
    return this.profile.fullName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(part => part.charAt(0).toUpperCase())
      .join('') || 'U';
  }

  get completionPercentage(): number {
    const fields = [
      this.profile.fullName,
      this.profile.phoneNumber,
      this.profile.house,
      this.profile.area,
      this.profile.city,
      this.profile.state,
      this.profile.pincode
    ];

    const completed = fields.filter(value => value.trim()).length;
    return Math.round((completed / fields.length) * 100);
  }

  private async loadProfile(user: User): Promise<void> {
    this.isLoading = true;
    this.errorMessage = '';

    try {
      const customerRef = doc(db, 'customers', user.uid);
      const snapshot = await getDoc(customerRef);

      if (snapshot.exists()) {
        const data = snapshot.data();
        const address = data['address'] || {};

        this.profile = {
          fullName: data['fullName'] || user.displayName || '',
          phoneNumber: data['phoneNumber'] || '',
          house: address['house'] || '',
          area: address['area'] || '',
          city: address['city'] || '',
          state: address['state'] || '',
          pincode: address['pincode'] || ''
        };
            } else {
        this.profile.fullName = user.displayName || '';
      }

      this.cdr.detectChanges();

        } catch (error) {
      console.error('Profile loading error:', error);
      this.errorMessage = 'Unable to load your profile. Please try again.';
      this.cdr.detectChanges();
        } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  async saveProfile(): Promise<void> {
    this.successMessage = '';
    this.errorMessage = '';

    const user = this.currentUser;

    if (!user) {
      this.errorMessage = 'Please sign in first.';
      return;
    }

    const fullName = this.profile.fullName.trim();
    const phoneNumber = this.profile.phoneNumber.trim();
    const pincode = this.profile.pincode.trim();

    if (!fullName) {
      this.errorMessage = 'Please enter your full name.';
      return;
    }

    if (!/^[0-9+\-\s()]{7,20}$/.test(phoneNumber)) {
      this.errorMessage = 'Please enter a valid phone number.';
      return;
    }

    if (pincode && !/^\d{6}$/.test(pincode)) {
      this.errorMessage = 'Please enter a valid 6-digit pincode.';
      return;
    }

    this.isSaving = true;

    this.successMessage = 'Your profile has been updated successfully.';
this.cdr.detectChanges();

    try {
      const customerRef = doc(db, 'customers', user.uid);

      await setDoc(customerRef, {
        uid: user.uid,
        fullName,
        email: user.email || '',
        phoneNumber,
        address: {
          house: this.profile.house.trim(),
          area: this.profile.area.trim(),
          city: this.profile.city.trim(),
          state: this.profile.state.trim(),
          pincode
        },
        updatedAt: serverTimestamp()
      }, { merge: true });

      if (user.displayName !== fullName) {
        await updateProfile(user, { displayName: fullName });
      }

      this.profile.fullName = fullName;
      this.profile.phoneNumber = phoneNumber;

      this.successMessage = 'Your profile has been updated successfully.';

    } catch (error) {
      console.error('Profile update error:', error);
      this.errorMessage = 'Unable to save your profile. Please try again.';
        } finally {
      this.isSaving = false;
      this.cdr.detectChanges();
    }
  }

  ngOnDestroy(): void {
    this.unsubscribeAuth?.();
  }
}
