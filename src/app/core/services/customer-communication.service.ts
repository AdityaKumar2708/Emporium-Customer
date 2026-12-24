import { Injectable } from '@angular/core';
import { doc, onSnapshot } from 'firebase/firestore';
import { Observable, map, shareReplay } from 'rxjs';

import { db } from './firebase';

export interface WhatsAppSupportState {
  status: 'loading' | 'ready' | 'not-configured' | 'unavailable';
  displayNumber: string;
  url: string;
}

export interface CustomerStoreSettings {
  whatsappNumber: string;
  socialLinks: unknown[];
}

@Injectable({ providedIn: 'root' })
export class CustomerCommunicationService {
  readonly storeSettings$ = new Observable<CustomerStoreSettings>((subscriber) => {
    const storeSettingsRef = doc(db, 'appSettings', 'store');
    return onSnapshot(
      storeSettingsRef,
      (snapshot) => {
        const data = snapshot.exists() ? snapshot.data() : {};
        subscriber.next({
          whatsappNumber: String(data['whatsappNumber'] || '').trim(),
          socialLinks: Array.isArray(data['socialLinks']) ? data['socialLinks'] : [],
        });
      },
      (error) => subscriber.error(error),
    );
  }).pipe(shareReplay({ bufferSize: 1, refCount: true }));

  readonly whatsappSupport$ = this.storeSettings$.pipe(
    map(({ whatsappNumber }): WhatsAppSupportState => {
        const rawNumber = whatsappNumber;
        const digits = rawNumber.replace(/\D/g, '');
        const valid = digits.length >= 8 && digits.length <= 15;
        return {
          status: valid ? 'ready' : 'not-configured',
          displayNumber: valid ? rawNumber : '',
          url: valid ? `https://wa.me/${digits}` : '',
        };
    }),
    shareReplay({ bufferSize: 1, refCount: true }),
  );
}
