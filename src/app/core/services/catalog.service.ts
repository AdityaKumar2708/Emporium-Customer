import { Injectable } from '@angular/core';
import { collection, onSnapshot } from 'firebase/firestore';
import { Observable, shareReplay } from 'rxjs';

import { db } from './firebase';

export interface StoreCategory {
  documentId: string;
  categoryId: string;
  name: string;
  brand: string;
  description: string;
  slug: string;
  imageUrl: string;
  isFixed: boolean;
  isActive: boolean;
  sortOrder: number;
}

@Injectable({ providedIn: 'root' })
export class CatalogService {
  readonly activeCategories$ = new Observable<StoreCategory[]>((subscriber) => {
    return onSnapshot(
      collection(db, 'categories'),
      (snapshot) => {
        const categories = snapshot.docs
          .map((categoryDoc): StoreCategory => {
            const data = categoryDoc.data();
            const name = String(data['name'] || '').trim();
            const status = typeof data['status'] === 'string'
              ? data['status'].trim().toLowerCase()
              : '';
            const isActive = data['isFixed'] === true || (status
              ? status === 'active' && data['isActive'] !== false
              : data['isActive'] !== false);

            return {
              documentId: categoryDoc.id,
              categoryId: String(data['categoryId'] || '').trim(),
              name,
              brand: String(data['brand'] || '').trim(),
              description: String(data['description'] || '').trim(),
              slug: String(data['slug'] || this.createSlug(name)).trim(),
              imageUrl: String(data['imageUrl'] || '').trim(),
              isFixed: data['isFixed'] === true,
              isActive,
              sortOrder: data['sortOrder'] != null && Number.isFinite(Number(data['sortOrder']))
                ? Number(data['sortOrder'])
                : Number.MAX_SAFE_INTEGER,
            };
          })
          .filter((category) => category.name && category.slug && category.isActive)
          .sort((a, b) =>
            a.sortOrder - b.sortOrder ||
            Number(b.isFixed) - Number(a.isFixed) ||
            a.name.localeCompare(b.name)
          );

        subscriber.next(categories);
      },
      (error) => subscriber.error(error),
    );
  }).pipe(shareReplay({ bufferSize: 1, refCount: true }));

  categoryKey(category: StoreCategory): string {
    return category.categoryId || category.documentId;
  }

  private createSlug(name: string): string {
    return name
      .toLowerCase()
      .trim()
      .replace(/&/g, 'and')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }
}
