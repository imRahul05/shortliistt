// Inline match score badges on job search listing cards (LinkedIn, Naukri, Indeed, Wellfound, Glassdoor, etc.).
// Runs in top frame only; stays completely silent on non-job websites or when disabled in Settings.
(() => {
  if (window.top !== window || window.__shortlistListBadges) return;
  window.__shortlistListBadges = true;

  const PORTALS = [
    {
      name: 'linkedin',
      host: /(^|\.)linkedin\.com$/i,
      card: '.job-card-container, li[data-occludable-job-id], .jobs-search-results__list-item, .base-card.job-search-card, .discovery-templates-entity-item, li.jobs-home-scalable-list__item',
      linkSelector: 'a[href*="/jobs/view/"], a[href*="currentJobId="]',
      title: 'a.job-card-list__title--link, a.job-card-container__link, .artdeco-entity-lockup__title a, .base-search-card__title, a[href*="/jobs/view/"], a[href*="currentJobId="]',
      company: '.artdeco-entity-lockup__subtitle, .job-card-container__primary-description, .base-search-card__subtitle',
      snippet: '.job-card-list__insight, .job-card-container__footer-wrapper',
    },
    {
      name: 'naukri',
      host: /(^|\.)naukri\.com$/i,
      card: '.srp-jobtuple-wrapper, .cust-job-tuple, article.jobTuple, .jobTuple',
      title: 'a.title, .row1 a, .jobTupleHeader a',
      company: 'a.comp-name, .comp-name, .subTitle',
      experience: '.expwdth, .exp-wrap, .experience',
      skills: '.tags-gt li, .tag-li, .dot-gt',
      snippet: '.job-desc, .row4',
    },
    {
      name: 'indeed',
      host: /(^|\.)indeed\.[a-z.]+$/i,
      card: '.job_seen_beacon, td.resultContent, .resultContent',
      title: 'h2.jobTitle a, a.jcs-JobTitle, h2.jobTitle',
      company: '[data-testid="company-name"], .companyName',
      snippet: '.job-snippet, [data-testid="jobsnippet_footer"], .underShelfFooter',
    },
    {
      name: 'wellfound',
      host: /(^|\.)(wellfound\.com|angel\.co)$/i,
      card: '[data-test="StartupResult"], [data-test="JobSearchResult"], div[class*="JobListing"], div[class*="styles_jobListing"]',
      title: 'a[data-test="job-title"], a[href*="/jobs/"], h2, h3',
      company: 'a[data-test="startup-link"], h2[class*="company"]',
      skills: '[class*="tag" i], [class*="skill" i]',
      snippet: '[class*="description" i], [class*="compensation" i]',
    },
    {
      name: 'glassdoor',
      host: /(^|\.)glassdoor\.[a-z.]+$/i,
      card: 'li[data-test="jobListing"], article[data-test="jobListing"], [class*="JobsList_jobListItem"]',
      title: 'a[data-test="job-title"], [data-test="job-title"]',
      company: '[data-test="employer-short-name"], [class*="EmployerProfile_compactEmployerName"]',
      snippet: '[data-test="descSnippet"], [class*="JobCard_jobDescriptionSnippet"]',
    },
    {
      name: 'internshala',
      host: /(^|\.)internshala\.com$/i,
      card: '.individual_internship',
      title: '.job-internship-name a, .profile a, h3 a',
      company: '.company-name, .link_display_like_text',
      skills: '.round_tabs, .skill-tag',
      snippet: '.internship_other_details_container',
    },
    {
      name: 'india-boards',
      host: /(^|\.)(instahyre\.com|hirist\.tech|hirist\.com|cutshort\.io|foundit\.in|monsterindia\.com|monster\.com|shine\.com|dice\.com|apna\.co|iimjobs\.com)$/i,
      card: '.employer-block, .job-card, .srpResultCardContainer, [class*="job-card" i], [class*="JobCard"], article',
      title: 'h2 a, h3 a, .job-title, a[href*="job"]',
      company: '.company-name, [class*="company" i]',
      skills: '.skill, .tag, [class*="skill" i], [class*="chip" i]',
      snippet: '.job-desc, [class*="desc" i], p',
    },
    {
      name: 'ats-boards',
      host: /(greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|workable\.com|smartrecruiters\.com|bamboohr\.com|recruitee\.com|breezy\.hr)$/i,
      card: '.opening, .posting, li[data-automation-id="jobItem"], [data-automation-id="compositeHeader"], .ashby-job-posting-brief-list a',
      title: 'a, h3, h5, [data-automation-id="jobTitle"]',
      company: '.company, .posting-categories',
      snippet: '.location, .posting-categories, [data-automation-id="locations"]',
    },
  ];

  const portal = PORTALS.find(p => p.host.test(location.hostname));
  if (!portal) return;

  let alive = true;
  let enabled = true;
  let timer = null;
  let cardSeq = 0;
  let resumeRev = 0;

  const STYLE_ID = 'shortlist-list-badges-style';
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
      .sl-list-badge{
        display:inline-flex !important;align-items:center !important;gap:6px !important;
        padding:3px 9px 3px 5px !important;border-radius:999px !important;
        font:600 11.5px/1.25 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif !important;
        letter-spacing:-.01em !important;vertical-align:middle !important;white-space:nowrap !important;
        text-decoration:none !important;box-sizing:border-box !important;cursor:default !important;
        box-shadow:0 1px 2px rgba(10,10,11,.06) !important;
        transition:transform .12s ease,box-shadow .12s ease !important;
      }
      .sl-list-badge.sl-inline{margin-left:8px !important}
      .sl-list-badge.sl-block-row{display:inline-flex !important;margin:6px 0 4px 0 !important}
      .sl-list-badge:hover{transform:translateY(-1px) !important;box-shadow:0 3px 10px rgba(10,10,11,.10) !important}
      .sl-list-badge.good{background:#ecfdf5 !important;color:#065f46 !important;border:1px solid #a7f3d0 !important}
      .sl-list-badge.warn{background:#fffbeb !important;color:#92400e !important;border:1px solid #fde68a !important}
      .sl-list-badge.bad{background:#fef2f2 !important;color:#991b1b !important;border:1px solid #fecaca !important}
      .sl-list-badge .sl-ico{
        width:16px !important;height:16px !important;border-radius:999px !important;
        display:inline-grid !important;place-items:center !important;flex:none !important;
      }
      .sl-list-badge.good .sl-ico{background:#10b981 !important;color:#fff !important}
      .sl-list-badge.warn .sl-ico{background:#f59e0b !important;color:#fff !important}
      .sl-list-badge.bad .sl-ico{background:#ef4444 !important;color:#fff !important}
      .sl-list-badge .sl-ico svg{width:10px !important;height:10px !important;stroke:currentColor !important;fill:none !important;stroke-width:3.2 !important;stroke-linecap:round !important;stroke-linejoin:round !important}
      .sl-list-badge .sl-pct{font-weight:800 !important;font-variant-numeric:tabular-nums !important;font-size:12px !important}
      .sl-list-badge .sl-sep{opacity:.35 !important;font-weight:400 !important}
      .sl-list-badge .sl-v{font-weight:600 !important;opacity:.92 !important}
      .sl-list-badge .sl-bdot{width:5px !important;height:5px !important;border-radius:99px !important;background:currentColor !important;display:inline-block !important;opacity:.75 !important}
    `;
    (document.head || document.documentElement).appendChild(st);
  }

  function clearBadges() {
    document.querySelectorAll('.sl-list-badge').forEach(el => el.remove());
    document.querySelectorAll('[data-sl-card-sig]').forEach(el => el.removeAttribute('data-sl-card-sig'));
  }

  const send = msg => new Promise(res => {
    try { chrome.runtime.sendMessage(msg, r => { if (chrome.runtime.lastError) res(null); else res(r); }); }
    catch { alive = false; res(null); }
  });

  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return String(h); };

  function extractCard(el, forcedTitleEl = null) {
    const titleEl = forcedTitleEl || el.querySelector(portal.title);
    if (!titleEl) return null;
    // Strip any previously injected badge text from titleEl
    const clone = titleEl.cloneNode(true);
    clone.querySelectorAll('.sl-list-badge').forEach(b => b.remove());
    const title = clean(clone.textContent);
    if (!title || title.length < 3 || title.length > 140 || /^(show all|see all|view all|unlock premium|post a free job)/i.test(title)) return null;

    const company = portal.company ? clean(el.querySelector(portal.company)?.textContent) : '';
    const experience = portal.experience ? clean(el.querySelector(portal.experience)?.textContent) : '';
    const skills = portal.skills
      ? [...el.querySelectorAll(portal.skills)].map(x => clean(x.textContent)).filter(t => t && t.length <= 36).slice(0, 14)
      : [];
    const snippetEl = portal.snippet ? el.querySelector(portal.snippet) : null;
    const snippet = clean(snippetEl?.textContent || el.innerText || '').slice(0, 420);
    const linkEl = titleEl.closest('a') || el.querySelector('a[href]');
    let url = '';
    try { if (linkEl?.href) url = new URL(linkEl.href, location.href).href; } catch {}

    return { titleEl, title, company, experience, skills, snippet, url };
  }

  function renderBadge(cardEl, titleEl, res) {
    cardEl.querySelectorAll('.sl-list-badge').forEach(b => b.remove());
    const tone = res.score >= 75 ? 'good' : res.score >= 55 ? 'warn' : 'bad';
    const host = titleEl.tagName === 'A' ? titleEl : (titleEl.querySelector('a') || titleEl);
    const hostDisp = getComputedStyle(host).display;
    const isBlock = hostDisp === 'block' || hostDisp === 'flex' || portal.name === 'naukri';

    const badge = document.createElement('span');
    badge.className = `sl-list-badge ${tone} ${isBlock ? 'sl-block-row' : 'sl-inline'}`;
    badge.setAttribute('data-sl-badge', '1');
    const shortVerdict = res.score >= 80 ? 'Strong match' : res.score >= 65 ? 'Good match' : res.score >= 50 ? 'Fair match' : 'Low match';
    const ico = '<span class="sl-ico"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>';
    const topSkill = isBlock && res.matched?.length ? `<span class="sl-sep">·</span><span class="sl-v">${res.matched.slice(0, 2).join(', ')}</span>` : '';
    badge.innerHTML = `${ico}<span class="sl-pct">${res.score}%</span><span class="sl-v">${shortVerdict}</span>${topSkill}${res.basis === 'full' ? '<span class="sl-bdot" title="Full JD score"></span>' : ''}`;

    const tipParts = [`Shortlist: ${res.score}% ${res.verdict}`];
    if (res.matched?.length) tipParts.push(`Matched: ${res.matched.join(', ')}`);
    if (res.missing?.length) tipParts.push(`Missing: ${res.missing.join(', ')}`);
    tipParts.push(res.basis === 'full' ? '(Scored from full job description)' : '(Preview score — open job for full JD match)');
    badge.title = tipParts.join(' · ');

    host.insertAdjacentElement('afterend', badge);
  }

  function collectCardPairs() {
    const pairs = [];
    const seenCards = new Set();
    for (const el of [...document.querySelectorAll(portal.card)].slice(0, 60)) {
      if (el.parentElement?.closest(portal.card)) continue;
      if (seenCards.has(el)) continue;
      seenCards.add(el);
      pairs.push({ el, titleEl: null });
    }
    // Link-based fallback (e.g. LinkedIn Jobs Home / Collections where card classes are obfuscated/hashed)
    if (portal.linkSelector) {
      for (const a of [...document.querySelectorAll(portal.linkSelector)].slice(0, 80)) {
        const text = clean(a.textContent);
        if (!text || text.length < 4 || text.length > 130) continue;
        if (/^(show all|see all|view all|apply|easy apply)/i.test(text)) continue;
        const card = a.closest('li, [data-job-id], [data-occludable-job-id], .job-card-container, article') || a.parentElement?.parentElement;
        if (!card || seenCards.has(card)) continue;
        seenCards.add(card);
        pairs.push({ el: card, titleEl: a });
      }
    }
    return pairs.slice(0, 60);
  }

  async function scanCards() {
    if (!alive || !enabled) return;
    ensureStyle();
    const pairs = collectCardPairs();
    if (!pairs.length) return;

    const pending = [];
    const byId = new Map();
    for (const { el, titleEl: forcedTitle } of pairs) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 36) continue;
      const info = extractCard(el, forcedTitle);
      if (!info) continue;
      const sig = `${resumeRev}|${hash(info.title + '|' + info.company + '|' + info.skills.join(','))}`;
      if (el.getAttribute('data-sl-card-sig') === sig && el.querySelector('.sl-list-badge')) continue;
      const id = `c_${++cardSeq}`;
      el.setAttribute('data-sl-card-sig', sig);
      byId.set(id, { el, titleEl: info.titleEl });
      pending.push({
        id,
        title: info.title,
        company: info.company,
        experience: info.experience,
        skills: info.skills,
        snippet: info.snippet,
        url: info.url,
      });
    }
    if (!pending.length) return;

    const r = await send({ type: 'score-cards', cards: pending });
    if (!r || !r.ok || !r.results) return;
    for (const [id, scoreRes] of Object.entries(r.results)) {
      const target = byId.get(id);
      if (!target || !target.el.isConnected) continue;
      renderBadge(target.el, target.titleEl, scoreRes);
    }
  }

  const schedule = (ms = 450) => { clearTimeout(timer); timer = setTimeout(scanCards, ms); };

  chrome.storage.local.get('settings', ({ settings }) => {
    enabled = settings?.listBadges !== false;
    if (enabled) schedule(700);
  });

  new MutationObserver(() => {
    if (alive && enabled) schedule(500);
  }).observe(document.documentElement, { childList: true, subtree: true });

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local' || !alive) return;
    if (ch.settings) {
      const next = ch.settings.newValue?.listBadges !== false;
      if (next !== enabled) {
        enabled = next;
        if (!enabled) clearBadges();
        else schedule(300);
      }
    }
    if (ch.resume || ch.profile || ch.profileData || ch.history) {
      resumeRev++;
      if (enabled) schedule(400);
    }
  });
})();
