import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.js';
import { CrmStore, normalizePhone } from '../src/services/crmStore.js';
import { loadCourses } from '../src/services/courseService.js';
import { WhatsAppService } from '../src/services/whatsappService.js';
import { VapiService } from '../src/services/vapiService.js';
import { BolnaService } from '../src/services/bolnaService.js';

function startTestServer(voiceProvider = 'bolna') {
  const tempDir = mkdtempSync(join(tmpdir(), 'pixel-sreeni-'));
  const crm = new CrmStore(join(tempDir, 'leads.json'));
  const coursesData = loadCourses();
  const config = {
    port: 0,
    baseUrl: 'https://test.example.com',
    voiceProvider,
    bolnaApiKey: '',
    bolnaAgentId: '',
    bolnaFromPhoneNumber: '',
    vapiApiKey: '',
    vapiAssistantId: '',
    vapiPhoneNumberId: '',
    whatsappProvider: 'mock',
    registrationBaseUrl: 'https://pixelsreeni.example.com/register',
  };
  const whatsapp = new WhatsAppService(config);
  const vapi = new VapiService(config, coursesData);
  const bolna = new BolnaService(config);
  const server = createApp({ config, crm, coursesData, whatsapp, vapi, bolna });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => {
          server.close();
          rmSync(tempDir, { recursive: true, force: true });
        },
      });
    });
  });
}

test('normalizePhone formats 10-digit Indian numbers to +91', () => {
  assert.equal(normalizePhone('9876543210'), '+919876543210');
  assert.equal(normalizePhone('+91 98765-43210'), '+919876543210');
});

test('Bolna outbound trigger, custom tool endpoints, and post-call webhook work end-to-end', async () => {
  const ctx = await startTestServer('bolna');
  try {
    // 1. Health check shows bolna as active voice provider
    const healthRes = await fetch(`${ctx.baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.voiceProvider, 'bolna');

    // 2. Trigger Bolna outbound call for an ad-form lead
    const triggerRes = await fetch(`${ctx.baseUrl}/api/leads/trigger-outbound`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Aarav',
        phone: '9876543210',
        interestedCourse: 'Wildlife Photography',
      }),
    });
    assert.equal(triggerRes.status, 200);
    const triggerData = await triggerRes.json();
    assert.equal(triggerData.triggered, 1);
    assert.equal(triggerData.results[0].call.provider, 'mock-bolna');

    // 3. Bolna Custom Function: fetch course details mid-call
    const courseRes = await fetch(`${ctx.baseUrl}/api/tools/courses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'candid' }),
    });
    assert.equal(courseRes.status, 200);
    const courseData = await courseRes.json();
    assert.equal(courseData.courses[0].id, 'candid');

    // 4. Bolna Custom Function: send WhatsApp registration link mid-call
    const waRes = await fetch(`${ctx.baseUrl}/api/tools/whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone: '9876543210',
        name: 'Aarav',
        courseName: 'Wildlife Photography',
      }),
    });
    assert.equal(waRes.status, 200);
    const waData = await waRes.json();
    assert.equal(waData.ok, true);
    assert.ok(waData.registrationUrl.includes('Wildlife%20Photography'));

    // 5. Bolna webhook ignores non-terminal status
    const ringingRes = await fetch(`${ctx.baseUrl}/api/voice/bolna-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'exec-123',
        status: 'in-progress',
        user_number: '+919876543210',
      }),
    });
    const ringingData = await ringingRes.json();
    assert.equal(ringingData.skipped, true);

    // 6. Bolna webhook processes completed status & updates CRM
    const webhookPayload = {
      id: 'exec-123',
      status: 'completed',
      user_number: '+919876543210',
      conversation_duration: 64,
      extracted_data: {
        General: {
          'Call Summary': { subjective: 'Caller wants weekend wildlife batch and got link.' },
          'Lead Qualification': { objective: 'Interested', confidence: 0.96 },
        },
      },
    };

    const doneRes = await fetch(`${ctx.baseUrl}/api/voice/bolna-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(webhookPayload),
    });
    assert.equal(doneRes.status, 200);
    const doneData = await doneRes.json();
    assert.equal(doneData.lead.status, 'qualified');
    assert.equal(doneData.lead.whatsappSent, true);

    // 7. Duplicate webhook delivery is idempotent
    await fetch(`${ctx.baseUrl}/api/voice/bolna-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(webhookPayload),
    });
    const leadsRes = await fetch(`${ctx.baseUrl}/api/leads?status=qualified`);
    const leadsData = await leadsRes.json();
    assert.equal(leadsData.leads.length, 1);
    assert.equal(
      leadsData.leads[0].callHistory.filter((c) => c.callId === 'exec-123').length,
      1
    );
  } finally {
    ctx.close();
  }
});

test('Vapi webhook fallback still works when VOICE_PROVIDER=vapi', async () => {
  const ctx = await startTestServer('vapi');
  try {
    const assistantRes = await fetch(`${ctx.baseUrl}/api/voice/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          type: 'assistant-request',
          call: { type: 'inboundPhoneCall', customer: { number: '+919876543210' } },
        },
      }),
    });
    assert.equal(assistantRes.status, 200);
    const assistantData = await assistantRes.json();
    assert.ok(assistantData.assistant.firstMessage.includes('Pixel Sreeni'));
  } finally {
    ctx.close();
  }
});
