import { normalizePhone } from './crmStore.js';

const TERMINAL_STATUSES = new Set(['completed', 'error', 'stopped', 'no-answer', 'failed']);

export class BolnaService {
  constructor(config) {
    this.config = config;
  }

  async createOutboundCall({ lead }) {
    const recipientPhoneNumber = normalizePhone(lead.phone);
    if (!recipientPhoneNumber) {
      throw new Error('Valid recipient phone number is required');
    }

    const payload = {
      agent_id: this.config.bolnaAgentId,
      recipient_phone_number: recipientPhoneNumber,
      user_data: {
        lead_id: lead.id,
        customer_name: lead.name || 'there',
        interested_course: lead.interestedCourse || 'Photography Training',
      },
    };

    if (this.config.bolnaFromPhoneNumber) {
      payload.from_phone_number = normalizePhone(this.config.bolnaFromPhoneNumber);
    }

    // Mock mode when BOLNA_API_KEY or BOLNA_AGENT_ID is not configured
    if (!this.config.bolnaApiKey || !this.config.bolnaAgentId) {
      return {
        ok: true,
        provider: 'mock-bolna',
        callId: `bolna-mock-${Date.now()}`,
        status: 'queued',
        to: recipientPhoneNumber,
        payloadPreview: payload,
      };
    }

    const res = await fetch('https://api.bolna.ai/call', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.bolnaApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(`Bolna API error: ${JSON.stringify(data)}`);
    }

    return {
      ok: true,
      provider: 'bolna',
      callId: data.execution_id,
      status: data.status || 'queued',
      to: recipientPhoneNumber,
      raw: data,
    };
  }
}

export function isTerminalBolnaStatus(status) {
  return TERMINAL_STATUSES.has(String(status || '').toLowerCase());
}

/**
 * Extracts lead qualification status and summary from a Bolna post-call webhook payload.
 */
export function parseBolnaWebhook(payload) {
  const status = String(payload?.status || '').toLowerCase();
  const phone = normalizePhone(payload?.user_number || payload?.recipient_phone_number || '');
  const extracted = payload?.extracted_data || {};
  const general = extracted.General || extracted;

  const summary =
    general?.['Call Summary']?.subjective ||
    general?.summary ||
    (payload?.transcript ? `Transcript recorded (${payload.conversation_duration || 0}s)` : 'Bolna call completed');

  const qualificationRaw = String(
    general?.['Lead Qualification']?.objective ||
      general?.lead_status ||
      general?.qualification ||
      ''
  ).toLowerCase();

  let leadStatus;
  if (qualificationRaw.includes('register')) leadStatus = 'registered';
  else if (qualificationRaw.includes('not') || qualificationRaw.includes('uninterested')) leadStatus = 'not_interested';
  else if (qualificationRaw.includes('callback')) leadStatus = 'callback_requested';
  else if (qualificationRaw.includes('interest') || qualificationRaw.includes('qualif')) leadStatus = 'qualified';
  else if (status === 'no-answer' || status === 'failed') leadStatus = 'no_answer';

  return {
    executionId: payload?.id || payload?.execution_id || '',
    callStatus: status,
    phone,
    leadStatus,
    interestedCourse: general?.interested_course || general?.course || undefined,
    summary,
  };
}
