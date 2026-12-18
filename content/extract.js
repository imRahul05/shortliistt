// Reads a job posting from the DOM (no screenshots, no AI).
// Loaded as a content script (defines the function) and injected on demand by the side panel
// (the last expression's value is returned to chrome.scripting.executeScript).
var __shortlistExtract = __shortlistExtract || (() => {
  const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BR', 'TR', 'TABLE', 'HEADER', 'FOOTER', 'BLOCKQUOTE', 'PRE', 'DD', 'DT', 'DL']);
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'BUTTON', 'IFRAME', 'TEMPLATE', 'INPUT', 'SELECT', 'TEXTAREA', 'NAV', 'FORM', 'SHORTLIST-CARD']);

  // DOM -> text keeping headings, paragraphs and bullets (also reads collapsed "see more" content).
  function nodeToText(root) {
    let out = '';
    const nl = () => { if (out && !out.endsWith('\n')) out += '\n'; };
    const walk = n => {
      if (n.nodeType === 3) { out += n.nodeValue.replace(/\s+/g, ' '); return; }
      if (n.nodeType !== 1 || SKIP.has(n.tagName)) return;
      if (n.classList?.contains('visually-hidden') || n.classList?.contains('sr-only')) return;
      const block = BLOCK.has(n.tagName);
      if (block) nl();
      if (n.tagName === 'LI') out += '• ';
      if (n.tagName === 'BR') { out += '\n'; return; }
      for (const c of n.childNodes) walk(c);
      if (block) nl();
      if (/^H[1-6]$/.test(n.tagName)) out += '\n';
    };
    walk(root);
    return out.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').replace(/^• *$/gm, '').trim();
  }
  const htmlToText = html => nodeToText(new DOMParser().parseFromString(html || '', 'text/html').body);
  const q = sel => { for (const s of [].concat(sel)) { try { const e = document.querySelector(s); if (e && e.textContent.trim()) return e; } catch {} } return null; };
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const txt = sel => clean(q(sel)?.textContent);
  const JD_SIGNALS = /(responsibilit|qualification|requirement|what you'?ll do|what you will do|what we'?re looking for|must[\s-]have|nice[\s-]to[\s-]have|preferred|years of (?:professional |relevant )?experience|about the (?:job|role)|job description|you will|who you are|benefits)/gi;
  const signalCount = t => new Set((t.match(JD_SIGNALS) || []).map(x => x.toLowerCase().slice(0, 12))).size;

  // 1) schema.org JobPosting (most job boards publish this for Google Jobs)
  function fromJsonLd() {
    const nodes = [];
    const visit = o => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) return o.forEach(visit);
      const t = o['@type'];
      if (t === 'JobPosting' || (Array.isArray(t) && t.includes('JobPosting'))) nodes.push(o);
      if (o['@graph']) visit(o['@graph']);
    };
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) { try { visit(JSON.parse(s.textContent)); } catch {} }
    const j = nodes.find(n => n.description && String(n.description).length > 150);
    if (!j) return null;
    const org = j.hiringOrganization;
    const loc = [].concat(j.jobLocation || []).map(l => l?.address ? [l.address.addressLocality, l.address.addressRegion, l.address.addressCountry?.name || l.address.addressCountry].filter(Boolean).join(', ') : '').filter(Boolean).join(' / ');
    let extra = '';
    for (const k of ['qualifications', 'skills', 'experienceRequirements', 'educationRequirements', 'responsibilities']) {
      const v = j[k]; if (!v) continue;
      const s = typeof v === 'string' ? v : v.description || v.name || (Array.isArray(v) ? v.join(', ') : '');
      if (s && !String(j.description).includes(String(s).slice(0, 40))) extra += `\n\n${k.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase())}:\n${htmlToText(String(s))}`;
    }
    return { title: htmlToText(j.title || ''), company: typeof org === 'string' ? org : org?.name || '', location: loc || (j.jobLocationType === 'TELECOMMUTE' ? 'Remote' : ''), description: htmlToText(String(j.description)) + extra, source: 'structured data' };
  }

  // 0) Known platforms: on these hosts only real job-posting URLs can be jobs. Feed, profiles, messaging,
  //    company pages, search without a selected job… are never scored, whatever text they contain.
  //    [host, job-page pattern tested against path + query + hash]
  const PLATFORMS = [
    [/(^|\.)linkedin\.com$/, /\/jobs\/view\/\d+|[?&]currentJobId=\d+/i],
    [/(^|\.)indeed\./, /\/viewjob|\/rc\/clk|\/pagead\/clk|[?&](vjk|jk)=[\w-]+/i],
    [/(^|\.)naukri\.com$/, /\/job-listings-/i],
    [/(^|\.)glassdoor\./, /\/job-listing\/|[?&]jl=\d+|\/partner\/joblisting/i],
    [/myworkdayjobs\.com$|\.workday\.com$/, /\/job\/|\/details\//i],
    [/greenhouse\.io$/, /\/jobs\/\d+|[?&]gh_jid=\d+|\/embed\/job_app/i], // incl. boards embedded on company sites
    [/(^|\.)lever\.co$/, /^\/[^/]+\/[0-9a-f-]{36}|\/embed\//i],
    [/ashbyhq\.com$/, /^\/[^/]+\/[0-9a-f-]{36}/i],
    [/smartrecruiters\.com$/, /^\/[^/]+\/\d{6,}/],
    [/(^|\.)(wellfound\.com|angel\.co)$/, /\/jobs?\/\d+/i],
    [/(^|\.)dice\.com$/, /\/job-detail\//i],
    [/(^|\.)(foundit\.in|monster\.[a-z.]+)$/, /\/job\/|job-listings|[?&]jobid=/i],
    [/(^|\.)(instahyre\.com)$/, /\/job-\d+/i],
    [/(^|\.)(hirist\.tech|hirist\.com|iimjobs\.com|updazz\.com)$/, /\/j\//i],
    [/(^|\.)cutshort\.io$/, /\/job\//i],
    [/(^|\.)amazon\.jobs$/, /\/jobs\/\d+/i],
    [/workable\.com$/, /\/j\/[0-9A-F]+/i],
    [/bamboohr\.com$/, /\/careers\/\d+/i],
    [/recruitee\.com$/, /\/o\//i],
    [/teamtailor\.com$/, /\/jobs\/\d+/i],
    [/jobs\.personio\./, /\/job\/\d+/i],
    [/jobvite\.com$/, /\/job\//i],
    [/icims\.com$/, /\/jobs\/\d+/i],
    [/taleo\.net$/, /jobdetail|requisition/i],
    [/successfactors|jobs\.sap\.com$/, /\/job\/|jobid|career_job_req_id/i],
    [/zohorecruit/, /\/jobs?\//i],
    [/(^|\.)internshala\.com$/, /\/(internship|job)\/detail\//i],
    [/(^|\.)(shine\.com|apna\.co|hirect\.in)$/, /\/jobs?\/[^/?#]+/i],
    [/(^|\.)(workatastartup\.com|ycombinator\.com)$/, /\/jobs\/\d+|\/companies\/[^/]+\/jobs\/[^/?#]+/i],
    [/(^|\.)(welcometothejungle\.com|otta\.com)$/, /\/jobs\/[^/?#]+/i],
  ];
  /** 'job' | 'not-job' on a known platform, or null on any other site. */
  function platformGate() {
    const p = PLATFORMS.find(([h]) => h.test(location.hostname));
    if (!p) return null;
    if (p[1].test(location.pathname + location.search + location.hash)) return 'job';
    // Indeed often renders the first selected job in its right-hand split pane before updating ?vjk= in the URL.
    if (/(^|\.)indeed\./i.test(location.hostname)) {
      const jd = document.querySelector('#jobDescriptionText, .jobsearch-JobComponent-description');
      if (jd && (jd.textContent || '').trim().length >= 150) return 'job';
    }
    return 'not-job';
  }

  // 2) Known job sites
  const SITES = [
    { host: /linkedin\.com$/, name: 'LinkedIn',
      desc: ['#job-details', '.jobs-description__content', '.jobs-description-content__text', '.jobs-box__html-content', '.jobs-description', '.show-more-less-html__markup', '.description__text', '[data-testid="expandable-text-box"]'],
      title: ['.job-details-jobs-unified-top-card__job-title h1', '.job-details-jobs-unified-top-card__job-title a', '.job-details-jobs-unified-top-card__job-title', '.jobs-unified-top-card__job-title', '.t-24.job-details-jobs-unified-top-card__job-title', '.top-card-layout__title', '.jobs-details-top-card__job-title', 'h1'],
      company: ['.job-details-jobs-unified-top-card__company-name a', '.job-details-jobs-unified-top-card__company-name', '.jobs-unified-top-card__company-name', '.topcard__org-name-link', '.jobs-details-top-card__company-url'],
      location: ['.job-details-jobs-unified-top-card__tertiary-description-container .tvm__text', '.job-details-jobs-unified-top-card__primary-description-container .tvm__text', '.job-details-jobs-unified-top-card__bullet', '.jobs-unified-top-card__bullet', '.topcard__flavor--bullet'] },
    { host: /indeed\./, name: 'Indeed',
      desc: ['#jobDescriptionText', '.jobsearch-JobComponent-description', '[data-testid="jobsearch-JobComponent-description"]'],
      title: ['[data-testid="jobsearch-JobInfoHeader-title"] span:first-child', '[data-testid="jobsearch-JobInfoHeader-title"]', 'h2.jobsearch-JobInfoHeader-title', 'h1.jobsearch-JobInfoHeader-title', '.jobsearch-JobInfoHeader-title-container h2', '.jobsearch-JobInfoHeader-title-container h1', '[data-testid="simpler-simplified-header"] h2', '#viewJobSSRRoot h1', '#viewJobSSRRoot h2'],
      company: ['[data-testid="inlineHeader-companyName"] a', '[data-testid="inlineHeader-companyName"]', '[data-company-name]', '.jobsearch-InlineCompanyRating-companyHeader a'],
      location: ['[data-testid="inlineHeader-companyLocation"] > div', '[data-testid="inlineHeader-companyLocation"]', '[data-testid="job-location"]', '[data-testid="jobsearch-JobInfoHeader-companyLocation"]', '#jobLocationText', '.jobsearch-JobInfoHeader-subtitle > div:last-child'] },
    { host: /greenhouse\.io/, name: 'Greenhouse', desc: ['.job__description', '#content', '#app_body .content', '.job-post'], title: ['.job__title h1', '.app-title', 'h1'], company: ['.company-name', '.job__header .company'], location: ['.job__location', '.location'] },
    { host: /lever\.co/, name: 'Lever', desc: ['.posting-page [data-qa="job-description"]', '.posting-page .content', '.section-wrapper.page-full-width'], title: ['.posting-headline h2', 'h2'], company: [], location: ['.posting-categories .location', '.posting-category.location'] },
    { host: /myworkdayjobs|workday/, name: 'Workday', desc: ['[data-automation-id="jobPostingDescription"]'], title: ['[data-automation-id="jobPostingHeader"]', 'h2', 'h1'], company: [], location: ['[data-automation-id="locations"] dd', '[data-automation-id="locations"]'] },
    { host: /naukri\.com/, name: 'Naukri', desc: ['[class*="JDC__dang-inner-html"]', '[class*="job-desc"]', '.dang-inner-html', 'section.job-desc'], title: ['[class*="jd-header-title"]', 'h1'], company: ['[class*="jd-header-comp-name"] a', '[class*="jd-header-comp-name"]'], location: ['[class*="jhc__location"] a', '[class*="jhc__location"]', '[class*="location"] a'] },
    { host: /glassdoor\./, name: 'Glassdoor', desc: ['[class*="JobDetails_jobDescription"]', '#JobDescriptionContainer', '.jobDescriptionContent'], title: ['[data-test="job-title"]', 'h1'], company: ['[data-test="employer-name"]', '[class*="EmployerProfile_employerName"]'], location: ['[data-test="location"]', '[class*="JobDetails_location"]'] },
    { host: /ashbyhq\.com/, name: 'Ashby', desc: ['[class*="_descriptionText"]', '.ashby-job-posting-right-pane'], title: ['h1'], company: [] },
    { host: /smartrecruiters\.com/, name: 'SmartRecruiters', desc: ['.job-sections', '[itemprop="description"]'], title: ['h1.job-title', 'h1'], company: [] },
    { host: /wellfound\.com|angel\.co/, name: 'Wellfound', desc: ['[data-test="JobDescription"]', '[class*="description"]'], title: ['h1'], company: ['a[href^="/company/"] h2', '[data-test="StartupResult"] a[href*="/company/"]', 'header a[href^="/company/"]', '[class*="companyName"]', 'a[href^="/company/"]'] },
    { host: /dice\.com/, name: 'Dice', desc: ['[data-testid="jobDescriptionHtml"]', '#jobdescSec'], title: ['h1'], company: ['[data-cy="companyNameLink"]'] },
    { host: /instahyre|hirist|cutshort|iimjobs|foundit|monster/, name: 'job board', desc: ['[class*="job-description"]', '[class*="jobDescription"]', '[class*="description"]'], title: ['h1'], company: [] },
    { host: /amazon\.jobs/, name: 'Amazon Jobs', desc: ['#job-detail-body', '.section'], title: ['h1.title', 'h1'], company: [] },
    { host: /workable\.com/, name: 'Workable', desc: ['[data-ui="job-description"]', '[data-ui="job-breakdown"]', 'section[class*="description"]'], title: ['[data-ui="job-title"]', 'h1'], company: [] },
    { host: /bamboohr\.com/, name: 'BambooHR', desc: ['.BambooHR-ATS-Description', '[class*="jss-description"]', '.ResAts__page'], title: ['h2', 'h1'], company: [] },
    { host: /recruitee\.com/, name: 'Recruitee', desc: ['[data-testid="job-description"]', '.job-description', 'section[class*="description"]'], title: ['h1'], company: [] },
    { host: /teamtailor\.com/, name: 'Teamtailor', desc: ['.job-ad-body', '[class*="prose"]', 'main'], title: ['h1'], company: [] },
    { host: /jobs\.personio\./, name: 'Personio', desc: ['[class*="job-description"]', '.description', 'main'], title: ['h1'], company: [] },
    { host: /jobvite\.com/, name: 'Jobvite', desc: ['.jv-job-detail-description', '.jv-wrapper'], title: ['.jv-header', 'h2', 'h1'], company: [] },
    { host: /icims\.com/, name: 'iCIMS', desc: ['.iCIMS_JobContent', '.iCIMS_InfoMsg_Job', '.iCIMS_Expandable_Container'], title: ['.iCIMS_Header', 'h1'], company: [] },
    { host: /taleo\.net/, name: 'Taleo', desc: ['[id*="requisitionDescription"]', '.requisitionDescriptionInterface', '.contentlinepanel'], title: ['[id*="reqTitle"]', 'h1'], company: [] },
    { host: /successfactors|jobs\.sap\.com/, name: 'SuccessFactors', desc: ['.jobdescription', '[data-careersite-propertyid="description"]', '.job'], title: ['[data-careersite-propertyid="title"]', 'h1'], company: [] },
    { host: /zohorecruit|zoho\.com/, name: 'Zoho Recruit', desc: ['#spandesc', '.job-description', '[class*="jobdesc"]'], title: ['h1'], company: [] },
    { host: /internshala\.com/, name: 'Internshala', desc: ['.internship_details', '.text-container', '.about_company_text_container'], title: ['.heading_4_5.profile', '.profile', 'h1'], company: ['.company_name a', '.company_name'] },
    { host: /shine\.com|apna\.co|hirect\.in/, name: 'job board', desc: ['[class*="jobDescription"]', '[class*="job-description"]', '[class*="JobDescription"]'], title: ['h1'], company: [] },
    { host: /workatastartup\.com|ycombinator\.com/, name: 'YC', desc: ['.prose', '[class*="description"]'], title: ['h1'], company: ['.company-name', 'a[href*="/companies/"]'] },
    { host: /welcometothejungle|otta\.com/, name: 'Welcome to the Jungle', desc: ['[data-testid="job-section-description"]', '[class*="description"]'], title: ['h1', 'h2'], company: ['[data-testid="job-company-name"]', 'a[href*="/companies/"]'] },
  ];

  // 2b) Generic: elements named like a job description on any careers site.
  const GENERIC = '[class*="job-description" i],[class*="jobdescription" i],[class*="job_description" i],[id*="job-description" i],[id*="jobdescription" i],[id*="job_description" i],[class*="description__text" i],[class*="posting-description" i],[data-testid*="description" i],[data-automation-id*="description" i],[data-qa*="description" i],[itemprop="description"]';
  function fromGeneric() {
    let best = null, bestLen = 0;
    for (const el of document.querySelectorAll(GENERIC)) {
      const t = el.textContent || '', len = t.length;
      if (len < 150 || len > 30000 || signalCount(t) < 1) continue;
      if (len > bestLen) { best = el; bestLen = len; }
    }
    if (!best) return null;
    return { title: nearestTitle(best), company: '', description: nodeToText(best), source: 'job description block' };
  }
  const JUNK_TITLE_RE = /(add this job|view your match|match score|sign in|log in|create (an )?account|upload (your )?resume|unlock premium|save this job|job alert|similar jobs|people also viewed|recommended jobs|featured jobs|top picks|about the job|job description|^\d[\d,]*\+?\s+.*jobs?\b|\bjobs?\s+in\b|\bjobs?\s*$)/i;
  function cleanJobTitle(raw) {
    const t = clean(raw || '').replace(/\s*[-–—]\s*job\s*post\s*$/i, '').trim();
    if (!t || t.length < 3 || t.length > 120 || JUNK_TITLE_RE.test(t)) return '';
    return t;
  }
  function fromSite() {
    const s = SITES.find(x => x.host.test(location.hostname));
    if (!s) return null;
    const el = q(s.desc);
    if (!el) return null;
    const d = nodeToText(el);
    if (d.length < 150) return null;
    let title = cleanJobTitle(txt(s.title)), company = txt(s.company);
    if (s.name === 'LinkedIn') {
      // "(3) Senior Engineer | Acme | LinkedIn" — reliable even when class names change.
      const parts = document.title.replace(/^\(\d+\)\s*/, '').split(' | ');
      if (parts.length >= 3 && parts[parts.length - 1] === 'LinkedIn') { title ||= cleanJobTitle(parts[0]); company ||= parts[1]; }
    }
    if (s.name === 'Indeed' && !title) {
      // Scan right-pane headings skipping third-party extension/promo banners (e.g. "Add this job to view your Match Score").
      const pane = el.closest('.jobsearch-RightPane, .jobsearch-ViewJobLayout-jobDisplay, #viewJobSSRRoot, main');
      for (const h of [...(pane?.querySelectorAll('h1, h2, [role="heading"]') || [])]) {
        const cand = cleanJobTitle(h.textContent);
        if (cand && !ANCHOR.test(cand)) { title = cand; break; }
      }
      if (!title) {
        const dt = clean(document.title || '').split(/\s*[-–—|]\s*/)[0];
        title = cleanJobTitle(dt);
      }
    }
    return { title, company, location: s.location ? txt(s.location) : '', description: d, source: s.name };
  }

  // 3) Anchor heading: "About the job", "Job description", ... -> its section. Survives class-name churn.
  const ANCHOR = /^(about (?:the|this) (?:job|role|position|opportunity)|job description|description|the role|role description|job details|position (?:summary|overview|description)|job summary|role overview)\s*:?$/i;
  function fromAnchor() {
    for (const h of document.querySelectorAll('h1,h2,h3,h4,strong,b,[role="heading"]')) {
      if (!ANCHOR.test(clean(h.textContent))) continue;
      let el = h.parentElement;
      for (let i = 0; i < 8 && el && el !== document.body; i++, el = el.parentElement) {
        const len = el.textContent.length;
        if (len > 25000) break;
        if (len >= 250 && signalCount(el.textContent) >= 2) {
          return { title: nearestTitle(el), company: '', description: nodeToText(el), source: 'page section' };
        }
      }
    }
    return null;
  }
  function nearestTitle(el) {
    for (let a = el, i = 0; a && i < 8; a = a.parentElement, i++) {
      const h = [...a.querySelectorAll('h1,h2')].find(x => { const t = cleanJobTitle(x.textContent); return t && !ANCHOR.test(t); });
      if (h) return cleanJobTitle(h.textContent);
    }
    return cleanJobTitle(txt('h1')) || cleanJobTitle(document.title.split(/\s*[-–—|]\s*/)[0]) || document.title;
  }

  // 4) Heuristic: densest JD-looking block (textContent only — no layout cost).
  function fromHeuristic() {
    let best = null, bestScore = 0;
    for (const el of document.querySelectorAll('main, article, section, div, [role="main"]')) {
      const t = el.textContent || '';
      const len = t.length;
      if (len < 300 || len > 30000) continue;
      const sig = signalCount(t);
      if (sig < 3) continue;
      const linkText = [...el.getElementsByTagName('a')].reduce((a, x) => a + x.textContent.length, 0);
      const lis = el.getElementsByTagName('li').length;
      const score = sig * 60 + Math.min(lis, 40) * 6 + Math.min(len, 9000) / 40 - (linkText / len) * 900 - Math.max(0, len - 12000) / 30;
      if (score > bestScore) { bestScore = score; best = el; }
    }
    if (!best) return null;
    return { title: txt('h1') || document.title, company: '', description: nodeToText(best), source: 'page heuristic', weak: signalCount(best.textContent) < 4 };
  }

  // Heuristic sources (block/heading/density) must also look like a job page — avoids portfolios, blogs, resumes.
  const STRONG = new Set(['structured data', 'your selection']);
  // A guessed detection must look like a real posting: job-description section headings AND
  // (an apply button, or a job-like URL plus a job-like title). Articles about jobs, resumes and
  // portfolios mention the same words but don't have that structure.
  const SECTION_HEAD = /^(key |core |your |the |main )?(responsibilities|requirements|qualifications|minimum qualifications|basic qualifications|preferred qualifications|what you('|’)?ll do|what you will do|what we('|’)?re looking for|what you('|’)?ll need|who you are|about the (role|job|position)|nice[- ]to[- ]haves?|must[- ]haves?|you have|skills (and|&) experience|duties)\s*:?$/i;
  function jobContext(scope) {
    const heads = [...(scope || document).querySelectorAll('h1,h2,h3,h4,h5,strong,b,[role=heading]')].filter(h => SECTION_HEAD.test(clean(h.textContent))).length;
    if (!heads) return false;
    const urlJobish = /apply|career|jobs?\b|job[-_/]|position|opening|vacanc|requisition|recruit|hiring/i.test(location.pathname + location.search + ' ' + location.hostname);
    const titleJobish = /\b(jobs?|careers?|hiring|vacanc(y|ies)|opening|position|apply)\b/i.test(document.title);
    let applyBtn = false;
    for (const el of document.querySelectorAll('a, button, [role=button], input[type=submit]')) {
      const t = (el.textContent || el.value || '').replace(/\s+/g, ' ').trim();
      if (t.length < 40 && /^(easy )?apply( now| for (this|the) (job|role|position))?$|^submit (your )?application$|^i'?m interested$/i.test(t)) { applyBtn = true; break; }
    }
    return applyBtn || (urlJobish && titleJobish) || (heads >= 2 && (urlJobish || titleJobish));
  }

  // Job boards & ATS platforms must NEVER be mistaken for the hiring company.
  const JOB_BOARD_NAME = /^(wellfound(\s*\(formerly angellist talent\))?|angellist(\s*talent)?|linkedin|indeed(\.com)?|glassdoor|built\s*in|naukri(\.com)?|internshala|instahyre|hirist|cutshort|iimjobs|foundit|monster|dice|shine(\.com)?|apna|hirect|work at a startup|y\s*combinator|welcome to the jungle|otta|simplyhired|ziprecruiter|reed|totaljobs|seek|stepstone|greenhouse(\s*job\s*board)?|lever|workday|ashby(hq)?|smartrecruiters|workable|bamboohr|recruitee|teamtailor|personio|jobvite|icims|taleo|successfactors|zoho\s*recruit|rippling|jobs?|careers?|hiring|apply)$/i;
  function validCompany(raw) {
    const s = clean(raw || '').replace(/^\s*(?:at|@)\s+/i, '').trim();
    if (!s || s.length < 2 || s.length > 80) return '';
    if (JOB_BOARD_NAME.test(s)) return '';
    return s;
  }
  function companyFromTitle() {
    const t = clean(document.title || '').replace(/^\(\d+\)\s*/, '');
    if (!t) return '';
    // "Senior Engineer | Acme | LinkedIn" or "Senior Engineer - Acme | Wellfound"
    const segs = t.split(/\s*[|·•—–]\s*|\s+-\s+/).map(s => s.trim()).filter(Boolean);
    // Strip trailing job-board suffix if present.
    while (segs.length > 1 && JOB_BOARD_NAME.test(segs[segs.length - 1])) segs.pop();
    // Pattern: "<Role> at <Company>" in first segment (common on Wellfound, YC, BuiltIn)
    if (segs[0]) {
      const mAt = segs[0].match(/\s+at\s+([^|·—–()]{2,60})$/i);
      if (mAt) { const c = validCompany(mAt[1]); if (c) return c; }
      // LinkedIn: "<Company> hiring <Role> in ..."
      const mHir = segs[0].match(/^([^|·—–()]{2,50})\s+hiring\s+/i);
      if (mHir) { const c = validCompany(mHir[1]); if (c) return c; }
    }
    // Pattern: "<Role> | <Company>"
    if (segs.length >= 2) {
      const c = validCompany(segs[1]);
      if (c) return c;
    }
    return '';
  }
  function companyFromUrl() {
    const host = location.hostname.toLowerCase();
    const path = location.pathname;
    const unslug = slug => validCompany(decodeURIComponent(slug).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()));
    // Wellfound / YC: /company/<slug>/... or /companies/<slug>/...
    let m = path.match(/^\/(?:company|companies)\/([^/?#]+)/i);
    if (m) return unslug(m[1]);
    // Lever / Ashby / SmartRecruiters: /<company-slug>/<job-id>
    if (/(?:jobs\.)?(?:lever\.co|ashbyhq\.com|smartrecruiters\.com)$/i.test(host)) {
      m = path.match(/^\/([^/?#]+)\/[^/?#]+/);
      if (m && !/^(jobs|postings|apply|careers)$/i.test(m[1])) return unslug(m[1]);
    }
    // Subdomain ATS: <company>.myworkdayjobs.com, <company>.bamboohr.com, <company>.recruitee.com, etc.
    m = host.match(/^([a-z0-9-]+)\.(?:myworkdayjobs|bamboohr|recruitee|teamtailor|workable|jobs\.personio)\./i);
    if (m && !/^(www|jobs|careers|apply|boards|wd\d+)$/i.test(m[1])) return unslug(m[1]);
    return '';
  }
  function companyFromDescription(desc) {
    const head = (desc || '').slice(0, 1200);
    // "About Acme" heading (excluding generic headings)
    const mAbout = head.match(/(?:^|\n)\s*About\s+([A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*){0,3})\s*(?:\n|:)/);
    if (mAbout && !/^(Us|The\s+(?:Role|Job|Company|Team|Position|Opportunity)|You|This\s+(?:Role|Job|Position))$/i.test(mAbout[1].trim())) {
      const c = validCompany(mAbout[1]);
      if (c) return c;
    }
    // "At Acme, we..." / "Join Acme, where..."
    const mAt = head.match(/\b(?:At|Join)\s+([A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*){0,2}),\s+(?:we|our|you)\b/);
    if (mAt) { const c = validCompany(mAt[1]); if (c) return c; }
    return '';
  }

  // Pick title / company / location from every source we have, best first, validating each candidate.
  // Uses content/job-meta.js when loaded (always, via the manifest and chrome.scripting `files`).
  function resolveMeta(job) {
    const M = typeof __shortlistJobMeta !== 'undefined' ? __shortlistJobMeta : null;
    const host = location.hostname;
    const ogTitle = document.querySelector('meta[property="og:title"], meta[name="twitter:title"]')?.content || '';
    const ogSite = document.querySelector('meta[property="og:site_name"]')?.content || '';
    const h1s = [...document.querySelectorAll('h1')].map(h => clean(h.textContent)).filter(t => t && t.length < 140).slice(0, 4);
    const hints = { pageTitle: clean(document.title).slice(0, 200), ogTitle: clean(ogTitle).slice(0, 200), h1: h1s, host };
    if (!M) {
      // Fallback without job-meta.js (old behaviour).
      if (/(^|\.)linkedin\.com$/.test(host)) {
        const parts = document.title.replace(/^\(\d+\)\s*/, '').split(' | ');
        if (parts.length >= 3 && parts[parts.length - 1] === 'LinkedIn') {
          if (!job.title || /^(about the job|linkedin)$/i.test(job.title)) job.title = parts[0];
          job.company ||= parts[1];
        }
      }
      const company = validCompany(job.company) || companyFromTitle() || companyFromUrl() || companyFromDescription(job.description) || validCompany(ogSite) || '';
      return { title: clean(job.title || document.title), company: clean(company), location: clean(job.location), titleFrom: job.source, companyFrom: '', locationFrom: '', weak: [], hints };
    }
    const doc = M.splitDocTitle(document.title, host);
    const structured = job.source === 'structured data';
    const onPlatform = !!PLATFORMS.find(([h]) => h.test(host));
    const company = M.pick([
      [job.company, structured ? 'structured data' : job.source],
      [doc.company, 'page title'],
      [companyFromTitle(), 'page title'],
      [companyFromUrl(), 'url'],
      [companyFromDescription(job.description), 'description'],
      [onPlatform ? '' : ogSite, 'site name'],
    ], v => M.validCompany(v));
    const titleOpts = { company: company.value };
    const title = M.pick([
      [job.title, structured ? 'structured data' : job.source],
      [doc.title, 'page title'],
      [ogTitle, 'og:title'],
      ...h1s.map(h => [h, 'heading']),
      [document.title.split(/\s*[-–—|]\s*/)[0], 'page title'],
    ], v => M.cleanTitle(v, titleOpts));
    const loc = M.pick([
      [job.location, structured ? 'structured data' : job.source],
      [doc.location, 'page title'],
      [txt(['[itemprop="jobLocation"] [itemprop="addressLocality"]', '[itemprop="jobLocation"]', '[data-testid*="location" i]', '[class*="job-location" i]', '[class*="jobLocation"]']), 'page'],
      [M.locationFromDescription(job.description), 'description'],
    ], v => M.cleanLocation(v));
    // A field is weak when it came from a guess (heading / page title on an unknown site) or is missing.
    const strongSrc = new Set(['structured data', ...SITES.map(x => x.name)]);
    const weak = [];
    if (!title.value || (!strongSrc.has(title.from) && title.from !== 'page title')) weak.push('title');
    if (!company.value || ['description', 'site name', 'url'].includes(company.from)) weak.push('company');
    if (!loc.value) weak.push('location');
    return {
      title: title.value || clean(job.title || document.title), company: company.value, location: loc.value,
      titleFrom: title.from, companyFrom: company.from, locationFrom: loc.from, weak, hints,
    };
  }

  // opts.auto = called by the on-page card (automatic): ignore text selections, which only count on Re-scan.
  return function extract(opts = {}) {
    if (!document.body) return { ok: false };
    const sel = opts.auto ? '' : (window.getSelection?.().toString() || '').trim();
    let job = null;
    if (sel.length > 200) job = { title: txt('h1') || document.title, company: '', description: sel, source: 'your selection' };
    const gate = platformGate();
    if (!job && gate === 'not-job') return { ok: false, url: location.href, pageTitle: document.title, reason: 'not-job-page' };
    if (!job) job = fromJsonLd();
    const site = fromSite();
    if (site) {
      const siteCo = validCompany(site.company), jobCo = validCompany(job?.company);
      if (!job || site.description.length > job.description.length * 1.25) job = { ...site, title: site.title || job?.title, company: siteCo || jobCo, location: site.location || job?.location };
      else { job.title ||= site.title; job.company = jobCo || siteCo; job.location ||= site.location; }
    }
    if (!job) {
      // Cheap gate before the DOM-wide scans, so normal pages cost ~nothing.
      const sample = document.body.textContent.slice(0, 200000);
      if (signalCount(sample) < 2) return { ok: false, url: location.href, pageTitle: document.title };
      job = fromGeneric() || fromAnchor() || fromHeuristic();
    }
    if (!job || job.description.length < 150) return { ok: false, url: location.href, pageTitle: document.title };
    const meta = resolveMeta(job);
    return {
      ok: true, url: location.href, pageTitle: document.title,
      title: meta.title.slice(0, 160),
      company: meta.company.slice(0, 100),
      location: meta.location.slice(0, 120),
      description: job.description.slice(0, 30000),
      source: job.source,
      // Where each field came from, which ones are weak (AI may refine those) and raw hints for that refinement.
      meta: { titleFrom: meta.titleFrom, companyFrom: meta.companyFrom, locationFrom: meta.locationFrom, weak: meta.weak },
      hints: meta.hints,
      // In embedded frames only trust structured data or known job platforms (e.g. an embedded Greenhouse board).
      confident: !job.weak && (STRONG.has(job.source) || SITES.some(x => x.name === job.source) || (window.top === window && jobContext())),
    };
  };
})();
__shortlistExtract();
