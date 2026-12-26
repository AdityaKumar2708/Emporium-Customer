import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../../core/services/firebase';

interface StoreCategory {
  id: string;
  name: string;
  description: string;
  brand: string;
  status: string;
  slug: string;
  sortOrder: number;
  imageUrl: string;
}

@Component({
  selector: 'app-category',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './category.html',
  styleUrl: './category.scss',
})
export class Category implements OnInit {
  categories: StoreCategory[] = [];
  isLoading = true;
  errorMessage = '';

  constructor(
    private router: Router,
    private cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    void this.loadCategories();
  }

  async loadCategories(): Promise<void> {
    this.isLoading = true;
    this.errorMessage = '';

    try {
      const snapshot = await getDocs(collection(db, 'categories'));

      this.categories = snapshot.docs
        .map((item) => {
          const data = item.data();

          return {
            id: item.id,
            name: String(data['name'] || ''),
            description: String(data['description'] || ''),
            brand: String(data['brand'] || ''),
            status: String(data['status'] || 'active'),
            slug: String(data['slug'] || item.id),
            sortOrder: Number(data['sortOrder'] ?? 9999),
            imageUrl: String(data['imageUrl'] || ''),
          };
        })
        .filter((category) => category.name && category.status === 'active')
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    } catch (error) {
      console.error('Category loading error:', error);
      this.errorMessage = 'Unable to load categories. Please try again.';
    } finally {
      this.isLoading = false;
      this.cdr.detectChanges();
    }
  }

  openCategory(category: StoreCategory): void {
    void this.router.navigate(['/collections'], {
      queryParams: {
        category: category.slug || category.id,
      },
    });
  }

  goBack(): void {
    void this.router.navigate(['/dashboard']);
  }
}
