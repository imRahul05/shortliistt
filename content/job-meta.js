// Pure text helpers for reading a job's title, company and location (no DOM, no AI).
// Classic script: loaded before content/extract.js (manifest + chrome.scripting `files`), and loaded
// by the Node tests through `vm`. Everything here works from strings so it can be tested offline.
var __shortlistJobMeta = __shortlistJobMeta || (() => {
  const clean = s => String(s || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const norm = s => clean(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9+#]+/g, ' ').trim();

  // Job boards & ATS platforms must NEVER be mistaken for the hiring company.
  const JOB_BOARD_NAME = /^(wellfound(\s*\(formerly angellist talent\))?|angellist(\s*talent)?|linkedin|indeed(\.com)?|glassdoor|built\s*in|naukri(\.com)?|internshala|instahyre|hirist|cutshort|iimjobs|foundit|monster|dice|shine(\.com)?|apna|hirect|work at a startup|y\s*combinator|welcome to the jungle|otta|simplyhired|ziprecruiter|reed|totaljobs|seek|stepstone|greenhouse(\s*job\s*board)?|lever|workday|ashby(hq)?|smartrecruiters|workable|bamboohr|recruitee|teamtailor|personio|jobvite|icims|taleo|successfactors|zoho\s*recruit|rippling|jobs?|careers?|career site|careers? (page|portal|site)|job (board|portal|search)|hiring|apply|home|search)$/i;

  function validCompany(raw) {
    const s = clean(raw).replace(/^\s*(?:at|@)\s+/i, '').replace(/\s+(careers?|jobs)$/i, '').trim();
    if (!s || s.length < 2 || s.length > 80) return '';
    if (JOB_BOARD_NAME.test(s)) return '';
    if (/^\d+$/.test(s) || /^(remote|hybrid|on-?site|full[- ]time|part[- ]time|contract)$/i.test(s)) return '';
    return s;
  }

  // Words and phrases that are page furniture, not a job title.
  const JUNK_TITLE_RE = /(add this job|view your match|match score|sign in|log in|create (an )?account|upload (your )?resume|unlock premium|save this job|job alert|similar jobs|people also viewed|recommended jobs|featured jobs|top picks|about the job|job description|job details|search results|page not found|access denied|^\d[\d,]*\+?\s+.*jobs?\b|\bjobs?\s+in\b|\bjobs?\s*$|^careers?\b|^home\b|^apply( now)?$|^welcome\b)/i;
  const GENDER_TAG = /\s*\((?:[mfwdx]\s*\/\s*){1,3}[mfwdx]\)\s*|\s*\((?:all genders?|alle geschlechter)\)\s*/gi;

  /**
   * Clean a raw job title string. Returns '' when it is not a usable title.
   * company: drops " at <company>" / " - <company>" when the page put it in the title.
   */
  function cleanTitle(raw, { company = '' } = {}) {
    let t = clean(raw).replace(/^\(\d+\)\s*/, '');
    if (!t) return '';
    t = t.replace(/^(?:job application for|apply(?:ing)? (?:now )?(?:for|to)|job opening:?|opening:?|vacancy:?|position:?|role:?)\s+/i, '');
    t = t.replace(/\s+at\s+[^|–—-]{2,60}$/i, m => (company && norm(m).includes(norm(company)) ? '' : m));
    t = t.replace(/\s*[-–—|·:]\s*(?:job\s*post(?:ing)?|job\s*details?|apply(?:\s*now)?|careers?|jobs?|job\s*opening|hiring|official site)\s*$/i, '');
    t = t.replace(/\s*[|·]\s*[^|·]*\b(?:careers?|jobs?|linkedin|indeed(?:\.com)?|glassdoor|naukri(?:\.com)?)\b[^|·]*$/i, '');
    if (company) {
      const c = norm(company);
      const segs = t.split(/\s+[-–—|·]\s+/);
      if (segs.length > 1) {
        const kept = segs.filter(s => norm(s) !== c && !norm(s).startsWith(c + ' careers'));
        if (kept.length) t = kept.join(' - ');
      }
    }
    t = t.replace(GENDER_TAG, ' ').replace(/\s+/g, ' ').replace(/[\s|·:–—-]+$/, '').trim();
    if (t.length < 3 || t.length > 120) return '';
    if (t.split(/\s+/).length > 16) return '';
    if (JUNK_TITLE_RE.test(t)) return '';
    if (company && norm(t) === norm(company)) return '';
    if (JOB_BOARD_NAME.test(t)) return '';
    return t;
  }

  /** Read title / company / location from a page's <title>, using each site's known format. */
  function splitDocTitle(docTitle, hostname = '') {
    const t = clean(docTitle).replace(/^\(\d+\)\s*/, '');
    const out = { title: '', company: '', location: '' };
    if (!t) return out;
    const host = String(hostname || '').toLowerCase();
    // Greenhouse: "Job Application for Senior Engineer at Acme"
    let m = t.match(/^job application for (.+?) at (.+)$/i);
    if (m) return { title: cleanTitle(m[1]), company: validCompany(m[2]), location: '' };
    if (/(^|\.)linkedin\.com$/.test(host)) {
      // "Senior Engineer | Acme | LinkedIn" or "Acme hiring Senior Engineer in Pune, Maharashtra, India | LinkedIn"
      const body = t.replace(/\s*\|\s*linkedin\s*$/i, '');
      m = body.match(/^(.+?)\s+hiring\s+(.+?)(?:\s+in\s+(.+))?$/i);
      if (m) return { title: cleanTitle(m[2]), company: validCompany(m[1]), location: clean(m[3] || '') };
      const parts = body.split(/\s+\|\s+/);
      if (parts.length >= 2) return { title: cleanTitle(parts[0]), company: validCompany(parts[1]), location: '' };
      return { title: cleanTitle(parts[0]), company: '', location: '' };
    }
    if (/(^|\.)indeed\./.test(host)) {
      // "Software Engineer - Acme - Bengaluru, Karnataka | Indeed.com" or "Software Engineer - Bengaluru, Karnataka - Indeed.com"
      const body = t.replace(/\s*[-|–]\s*indeed(\.[a-z.]+)?\s*$/i, '');
      const parts = body.split(/\s+[-–]\s+/);
      if (parts.length >= 3) return { title: cleanTitle(parts[0]), company: validCompany(parts[1]), location: clean(parts.slice(2).join(' - ')) };
      if (parts.length === 2) {
        const looksPlace = /,|\bremote\b|\bhybrid\b/i.test(parts[1]);
        return { title: cleanTitle(parts[0]), company: looksPlace ? '' : validCompany(parts[1]), location: looksPlace ? clean(parts[1]) : '' };
      }
      return { title: cleanTitle(parts[0]), company: '', location: '' };
    }
    if (/(^|\.)lever\.co$/.test(host)) {
      // "Acme - Senior Engineer"
      const parts = t.split(/\s+[-–]\s+/);
      if (parts.length >= 2) return { title: cleanTitle(parts.slice(1).join(' - ')), company: validCompany(parts[0]), location: '' };
    }
    // Generic: "<Role> at <Company> | <Site>", "<Role> - <Company>", "<Role> | <Company> Careers"
    const segs = t.split(/\s*[|·•]\s*|\s+[-–—]\s+/).map(s => s.trim()).filter(Boolean);
    while (segs.length > 1 && (JOB_BOARD_NAME.test(segs[segs.length - 1]) || /\b(careers?|jobs?)$/i.test(segs[segs.length - 1]) && segs.length > 2)) {
      const last = segs.pop();
      const co = last.replace(/\s+(careers?|jobs?)$/i, '');
      if (!out.company && co !== last) out.company = validCompany(co);
    }
    if (!segs.length) return out;
    m = segs[0].match(/^(.+?)\s+at\s+([^|·—–()]{2,60})$/i);
    if (m) return { title: cleanTitle(m[1]), company: validCompany(m[2]) || out.company, location: '' };
    out.title = cleanTitle(segs[0]);
    if (!out.company && segs[1]) {
      const c = validCompany(segs[1].replace(/\s+(careers?|jobs?)$/i, ''));
      if (c && !/,/.test(c)) out.company = c;
    }
    return out;
  }

  const MODE_RE = { remote: /\b(fully remote|100% remote|remote[- ]first|work from home|wfh|remote)\b/i, hybrid: /\bhybrid\b/i, onsite: /\b(on[- ]?site|in[- ]office|work from office|wfo)\b/i };
  /** 'Remote' | 'Hybrid' | 'On-site' | '' from a short location line. */
  function workMode(s) {
    const t = String(s || '');
    if (MODE_RE.hybrid.test(t)) return 'Hybrid';
    if (MODE_RE.remote.test(t)) return 'Remote';
    if (MODE_RE.onsite.test(t)) return 'On-site';
    return '';
  }

  /**
   * Clean a location line: drops posting age, applicant counts and labels
   * ("Bengaluru, Karnataka, India · 2 weeks ago · Over 100 applicants" -> "Bengaluru, Karnataka, India").
   */
  function cleanLocation(raw) {
    let s = clean(raw).replace(/^(?:job\s+)?(?:work\s+)?location\s*[:\-]\s*/i, '');
    if (!s) return '';
    const parts = s.split(/\s+[·•|]\s+/).map(x => x.trim()).filter(Boolean);
    const AGE = /\b(ago|reposted|posted|applicants?|clicked apply|people|promoted|actively (hiring|recruiting)|easy apply|responses? managed|be an early applicant|today|yesterday|just now)\b/i;
    s = (parts.filter(p => !AGE.test(p))[0] || '').trim();
    const mode = workMode(s);
    // "Hybrid work in Pune, Maharashtra" / "Remote in Bengaluru, Karnataka"
    const mIn = s.match(/^(?:hybrid(?:\s+work)?|remote|on[- ]?site)\s+in\s+(.+)$/i);
    if (mIn) s = `${clean(mIn[1])} (${mode})`;
    else if (mode && !/\(/.test(s) && norm(s) !== norm(mode) && /\(?(remote|hybrid|on[- ]?site)\)?/i.test(s)) {
      s = s.replace(/\s*[(\-–,]?\s*(remote|hybrid|on[- ]?site)\s*\)?\s*$/i, '').trim();
      s = s ? `${s} (${mode})` : mode;
    } else if (/^(remote|hybrid|on[- ]?site)$/i.test(s)) s = mode;
    if (s.length > 120 || s.length < 2) return '';
    if (/\b(apply|sign in|salary|per (year|month|hour)|full[- ]time|part[- ]time)\b/i.test(s) && !/,/.test(s)) return '';
    return s;
  }

  /** Explicit "Location: …" lines near the top of a job description. Never guesses from free text. */
  function locationFromDescription(desc) {
    const head = String(desc || '').slice(0, 2500).split('\n').slice(0, 40);
    for (const line of head) {
      const m = line.match(/^\s*(?:job\s+|work\s+|office\s+)?location(?:s)?\s*[:\-–]\s*(.{2,100})$/i);
      if (m) { const c = cleanLocation(m[1]); if (c) return c; }
    }
    const top = head.join(' ');
    if (/\b(fully remote|100% remote|remote[- ]first)\b/i.test(top)) return 'Remote';
    return '';
  }

  /** First candidate whose cleaned value is usable. candidates: [[value, source], …] in priority order. */
  function pick(candidates, cleaner) {
    for (const [v, src] of candidates) {
      const c = cleaner(v);
      if (c) return { value: c, from: src };
    }
    return { value: '', from: '' };
  }

  /** Normalised text used to check an AI answer appears on the page. */
  const tokens = s => norm(s).split(' ').filter(w => w.length > 1);
  /** True when every meaningful word of `value` appears somewhere in `haystack` (order-free). */
  function grounded(value, haystack) {
    const want = tokens(value).filter(w => !/^(and|of|the|for|in|at|a|an|to|with|&|i|ii|iii|iv|sr|jr)$/.test(w));
    if (!want.length) return false;
    const have = new Set(tokens(haystack));
    return want.every(w => have.has(w));
  }

  return { clean, norm, validCompany, cleanTitle, splitDocTitle, workMode, cleanLocation, locationFromDescription, pick, grounded, JOB_BOARD_NAME };
})();
