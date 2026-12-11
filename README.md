# Pixel Sreeni Voice AI Agent (Bolna + WhatsApp + CRM)

Backend service for **Pixel Sreeni Photography Institute** powered by **Bolna AI** (`bolna-ai/bolna`), handling:
1. **Inbound calls** when Sreeni is shooting at an event (answers course questions & qualifies callers).
2. **Outbound calls** to ad contact-form leads (`POST /api/leads/trigger-outbound`).
3. **CRM lead tracking** (`data/leads.json`, filterable by `qualified`, `not_interested`, `callback_requested`, `registered`).
4. **WhatsApp registration links** sent automatically during the call (`mock`, `meta`, or `twilio`).

## Quick Start (Local)

```bash
cp .env.example .env
npm test
npm start
```

Server runs on `http://localhost:3000` (zero external npm dependencies required, Node.js >= 20).

## Key Endpoints

- `GET /health` — Health and provider configuration status (`VOICE_PROVIDER=bolna` by default).
- `GET /api/courses?q=wildlife` — Returns Pixel Sreeni photography courses from `data/courses.json`.
- `GET /api/leads?status=qualified` — Lists CRM leads (filterable by status so Sreeni only calls hot leads).
- `POST /api/leads` — Add/update a lead from an ad form.
- `POST /api/leads/trigger-outbound` — Save lead(s) and trigger outbound AI call(s) via Bolna (`https://api.bolna.ai/call`).
  ```json
  {
    "name": "Aarav",
    "phone": "9876543210",
    "interestedCourse": "Wildlife Photography"
  }
  ```
- **Bolna Custom Functions (mid-call tools):**
  - `POST /api/tools/courses` — Fetch course details (`{ "query": "wildlife" }`)
  - `POST /api/tools/whatsapp` — Send WhatsApp registration link (`{ "phone": "...", "name": "...", "courseName": "..." }`)
  - `POST /api/tools/lead-status` — Update CRM status (`{ "phone": "...", "status": "qualified", "summary": "..." }`)
- **Bolna Post-Call Webhook:**
  - `POST /api/voice/bolna-webhook` — Receives call transcript & `extracted_data` when a call completes and updates the CRM idempotently.

## Connecting Bolna Dashboard to This Server

1. Expose this server publicly (e.g., `ngrok http 3000` or deploy to Render/Railway).
2. In your **Bolna Agent** (`https://platform.bolna.ai`):
   - Paste the system prompt generated from `src/prompts/systemPrompt.js` (or customize it in Bolna Agent Studio).
   - Add **Custom Functions** pointing to `<BASE_URL>/api/tools/courses`, `<BASE_URL>/api/tools/whatsapp`, and `<BASE_URL>/api/tools/lead-status`.
   - Under **Extractions / Webhook Configuration**, set the webhook URL to `<BASE_URL>/api/voice/bolna-webhook` and enable **Call Summary** + **Lead Qualification** extraction.
3. Put `BOLNA_API_KEY`, `BOLNA_AGENT_ID`, and `WHATSAPP_PROVIDER=meta` (or `twilio`) in `.env`.
