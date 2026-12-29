import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { Subscription } from 'rxjs';
import { ChangeDetectorRef } from '@angular/core';

import {
  CustomerCommunicationService,
  WhatsAppSupportState,
} from '../../core/services/customer-communication.service';
import { TwilioLiveChatService } from '../../core/services/twilio-live-chat.service';

@Component({
  selector: 'app-customer-communication-widget',
  standalone: true,
  templateUrl: './customer-communication-widget.html',
  styleUrl: './customer-communication-widget.scss',
})
export class CustomerCommunicationWidget implements OnInit, OnDestroy {
  isOpen = false;
  liveChatMessage = '';
  whatsappSupport: WhatsAppSupportState = {
    status: 'loading',
    displayNumber: '',
    url: '',
  };

  private whatsappSubscription?: Subscription;
  @ViewChild('communicationToggle') private toggleButton?: ElementRef<HTMLButtonElement>;

  constructor(
    private elementRef: ElementRef<HTMLElement>,
    private communicationService: CustomerCommunicationService,
    private liveChatService: TwilioLiveChatService,
    private cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    this.whatsappSubscription = this.communicationService.whatsappSupport$.subscribe({
      next: (state) => {
        this.whatsappSupport = state;
        this.cdr.detectChanges();
      },
      error: () => {
        this.whatsappSupport = {
          status: 'unavailable',
          displayNumber: '',
          url: '',
        };
        this.cdr.detectChanges();
      },
    });
  }

  toggleOptions(): void {
    this.isOpen = !this.isOpen;
    if (!this.isOpen) this.liveChatMessage = '';
  }

  openWhatsApp(): void {
    if (this.whatsappSupport.status !== 'ready' || !this.whatsappSupport.url) return;
    window.open(this.whatsappSupport.url, '_blank', 'noopener,noreferrer');
    this.isOpen = false;
    this.liveChatMessage = '';
    this.toggleButton?.nativeElement.focus();
  }

  openLiveChat(): void {
    const result = this.liveChatService.openCustomerChat();
    this.liveChatMessage =
      result === 'not-configured'
        ? 'Twilio Live Chat is not configured yet.'
        : 'Twilio client and secure token integration are still required.';
  }

  @HostListener('document:click', ['$event'])
  closeOnOutsideClick(event: MouseEvent): void {
    if (!(event.target instanceof Node) || !this.elementRef.nativeElement.contains(event.target)) {
      this.isOpen = false;
      this.liveChatMessage = '';
    }
  }

  @HostListener('document:keydown.escape')
  closeOnEscape(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.liveChatMessage = '';
    this.toggleButton?.nativeElement.focus();
  }

  ngOnDestroy(): void {
    this.whatsappSubscription?.unsubscribe();
  }
}
