import { buildSystemPrompt } from '../prompts/systemPrompt.js';
import { normalizePhone } from './crmStore.js';

export function buildToolDefinitions(serverUrl) {
  return [
    {
      type: 'function',
      function: {
        name: 'get_course_details',
        description:
          'Fetch Pixel Sreeni photography course details, duration, fee, format, and highlights.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Course type or keyword, e.g. wildlife, event, candid, model, portfolio',
            },
          },
        },
      },
      server: { url: serverUrl },
    },
    {
      type: 'function',
      function: {
        name: 'send_whatsapp_registration_link',
        description:
          'Send the Pixel Sreeni course registration link to the caller via WhatsApp when they want to register.',
        parameters: {
          type: 'object',
          properties: {
            phone: { type: 'string', description: 'Caller phone number with country code' },
            name: { type: 'string', description: 'Caller name' },
            courseName: { type: 'string', description: 'Course they want to register for' },
          },
          required: ['phone'],
        },
      },
      server: { url: serverUrl },
    },
    {
      type: 'function',
      function: {
        name: 'update_lead_status',
        description:
          'Update the caller lead status and call summary in the Pixel Sreeni CRM.',
        parameters: {
          type: 'object',
          properties: {
            phone: { type: 'string', description: 'Caller phone number' },
            status: {
              type: 'string',
              enum: ['qualified', 'not_interested', 'callback_requested', 'registered', 'no_answer'],
              description: 'Qualification outcome of the call',
            },
            interestedCourse: { type: 'string', description: 'Course the caller is interested in' },
            summary: { type: 'string', description: 'Short 1-2 sentence summary of the call' },
          },
          required: ['phone', 'status'],
        },
      },
      server: { url: serverUrl },
    },
  ];
}

export function buildAssistantConfig(coursesData, config, context = {}) {
  const webhookUrl = `${config.baseUrl.replace(/\/$/, '')}/api/voice/webhook`;
  const firstMessage =
    context.direction === 'inbound'
      ? 'Hello! Thank you for calling Pixel Sreeni Photography Institute. Sreeni is currently on a shoot, so I am his AI assistant. How can I help you today?'
      : `Hello ${context.leadName || 'there'}, I am calling from Pixel Sreeni Photography Institute regarding your recent inquiry${context.interestedCourse ? ` about our ${context.interestedCourse} course` : ''}. Do you have a quick minute to talk?`;

  return {
    name: 'Pixel Sreeni Voice Agent',
    firstMessage,
    model: {
      provider: 'openai',
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content: buildSystemPrompt(coursesData, context),
        },
      ],
      tools: buildToolDefinitions(webhookUrl),
    },
    voice: {
      provider: '11labs',
      voiceId: 'pNInz6obpgDQGcFmaJgB',
    },
    serverUrl: webhookUrl,
  };
}

export class VapiService {
  constructor(config, coursesData) {
    this.config = config;
    this.coursesData = coursesData;
  }

  async createOutboundCall({ lead }) {
    const customerNumber = normalizePhone(lead.phone);
    if (!customerNumber) {
      throw new Error('Valid customer phone number is required');
    }

    const assistantPayload = this.config.vapiAssistantId
      ? { assistantId: this.config.vapiAssistantId }
      : {
          assistant: buildAssistantConfig(this.coursesData, this.config, {
            direction: 'outbound',
            leadName: lead.name,
            interestedCourse: lead.interestedCourse,
          }),
        };

    // Mock mode when VAPI_API_KEY is not configured
    if (!this.config.vapiApiKey || !this.config.vapiPhoneNumberId) {
      return {
        ok: true,
        provider: 'mock',
        callId: `mock-call-${Date.now()}`,
        status: 'queued',
        to: customerNumber,
        assistantPreview: assistantPayload,
      };
    }

    const res = await fetch('https://api.vapi.ai/call', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.vapiApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        phoneNumberId: this.config.vapiPhoneNumberId,
        customer: {
          number: customerNumber,
          name: lead.name,
        },
        ...assistantPayload,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(`Vapi API error: ${JSON.stringify(data)}`);
    }

    return {
      ok: true,
      provider: 'vapi',
      callId: data.id,
      status: data.status || 'queued',
      to: customerNumber,
      raw: data,
    };
  }
}
