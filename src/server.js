import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { getConfig } from './config.js';
import { CrmStore } from './services/crmStore.js';
import { WhatsAppService } from './services/whatsappService.js';
import { loadCourses, findCourses } from './services/courseService.js';
import { VapiService, buildAssistantConfig } from './services/vapiService.js';
import { BolnaService, isTerminalBolnaStatus, parseBolnaWebhook } from './services/bolnaService.js';

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

async function executeToolCall({ name, args, callerPhone, coursesData, crm, whatsapp }) {
  if (name === 'get_course_details') {
    const matches = findCourses(coursesData, args?.query);
    return {
      institute: coursesData.institute.name,
      courses: matches,
    };
  }

  if (name === 'send_whatsapp_registration_link') {
    const phone = args?.phone || callerPhone;
    const result = await whatsapp.sendRegistrationLink({
      phone,
      name: args?.name,
      courseName: args?.courseName,
      registrationUrl: coursesData.institute.registrationUrl,
    });
    crm.updateLeadStatus(phone, {
      whatsappSent: true,
      interestedCourse: args?.courseName || undefined,
    });
    return result;
  }

  if (name === 'update_lead_status') {
    const phone = args?.phone || callerPhone;
    const updated = crm.updateLeadStatus(phone, {
      status: args?.status,
      interestedCourse: args?.interestedCourse,
      summary: args?.summary,
    });
    return { ok: true, lead: updated };
  }

  return { error: `Unknown tool: ${name}` };
}

export function createApp({
  config = getConfig(),
  crm = new CrmStore(),
  coursesData = loadCourses(),
  whatsapp = new WhatsAppService(config),
  vapi = new VapiService(config, coursesData),
  bolna = new BolnaService(config),
} = {}) {
  const voiceDialer = config.voiceProvider === 'vapi' ? vapi : bolna;

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const method = req.method || 'GET';

      if (method === 'GET' && url.pathname === '/health') {
        return sendJson(res, 200, {
          ok: true,
          service: 'pixel-sreeni-voice-ai',
          voiceProvider: config.voiceProvider,
          whatsappProvider: config.whatsappProvider,
          bolnaConfigured: Boolean(config.bolnaApiKey && config.bolnaAgentId),
          vapiConfigured: Boolean(config.vapiApiKey && config.vapiPhoneNumberId),
        });
      }

      if (method === 'GET' && url.pathname === '/api/courses') {
        const query = url.searchParams.get('q') || '';
        return sendJson(res, 200, {
          institute: coursesData.institute,
          courses: findCourses(coursesData, query),
        });
      }

      if (method === 'GET' && url.pathname === '/api/leads') {
        const status = url.searchParams.get('status') || undefined;
        return sendJson(res, 200, { leads: crm.listLeads({ status }) });
      }

      if (method === 'POST' && url.pathname === '/api/leads') {
        const body = await readJsonBody(req);
        const lead = crm.upsertLead(body);
        return sendJson(res, 201, { lead });
      }

      if (method === 'POST' && url.pathname === '/api/leads/trigger-outbound') {
        const body = await readJsonBody(req);
        const items = Array.isArray(body.leads) ? body.leads : [body];
        const results = [];

        for (const item of items) {
          const lead = crm.upsertLead({ ...item, source: item.source || 'ad_form' });
          const call = await voiceDialer.createOutboundCall({ lead });
          crm.updateLeadStatus(lead.id, { status: 'calling', callId: call.callId });
          results.push({ leadId: lead.id, phone: lead.phone, call });
        }

        return sendJson(res, 200, { triggered: results.length, results });
      }

      // Direct Custom Function endpoints for Bolna mid-call tool calling
      if (method === 'POST' && url.pathname === '/api/tools/courses') {
        const body = await readJsonBody(req);
        const result = await executeToolCall({
          name: 'get_course_details',
          args: body,
          coursesData,
          crm,
          whatsapp,
        });
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && url.pathname === '/api/tools/whatsapp') {
        const body = await readJsonBody(req);
        const result = await executeToolCall({
          name: 'send_whatsapp_registration_link',
          args: body,
          callerPhone: body.user_number || body.phone || '',
          coursesData,
          crm,
          whatsapp,
        });
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && url.pathname === '/api/tools/lead-status') {
        const body = await readJsonBody(req);
        const result = await executeToolCall({
          name: 'update_lead_status',
          args: body,
          callerPhone: body.user_number || body.phone || '',
          coursesData,
          crm,
          whatsapp,
        });
        return sendJson(res, 200, result);
      }

      // Bolna post-call webhook
      if (method === 'POST' && url.pathname === '/api/voice/bolna-webhook') {
        const payload = await readJsonBody(req);
        const parsed = parseBolnaWebhook(payload);

        if (!isTerminalBolnaStatus(parsed.callStatus)) {
          return sendJson(res, 200, { ok: true, skipped: true, status: parsed.callStatus });
        }

        if (parsed.phone) {
          const lead = crm.updateLeadStatus(parsed.phone, {
            status: parsed.leadStatus,
            interestedCourse: parsed.interestedCourse,
            summary: parsed.summary,
            callId: parsed.executionId,
          });
          return sendJson(res, 200, { ok: true, lead });
        }

        return sendJson(res, 200, { ok: true, ignored: 'missing user_number' });
      }

      // Vapi server webhook (optional alternative)
      if (method === 'POST' && url.pathname === '/api/voice/webhook') {
        const payload = await readJsonBody(req);
        const message = payload.message || payload;
        const type = message.type;
        const callerPhone = message.call?.customer?.number || payload.customer?.number || '';

        if (type === 'assistant-request') {
          const existingLead = callerPhone ? crm.findLead(callerPhone) : null;
          const direction = message.call?.type === 'outboundPhoneCall' ? 'outbound' : 'inbound';
          const assistant = buildAssistantConfig(coursesData, config, {
            direction,
            leadName: existingLead?.name || '',
            interestedCourse: existingLead?.interestedCourse || '',
          });
          return sendJson(res, 200, { assistant });
        }

        if (type === 'tool-calls') {
          const toolCalls = message.toolCallList || message.toolCalls || [];
          const results = [];

          for (const tc of toolCalls) {
            const fnName = tc.function?.name || tc.name;
            const rawArgs = tc.function?.arguments ?? tc.arguments ?? {};
            const args = typeof rawArgs === 'string' ? JSON.parse(rawArgs) : rawArgs;
            const output = await executeToolCall({
              name: fnName,
              args,
              callerPhone,
              coursesData,
              crm,
              whatsapp,
            });
            results.push({
              toolCallId: tc.id,
              result: JSON.stringify(output),
            });
          }

          return sendJson(res, 200, { results });
        }

        if (type === 'end-of-call-report') {
          if (callerPhone) {
            crm.updateLeadStatus(callerPhone, {
              callId: message.call?.id,
              summary: message.summary || message.analysis?.summary || 'Call completed',
            });
          }
          return sendJson(res, 200, { ok: true });
        }

        return sendJson(res, 200, { ok: true, ignoredType: type || 'unknown' });
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      return sendJson(res, 400, { error: err.message || 'Bad request' });
    }
  });
}

// Start server only when executed directly
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = getConfig();
  const server = createApp({ config });
  server.listen(config.port, () => {
    console.log(`Pixel Sreeni Voice AI server listening on http://localhost:${config.port} (provider: ${config.voiceProvider})`);
  });
}

