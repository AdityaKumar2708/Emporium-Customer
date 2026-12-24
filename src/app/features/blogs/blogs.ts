
import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-blogs',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './blogs.html',
  styleUrl: './blogs.scss',
})
export class Blogs {
  searchText = '';
  selectedCategory = 'All';

  categories = [
    'All',
    'DIY Crafts',
    'Bouquet Making',
    'Ribbon Art',
    'Creative Ideas',
  ];

  blogs = [
    {
      id: 1,
      title: 'The Art of Making Beautiful Pipe Cleaner Flowers',
      description:
        'Turn simple pipe cleaners into beautiful handmade flowers. Discover creative ideas, colours and techniques to get started.',
      category: 'DIY Crafts',
      date: 'Creative Inspiration',
      readTime: '5 min read',
      emoji: '🌷',
      artClass: 'art-flower',
    },
    {
      id: 2,
      title: 'How to Create a Bouquet That Feels Special',
      description:
        'Explore the art of bouquet making, from choosing the right colours to arranging flowers beautifully.',
      category: 'Bouquet Making',
      date: 'Handmade Stories',
      readTime: '6 min read',
      emoji: '💐',
      artClass: 'art-bouquet',
    },
    {
      id: 3,
      title: 'Ribbon Styling Ideas for Every Occasion',
      description:
        'Discover simple ribbon styling ideas that can transform gifts, bouquets and everyday decorations.',
      category: 'Ribbon Art',
      date: 'Craft Inspiration',
      readTime: '4 min read',
      emoji: '🎀',
      artClass: 'art-ribbon',
    },
    {
      id: 4,
      title: 'Small Creative Details That Make a Big Difference',
      description:
        'Sometimes the smallest handmade details bring the biggest smiles. Find inspiration for your next creative project.',
      category: 'Creative Ideas',
      date: 'Creative Living',
      readTime: '4 min read',
      emoji: '✨',
      artClass: 'art-creative',
    },
    {
      id: 5,
      title: 'DIY Gifts Made with Love',
      description:
        'Make your gifts more meaningful with handmade creations, thoughtful colours and a personal creative touch.',
      category: 'DIY Crafts',
      date: 'Gift Inspiration',
      readTime: '5 min read',
      emoji: '🎁',
      artClass: 'art-gift',
    },
    {
      id: 6,
      title: 'The Beauty of Handmade Floral Arrangements',
      description:
        'Learn how colour combinations, textures and little details can turn floral arrangements into memorable creations.',
      category: 'Bouquet Making',
      date: 'Floral Inspiration',
      readTime: '7 min read',
      emoji: '🌸',
      artClass: 'art-floral',
    },
  ];

  get filteredBlogs() {
    const query = this.searchText.trim().toLowerCase();

    return this.blogs.filter((blog) => {
      const matchesCategory =
        this.selectedCategory === 'All' ||
        blog.category === this.selectedCategory;

      const matchesSearch =
        !query ||
        blog.title.toLowerCase().includes(query) ||
        blog.description.toLowerCase().includes(query) ||
        blog.category.toLowerCase().includes(query);

      return matchesCategory && matchesSearch;
    });
  }

  selectCategory(category: string): void {
    this.selectedCategory = category;
  }

  clearSearch(): void {
    this.searchText = '';
  }
}
