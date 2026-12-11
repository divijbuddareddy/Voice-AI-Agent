import { normalizePhone } from './crmStore.js';

export class WhatsAppService {
  constructor(config) {
    this.config = config;
  }

  async sendRegistrationLink({ phone, name, courseName, registrationUrl }) {
    const to = normalizePhone(phone);
    if (!to) {
      throw new Error('Valid phone number is required to send WhatsApp message');
    }

    const link = registrationUrl || this.config.registrationBaseUrl;
    const urlWithCourse = courseName
      ? `${link}${link.includes('?') ? '&' : '?'}course=${encodeURIComponent(courseName)}`
      : link;

    const message =
      `Hi ${name || 'there'}! Thanks for speaking with Pixel Sreeni Photography Institute.` +
      (courseName ? ` Here is your registration link for the ${courseName} course:` : ` Here is your registration link:`) +
      ` ${urlWithCourse}`;

    const provider = this.config.whatsappProvider;

    if (provider === 'meta') {
      return this._sendViaMeta(to, message);
    }
    if (provider === 'twilio') {
      return this._sendViaTwilio(to, message);
    }

    // Default "mock" mode for local development/testing
    return {
      ok: true,
      provider: 'mock',
      to,
      message,
      registrationUrl: urlWithCourse,
      sentAt: new Date().toISOString(),
    };
  }

  async _sendViaMeta(to, body) {
    const { metaWhatsappToken, metaPhoneNumberId } = this.config;
    if (!metaWhatsappToken || !metaPhoneNumberId) {
      throw new Error('META_WHATSAPP_TOKEN and META_PHONE_NUMBER_ID must be set for Meta WhatsApp provider');
    }

    const res = await fetch(`https://graph.facebook.com/v20.0/${metaPhoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${metaWhatsappToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: to.replace(/^\+/, ''),
        type: 'text',
        text: { body },
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(`Meta WhatsApp API error: ${JSON.stringify(data)}`);
    }
    return { ok: true, provider: 'meta', to, message: body, response: data };
  }

  async _sendViaTwilio(to, body) {
    const { twilioAccountSid, twilioAuthToken, twilioWhatsappFrom } = this.config;
    if (!twilioAccountSid || !twilioAuthToken) {
      throw new Error('TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN must be set for Twilio WhatsApp provider');
    }

    const auth = Buffer.from(`${twilioAccountSid}:${twilioAuthToken}`).toString('base64');
    const params = new URLSearchParams({
      From: twilioWhatsappFrom,
      To: `whatsapp:${to}`,
      Body: body,
    });

    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${twilioAccountSid}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      }
    );

    const data = await res.json();
    if (!res.ok) {
      throw new Error(`Twilio WhatsApp API error: ${JSON.stringify(data)}`);
    }
    return { ok: true, provider: 'twilio', to, message: body, response: data };
  }
}
