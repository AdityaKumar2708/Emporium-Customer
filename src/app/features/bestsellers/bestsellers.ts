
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

interface Product {
  id: string;
  name: string;
  brand?: string;
  price?: number;
  images?: string[];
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
    return product.images?.[0] || 'assets/images/product-placeholder.png';
  }

  formatPrice(price?: number): string {
    return price != null
      ? new Intl.NumberFormat('en-IN', {
          style: 'currency',
          currency: 'INR',
          maximumFractionDigits: 0,
        }).format(price)
      : '';
  }
}
