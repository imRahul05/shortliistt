// Learn from the user's own edits to autofilled forms. 100% local: kept in chrome.storage.local as `fieldMemory`.
//
// When the user changes or clears a field Shortlist filled, or types into one it skipped, the page sends
// { host, label, key, from, to, controlType }. Next time the same field (same label on the same site, or a
// short single-line answer for the same label on any site) gets the user's value, or is left empty when
// the user cleared it. Works with or without AI: learned values are applied before AI mapping, so AI
// never overrides a correction.
//
// The injected autofill scripts carry their own copy of normFieldLabel and SENSITIVE_FIELD_RE (they must be
// self-contained); test/run.mjs checks that the copies agree.

export const MAX_ENTRIES = 400;

/** Fields whose values are never learned: secrets, government ids, bank and card numbers, dates of birth. */
export const SENSITIVE_FIELD_RE = /password|passcode|\bssn\b|social security|passport|aadhaa?r|\bpan\b|national id|tax id|\btin\b|iban|swift|account (number|no)|routing|card number|credit card|debit card|\bcvv\b|\bcvc\b|security code|\botp\b|one[- ]time|verification code|captcha|date of birth|\bdob\b|birth ?date/i;

/** Stable signature of a field label: lower case, no required-star, digits or punctuation. */
export function normFieldLabel(label = '') {
  return String(label || '').toLowerCase().replace(/\*/g, ' ').replace(/[0-9]+/g, ' ').replace(/[^a-z\u00c0-\u024f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

const clip = (s, n) => String(s ?? '').trim().slice(0, n);
const canGoGlobal = (to, controlType) => controlType !== 'textarea' && to.length <= 80 && !/\n/.test(to);

/**
 * Returns a new memory with this correction recorded (the input is not changed).
 * kind: 'changed' (Shortlist's value was edited), 'cleared' (emptied: skip next time), 'typed' (filled a field Shortlist skipped).
 */
export function recordCorrection(memory = {}, c = {}, now = Date.now()) {
  const host = clip(c.host, 120).toLowerCase();
  const label = clip(c.label, 80);
  const sig = normFieldLabel(label);
  if (!host || !sig || sig.length < 2 || SENSITIVE_FIELD_RE.test(label)) return memory;
  const from = clip(c.from, 300), to = clip(c.to, 2000);
  if (from === to) return memory;
  const kind = from ? (to ? 'changed' : 'cleared') : 'typed';
  if (kind === 'typed' && !to) return memory;
  const next = { ...memory };
  const k = `${host}|${sig}`;
  const prev = next[k];
  next[k] = {
    host, label, sig, key: clip(c.key, 30) || prev?.key || '',
    controlType: clip(c.controlType, 20),
    from: prev?.from || from, to, skip: !to, kind: prev?.kind === 'typed' && kind !== 'typed' ? prev.kind : kind,
    count: (prev?.count || 0) + 1, at: now,
  };
  if (!to || canGoGlobal(to, c.controlType)) {
    const g = `*|${sig}`;
    const pg = next[g];
    next[g] = { host: '*', label, sig, key: next[k].key, from: '', to, skip: !to, kind, count: (pg?.count || 0) + 1, at: now };
  } else if (next[`*|${sig}`]?.skip === false && next[`*|${sig}`].to !== to) {
    delete next[`*|${sig}`]; // a long, site-specific answer: don't reuse an older global one for this label
  }
  return prune(next);
}

function prune(mem) {
  const keys = Object.keys(mem);
  if (keys.length <= MAX_ENTRIES) return mem;
  const keep = keys.sort((a, b) => (mem[b].at || 0) - (mem[a].at || 0)).slice(0, MAX_ENTRIES);
  return Object.fromEntries(keep.map(k => [k, mem[k]]));
}

/** Compact form handed to the injected scripts: { "host|sig": { v, skip } } plus "*|sig" entries for any site. */
export function learnedForInjection(memory = {}) {
  const out = {};
  for (const [k, e] of Object.entries(memory || {})) {
    if (!e || typeof e !== 'object') continue;
    out[k] = e.skip ? { skip: true } : { v: String(e.to || '') };
  }
  return out;
}

/** What the page script does for one field: site entry first, then the any-site entry. */
export function lookupLearned(learned = {}, host = '', label = '') {
  const sig = normFieldLabel(label);
  if (!sig) return null;
  return learned[`${String(host).toLowerCase()}|${sig}`] || learned[`*|${sig}`] || null;
}

/** Forget one learned field (its site entry and, when no other site uses it, the any-site entry). */
export function forgetEntry(memory = {}, key = '') {
  const next = { ...memory };
  const e = next[key];
  delete next[key];
  if (e && e.host !== '*' && !Object.values(next).some(x => x.host !== '*' && x.sig === e.sig)) delete next[`*|${e.sig}`];
  return next;
}

/** Job-board / ATS part of a host (e.g. acme.wd5.myworkdayjobs.com -> myworkdayjobs.com), so a report doesn't show where you applied. */
export function reportHost(host = '') {
  const parts = String(host).toLowerCase().replace(/^www\./, '').split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const two = parts.slice(-2).join('.');
  return /^(co|com|org|net|ac|gov)\.[a-z]{2}$/.test(two) ? parts.slice(-3).join('.') : two;
}

const KEY_NAMES = {
  first: 'first name', last: 'last name', full: 'full name', middle: 'middle name', preferred: 'preferred name', otherName: 'other name',
  email: 'email', phone: 'phone', city: 'city', country: 'country', location: 'location', title: 'job title', company: 'company',
  years: 'years of experience', notice: 'notice period', salary: 'expected salary', currentSalary: 'current salary',
  school: 'school', degree: 'degree', field: 'field of study', gradYear: 'graduation year', source: 'job source',
  linkedin: 'LinkedIn', github: 'GitHub', website: 'website', screening: 'a screening answer', learned: 'a learned answer',
};

/**
 * Text the user can choose to send to the developer as a GitHub issue. It lists only fields where Shortlist's
 * own value was wrong (changed or cleared): the job board's domain, the field's label and what Shortlist put there.
 * Never the user's values, names, contacts, resume text or the company's own site.
 */
export function buildFieldReport(memory = {}) {
  const rows = Object.values(memory || {})
    .filter(e => e && e.host !== '*' && (e.kind === 'changed' || e.kind === 'cleared') && e.key && e.label.length <= 60)
    .sort((a, b) => (b.count || 0) - (a.count || 0))
    .slice(0, 40);
  if (!rows.length) return '';
  const lines = rows.map(e => `- ${reportHost(e.host)} · "${e.label.replace(/["\n]/g, ' ')}" · Shortlist filled it as ${KEY_NAMES[e.key] || e.key} · I ${e.kind === 'cleared' ? 'cleared it' : 'changed it'}${e.count > 1 ? ` (${e.count}×)` : ''}`);
  return ['Autofill mistakes I corrected (no values, only field labels and job-board domains):', '', ...lines].join('\n');
}
