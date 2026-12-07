// Optional on-device AI via a local OpenAI-compatible server (Apple MLX, LM Studio, Ollama)
// or Chrome's built-in Prompt API (Gemini Nano). Free, local, no API key.
// Everything in Shortlist works without it; AI only adds rewriting/insights when available.

import { WRITING_GUIDE, candidateFacts, fillValues, cleanAI, sanitizeCompany } from './ai-guide.js';

export const DEFAULT_LOCAL_URLS = [
  'http://127.0.0.1:8080/v1',
  'http://127.0.0.1:1234/v1',
  'http://127.0.0.1:11434/v1',
];

const LM = () => globalThis.LanguageModel || globalThis.ai?.languageModel || null;
const IO = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
const inIframe = () => {
  try { return typeof window !== 'undefined' && window.top !== window && typeof chrome !== 'undefined' && !!chrome.runtime?.sendMessage; }
  catch { return true; }
};
async function proxyAI(payload) {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage({ type: 'ai-proxy', ...payload }, res => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (!res || res.ok === false) return reject(new Error(res?.error || 'AI proxy failed'));
        resolve(res);
      });
    } catch (e) { reject(e); }
  });
}

function normBaseUrl(url = '') {
  const s = String(url || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  return /\/v1$/i.test(s) ? s : `${s}/v1`;
}

export function shortModelName(id = '') {
  const raw = String(id || '').trim();
  if (!raw) return '';
  const base = raw.split('/').pop() || raw;
  const cleaned = base
    .replace(/:latest$/i, '')
    .replace(/(?:^|[-_:])(?:it|instruct|4bit|8bit|6bit|5bit|3bit|2bit|q\d[\w.]*|fp16|bf16|fp8|gguf|mlx)(?=$|[-_:])/gi, '')
    .replace(/[-_:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return base;
  return cleaned
    .split(' ')
    .filter(Boolean)
    .map(w => (/^\d+(?:\.\d+)?[bm]$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ');
}

async function readAISettings() {
  const defaults = {
    useAI: true,
    aiProvider: 'auto',
    localAI: { baseUrl: DEFAULT_LOCAL_URLS[0], model: '', noThinking: true },
  };
  if (typeof chrome === 'undefined' || !chrome?.storage?.local?.get) return defaults;
  try {
    const { settings = {} } = await chrome.storage.local.get('settings');
    const aiProvider = ['auto', 'local', 'chrome'].includes(settings.aiProvider) ? settings.aiProvider : 'auto';
    const loc = settings.localAI || {};
    return {
      useAI: settings.useAI !== false,
      aiProvider,
      localAI: {
        baseUrl: typeof loc.baseUrl === 'string' && loc.baseUrl.trim() ? loc.baseUrl.trim() : DEFAULT_LOCAL_URLS[0],
        model: typeof loc.model === 'string' ? loc.model.trim() : '',
        noThinking: loc.noThinking !== false,
      },
    };
  } catch {
    return defaults;
  }
}

let localProbeCache = null;
const PROBE_TTL_MS = 12000;

export function clearLocalAICache() {
  localProbeCache = null;
}

export async function probeLocalAI(baseUrl = '', { autoDiscover = false, timeoutMs = 1600 } = {}) {
  const fallbackUrl = normBaseUrl(baseUrl || DEFAULT_LOCAL_URLS[0]);
  if (inIframe()) {
    try {
      const r = await proxyAI({ op: 'probe', baseUrl, autoDiscover });
      const p = r?.probe || r;
      const models = Array.isArray(p?.models) ? p.models : [];
      return {
        ok: !!p?.ok,
        baseUrl: p?.baseUrl || fallbackUrl,
        models,
        activeModel: p?.activeModel || models[0] || '',
      };
    } catch {
      return { ok: false, baseUrl: fallbackUrl, models: [], activeModel: '' };
    }
  }

  if (!autoDiscover && localProbeCache && localProbeCache.key === fallbackUrl && Date.now() - localProbeCache.at < PROBE_TTL_MS) {
    return localProbeCache.res;
  }

  const candidates = autoDiscover
    ? [...new Set([baseUrl, ...DEFAULT_LOCAL_URLS].map(normBaseUrl).filter(Boolean))]
    : [fallbackUrl].filter(Boolean);

  for (const norm of candidates) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${norm}/models`, { method: 'GET', signal: ctrl.signal });
      if (!res.ok) continue;
      const data = await res.json();
      const models = Array.isArray(data?.data)
        ? data.data.map(m => m?.id).filter(Boolean)
        : Array.isArray(data?.models)
          ? data.models.map(m => m?.name || m?.model || m?.id).filter(Boolean)
          : [];
      const result = { ok: true, baseUrl: norm, models, activeModel: models[0] || '' };
      if (!autoDiscover) localProbeCache = { key: fallbackUrl, at: Date.now(), res: result };
      return result;
    } catch { /* try next candidate */ }
    finally { clearTimeout(timer); }
  }

  const fail = { ok: false, baseUrl: fallbackUrl, models: [], activeModel: '' };
  if (!autoDiscover) localProbeCache = { key: fallbackUrl, at: Date.now(), res: fail };
  return fail;
}

async function localAvailability() {
  const lm = LM();
  if (!lm) return 'unsupported';
  try {
    if (lm.availability) return await lm.availability(IO);
    if (lm.capabilities) {
      const c = await lm.capabilities();
      return c.available === 'readily' ? 'available' : c.available === 'after-download' ? 'downloadable' : 'unavailable';
    }
  } catch {
    try { return await lm.availability(); } catch { /* fallthrough */ }
  }
  return 'unavailable';
}

export async function getActiveAIEngine() {
  if (inIframe()) {
    try {
      const r = await proxyAI({ op: 'engine' });
      const eng = r?.engine || r;
      if (eng?.provider) {
        return {
          provider: eng.provider,
          state: eng.state || 'unavailable',
          model: eng.model || '',
          label: eng.label || '',
          baseUrl: eng.baseUrl || '',
        };
      }
    } catch { /* fallthrough */ }
  }

  const { useAI, aiProvider, localAI } = await readAISettings();
  if (!useAI) return { provider: 'none', state: 'unsupported', model: '', label: 'AI off', baseUrl: '' };

  if (aiProvider === 'auto' || aiProvider === 'local') {
    const probe = await probeLocalAI(localAI.baseUrl);
    if (probe.ok) {
      const model = (localAI.model && probe.models.includes(localAI.model))
        ? localAI.model
        : (localAI.model || probe.activeModel);
      return {
        provider: 'local',
        state: 'available',
        model,
        label: shortModelName(model) || 'Local AI',
        baseUrl: probe.baseUrl,
      };
    }
    if (aiProvider === 'local') {
      return {
        provider: 'local',
        state: 'unavailable',
        model: localAI.model || '',
        label: 'Local AI offline',
        baseUrl: probe.baseUrl,
      };
    }
  }

  const state = await localAvailability();
  return {
    provider: 'chrome',
    state,
    model: 'Gemini Nano',
    label: state === 'available' ? 'AI ready' : '',
    baseUrl: '',
  };
}

/** 'unsupported' | 'unavailable' | 'downloadable' | 'downloading' | 'available' */
export async function aiAvailability() {
  return (await getActiveAIEngine()).state;
}

export const AI_LABEL = {
  unsupported: 'Rule-based mode (this Chrome has no built-in AI)',
  unavailable: 'Rule-based mode (built-in AI not available on this device)',
  downloadable: 'AI available — one-time setup download',
  downloading: 'AI is downloading…',
  available: 'AI ready (Chrome built-in Gemini Nano)',
};

async function createSession(system, { onProgress, signal } = {}) {
  const lm = LM();
  if (!lm) throw new Error('Built-in AI is not available in this browser.');
  const opts = {
    ...IO, signal,
    initialPrompts: [{ role: 'system', content: system }],
    monitor(m) { m.addEventListener('downloadprogress', e => onProgress?.(e.loaded)); },
  };
  try { return await lm.create(opts); }
  catch (e) {
    if (e?.name === 'NotSupportedError' || /language|expected/i.test(e?.message || '')) {
      delete opts.expectedInputs; delete opts.expectedOutputs;
      return lm.create(opts);
    }
    throw e;
  }
}

async function askLocal(system, prompt, { schema, fill, onChunk, signal, engine, noThinking = true } = {}) {
  const body = {
    model: engine.model,
    messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
    temperature: schema ? 0.1 : 0.35,
    max_tokens: 1200,
    ...(noThinking ? { chat_template_kwargs: { enable_thinking: false } } : {}),
  };
  const res = await fetch(`${engine.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(`Local AI request failed (${res.status})`);
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content ?? data?.choices?.[0]?.message?.reasoning ?? '';
  const text = String(content)
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  const result = fill ? cleanAI(text, fill) : text;
  onChunk?.(result);
  return result;
}

export async function ask(system, prompt, { onChunk, schema, signal, onProgress, fill } = {}) {
  const out = t => (fill ? cleanAI(t, fill) : t);
  if (inIframe()) {
    const r = await proxyAI({ op: 'ask', system, prompt, schema, fill });
    const text = String(r.text || '');
    if (text) onChunk?.(text);
    return text;
  }
  const [engine, settings] = await Promise.all([getActiveAIEngine(), readAISettings()]);
  if (engine.provider === 'local' && engine.state === 'available') {
    return askLocal(system, prompt, {
      schema, fill, onChunk, signal, engine,
      noThinking: settings.localAI?.noThinking !== false,
    });
  }
  if (settings.aiProvider === 'local' && engine.state !== 'available') {
    throw new Error('Local AI server is offline.');
  }
  const s = await createSession(system, { onProgress, signal });
  try {
    if (schema) return await s.prompt(prompt, { responseConstraint: schema, signal });
    if (onChunk && s.promptStreaming) {
      let acc = '';
      for await (const c of s.promptStreaming(prompt, { signal })) {
        acc = acc && c.startsWith(acc) ? c : acc + c; // handles both cumulative (old) and delta (new) chunks
        onChunk(out(acc));
      }
      return out(acc);
    }
    return out(await s.prompt(prompt, { signal }));
  } finally { s.destroy?.(); }
}

export const downloadModel = async onProgress => {
  if (inIframe() && (await localAvailability()) === 'unavailable') {
    await proxyAI({ op: 'download' });
    return;
  }
  const s = await createSession('Ready.', { onProgress });
  s.destroy?.();
};

/* ---------------- Prompts ---------------- */

const SYSTEM = WRITING_GUIDE;

const clip = (s = '', n = 3500) => (s.length > n ? s.slice(0, n) + '\n…' : s);

function jobBrief(jobA, { includeCompany = false } = {}) {
  const lines = includeCompany ? jobA.lines : jobA.lines.filter(l => l.tier !== 'company');
  const keep = lines.map(l => l.text).join('\n');
  const co = sanitizeCompany(jobA.company);
  const coLine = co ? `COMPANY: ${co}` : 'COMPANY: unknown (infer only if explicitly stated in the job description; never name the job board)';
  return `JOB TITLE: ${jobA.title || 'n/a'}\n${coLine}\nJOB DESCRIPTION:\n${clip(keep, includeCompany ? 3600 : 3200)}`;
}
const matchBrief = m => `RULE-BASED MATCH: ${m.score}/100. Matched skills: ${m.skills.filter(s => s.status === 'matched').map(s => s.name).join(', ') || 'none'}. Missing: ${m.skills.filter(s => s.status === 'missing').map(s => `${s.name} (${s.importance})`).join(', ') || 'none'}.`;

export function aiInsights({ jobA, resumeText, match, profile = {}, userPrompt = '' }, opts = {}) {
  const first = (profile.name || '').trim().split(/\s+/)[0];
  const extra = userPrompt.trim() ? `\n\nUSER'S SPECIFIC FOCUS / QUESTION: "${userPrompt.trim()}"\nAddress this directly while keeping every fact grounded in the resume and job text.` : '';
  return ask(SYSTEM, `${candidateFacts(profile, match)}\n\n${jobBrief(jobA, { includeCompany: true })}\n\nCANDIDATE RESUME:\n${clip(resumeText, 3000)}\n\n${matchBrief(match)}${extra}\n\nWrite to the candidate directly as "you"${first ? ` and address them as ${first} once, in the first sentence` : ''}. Give a short honest assessment in Markdown with these headings: **Fit** (2 sentences, mention the role and hiring company if known), **Strengths** (3 bullets, each tied to a requirement of this job), **Gaps** (up to 3 bullets), **Do this before applying** (3 specific bullets). Max 190 words.`, { ...opts, fill: fillValues(profile, jobA) });
}

export function aiSummary({ jobA, resumeText, match, profile = {} }, opts = {}) {
  return ask(SYSTEM, `${candidateFacts(profile, match)}\n\n${jobBrief(jobA)}\n\nCANDIDATE RESUME:\n${clip(resumeText, 3200)}\n\n${matchBrief(match)}\n\nWrite a 3-sentence professional resume summary tailored to this job. Lead with the candidate's real title and years of experience from CANDIDATE FACTS, mention the most relevant matched skills, and reflect the job's priorities. Only use facts from the resume. Output only the summary text: no quotes, no first-person pronouns, no name.`, { ...opts, fill: fillValues(profile, jobA) });
}

export async function aiBullets({ jobA, bullets }, opts = {}) {
  const schema = { type: 'object', properties: { bullets: { type: 'array', items: { type: 'string' } } }, required: ['bullets'] };
  const prompt = `${jobBrief(jobA)}\n\nRewrite each resume bullet below to better match this job: start with a strong action verb, surface relevant technologies that are ALREADY mentioned in the bullet, keep every fact and number unchanged, keep each under 30 words. Do not add new facts, numbers or placeholders.\nReturn JSON {"bullets": [...]} with exactly ${bullets.length} items in the same order.\n\nBULLETS:\n${bullets.map((b, i) => `${i + 1}. ${b}`).join('\n')}`;
  let raw;
  try { raw = await ask(SYSTEM, prompt, { ...opts, schema }); }
  catch { raw = await ask(SYSTEM, prompt, opts); }
  try {
    const j = JSON.parse(raw.replace(/^```(?:json)?|```$/g, '').trim());
    if (Array.isArray(j.bullets)) return j.bullets.map(b => cleanAI(String(b).replace(/^[-•*\d.\s]+/, '').trim()));
  } catch { /* fall back to line parsing */ }
  return raw.split('\n').map(l => cleanAI(l.replace(/^[-•*\d.\s]+/, '').trim())).filter(Boolean).slice(0, bullets.length);
}

export function aiCoverLetter({ jobA, resumeText, profile = {}, match, highlights = [], userPrompt = '' }, opts = {}) {
  const facts = candidateFacts(profile, match) + (highlights.length ? `\nMost relevant achievements:\n${highlights.map(h => '- ' + h).join('\n')}` : '');
  const extra = userPrompt.trim() ? `\n\nUSER'S SPECIFIC INSTRUCTIONS FOR THIS COVER LETTER: "${userPrompt.trim()}"\nFollow these instructions closely while staying grounded in the resume and job text.` : '';
  return ask(SYSTEM, `${jobBrief(jobA, { includeCompany: true })}\n\n${facts}\n\nFULL RESUME:\n${clip(resumeText, 3000)}${extra}\n\nWrite a tailored cover letter body (230-300 words, 4 short paragraphs):\n1. The exact role and hiring company (never name a job board like Wellfound or LinkedIn; if unknown, say "your team"), who the candidate is (title, years, current company) in one or two sentences.\n2. Two concrete achievements from the resume that map to the job's main requirements; keep their numbers.\n3. One relevant project or extra strength, and why it matters for this team (use only facts from the job text about the company).\n4. A short, confident close.\nStart with "Dear Hiring Manager," and end with "Sincerely," then ${profile.name ? `"${profile.name}"` : 'the candidate\'s name'} on its own line. Plain text, no headings, no placeholders.`, { ...opts, fill: fillValues(profile, jobA) });
}

export function aiAnswer({ jobA, resumeText, question, profile = {}, match = null }, opts = {}) {
  return ask(SYSTEM, `${candidateFacts(profile, match)}\n\n${jobA ? jobBrief(jobA, { includeCompany: true }) : ''}\n\nCANDIDATE RESUME:\n${clip(resumeText, 3200)}\n\nApplication form question: "${question}"\n\nWrite the candidate's answer in first person, 60-140 words, specific and grounded only in the resume and job text. Refer only to the actual hiring company from the job description (never the job board/platform such as Wellfound, LinkedIn, or Indeed); if the company name is unclear, say "your team" or "this role". If a detail is unknown, leave it out. Output only the answer.`, { ...opts, fill: fillValues(profile, jobA) });
}

export function aiShortAnswer({ jobA, resumeText, question, profile = {} }, opts = {}) {
  return ask(SYSTEM, `${candidateFacts(profile)}\n\n${jobA ? jobBrief(jobA, { includeCompany: true }) : ''}\n\nCANDIDATE RESUME:\n${clip(resumeText, 2800)}\n\nShort application form question: "${question}"\n\nWrite a concise, truthful answer (1-2 sentences or a clean comma-separated list of technologies, max 40 words) grounded ONLY in the candidate's resume and aligned with the job requirements. Never invent skills, numbers, salary or personal info not in the resume. Output ONLY the answer text, no quotes or labels.`, { ...opts, fill: fillValues(profile, jobA) });
}

/* ---------------- Structured extraction (AI layer on top of rule-based parsing) ---------------- */

async function askJSON(prompt, schema, opts = {}) {
  let raw;
  try { raw = await ask(SYSTEM, prompt, { ...opts, schema }); }
  catch { raw = await ask(SYSTEM, prompt + '\nReturn only JSON.', opts); }
  const m = String(raw).match(/\{[\s\S]*\}/);
  return JSON.parse(m ? m[0] : raw);
}

/** Resume -> {currentTitle, totalYears, skills[], roles[]}. Used to fill gaps the rule-based parser missed. */
export function aiParseResume(resumeText, opts) {
  const schema = {
    type: 'object',
    properties: {
      currentTitle: { type: 'string' },
      totalYears: { type: 'number' },
      skills: { type: 'array', items: { type: 'string' } },
      roles: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, company: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' } }, required: ['title', 'company', 'start', 'end'] } },
    },
    required: ['currentTitle', 'totalYears', 'skills', 'roles'],
  };
  const today = new Date().toISOString().slice(0, 7);
  return askJSON(`Today is ${today}. Extract from this resume:
- currentTitle: the most recent job title
- totalYears: total professional work experience in years (one decimal), counting "Present"/"Current" as ${today}; exclude education
- skills: every technical skill, tool, language, framework and platform mentioned (short canonical names, max 40)
- roles: each job with title, company, start and end as written (end "Present" if ongoing)
Use only what is written in the resume.

RESUME:
${clip(resumeText, 5000)}`, schema, opts);
}

/** Job description -> {mustHave[], niceToHave[], minYears}. Shown next to the deterministic score, never changes it. */
export function aiJobRequirements(jobA, opts) {
  const schema = {
    type: 'object',
    properties: {
      mustHave: { type: 'array', items: { type: 'string' } },
      niceToHave: { type: 'array', items: { type: 'string' } },
      minYears: { type: 'number' },
    },
    required: ['mustHave', 'niceToHave', 'minYears'],
  };
  return askJSON(`${jobBrief(jobA)}

List the concrete requirements of this job as short phrases (2-5 words each, e.g. "Kubernetes", "Payments domain experience", "On-call rotation"):
- mustHave: required skills, technologies, domain knowledge or certifications (max 12)
- niceToHave: preferred / bonus items (max 8)
- minYears: minimum years of experience required (0 if not stated)`, schema, opts);
}

const SENSITIVE_FIELD_RE = /\b(password|passcode|ssn|social\s*security|passport|credit\s*card|bank|ctc|salary|compensation)\b/i;

function hasExplicitProfileField(field, profile = {}) {
  if (!profile || typeof profile !== 'object') return false;
  const id = String(field?.id || '').trim();
  if (id && profile[id] != null && String(profile[id]).trim() !== '') return true;
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const targets = new Set([norm(id), norm(field?.label)].filter(Boolean));
  for (const [k, v] of Object.entries(profile)) {
    if (v == null || String(v).trim() === '') continue;
    if (targets.has(norm(k))) return true;
  }
  return false;
}

/**
 * Map up to 18 application form fields using the active AI engine.
 * Returns a plain object { [id]: value } containing only validated, grounded answers.
 */
export async function aiMapFormFields({ jobA, resumeText = '', profile = {}, fields = [] }, opts = {}) {
  if (!Array.isArray(fields) || !fields.length) return {};

  const safeFields = fields
    .filter(f => {
      if (!f || !f.id) return false;
      const probeText = `${f.label || ''} ${f.id || ''}`;
      if (SENSITIVE_FIELD_RE.test(probeText)) return hasExplicitProfileField(f, profile);
      return true;
    })
    .slice(0, 18);

  if (!safeFields.length) return {};

  const fieldById = new Map(safeFields.map(f => [String(f.id), f]));
  const extraProfileLines = Object.entries(profile || {})
    .filter(([k, v]) => {
      if (v == null || typeof v === 'object') return false;
      const sv = String(v).trim();
      if (!sv) return false;
      if (['name', 'targetTitle', 'currentCompany', 'yearsExperience', 'location', 'email'].includes(k)) return false;
      if (SENSITIVE_FIELD_RE.test(k) && !safeFields.some(f => hasExplicitProfileField(f, { [k]: v }))) return false;
      return true;
    })
    .map(([k, v]) => `${k}: ${String(v).trim()}`);

  const factsBlock = [candidateFacts(profile), extraProfileLines.length ? `EXTRA PROFILE FIELDS:\n${extraProfileLines.join('\n')}` : '']
    .filter(Boolean)
    .join('\n\n');

  const fieldLines = safeFields.map((f, i) => {
    const type = f.controlType ? ` (${f.controlType})` : '';
    const optList = Array.isArray(f.options) && f.options.length
      ? ` [options: ${f.options.slice(0, 30).join(' | ')}]`
      : '';
    return `${i + 1}. id="${f.id}" | ${f.label || f.id}${type}${optList}`;
  }).join('\n');

  const prompt = `${factsBlock}${jobA ? `\n\n${jobBrief(jobA, { includeCompany: true })}` : ''}

CANDIDATE RESUME:
${clip(resumeText, 3000)}

FORM FIELDS TO FILL:
${fieldLines}

Task: Answer ONLY the fields that can be answered truthfully from CANDIDATE FACTS, EXTRA PROFILE FIELDS, or CANDIDATE RESUME.
Rules:
- Return ONLY strict JSON: {"answers":[{"id":"<id>","value":"<exact answer or one of the provided options>"}]}.
- If a field has [options: ...], "value" MUST be an exact string from those options.
- Skip any field whose answer is unknown. Never invent facts, numbers, dates, or personal info.
- Keep text answers concise and directly usable in the form input.`;

  const schema = {
    type: 'object',
    properties: {
      answers: {
        type: 'array',
        items: {
          type: 'object',
          properties: { id: { type: 'string' }, value: { type: 'string' } },
          required: ['id', 'value'],
        },
      },
    },
    required: ['answers'],
  };

  let raw;
  try { raw = await ask(SYSTEM, prompt, { ...opts, schema }); }
  catch { raw = await ask(SYSTEM, prompt + '\nReturn only JSON.', opts); }

  let parsed;
  try {
    const m = String(raw || '').match(/\{[\s\S]*\}/);
    parsed = JSON.parse(m ? m[0] : String(raw || ''));
  } catch {
    return {};
  }

  const list = Array.isArray(parsed?.answers) ? parsed.answers : [];
  const fill = fillValues(profile, jobA);
  const out = {};

  for (const item of list) {
    const id = String(item?.id ?? '');
    const field = fieldById.get(id);
    if (!field) continue;
    const val = cleanAI(String(item?.value ?? '').trim(), fill).trim();
    if (!val) continue;

    if (Array.isArray(field.options) && field.options.length) {
      const lower = val.toLowerCase();
      const exact = field.options.find(o => String(o).trim().toLowerCase() === lower);
      if (exact !== undefined) out[id] = String(exact);
    } else {
      out[id] = val;
    }
  }

  return out;
}

/* ---------------- Tailoring: weave job keywords into real bullets, condense to fit ---------------- */

const BULLETS_SCHEMA = { type: 'object', properties: { edits: { type: 'array', items: { type: 'object', properties: { index: { type: 'number' }, text: { type: 'string' } }, required: ['index', 'text'] } } }, required: ['edits'] };

function parseEdits(raw) {
  try { const j = JSON.parse(String(raw).match(/\{[\s\S]*\}/)?.[0] || raw); if (Array.isArray(j.edits)) return j.edits; } catch { /* below */ }
  return [];
}

/**
 * Rewrite a few existing bullets so they naturally mention job keywords the work genuinely involved.
 * bullets: [{i, text}] (i = caller's id). Returns [{i, text}] proposals; the caller verifies and shows them for review.
 */
export async function aiWeave({ jobA, bullets, terms, profile = {} }, opts = {}) {
  const list = bullets.map((b, k) => `${k + 1}. ${b.text}`).join('\n');
  const prompt = `${jobBrief(jobA)}

JOB KEYWORDS MISSING FROM THE RESUME: ${terms.join(', ')}

RESUME BULLETS:
${list}

Task: rewrite some of these bullets so they naturally include the missing keywords, to help the resume pass keyword screening for this job.
Rules:
- Only add a keyword to a bullet whose work clearly relates to it (e.g. "scalable" fits a bullet about handling growth; "Kubernetes" only fits a bullet about deployment or containers). Skip keywords that fit nowhere.
- Keep every fact, number, technology and company in the original bullet. Do not invent results.
- Keep the same meaning and roughly the same length (max 32 words). Start with an action verb.
- Each keyword at most once across all bullets. Change at most ${Math.min(bullets.length, Math.max(3, terms.length))} bullets.
Return JSON {"edits":[{"index": <bullet number>, "text": "<rewritten bullet>"}]}.`;
  let raw;
  try { raw = await ask(SYSTEM, prompt, { ...opts, schema: BULLETS_SCHEMA }); }
  catch { raw = await ask(SYSTEM, prompt + '\nReturn only JSON.', opts); }
  return parseEdits(raw).map(e => ({ i: bullets[(e.index | 0) - 1]?.i, text: cleanAI(String(e.text || '').replace(/^[-•*\d.\s]+/, '').trim(), fillValues(profile, jobA)) })).filter(e => e.i != null && e.text);
}

/** Shorten bullets (keep facts and numbers) so the resume fits on fewer pages. */
export async function aiCondense({ jobA, bullets }, opts = {}) {
  const prompt = `${jobA ? jobBrief(jobA) + '\n\n' : ''}Shorten each resume bullet below to at most 18 words. Keep every number, technology and result, keep the action verb, drop filler words. Keep words that match the job.
Return JSON {"edits":[{"index": <bullet number>, "text": "<shorter bullet>"}]} with one item per bullet.

BULLETS:
${bullets.map((b, k) => `${k + 1}. ${b.text}`).join('\n')}`;
  let raw;
  try { raw = await ask(SYSTEM, prompt, { ...opts, schema: BULLETS_SCHEMA }); }
  catch { raw = await ask(SYSTEM, prompt + '\nReturn only JSON.', opts); }
  return parseEdits(raw).map(e => ({ i: bullets[(e.index | 0) - 1]?.i, text: cleanAI(String(e.text || '').replace(/^[-•*\d.\s]+/, '').trim()) })).filter(e => e.i != null && e.text);
}

/* ---------------- Summarizer API: job post in brief (falls back to the Prompt API) ---------------- */

const LANG = { expectedInputLanguages: ['en'], expectedContextLanguages: ['en'], outputLanguage: 'en' };
async function ready(api, opts) {
  if (!api?.availability) return false;
  try { return (await api.availability(opts)) === 'available'; } catch { try { return (await api.availability()) === 'available'; } catch { return false; } }
}
async function stream(it, onChunk) {
  let acc = '';
  for await (const c of it) { acc = acc && c.startsWith(acc) ? c : acc + c; onChunk?.(acc); }
  return acc;
}

/** Key points of a job post. Returns {text, engine: 'summarizer' | 'prompt'}. */
export async function summarizeJob(jobA, { onChunk, signal } = {}) {
  const body = clip(jobA.lines.filter(l => l.tier !== 'company').map(l => l.text).join('\n'), 6000);
  const S = globalThis.Summarizer;
  if (await ready(S, LANG)) {
    try {
      const s = await S.create({ type: 'key-points', format: 'markdown', length: 'short', signal, ...LANG,
        sharedContext: 'A job posting, summarized for a job seeker deciding whether to apply: what the role does, the must-have requirements, seniority, and location or work mode if stated.' });
      try {
        const co = sanitizeCompany(jobA.company);
        const context = `Role: ${jobA.title || 'n/a'}.${co ? ` Company: ${co}.` : ''}`;
        const text = s.summarizeStreaming && onChunk ? await stream(s.summarizeStreaming(body, { context, signal }), onChunk) : await s.summarize(body, { context, signal });
        if (text.trim()) return { text, engine: 'summarizer' };
      } finally { s.destroy?.(); }
    } catch (e) { if (e?.name === 'AbortError') throw e; /* fall back to the Prompt API */ }
  }
  const text = await ask(SYSTEM, `${jobBrief(jobA)}\n\nSummarize this job for a job seeker in 4 short Markdown bullets: what the role does, the must-have requirements, seniority/years, and location or work mode if stated. Max 70 words. Only facts from the job text.`, { onChunk, signal });
  return { text, engine: 'prompt' };
}

/* ---------------- Proofreader API: spelling, grammar, punctuation (falls back to the Prompt API) ---------------- */

const PROOF_SYSTEM = `You are a proofreader. Fix only spelling, grammar and punctuation mistakes.
Never rephrase, reorder, add or remove content. Keep technical terms, product names, numbers, Markdown markers (**, *, [text](url)) and every line break exactly as they are.
Output only the corrected text, with the same number of lines.`;

export async function proofreadAvailable() {
  return (await ready(globalThis.Proofreader, { expectedInputLanguages: ['en'] })) || (await aiAvailability()) === 'available';
}

const toks = s => s.split(/(\s+)/).filter(Boolean);
/** Word-level diff: corrected text as HTML with changed words wrapped in <mark>, plus the number of changed words. */
export function diffWords(a, b, esc = s => s) {
  const x = toks(a), y = toks(b), n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0, j = 0, html = '', rem = 0, add = 0;
  while (j < m) {
    if (i < n && x[i] === y[j]) { html += esc(y[j]); i++; j++; }
    else if (i < n && L[i + 1][j] >= L[i][j + 1]) { if (/\S/.test(x[i])) rem++; i++; }
    else { html += /\S/.test(y[j]) ? `<mark>${esc(y[j])}</mark>` : esc(y[j]); if (/\S/.test(y[j])) add++; j++; }
  }
  while (i < n) { if (/\S/.test(x[i])) rem++; i++; }
  return { html, changed: Math.max(rem, add) }; // a replaced word counts once
}

const markers = s => (s.match(/\*\*|\*|\[|\]\(|https?:\/\/\S+/g) || []).join('|');
/** A correction is safe if it keeps formatting markers and links and changes only a few words. */
function safeFix(a, b) {
  if (!b || a === b || markers(a) !== markers(b)) return false;
  const words = toks(a).filter(t => /\S/.test(t)).length;
  return diffWords(a, b).changed <= Math.max(3, Math.ceil(words * 0.3));
}

/**
 * Proofread lines of text. Returns {fixes: [{i, before, after}], engine}.
 * The whole list goes in one request; lines are matched back by position.
 */
export async function proofreadLines(lines, { signal } = {}) {
  const P = globalThis.Proofreader;
  let pr = null, engine = 'prompt';
  if (await ready(P, { expectedInputLanguages: ['en'] })) {
    try { pr = await P.create({ expectedInputLanguages: ['en'], signal }); engine = 'proofreader'; } catch (e) { if (e?.name === 'AbortError') throw e; }
  }
  const run = async t => (pr ? ((r => r.correctedInput ?? r.corrected_input ?? t)(await pr.proofread(t, { signal }))) : (await ask(PROOF_SYSTEM, t, { signal })).replace(/^\s*```\w*\n?|```\s*$/g, ''));
  try {
    let fixed = (await run(lines.join('\n'))).split('\n');
    // Line count drifted: proofread line by line so fixes map back exactly.
    if (fixed.length !== lines.length) { fixed = []; for (const l of lines) fixed.push((await run(l)).split('\n').join(' ').trim()); }
    const fixes = lines.map((before, i) => ({ i, before, after: (fixed[i] ?? '').replace(/\s+$/, '') })).filter(f => safeFix(f.before.replace(/\s+$/, ''), f.after));
    return { fixes, engine };
  } finally { pr?.destroy?.(); }
}
