
import { Component, OnDestroy, OnInit, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';

import { User, onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';

import { auth, db } from '../../core/services/firebase';

interface CustomerAddress {
  id: string;
  fullName: string;
  phoneNumber: string;
  house: string;
  area: string;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
}

@Component({
  selector: 'app-addresses',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './addresses.html',
  styleUrl: './addresses.scss'
})
export class Addresses implements OnInit, OnDestroy {

  currentUser: User | null = null;
  addresses: CustomerAddress[] = [];

  isLoading = true;
  isSaving = false;
  showForm = false;

  editingAddressId: string | null = null;
  successMessage = '';
  errorMessage = '';

  form = {
    fullName: '',
    phoneNumber: '',
    house: '',
    area: '',
    city: '',
    state: '',
    pincode: '',
    makeDefault: false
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

      await this.loadAddresses(user);
    });
  }

  private getAddressCollection(uid: string) {
    return collection(db, 'customers', uid, 'addresses');
  }

  private async loadAddresses(user: User): Promise<void> {
    this.isLoading = true;
    this.errorMessage = '';

    try {
      const customerRef = doc(db, 'customers', user.uid);
      const customerSnap = await getDoc(customerRef);

      const addressCollection = this.getAddressCollection(user.uid);
      let snapshot = await getDocs(addressCollection);

      // Migrate the address collected during registration.
      if (customerSnap.exists()) {
        const customerData = customerSnap.data();

        if (!customerData['addressBookMigrated']) {
          if (snapshot.empty) {
            const oldAddress = customerData['address'] || {};

            const hasAddress = [
              oldAddress['house'],
              oldAddress['area'],
              oldAddress['city'],
              oldAddress['state'],
              oldAddress['pincode']
            ].some(value => String(value || '').trim());

            if (hasAddress) {
              const registeredAddressRef = doc(
                db,
                'customers',
                user.uid,
                'addresses',
                'registered-address'
              );

              await addDocMigration(registeredAddressRef, {
                fullName: customerData['fullName'] || user.displayName || '',
                phoneNumber: customerData['phoneNumber'] || '',
                house: oldAddress['house'] || '',
                area: oldAddress['area'] || '',
                city: oldAddress['city'] || '',
                state: oldAddress['state'] || '',
                pincode: oldAddress['pincode'] || '',
                isDefault: true,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp()
              });
            }
          }

          await updateDoc(customerRef, {
            addressBookMigrated: true
          });

          snapshot = await getDocs(addressCollection);
        }
      }

      this.addresses = snapshot.docs.map(item => ({
        id: item.id,
        ...item.data()
      } as CustomerAddress));

      this.addresses.sort((a, b) =>
        Number(b.isDefault) - Number(a.isDefault)
      );

    } catch (error) {
      console.error('Address loading error:', error);
      this.errorMessage = 'Unable to load addresses. Please try again.';
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  openAddForm(): void {
    this.editingAddressId = null;
    this.resetForm();

    const user = this.currentUser;

    this.form.fullName = user?.displayName || '';
    this.form.phoneNumber = '';

    this.form.makeDefault = this.addresses.length === 0;
    this.showForm = true;

    this.successMessage = '';
this.errorMessage = '';
this.cdr.detectChanges();
  }

  openEditForm(address: CustomerAddress): void {
    this.editingAddressId = address.id;

    this.form = {
      fullName: address.fullName,
      phoneNumber: address.phoneNumber,
      house: address.house,
      area: address.area,
      city: address.city,
      state: address.state,
      pincode: address.pincode,
      makeDefault: address.isDefault
    };

    this.showForm = true;
    this.successMessage = '';
    this.errorMessage = '';
    this.cdr.detectChanges();
  }

  closeForm(): void {
    this.showForm = false;
    this.editingAddressId = null;
    this.resetForm();
this.cdr.detectChanges();
  }

  private resetForm(): void {
    this.form = {
      fullName: '',
      phoneNumber: '',
      house: '',
      area: '',
      city: '',
      state: '',
      pincode: '',
      makeDefault: false
    };
  }

  async saveAddress(): Promise<void> {
  const user = this.currentUser;
  if (!user) return;

  this.errorMessage = '';
  this.successMessage = '';

  const fullName = this.form.fullName.trim();
  const phoneNumber = this.form.phoneNumber.trim();
  const pincode = this.form.pincode.trim();

  if (!fullName) {
    this.errorMessage = 'Please enter your full name.';
    return;
  }

  if (!/^[0-9+\-\s()]{7,20}$/.test(phoneNumber)) {
    this.errorMessage = 'Please enter a valid phone number.';
    return;
  }

  if (
    !this.form.house.trim() ||
    !this.form.area.trim() ||
    !this.form.city.trim() ||
    !this.form.state.trim()
  ) {
    this.errorMessage = 'Please complete all address fields.';
    return;
  }

  if (!/^\d{6}$/.test(pincode)) {
    this.errorMessage = 'Please enter a valid 6-digit pincode.';
    return;
  }

  this.isSaving = true;
  this.cdr.detectChanges();

  try {
    const wasEditing = !!this.editingAddressId;
    const addressData = {
      fullName,
      phoneNumber,
      house: this.form.house.trim(),
      area: this.form.area.trim(),
      city: this.form.city.trim(),
      state: this.form.state.trim(),
      pincode,
      updatedAt: serverTimestamp()
    };

    let savedAddressId = this.editingAddressId;

    // Update existing address
    if (this.editingAddressId) {
      const addressRef = doc(
        db,
        'customers',
        user.uid,
        'addresses',
        this.editingAddressId
      );

      await updateDoc(addressRef, addressData);

    } else {
      // Add new address
      const newAddress = await addDoc(
        this.getAddressCollection(user.uid),
        {
          ...addressData,
          isDefault: false,
          createdAt: serverTimestamp()
        }
      );

      savedAddressId = newAddress.id;
    }

    // Set default address if selected or if this is the first address
    if (this.form.makeDefault || this.addresses.length === 0) {
      const snapshot = await getDocs(
        this.getAddressCollection(user.uid)
      );

      const batch = writeBatch(db);

      snapshot.docs.forEach(item => {
        batch.update(item.ref, {
          isDefault: item.id === savedAddressId,
          updatedAt: serverTimestamp()
        });
      });

      await batch.commit();
    }

    this.closeForm();

    this.successMessage = wasEditing
  ? 'Address updated successfully.'
  : 'Address added successfully.';

    await this.loadAddresses(user);

  } catch (error) {
    console.error('Address saving error:', error);
    this.errorMessage = 'Unable to save address. Please try again.';

  } finally {
    this.isSaving = false;
    this.cdr.detectChanges();
  }
}

  async setDefaultAddress(address: CustomerAddress): Promise<void> {
    const user = this.currentUser;
    if (!user) return;

    try {
      const snapshot = await getDocs(this.getAddressCollection(user.uid));
      const batch = writeBatch(db);

      snapshot.docs.forEach(item => {
        batch.update(item.ref, {
          isDefault: item.id === address.id,
          updatedAt: serverTimestamp()
        });
      });

      await batch.commit();

      this.successMessage = 'Default address updated.';
      await this.loadAddresses(user);

    } catch (error) {
      console.error('Default address error:', error);
      this.errorMessage = 'Unable to update default address.';
    } finally {
      this.cdr.detectChanges();
    }
  }

  async deleteAddress(address: CustomerAddress): Promise<void> {
    const user = this.currentUser;
    if (!user) return;

    if (!confirm('Are you sure you want to delete this address?')) return;

    try {
      await deleteDoc(
        doc(db, 'customers', user.uid, 'addresses', address.id)
      );

      let remaining = this.addresses.filter(item => item.id !== address.id);

      if (address.isDefault && remaining.length > 0) {
        await this.setDefaultAddress(remaining[0]);
      } else {
        await this.loadAddresses(user);
      }

      this.successMessage = 'Address deleted successfully.';

    } catch (error) {
      console.error('Address deletion error:', error);
      this.errorMessage = 'Unable to delete address.';
    } finally {
      this.cdr.detectChanges();
    }
  }

  ngOnDestroy(): void {
    this.unsubscribeAuth?.();
  }

  goBack(): void {
  this.router.navigate(['/dashboard']);
}
}

// Creates the migrated address using a fixed document ID.
async function addDocMigration(
  addressRef: ReturnType<typeof doc>,
  data: Record<string, any>
): Promise<void> {
  const batch = writeBatch(db);
  batch.set(addressRef, data);
  await batch.commit();
}
