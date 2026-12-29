// Inline match score badges on job search listing cards (LinkedIn, Naukri, Indeed, Wellfound, Glassdoor, etc.).
// Runs in top frame only; stays completely silent on non-job websites or when disabled in Settings.
(() => {
  if (window.top !== window || window.__shortlistListBadges) return;
  if (document.contentType && !/html/i.test(document.contentType)) return;
  window.__shortlistListBadges = true;

  const PORTALS = [
    {
      name: 'linkedin',
      host: /(^|\.)linkedin\.com$/i,
      card: '.job-card-container, li[data-occludable-job-id], .jobs-search-results__list-item, .base-card.job-search-card, .discovery-templates-entity-item, li.jobs-home-scalable-list__item, [componentkey^="job-card-component-ref-"][role="button"]',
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
      card: '.job_seen_beacon, div.cardOutline, td.resultContent, .resultContent',
      title: 'h2.jobTitle a, a.jcs-JobTitle, a[data-jk], h2.jobTitle',
      company: '[data-testid="company-name"], .companyName',
      snippet: '.job-snippet, [data-testid="jobsnippet_footer"], .underShelfFooter, .jobMetaDataGroup',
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

  const scoredCards = new Map();
  const queuedUrls = new Set();
  const naukriRichById = new Map();
  if (portal.name === 'naukri') {
    window.addEventListener('message', e => {
      if (e.source !== window || e.origin !== location.origin) return;
      if (e.data?.type !== 'shortlist-naukri-search' || !Array.isArray(e.data.jobs)) return;
      let added = 0;
      for (const j of e.data.jobs) {
        if (j?.id && !naukriRichById.has(j.id)) { naukriRichById.set(j.id, j); added++; }
      }
      if (added && alive && enabled) schedule(200);
    });
  }
  const DROP_PARAMS = new Set([
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
    'refid', 'trackingid', 'trk', 'ebp', 'ref', 'src', 'gh_src',
  ]);
  function normUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    try {
      const u = new URL(raw.trim());
      if (!/^https?:$/i.test(u.protocol)) return '';
      if (/(^|\.)linkedin\.com$/i.test(u.hostname)) {
        const jid = u.searchParams.get('currentJobId') || (u.pathname.match(/\/jobs\/view\/(\d+)/) || [])[1];
        if (jid) return `https://www.linkedin.com/jobs/view/${jid}`;
      }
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
      return raw.trim();
    }
  }
  function syncQueuedUrls(list) {
    queuedUrls.clear();
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || item.status === 'skipped') continue;
      if (item.id) queuedUrls.add(item.id);
      if (item.url) {
        queuedUrls.add(item.url);
        const n = normUrl(item.url);
        if (n) queuedUrls.add(n);
      }
    }
  }
  function isUrlQueued(url) {
    if (!url) return false;
    return queuedUrls.has(url) || queuedUrls.has(normUrl(url));
  }
  function markUrlQueued(url) {
    if (!url) return;
    queuedUrls.add(url);
    const n = normUrl(url);
    if (n) queuedUrls.add(n);
  }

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
        text-decoration:none !important;box-sizing:border-box !important;cursor:pointer !important;
        box-shadow:0 1px 2px rgba(10,10,11,.06) !important;
        transition:transform .12s ease,box-shadow .12s ease !important;
      }
      .sl-list-badge.sl-inline{margin-left:8px !important}
      .sl-list-badge.sl-block-row{display:inline-flex !important;margin:6px 0 4px 0 !important}
      .sl-list-badge:hover{transform:translateY(-1px) !important;box-shadow:0 3px 10px rgba(10,10,11,.10) !important}
      .sl-list-badge.good{background:#ecfdf5 !important;color:#065f46 !important;border:1px solid #a7f3d0 !important}
      .sl-list-badge.warn{background:#fffbeb !important;color:#92400e !important;border:1px solid #fde68a !important}
      .sl-list-badge.bad{background:#fef2f2 !important;color:#991b1b !important;border:1px solid #fecaca !important}
      .sl-list-badge.sl-info{background:#eff6ff !important;color:#1e40af !important;border:1px dashed #bfdbfe !important}
      .sl-list-badge.sl-loading{background:#f4f4f6 !important;color:#52525b !important;border:1px solid #e4e4e7 !important}
      .sl-list-badge.sl-preview{border-style:dashed !important;opacity:.92 !important}
      .sl-list-badge .sl-ico{
        width:16px !important;height:16px !important;border-radius:999px !important;
        display:inline-grid !important;place-items:center !important;flex:none !important;
      }
      .sl-list-badge.good .sl-ico{background:#10b981 !important;color:#fff !important}
      .sl-list-badge.warn .sl-ico{background:#f59e0b !important;color:#fff !important}
      .sl-list-badge.bad .sl-ico{background:#ef4444 !important;color:#fff !important}
      .sl-list-badge.sl-info .sl-ico{background:#3b82f6 !important;color:#fff !important}
      .sl-list-badge.sl-loading .sl-ico{background:#a1a1aa !important;color:#fff !important}
      .sl-list-badge .sl-ico svg{width:10px !important;height:10px !important;stroke:currentColor !important;fill:none !important;stroke-width:3.2 !important;stroke-linecap:round !important;stroke-linejoin:round !important}
      .sl-list-badge .sl-pct{font-weight:800 !important;font-variant-numeric:tabular-nums !important;font-size:12px !important}
      .sl-list-badge .sl-sep{opacity:.35 !important;font-weight:400 !important}
      .sl-list-badge .sl-v{font-weight:600 !important;opacity:.92 !important}
      .sl-list-badge .sl-bdot{width:5px !important;height:5px !important;border-radius:99px !important;background:currentColor !important;display:inline-block !important;opacity:.75 !important}
      .sl-list-badge .sl-spin{width:10px !important;height:10px !important;border:1.8px solid currentColor !important;border-right-color:transparent !important;border-radius:999px !important;display:inline-block !important;animation:sl-sp .7s linear infinite !important}
      @keyframes sl-sp{to{transform:rotate(360deg)}}
    `;
    (document.head || document.documentElement).appendChild(st);
  }

  /* ---------- Clickable Match Preview Card Popover (Shadow DOM) ---------- */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let popHost = null, popRoot = null, popAnchor = null;
  function closePop() {
    if (popHost) popHost.remove();
    popAnchor = null;
  }
  function ensurePop() {
    if (popHost) return;
    popHost = document.createElement('shortlist-badge-pop');
    popHost.style.cssText = 'all:initial;position:fixed;z-index:2147483647;';
    popRoot = popHost.attachShadow({ mode: 'open' });
    popRoot.innerHTML = `<style>
      :host{--bg:#fff;--fg:#0a0a0b;--mut:#6b6b74;--line:#e6e6ea;--soft:#f4f4f6;--good:#12804a;--goodbg:#e9f7ef;--warn:#b25e09;--warnbg:#fdf3e6;--bad:#c0322b;--badbg:#fdecea;--shadow:0 4px 16px rgba(0,0,0,.10),0 14px 36px rgba(0,0,0,.16)}
      @media (prefers-color-scheme:dark){:host{--bg:#16161a;--fg:#f2f2f4;--mut:#9b9ba6;--line:#2a2a31;--soft:#1f1f25;--good:#3ccf86;--goodbg:#12301f;--warn:#f0a542;--warnbg:#33240f;--bad:#f2706a;--badbg:#3a1614}}
      *{box-sizing:border-box;margin:0}
      .card{width:300px;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;animation:pop .16s cubic-bezier(.22,1,.36,1)}
      @keyframes pop{from{opacity:0;transform:translateY(4px) scale(.97)}to{opacity:1;transform:none}}
      .head{display:flex;align-items:center;gap:8px;padding:10px 10px 0 14px}
      .mark{width:18px;height:18px;border-radius:5px;background:var(--fg);display:grid;place-items:center}
      .mark svg{width:11px;height:11px;stroke:var(--bg);fill:none;stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round}
      .brand{font-weight:700;font-size:12.5px;flex:1}
      .x{all:unset;cursor:pointer;width:24px;height:24px;display:grid;place-items:center;border-radius:6px;color:var(--mut);font-size:16px}
      .x:hover{background:var(--soft);color:var(--fg)}
      .body{padding:10px 14px 14px}
      .score{display:flex;align-items:baseline;gap:8px}
      .num{font-size:32px;font-weight:700;letter-spacing:-.04em;line-height:1;font-variant-numeric:tabular-nums}
      .num small{font-size:15px;color:var(--mut);font-weight:500;margin-left:1px}
      .verd{font-size:11.5px;font-weight:700;padding:2px 8px;border-radius:99px}
      .bar{height:4px;border-radius:99px;background:var(--soft);margin:9px 0 10px;overflow:hidden}
      .bar i{display:block;height:100%;border-radius:99px}
      .job{font-weight:600;font-size:13.5px;line-height:1.3}
      .sub{color:var(--mut);font-size:12px;margin-top:2px}
      .lbl{font-size:11px;font-weight:600;color:var(--mut);margin-top:10px;text-transform:uppercase;letter-spacing:.04em}
      .tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:5px}
      .tag{font-size:11.5px;font-weight:500;padding:2px 7px;border-radius:6px}
      .tag.ok{background:var(--goodbg);color:var(--good)}
      .tag.no{background:var(--badbg);color:var(--bad)}
      .basis{font-size:11.5px;color:var(--mut);margin-top:10px}
      .btns{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:10px}
      .btn{all:unset;box-sizing:border-box;cursor:pointer;height:32px;border-radius:8px;display:flex;align-items:center;justify-content:center;gap:5px;font-size:12px;font-weight:600;background:var(--fg);color:var(--bg);transition:opacity .15s,background .15s,color .15s}
      .btn:hover{opacity:.88}
      .btn.ghost{background:var(--soft);color:var(--fg);box-shadow:inset 0 0 0 1px var(--line)}
      .btn.full{grid-column:1 / -1}
      .btn.queued{background:var(--goodbg);color:var(--good);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--good) 28%,transparent)}
    </style><div id="p"></div>`;
    document.addEventListener('click', e => {
      if (popHost?.isConnected && e.target !== popHost && !e.target.closest?.('.sl-list-badge')) closePop();
    }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closePop(); });
  }

  function showCardPopover(badgeEl, info, res, titleEl) {
    ensurePop();
    if (popHost.isConnected && popAnchor === badgeEl) { closePop(); return; }
    popAnchor = badgeEl;
    const [fg, bg] = res.score >= 75 ? ['var(--good)', 'var(--goodbg)'] : res.score >= 55 ? ['var(--warn)', 'var(--warnbg)'] : ['var(--bad)', 'var(--badbg)'];
    const cardUrl = info.url || location.href;
    const isQueued = isUrlQueued(cardUrl);
    const p = popRoot.getElementById('p');
    p.innerHTML = `<div class="card">
      <div class="head">
        <span class="mark"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
        <span class="brand">Shortlist</span>
        <button class="x" data-p="x" title="Close">×</button>
      </div>
      <div class="body">
        ${res.basis === 'full'
          ? `<div class="score"><span class="num">${res.score}<small>%</small></span><span class="verd" style="color:${fg};background:${bg}">${esc(res.verdict)}</span></div>
             <div class="bar"><i style="width:${res.score}%;background:${fg}"></i></div>`
          : `<div class="score"><span class="verd" style="color:#1e40af;background:#eff6ff">Open job for exact full-JD score</span></div><div style="height:8px"></div>`}
        <div class="job">${esc(info.title)}</div>
        <div class="sub">${esc([info.company, info.experience].filter(Boolean).join(' · '))}</div>
        ${res.bestResume && res.basis === 'full' ? `<div class="lbl">Auto-matched resume</div><div class="tags"><span class="tag ok">📄 ${esc(res.bestResume)}</span>${(res.ranked || []).slice(1, 3).map(x => `<span class="tag" style="background:var(--soft);color:var(--mut)">${esc(x.label)} ${x.score}%</span>`).join('')}</div>` : ''}
        ${res.matched?.length ? `<div class="lbl">Matched skills</div><div class="tags">${res.matched.map(m => `<span class="tag ok">✓ ${esc(m)}</span>`).join('')}</div>` : ''}
        ${res.missing?.length ? `<div class="lbl">Missing from resume</div><div class="tags">${res.missing.map(m => `<span class="tag no">${esc(m)}</span>`).join('')}</div>` : ''}
        <div class="basis">${res.basis === 'full' ? 'Scored from full job description.' : 'This portal restricts background JD fetches — open the job once to get & cache its exact score.'}</div>
        <div class="btns">
          <button class="btn" data-p="open-job">Open job →</button>
          <button class="btn ghost${isQueued ? ' queued' : ''}" data-p="queue">${isQueued ? '✓ Queued' : '+ Queue'}</button>
          <button class="btn ghost full" data-p="open-panel">Open Shortlist</button>
        </div>
      </div>
    </div>`;
    p.onclick = e => {
      const btn = e.target.closest('[data-p]');
      const act = btn?.dataset.p;
      if (!act) return;
      if (act === 'x') closePop();
      if (act === 'open-job') {
        closePop();
        if (info.url) window.open(info.url, '_blank', 'noopener');
        else titleEl?.click?.();
      }
      if (act === 'queue') {
        if (isUrlQueued(cardUrl)) return;
        markUrlQueued(cardUrl);
        btn.textContent = '✓ Queued';
        btn.classList.add('queued');
        send({
          type: 'queue-add',
          items: [{
            url: cardUrl,
            title: info.title,
            company: info.company,
            score: res.score,
            bestResume: res.bestResume || '',
          }],
        });
      }
      if (act === 'open-panel') {
        closePop();
        send({ type: 'open-panel' });
      }
    };
    if (!popHost.isConnected) document.documentElement.appendChild(popHost);
    const r = badgeEl.getBoundingClientRect();
    const w = 304, h = popHost.getBoundingClientRect().height || 260;
    const left = Math.max(10, Math.min(window.innerWidth - w - 10, r.left));
    const top = r.bottom + 8 + h <= window.innerHeight ? r.bottom + 8 : Math.max(10, r.top - h - 8);
    popHost.style.left = left + 'px';
    popHost.style.top = top + 'px';
  }

  function clearBadges() {
    closePop();
    scoredCards.clear();
    document.querySelectorAll('.sl-list-badge').forEach(el => el.remove());
    document.querySelectorAll('[data-sl-card-sig]').forEach(el => el.removeAttribute('data-sl-card-sig'));
  }

  const send = msg => new Promise(res => {
    try { chrome.runtime.sendMessage(msg, r => { if (chrome.runtime.lastError) res(null); else res(r); }); }
    catch { alive = false; res(null); }
  });

  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return String(h); };

  function cleanTitleText(el) {
    // LinkedIn often renders both a visual <strong> / [aria-hidden="true"] span AND a visually-hidden duplicate span.
    const inner = el.querySelector('strong, [aria-hidden="true"]');
    const src = (inner || el).cloneNode(true);
    src.querySelectorAll('.sl-list-badge').forEach(b => b.remove());
    return clean(src.textContent);
  }

  function extractCard(el, forcedTitleEl = null) {
    const titleEl = forcedTitleEl || el.querySelector(portal.title);
    if (!titleEl) return null;
    const title = cleanTitleText(titleEl);
    if (!title || title.length < 3 || title.length > 140 || /^(show all|see all|view all|unlock premium|post a free job)/i.test(title)) return null;

    let company = portal.company ? clean(el.querySelector(portal.company)?.textContent) : '';
    const ckJobId = portal.name === 'linkedin' ? (el.getAttribute('componentkey') || '').match(/job-card-component-ref-(\d{6,})/)?.[1] || '' : '';
    if (!company && ckJobId) {
      for (const p of el.querySelectorAll('p')) {
        if (p.contains(titleEl) || titleEl.contains(p)) continue;
        const txt = clean(p.textContent);
        if (!txt || txt === title || txt.length > 80 || /^(posted|easy apply|viewed|applied|promoted|actively reviewing)/i.test(txt)) continue;
        company = txt;
        break;
      }
    }
    let experience = portal.experience ? clean(el.querySelector(portal.experience)?.textContent) : '';
    let skills = portal.skills
      ? [...el.querySelectorAll(portal.skills)].map(x => clean(x.textContent)).filter(t => t && t.length <= 36).slice(0, 14)
      : [];
    const snippetEl = portal.snippet ? el.querySelector(portal.snippet) : null;
    let snippet = clean(snippetEl?.textContent || el.innerText || '').slice(0, 420);
    const linkEl = titleEl.closest('a') || el.querySelector('a[href]');
    let url = '';
    try { if (linkEl?.href) url = new URL(linkEl.href, location.href).href; } catch {}
    if (!url && ckJobId) url = `https://www.linkedin.com/jobs/view/${ckJobId}`;
    if (portal.name === 'naukri' && url && naukriRichById.size) {
      const nkId = (url.match(/(\d{10,14})(?:[/?#]|$)/) || [])[1];
      const rich = nkId ? naukriRichById.get(nkId) : null;
      if (rich) {
        if (rich.experience && !experience) experience = rich.experience;
        if (Array.isArray(rich.skills) && rich.skills.length) {
          const seen = new Set(skills.map(s => s.toLowerCase()));
          for (const sk of rich.skills) {
            if (sk && sk.length <= 40 && !seen.has(sk.toLowerCase())) { seen.add(sk.toLowerCase()); skills.push(sk); }
          }
          skills = skills.slice(0, 20);
        }
        if (rich.description && rich.description.length > snippet.length) {
          snippet = rich.description.slice(0, 1200);
        }
      }
    }

    return { titleEl, title, company, experience, skills, snippet, url };
  }

  const cardTargets = new Map(); // id -> { el, titleEl, info, res }

  function renderBadge(cardEl, titleEl, res, info) {
    const host = titleEl.tagName === 'A' ? titleEl : (titleEl.querySelector('a') || titleEl);
    // Remove only a badge immediately following this title host (so sibling cards in shared containers don't wipe each other).
    if (host.nextElementSibling?.classList?.contains('sl-list-badge')) host.nextElementSibling.remove();
    const isFull = res.basis === 'full';
    const isLoading = !isFull && !!res.enriching;
    const isPartial = !isFull && !isLoading;
    const tone = isLoading ? 'sl-loading' : isPartial ? 'sl-info' : (res.score >= 75 ? 'good' : res.score >= 55 ? 'warn' : 'bad');
    const hostDisp = getComputedStyle(host).display;
    const isBlock = hostDisp === 'block' || hostDisp === 'flex' || portal.name === 'naukri';

    const badge = document.createElement('span');
    badge.className = `sl-list-badge ${tone} ${isBlock ? 'sl-block-row' : 'sl-inline'}`;
    badge.setAttribute('data-sl-badge', '1');
    badge.setAttribute('role', 'button');
    badge.setAttribute('tabindex', '0');

    const ico = '<span class="sl-ico"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>';
    if (isLoading) {
      badge.innerHTML = `<span class="sl-ico"><span class="sl-spin"></span></span><span class="sl-v">Scoring…</span>`;
      badge.title = 'Shortlist: reading full job description in the background…';
    } else if (isPartial) {
      // Never fake a % when the portal blocks background full-JD fetching (e.g. Naukri 406 reCAPTCHA).
      // Show factual skill match count + matched/missing skills from the listing & search payload.
      const mCnt = res.matched?.length || 0;
      const missCnt = res.missing?.length || 0;
      const totCnt = mCnt + missCnt;
      const ratio = totCnt ? `${mCnt}/${totCnt} skills` : '';
      const detail = mCnt
        ? esc(res.matched.slice(0, 2).join(', '))
        : (missCnt ? `Missing ${esc(res.missing.slice(0, 2).join(', '))}` : 'Open for match score');
      const mainTxt = ratio ? `${ratio}<span class="sl-sep">·</span>${detail}` : detail;
      const suffix = totCnt ? '<span class="sl-sep">·</span><span class="sl-v">Open for score</span>' : '';
      badge.innerHTML = `${ico}<span class="sl-v">${mainTxt}</span>${suffix}`;
      const tipParts = ['Shortlist: full JD unavailable in background — open job for exact score'];
      if (totCnt) tipParts.push(`Listing skills: ${mCnt}/${totCnt} matched`);
      if (mCnt) tipParts.push(`Matched: ${res.matched.join(', ')}`);
      if (missCnt) tipParts.push(`Missing: ${res.missing.join(', ')}`);
      badge.title = tipParts.join(' · ');
    } else {
      const shortVerdict = res.score >= 80 ? 'Strong match' : res.score >= 65 ? 'Good match' : res.score >= 50 ? 'Fair match' : 'Low match';
      const subTag = res.bestResume
        ? `<span class="sl-sep">·</span><span class="sl-v">${esc(res.bestResume.slice(0, 18))}</span>`
        : (isBlock && res.matched?.length ? `<span class="sl-sep">·</span><span class="sl-v">${esc(res.matched.slice(0, 2).join(', '))}</span>` : '');
      badge.innerHTML = `${ico}<span class="sl-pct">${res.score}%</span><span class="sl-v">${shortVerdict}</span>${subTag}<span class="sl-bdot" title="Full JD score"></span>`;

      const tipParts = [`Shortlist: ${res.score}% ${res.verdict} (Full JD) — click to view card`];
      if (res.bestResume) tipParts.push(`Best resume: ${res.bestResume}`);
      if (res.matched?.length) tipParts.push(`Matched: ${res.matched.join(', ')}`);
      if (res.missing?.length) tipParts.push(`Missing: ${res.missing.join(', ')}`);
      badge.title = tipParts.join(' · ');
    }

    badge.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      showCardPopover(badge, info, res, host);
    });
    badge.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        showCardPopover(badge, info, res, host);
      }
    });

    host.insertAdjacentElement('afterend', badge);
  }

  function collectCardPairs() {
    const pairs = [];
    const seenAnchors = new Set();
    const seenJobIds = new Set();
    const jobIdOf = href => (String(href || '').match(/(?:\/jobs\/view\/|currentJobId=)(\d{6,})/) || [])[1] || '';

    // LinkedIn's newer SDUI /jobs/search-results/ cards use div[componentkey^="job-card-component-ref-"][role="button"] without <a> links.
    if (portal.name === 'linkedin') {
      for (const card of [...document.querySelectorAll('[componentkey^="job-card-component-ref-"][role="button"]')].slice(0, 60)) {
        const jid = (card.getAttribute('componentkey') || '').match(/job-card-component-ref-(\d{6,})/)?.[1] || '';
        if (jid && seenJobIds.has(jid)) continue;
        const hiddenSpan = card.querySelector('span[aria-hidden="true"]');
        const titleHost = (hiddenSpan && hiddenSpan.parentElement && hiddenSpan.parentElement !== card)
          ? hiddenSpan.parentElement
          : (hiddenSpan || card.querySelector('p'));
        if (!titleHost) continue;
        if (jid) seenJobIds.add(jid);
        seenAnchors.add(titleHost);
        pairs.push({ el: card, titleEl: titleHost });
      }
    }

    // On LinkedIn, link-based discovery is the most resilient across Jobs Home, Search, Collections, and Recommended.
    if (portal.linkSelector) {
      for (const a of [...document.querySelectorAll(portal.linkSelector)].slice(0, 120)) {
        const text = cleanTitleText(a);
        if (!text || text.length < 4 || text.length > 130) continue;
        if (/^(show all|see all|view all|apply|easy apply|save|saved|dismiss|unlock premium)/i.test(text)) continue;
        const jid = jobIdOf(a.href);
        if (jid && seenJobIds.has(jid)) continue;
        if (seenAnchors.has(a)) continue;
        const card = a.closest('li, [data-job-id], [data-occludable-job-id], .job-card-container, article, [class*="job-card" i]') || a.parentElement?.parentElement;
        if (!card) continue;
        if (jid) seenJobIds.add(jid);
        seenAnchors.add(a);
        pairs.push({ el: card, titleEl: a });
      }
    }
    const seenCards = new Set(pairs.map(p => p.el));
    for (const el of [...document.querySelectorAll(portal.card)].slice(0, 60)) {
      if (el.parentElement?.closest(portal.card)) continue;
      if (seenCards.has(el)) continue;
      seenCards.add(el);
      pairs.push({ el, titleEl: null });
    }
    return pairs.slice(0, 60);
  }

  async function scanCards() {
    if (!alive || !enabled) return;
    ensureStyle();
    const pairs = collectCardPairs();
    if (!pairs.length) return;

    const vh = window.innerHeight || 900;
    const candidates = [];
    for (const { el, titleEl: forcedTitle } of pairs) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 36) continue;
      const info = extractCard(el, forcedTitle);
      if (!info) continue;
      const host = info.titleEl.tagName === 'A' ? info.titleEl : (info.titleEl.querySelector('a') || info.titleEl);
      const sig = `${resumeRev}|${hash(info.title + '|' + info.company + '|' + info.skills.join(','))}`;
      if (host.getAttribute('data-sl-card-sig') === sig && host.nextElementSibling?.classList?.contains('sl-list-badge')) continue;
      const inView = rect.bottom >= -200 && rect.top <= vh + 500;
      const dist = inView ? Math.abs(rect.top) : 10000 + Math.abs(rect.top);
      candidates.push({ el, host, info, sig, dist });
    }
    if (!candidates.length) return;
    // Prioritize visible & near-viewport cards so background JD fetches score what the user is looking at first.
    candidates.sort((a, b) => a.dist - b.dist);

    const pending = [];
    const byId = new Map();
    for (const { el, host, info, sig } of candidates) {
      const id = `c_${++cardSeq}`;
      host.setAttribute('data-sl-card-sig', sig);
      const target = { el, titleEl: info.titleEl, info, res: null };
      byId.set(id, target);
      cardTargets.set(id, target);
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
    if (cardTargets.size > 200) {
      const drop = [...cardTargets.keys()].slice(0, cardTargets.size - 120);
      drop.forEach(k => cardTargets.delete(k));
    }

    const r = await send({ type: 'score-cards', cards: pending, enrich: true });
    if (!r || !r.ok || !r.results) return;
    for (const [id, scoreRes] of Object.entries(r.results)) {
      const target = byId.get(id);
      if (!target || !target.el.isConnected) continue;
      target.res = scoreRes;
      const key = target.info.url || id;
      scoredCards.set(key, {
        url: target.info.url || '',
        title: target.info.title || '',
        company: target.info.company || '',
        score: scoreRes.score,
        bestResume: scoreRes.bestResume || '',
      });
      renderBadge(target.el, target.titleEl, scoreRes, target.info);
    }
  }

  const schedule = (ms = 450) => { clearTimeout(timer); timer = setTimeout(scanCards, ms); };

  chrome.storage.local.get(['settings', 'applyQueue'], ({ settings, applyQueue }) => {
    syncQueuedUrls(applyQueue);
    const muted = Array.isArray(settings?.mutedHosts) && settings.mutedHosts.includes(location.hostname.toLowerCase());
    enabled = settings?.listBadges !== false && !muted;
    if (enabled) schedule(700);
  });

  new MutationObserver(() => {
    if (alive && enabled) schedule(500);
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Catch virtualized scroll containers (especially LinkedIn's inner job-list pane).
  document.addEventListener('scroll', () => { if (alive && enabled) schedule(400); }, true);
  if (portal.name === 'linkedin') {
    const liInterval = setInterval(() => {
      if (!alive) { clearInterval(liInterval); return; }
      if (enabled && document.visibilityState === 'visible') scanCards();
    }, 2500);
  }

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local' || !alive) return;
    if (ch.applyQueue) syncQueuedUrls(ch.applyQueue.newValue);
    if (ch.settings) {
      const s = ch.settings.newValue || {};
      const muted = Array.isArray(s.mutedHosts) && s.mutedHosts.includes(location.hostname.toLowerCase());
      const next = s.listBadges !== false && !muted;
      if (next !== enabled) {
        enabled = next;
        if (!enabled) clearBadges();
        else schedule(300);
      }
    }
    if (ch.resume || ch.resumes || ch.profile || ch.profileData || ch.history) {
      resumeRev++;
      if (enabled) schedule(400);
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === 'card-score-update' && msg.id && msg.result) {
      const target = cardTargets.get(msg.id);
      if (target && target.el.isConnected) {
        target.res = msg.result;
        const key = target.info.url || msg.id;
        scoredCards.set(key, {
          url: target.info.url || '',
          title: target.info.title || '',
          company: target.info.company || '',
          score: msg.result.score,
          bestResume: msg.result.bestResume || '',
        });
        renderBadge(target.el, target.titleEl, msg.result, target.info);
      }
      return;
    }
    if (msg?.type === 'card-score-done' && msg.id) {
      const target = cardTargets.get(msg.id);
      if (target && target.el.isConnected && target.res?.enriching) {
        target.res = { ...target.res, enriching: false };
        renderBadge(target.el, target.titleEl, target.res, target.info);
      }
      return;
    }
    if (msg?.type === 'get-scored-cards') {
      const minScore = msg.minScore != null && Number.isFinite(Number(msg.minScore)) ? Number(msg.minScore) : 75;
      const cards = [...scoredCards.values()]
        .filter(c => typeof c.url === 'string' && /^https?:\/\//i.test(c.url) && typeof c.score === 'number' && c.score >= minScore)
        .sort((a, b) => b.score - a.score);
      reply({ ok: true, cards });
    }
  });
})();
