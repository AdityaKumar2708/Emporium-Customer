import { Injectable } from '@angular/core';
import { LIVE_CHAT_CONFIG } from '../config/live-chat.config';

export type LiveChatOpenResult = 'not-configured' | 'integration-pending';

/** Integration seam for a future authenticated Twilio Conversations client. */
@Injectable({ providedIn: 'root' })
export class TwilioLiveChatService {
  openCustomerChat(): LiveChatOpenResult {
    const hasPublicConfiguration = Boolean(
      LIVE_CHAT_CONFIG.enabled &&
      LIVE_CHAT_CONFIG.serviceSid.trim() &&
      LIVE_CHAT_CONFIG.tokenEndpoint.trim(),
    );

    // Configuration alone must not imply a live chat session. The SDK and
    // authenticated token flow still need to be implemented and verified.
    return hasPublicConfiguration ? 'integration-pending' : 'not-configured';
  }
}
