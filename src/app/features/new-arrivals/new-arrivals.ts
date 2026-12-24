import { Component, OnInit, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import {
  collection,
  getDocs,
  query,
  where
} from 'firebase/firestore';

import { db } from '../../core/services/firebase';
import {
  formatCustomerPrice,
  getCustomerFacingPrice
} from '../../core/utils/pricing';

interface StoreProduct {
  id: string;
  name: string;
  brand: string;
  category: string;
  price: number | null;
  customerPrice: number | null;
  images: { url: string }[];
  isNewArrival: boolean;
  hasVariants: boolean;
  variants: {
    price: number;
    customerPrice: number | null;
  }[];
}

@Component({
  selector: 'app-new-arrivals',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './new-arrivals.html',
  styleUrl: './new-arrivals.scss',
})
export class NewArrivals implements OnInit {

  products: StoreProduct[] = [];
  isLoading = true;
  errorMessage = '';

  constructor(
    private router: Router,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    void this.loadNewArrivals();
  }

  private async loadNewArrivals(): Promise<void> {
    this.isLoading = true;

    try {
      const productsQuery = query(
        collection(db, 'products'),
        where('status', '==', 'active'),
        where('isNewArrival', '==', true)
      );

      const snapshot = await getDocs(productsQuery);

      this.products = snapshot.docs.map(item => {
        const data = item.data();

        const images = Array.isArray(data['images'])
          ? data['images']
              .map((image: any) => {
                const url = typeof image === 'string'
                  ? image
                  : image?.url;

                return typeof url === 'string' && url.trim()
                  ? { url: url.trim() }
                  : null;
              })
              .filter(
                (image: { url: string } | null): image is { url: string } =>
                  image !== null
              )
          : [];

        const variants = Array.isArray(data['variants'])
          ? data['variants'].map((variant: any) => ({
              price: Number(variant?.price ?? 0),
              customerPrice:
                variant?.customerPrice == null
                  ? null
                  : Number(variant.customerPrice)
            }))
          : [];

        return {
          id: item.id,
          name: String(data['name'] || 'Unnamed Product'),
          brand: String(data['brand'] || ''),
          category: String(data['category'] || ''),
          price: data['price'] == null ? null : Number(data['price']),
          customerPrice:
            data['customerPrice'] == null
              ? null
              : Number(data['customerPrice']),
          images,
          isNewArrival: data['isNewArrival'] === true,
          hasVariants: data['hasVariants'] === true,
          variants
        };
      });

    } catch (error) {
      console.error('New Arrivals loading error:', error);
      this.errorMessage = 'New arrivals are temporarily unavailable.';
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  getProductPrice(product: StoreProduct): string {
    const getDisplayPrice = (
      price: number,
      customerPrice: number | null
    ): number => getCustomerFacingPrice(price, customerPrice);

    if (!product.hasVariants) {
      if (product.price == null) {
        return 'Price on request';
      }

      const displayPrice = getDisplayPrice(
        product.price,
        product.customerPrice
      );

      return displayPrice > 0
        ? formatCustomerPrice(displayPrice)
        : 'Price on request';
    }

    const prices = product.variants
      .map(variant =>
        getDisplayPrice(variant.price, variant.customerPrice)
      )
      .filter(price => price > 0);

    if (!prices.length) {
      return 'Price on request';
    }

    const min = Math.min(...prices);
    const max = Math.max(...prices);

    return min === max
      ? formatCustomerPrice(min)
      : `${formatCustomerPrice(min)} – ${formatCustomerPrice(max)}`;
  }

  openProduct(productId: string): void {
    void this.router.navigate(['/product', productId]);
  }

  goBack(): void {
  void this.router.navigate(['/dashboard']);
}
}