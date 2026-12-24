
import { Component, OnInit, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  collection,
  getDocs,
  getFirestore,
  query,
  where
} from 'firebase/firestore';
import { formatCustomerPrice, getCustomerFacingPrice } from '../../core/utils/pricing';

interface Product {
  id: string;
  name: string;
  brand?: string;
  price?: number;
  customerPrice?: number | string | null;
  hasVariants?: boolean;
  variants?: Array<{ price?: number | string | null; customerPrice?: number | string | null }>;
  images?: Array<string | { url?: string; isPrimary?: boolean; primary?: boolean }>;
  isBestseller?: boolean;
  status?: string;
}

@Component({
  selector: 'app-bestsellers',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './bestsellers.html',
  styleUrl: './bestsellers.scss',
})
export class Bestsellers implements OnInit {
  constructor(private cdr: ChangeDetectorRef) {}

  products: Product[] = [];
  loading = true;
  error = false;

  async ngOnInit(): Promise<void> {
    await this.loadBestsellers();
  }

  async loadBestsellers(): Promise<void> {
    try {
      const db = getFirestore();

      const productsRef = collection(db, 'products');

      const q = query(
        productsRef,
        where('status', '==', 'active'),
        where('isBestseller', '==', true),
      );

      const snapshot = await getDocs(q);

      this.products = snapshot.docs.map(
        (doc) =>
          ({
            id: doc.id,
            ...doc.data(),
          }) as Product,
      );
    } catch (err) {
      console.error('Bestsellers loading error:', err);
      this.error = true;
    } finally {
      this.loading = false;
      this.cdr.detectChanges();
    }
  }

  getImage(product: Product): string {
    const images = (product.images || []).map(image => typeof image === 'string' ? image.trim() : image?.url?.trim() || '');
    return images.find((url, index) => {
      const image = product.images?.[index];
      return !!url && typeof image !== 'string' && !!(image?.isPrimary || image?.primary);
    }) || images.find(Boolean) || 'assets/images/product-placeholder.png';
  }

  onImageError(event: Event): void {
    const image = event.target as HTMLImageElement;
    image.onerror = null;
    image.src = 'assets/images/product-placeholder.png';
  }

  formatPrice(product: Product): string {
    const prices = product.hasVariants && product.variants?.length
      ? product.variants
          .map(variant => getCustomerFacingPrice(variant.price, variant.customerPrice))
          .filter(price => price > 0)
      : [getCustomerFacingPrice(product.price, product.customerPrice)].filter(price => price > 0);

    if (!prices.length) return '';

    const min = Math.min(...prices);
    const max = Math.max(...prices);
    return min === max
      ? formatCustomerPrice(min)
      : `${formatCustomerPrice(min)} – ${formatCustomerPrice(max)}`;
  }
}
