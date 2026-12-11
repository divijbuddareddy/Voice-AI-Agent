import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Loads simple KEY=VALUE pairs from .env if present, without overriding existing process.env.
 */
export function loadEnv(envPath = resolve(process.cwd(), '.env')) {
  if (!existsSync(envPath)) return;
  const content = readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    const val = line.slice(eqIndex + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export function getConfig() {
  loadEnv();
  return {
    port: Number(process.env.PORT || 3000),
    baseUrl: process.env.BASE_URL || 'http://localhost:3000',
    voiceProvider: (process.env.VOICE_PROVIDER || 'bolna').toLowerCase(),

    // Bolna AI (https://app.bolna.ai)
    bolnaApiKey: process.env.BOLNA_API_KEY || '',
    bolnaAgentId: process.env.BOLNA_AGENT_ID || '',
    bolnaFromPhoneNumber: process.env.BOLNA_FROM_PHONE_NUMBER || '',

    // Vapi (optional alternative)
    vapiApiKey: process.env.VAPI_API_KEY || '',
    vapiAssistantId: process.env.VAPI_ASSISTANT_ID || '',
    vapiPhoneNumberId: process.env.VAPI_PHONE_NUMBER_ID || '',

    // WhatsApp Provider: "mock" | "meta" | "twilio"
    whatsappProvider: (process.env.WHATSAPP_PROVIDER || 'mock').toLowerCase(),
    registrationBaseUrl: process.env.REGISTRATION_BASE_URL || 'https://pixelsreeni.example.com/register',
    metaWhatsappToken: process.env.META_WHATSAPP_TOKEN || '',
    metaPhoneNumberId: process.env.META_PHONE_NUMBER_ID || '',
    twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || '',
    twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || '',
    twilioWhatsappFrom: process.env.TWILIO_WHATSAPP_FROM || 'whatsapp:+14155238886',
  };
}
