import { CommonModule } from '@angular/common';
import { Component, OnInit, ChangeDetectorRef } from '@angular/core';

import { collection, getDocs } from 'firebase/firestore';

import { db } from '../../core/services/firebase';

interface GalleryImage {
  url: string;
  path?: string;
}

interface GalleryVariant {
  id?: string;
  price?: number;
  customerPrice?: number;
  stock?: number;
  imageUrl?: string;
  images?: GalleryImage[];
  options?: Record<string, string>;
}

interface GalleryProduct {
  id: string;
  name: string;
  sku: string;
  brand: string;
  category: string;
  description: string;
  price: number | null;
  customerPrice: number | null;
  stock: number;
  status: string;
  showInNoorGallery: boolean;
  hasVariants: boolean;
  images: GalleryImage[];
  variants: GalleryVariant[];
}

@Component({
  selector: 'app-noor-gallery',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './noor-gallery.html',
  styleUrl: './noor-gallery.scss',
})
export class NoorGallery implements OnInit {
  products: GalleryProduct[] = [];

  isLoading = true;
  errorMessage = '';

  searchTerm = '';

  constructor(private cdr: ChangeDetectorRef) {}

  ngOnInit(): void {
    void this.loadProducts();
  }

  async loadProducts(): Promise<void> {
    this.isLoading = true;
    this.errorMessage = '';

    try {
      const productsRef = collection(db, 'products');
      const snapshot = await getDocs(productsRef);

      this.products = snapshot.docs
        .map((item) => {
          const data = item.data();

          const rawImages = Array.isArray(data['images']) ? data['images'] : [];

          const images: GalleryImage[] = rawImages
            .map((image: any) => {
              if (typeof image === 'string') {
                return { url: image };
              }

              return {
                url: String(image?.url || ''),
                path: image?.path || '',
              };
            })
            .filter((image) => !!image.url);

          const rawVariants = Array.isArray(data['variants']) ? data['variants'] : [];

          const variants: GalleryVariant[] = rawVariants.map((variant: any) => ({
            id: variant.id || '',
            price: Number(variant.price ?? 0),
            customerPrice: variant.customerPrice ?? undefined,
            stock: Number(variant.stock ?? 0),
            imageUrl: variant.imageUrl || '',
            images: Array.isArray(variant.images) ? variant.images : [],
            options: variant.options || {},
          }));

          return {
            id: item.id,
            name: String(data['name'] || ''),
            sku: String(data['sku'] || ''),
            brand: String(data['brand'] || ''),
            category: String(data['category'] || ''),
            description: String(data['description'] || ''),
            price: data['price'] != null ? Number(data['price']) : null,
            customerPrice: data['customerPrice'] != null ? Number(data['customerPrice']) : null,
            stock: Number(data['stock'] ?? 0),
            status: String(data['status'] || 'inactive'),
            showInNoorGallery: data['showInNoorGallery'] === true,
            hasVariants: data['hasVariants'] === true,
            images,
            variants,
          };
        })
        .filter((product) => product.status === 'active' && product.showInNoorGallery === true)
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch (error) {
      console.error('NOOR GALLERY LOAD ERROR:', error);

      this.errorMessage = 'Unable to load Noor Gallery products. Please try again later.';
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  get filteredProducts(): GalleryProduct[] {
    const term = this.searchTerm.trim().toLowerCase();

    if (!term) {
      return this.products;
    }

    return this.products.filter(
      (product) =>
        product.name.toLowerCase().includes(term) ||
        product.category.toLowerCase().includes(term) ||
        product.sku.toLowerCase().includes(term) ||
        product.description.toLowerCase().includes(term),
    );
  }

  getProductImage(product: GalleryProduct): string {
    if (product.images.length > 0) {
      return product.images[0].url;
    }

    if (product.hasVariants) {
      const variantWithImage = product.variants.find(
        (variant) => variant.imageUrl || (variant.images && variant.images.length > 0),
      );

      if (variantWithImage?.imageUrl) {
        return variantWithImage.imageUrl;
      }

      if (variantWithImage?.images?.[0]?.url) {
        return variantWithImage.images[0].url;
      }
    }

    return '';
  }

  getProductPrice(product: GalleryProduct): number {
    if (product.hasVariants) {
      const variantPrices = product.variants
        .map((variant) => Number(variant.customerPrice ?? variant.price ?? 0))
        .filter((price) => Number.isFinite(price) && price > 0);

      if (variantPrices.length > 0) {
        return Math.min(...variantPrices);
      }
    }

    return Number(product.customerPrice ?? product.price ?? 0);
  }

  trackProduct(index: number, product: GalleryProduct): string {
    return product.id;
  }

  onProductImageError(event: Event): void {
    const image = event.target as HTMLImageElement;

    image.style.display = 'none';
  }
}
