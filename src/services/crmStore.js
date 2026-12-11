import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export const VALID_STATUSES = new Set([
  'new',
  'calling',
  'qualified',
  'not_interested',
  'callback_requested',
  'registered',
  'no_answer',
]);

export function normalizePhone(phone) {
  if (!phone) return '';
  const cleaned = String(phone).replace(/[^\d+]/g, '');
  if (!cleaned) return '';
  // Default 10-digit Indian mobile numbers to +91 if no country code provided
  if (/^\d{10}$/.test(cleaned)) return `+91${cleaned}`;
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

export class CrmStore {
  constructor(filePath = resolve(process.cwd(), 'data', 'leads.json')) {
    this.filePath = filePath;
    mkdirSync(dirname(this.filePath), { recursive: true });
    if (!existsSync(this.filePath)) {
      writeFileSync(this.filePath, JSON.stringify({ leads: [] }, null, 2), 'utf8');
    }
  }

  _read() {
    const raw = readFileSync(this.filePath, 'utf8');
    return JSON.parse(raw);
  }

  _write(data) {
    writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf8');
  }

  listLeads({ status } = {}) {
    const { leads } = this._read();
    if (!status) return leads;
    return leads.filter((l) => l.status === status);
  }

  findLead(idOrPhone) {
    const { leads } = this._read();
    const normalized = normalizePhone(idOrPhone);
    return (
      leads.find((l) => l.id === idOrPhone || (normalized && l.phone === normalized)) || null
    );
  }

  upsertLead({ name, phone, interestedCourse = '', source = 'ad_form' }) {
    const normalizedPhone = normalizePhone(phone);
    if (!normalizedPhone) {
      throw new Error('A valid phone number is required');
    }

    const db = this._read();
    const now = new Date().toISOString();
    let lead = db.leads.find((l) => l.phone === normalizedPhone);

    if (lead) {
      if (name) lead.name = name;
      if (interestedCourse) lead.interestedCourse = interestedCourse;
      if (source) lead.source = source;
      lead.updatedAt = now;
    } else {
      lead = {
        id: randomUUID(),
        name: name || 'Unknown Caller',
        phone: normalizedPhone,
        interestedCourse,
        source,
        status: 'new',
        whatsappSent: false,
        callHistory: [],
        notes: '',
        createdAt: now,
        updatedAt: now,
      };
      db.leads.push(lead);
    }

    this._write(db);
    return lead;
  }

  updateLeadStatus(idOrPhone, { status, notes, summary, callId, interestedCourse, whatsappSent } = {}) {
    if (status && !VALID_STATUSES.has(status)) {
      throw new Error(`Invalid status "${status}". Allowed: ${[...VALID_STATUSES].join(', ')}`);
    }

    const db = this._read();
    const normalized = normalizePhone(idOrPhone);
    let lead = db.leads.find((l) => l.id === idOrPhone || (normalized && l.phone === normalized));

    const now = new Date().toISOString();
    if (!lead) {
      if (!normalized) throw new Error(`Lead not found: ${idOrPhone}`);
      lead = {
        id: randomUUID(),
        name: 'Inbound Caller',
        phone: normalized,
        interestedCourse: interestedCourse || '',
        source: 'inbound_call',
        status: status || 'new',
        whatsappSent: Boolean(whatsappSent),
        callHistory: [],
        notes: notes || '',
        createdAt: now,
        updatedAt: now,
      };
      db.leads.push(lead);
    } else {
      if (status) lead.status = status;
      if (interestedCourse) lead.interestedCourse = interestedCourse;
      if (notes) lead.notes = notes;
      if (typeof whatsappSent === 'boolean') lead.whatsappSent = whatsappSent;
      lead.updatedAt = now;
    }

    if (summary || callId) {
      const existingEntry = callId
        ? lead.callHistory.find((entry) => entry.callId === callId && entry.summary === (summary || ''))
        : null;
      if (!existingEntry) {
        lead.callHistory.push({
          callId: callId || randomUUID(),
          summary: summary || '',
          status: lead.status,
          timestamp: now,
        });
      }
    }

    this._write(db);
    return lead;
  }
}
