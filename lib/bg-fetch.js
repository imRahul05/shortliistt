// Silent background full-JD fetcher for job listing cards (zero tabs opened, pure JS for MV3 service worker).
// Tier 1: Official public JSON APIs (Greenhouse, Lever, Ashby, Workday).
// Tier 2: Job-board endpoints & HTML JSON-LD extraction (LinkedIn guest API, Naukri, Indeed, generic).
// Includes per-host concurrency limiting, polite pacing, 429 backoff, and a 48h persistent LRU cache.

const CACHE_KEY = 'jdCache';
const CACHE_TTL_MS = 48 * 3600 * 1000;
const MAX_CACHE = 300;

const DROP_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'refid', 'trackingid', 'trk', 'ebp', 'ref', 'src', 'gh_src', 'recommendedflavor',
  'position', 'pagenum', 'eBP',
]);

export function normJobUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const u = new URL(raw.trim());
    if (!/^https?:$/i.test(u.protocol)) return '';
    // Canonicalize LinkedIn job URLs
    if (/(^|\.)linkedin\.com$/i.test(u.hostname)) {
      const m = u.pathname.match(/\/jobs\/view\/(\d+)/) || u.search.match(/currentJobId=(\d+)/);
      if (m) return `https://www.linkedin.com/jobs/view/${m[1]}`;
    }
    // Canonicalize Indeed job URLs
    if (/(^|\.)indeed\.[a-z.]+$/i.test(u.hostname)) {
      const jk = u.searchParams.get('vjk') || u.searchParams.get('jk');
      if (jk) return `${u.origin}/viewjob?jk=${encodeURIComponent(jk)}`;
    }
    const keep = new URLSearchParams();
    for (const [k, v] of u.searchParams.entries()) {
      if (!DROP_PARAMS.has(k.toLowerCase())) keep.append(k, v);
    }
    const qs = keep.toString();
    const path = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.origin}${path}${qs ? '?' + qs : ''}`;
  } catch {
    return '';
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ', ndash: '–', mdash: '—', bull: '•' };
export function decodeEntities(str = '') {
  return String(str || '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code) => {
    const lc = code.toLowerCase();
    if (ENTITIES[lc] !== undefined) return ENTITIES[lc];
    if (lc.startsWith('#x')) {
      const cp = parseInt(lc.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    if (lc.startsWith('#')) {
      const cp = parseInt(lc.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    return m;
  });
}

export function htmlToPlainText(html = '') {
  if (!html) return '';
  let s = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|section|article|h[1-6]|tr|table|blockquote|pre|ul|ol)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s
    .split('\n')
    .map(l => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Extract a JobPosting from raw HTML via JSON-LD or known JD HTML containers (zero DOM required). */
export function extractJobFromHtml(html = '', fallback = {}) {
  if (!html || typeof html !== 'string') return null;

  // 1) schema.org JobPosting in <script type="application/ld+json">
  const ldRe = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = ldRe.exec(html))) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const nodes = [];
      const visit = o => {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) return o.forEach(visit);
        const t = o['@type'];
        if (t === 'JobPosting' || (Array.isArray(t) && t.includes('JobPosting'))) nodes.push(o);
        if (o['@graph']) visit(o['@graph']);
      };
      visit(parsed);
      const j = nodes.find(n => n.description && String(n.description).length > 120);
      if (j) {
        const org = j.hiringOrganization;
        let extra = '';
        for (const k of ['qualifications', 'skills', 'experienceRequirements', 'responsibilities']) {
          const v = j[k];
          if (!v) continue;
          const sv = typeof v === 'string' ? v : v.description || v.name || (Array.isArray(v) ? v.join(', ') : '');
          if (sv && !String(j.description).includes(String(sv).slice(0, 40))) extra += '\n\n' + htmlToPlainText(String(sv));
        }
        const desc = (htmlToPlainText(String(j.description)) + extra).trim();
        if (desc.length >= 120) {
          return {
            title: htmlToPlainText(j.title || '') || fallback.title || '',
            company: (typeof org === 'string' ? org : org?.name || '') || fallback.company || '',
            description: desc.slice(0, 20000),
            source: 'json-ld',
          };
        }
      }
    } catch {}
  }

  // 2) LinkedIn guest jobPosting fragment & common JD containers
  const patterns = [
    /<div[^>]*class=["'][^"']*(?:show-more-less-html__markup|description__text|jobs-description__content)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*id=["']jobDescriptionText["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*class=["'][^"']*(?:JDC__dang-inner-html|dang-inner-html|job-desc)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<section[^>]*class=["'][^"']*description[^"']*["'][^>]*>([\s\S]*?)<\/section>/i,
  ];
  for (const re of patterns) {
    const hit = html.match(re);
    if (hit && hit[1]) {
      const desc = htmlToPlainText(hit[1]);
      if (desc.length >= 120) {
        return {
          title: fallback.title || '',
          company: fallback.company || '',
          description: desc.slice(0, 20000),
          source: 'html',
        };
      }
    }
  }
  return null;
}

/* ---------------- Persistent + In-Memory Cache ---------------- */
let memCache = null;
const boardCache = new Map(); // ATS board-level JSON cache (Ashby/Greenhouse/Lever)
const inFlight = new Map();   // normUrl -> Promise<job|null>

async function loadCache() {
  if (memCache) return memCache;
  if (typeof chrome === 'undefined' || !chrome?.storage?.local?.get) {
    memCache = {};
    return memCache;
  }
  try {
    const r = await chrome.storage.local.get(CACHE_KEY);
    memCache = (r && typeof r[CACHE_KEY] === 'object' && r[CACHE_KEY]) ? r[CACHE_KEY] : {};
  } catch {
    memCache = {};
  }
  return memCache;
}

let saveTimer = null;
function scheduleSaveCache() {
  if (typeof chrome === 'undefined' || !chrome?.storage?.local?.set) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!memCache) return;
    const now = Date.now();
    const entries = Object.entries(memCache)
      .filter(([, v]) => v && v.at && now - v.at < CACHE_TTL_MS)
      .sort((a, b) => (b[1].at || 0) - (a[1].at || 0))
      .slice(0, MAX_CACHE);
    memCache = Object.fromEntries(entries);
    chrome.storage.local.set({ [CACHE_KEY]: memCache }).catch(() => {});
  }, 1500);
}

export async function getCachedJD(rawUrl) {
  const key = normJobUrl(rawUrl);
  if (!key) return null;
  const c = await loadCache();
  const hit = c[key];
  if (!hit || !hit.description || Date.now() - (hit.at || 0) > CACHE_TTL_MS) return null;
  return hit;
}

export async function putCachedJD(rawUrl, job) {
  const key = normJobUrl(rawUrl);
  if (!key || !job?.description || job.description.length < 120) return;
  const c = await loadCache();
  c[key] = {
    title: String(job.title || '').slice(0, 160),
    company: String(job.company || '').slice(0, 100),
    description: String(job.description || '').slice(0, 20000),
    source: job.source || 'bg',
    at: Date.now(),
  };
  scheduleSaveCache();
}

/* ---------------- Per-Host Pacing & Backoff ---------------- */
const hostState = new Map(); // host -> { active, queue: [], backoffUntil, lastAt }
const sleep = ms => new Promise(r => setTimeout(r, ms));

function isStrictBoard(host) {
  return /(linkedin\.com|indeed\.|glassdoor\.|naukri\.com|wellfound\.com)$/i.test(host);
}

async function withHostSlot(host, fn) {
  let st = hostState.get(host);
  if (!st) { st = { active: 0, queue: [], backoffUntil: 0, lastAt: 0 }; hostState.set(host, st); }
  const isLi = /(^|\.)linkedin\.com$/i.test(host);
  const maxConc = isLi ? 1 : (isStrictBoard(host) ? 2 : 4);
  if (st.active >= maxConc) {
    await new Promise(resolve => st.queue.push(resolve));
  }
  st.active++;
  try {
    const now = Date.now();
    if (st.backoffUntil > now) return null; // host currently rate-limited; skip quietly
    const minGap = isLi ? (760 + Math.floor(Math.random() * 260)) : (isStrictBoard(host) ? (320 + Math.floor(Math.random() * 280)) : 60);
    const wait = Math.max(0, st.lastAt + minGap - now);
    if (wait > 0) await sleep(wait);
    st.lastAt = Date.now();
    return await fn(st);
  } finally {
    st.active--;
    const next = st.queue.shift();
    if (next) next();
  }
}

async function timedFetch(url, opts = {}, timeoutMs = 8000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ac.signal });
  } finally {
    clearTimeout(t);
  }
}

/* ---------------- Tier 1 & Tier 2 Fetch Adapters ---------------- */
async function fetchFromSource(normUrl, fallback = {}, fetchImpl = timedFetch) {
  let u;
  try { u = new URL(normUrl); } catch { return null; }
  const host = u.hostname.toLowerCase();

  return withHostSlot(host, async st => {
    try {
      // 1) Greenhouse public JSON API
      if (/(?:boards|job-boards)\.greenhouse\.io$/i.test(host)) {
        const m = u.pathname.match(/^\/([^/]+)\/jobs\/(\d+)/);
        if (m) {
          const res = await fetchImpl(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(m[1])}/jobs/${m[2]}`);
          if (res.ok) {
            const j = await res.json();
            const desc = htmlToPlainText(decodeEntities(j.content || ''));
            if (desc.length >= 120) {
              return { title: j.title || fallback.title || '', company: fallback.company || m[1], description: desc, source: 'greenhouse-api' };
            }
          }
        }
      }

      // 2) Lever public JSON API
      if (/jobs\.lever\.co$/i.test(host)) {
        const m = u.pathname.match(/^\/([^/]+)\/([0-9a-f-]{20,})/i);
        if (m) {
          const res = await fetchImpl(`https://api.lever.co/v0/postings/${encodeURIComponent(m[1])}/${encodeURIComponent(m[2])}?mode=json`);
          if (res.ok) {
            const j = await res.json();
            const lists = (j.lists || []).map(l => `${l.text || ''}\n${htmlToPlainText(l.content || '')}`).join('\n\n');
            const desc = [j.descriptionPlain || htmlToPlainText(j.description || ''), lists, j.additionalPlain || htmlToPlainText(j.additional || '')].filter(Boolean).join('\n\n').trim();
            if (desc.length >= 120) {
              return { title: j.text || fallback.title || '', company: fallback.company || m[1], description: desc, source: 'lever-api' };
            }
          }
        }
      }

      // 3) Ashby public JSON API (1 fetch caches the entire company board!)
      if (/jobs\.ashbyhq\.com$/i.test(host)) {
        const m = u.pathname.match(/^\/([^/]+)\/([0-9a-f-]{20,})/i);
        if (m) {
          const [, board, jobId] = m;
          let jobs = boardCache.get(`ashby:${board}`);
          if (!jobs || Date.now() - jobs.at > 600000) {
            const res = await fetchImpl(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}`);
            if (res.ok) {
              const data = await res.json();
              const map = new Map();
              for (const item of (data?.jobs || [])) {
                if (item?.id) map.set(item.id, item);
              }
              jobs = { map, at: Date.now() };
              boardCache.set(`ashby:${board}`, jobs);
            }
          }
          const hit = jobs?.map?.get(jobId);
          if (hit) {
            const desc = (hit.descriptionPlain || htmlToPlainText(hit.descriptionHtml || '')).trim();
            if (desc.length >= 120) {
              return { title: hit.title || fallback.title || '', company: fallback.company || board, description: desc, source: 'ashby-api' };
            }
          }
        }
      }

      // 4) Workday CXS JSON endpoint
      if (/myworkdayjobs\.com$/i.test(host)) {
        const tenant = host.split('.')[0];
        const m = u.pathname.match(/^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?([^/]+)(\/job\/.+)$/);
        if (tenant && m) {
          const apiUrl = `${u.origin}/wday/cxs/${encodeURIComponent(tenant)}/${encodeURIComponent(m[1])}${m[2]}`;
          const res = await fetchImpl(apiUrl, { headers: { Accept: 'application/json' } });
          if (res.ok) {
            const data = await res.json();
            const info = data?.jobPostingInfo;
            const desc = htmlToPlainText(info?.jobDescription || '');
            if (desc.length >= 120) {
              return { title: info?.title || fallback.title || '', company: fallback.company || tenant, description: desc, source: 'workday-api' };
            }
          }
        }
      }

      // 5) LinkedIn guest jobPosting fragment (lightweight HTML, no account-scraping headers needed)
      if (/(^|\.)linkedin\.com$/i.test(host)) {
        const m = u.pathname.match(/\/jobs\/view\/(\d+)/);
        if (m) {
          const guestUrl = `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${m[1]}`;
          let res = await fetchImpl(guestUrl, { credentials: 'omit' });
          if (res.status === 429) {
            await sleep(2200);
            res = await fetchImpl(guestUrl, { credentials: 'omit' });
          }
          if (res.status === 429 || res.status === 999) {
            st.backoffUntil = Date.now() + 30000;
            return null;
          }
          if (res.ok) {
            const html = await res.text();
            const parsed = extractJobFromHtml(html, fallback);
            if (parsed) return parsed;
          }
        }
        return null;
      }

      // 6) Naukri jobapi v4 JSON -> HTML JSON-LD fallback
      if (/(^|\.)naukri\.com$/i.test(host)) {
        const m = u.pathname.match(/-(\d{6,})(?:\/|$)/);
        if (m) {
          const apiRes = await fetchImpl(`https://www.naukri.com/jobapi/v4/job/${m[1]}`, {
            credentials: 'include',
            headers: { Accept: 'application/json', appid: '109', systemid: '109' },
          }).catch(() => null);
          if (apiRes && (apiRes.status === 406 || apiRes.status === 429 || apiRes.status === 403)) {
            st.backoffUntil = Date.now() + 120000;
            return null;
          }
          if (apiRes?.ok) {
            const data = await apiRes.json().catch(() => null);
            const jd = data?.jobDetails;
            if (jd?.description) {
              const skills = (jd.keySkills?.preferred || []).concat(jd.keySkills?.other || []).map(k => k?.label || k).filter(Boolean);
              const desc = [
                htmlToPlainText(jd.description),
                skills.length ? `Key Skills: ${skills.join(', ')}` : '',
              ].filter(Boolean).join('\n\n');
              if (desc.length >= 120) {
                return {
                  title: jd.title || fallback.title || '',
                  company: jd.companyDetail?.name || fallback.company || '',
                  description: desc.slice(0, 20000),
                  source: 'naukri-api',
                };
              }
            }
          }
        }
      }

      // 7) Indeed & Generic HTML fetch (JSON-LD + container extraction)
      const res = await fetchImpl(normUrl, { credentials: 'include' });
      if (res.status === 429 || res.status === 403 || res.status === 999) {
        st.backoffUntil = Date.now() + 45000;
        return null;
      }
      if (!res.ok) return null;
      const ctype = res.headers?.get?.('content-type') || '';
      if (ctype && !/html|text|json/i.test(ctype)) return null;
      const html = await res.text();
      return extractJobFromHtml(html, fallback);
    } catch {
      return null;
    }
  });
}

/**
 * Fetch (or read from 48h cache) the full job description for a listing card URL.
 * Deduplicates concurrent requests for the same canonical URL.
 */
export async function fetchFullJD(rawUrl, fallback = {}, fetchImpl = timedFetch) {
  const key = normJobUrl(rawUrl);
  if (!key) return null;
  const cached = await getCachedJD(key);
  if (cached) return cached;
  if (inFlight.has(key)) return inFlight.get(key);
  const p = fetchFromSource(key, fallback, fetchImpl)
    .then(async job => {
      if (job?.description) await putCachedJD(key, job);
      return job;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}
