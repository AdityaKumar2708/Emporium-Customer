
import { Component } from '@angular/core';
import { RouterModule } from '@angular/router';

@Component({
  selector: 'app-about',
  standalone: true,
  imports: [RouterModule],
  templateUrl: './about.html',
  styleUrl: './about.scss',
})
export class About {
  brandName = 'EMPORIUM™';
  tagline = 'A World of Creativity';

  description =
    'EMPORIUM™ is a creative destination bringing together quality craft supplies and beautiful handmade creations under one roof.';

  brands = [
    {
      name: 'SR MAKES FLUFF',
      icon: '🧡',
      description:
        'Your destination for pipe cleaner craft supplies, raw materials and DIY essentials.',
    },
    {
      name: 'NOOR GALLERY',
      icon: '🌷',
      description:
        'A collection of handcrafted bouquets, floral arrangements and unique handmade creations.',
    },
  ];

  closingMessage =
    'Two specialised brands, one creative vision — EMPORIUM™ A World of Creativity.';

  scrollToTop(event?: Event): void {
    event?.preventDefault();

    window.scrollTo({
      top: 0,
      behavior: 'smooth',
    });
  }
}
