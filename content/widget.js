// Floating match card shown on job pages. Runs in every page; does nothing unless a job posting is detected.
(() => {
  if (window.__shortlistWidget) return;
  if (document.contentType && !/html/i.test(document.contentType)) return;
  window.__shortlistWidget = true;
  const isTop = window.top === window;

  // Sub-frames (embedded Greenhouse/Lever/Workday boards): detect only; the card is drawn by the top frame.
  if (!isTop) {
    let lastH = '';
    const scan = () => {
      if (innerWidth < 320 || innerHeight < 240) return;
      let job; try { job = __shortlistExtract({ auto: true }); } catch { return; }
      if (!job?.ok || !job.confident) return;
      let h = 0; const k = job.title + job.description.slice(0, 2000); for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) | 0;
      if (String(h) === lastH) return; lastH = String(h);
      try { chrome.runtime.sendMessage({ type: 'match', job }); } catch {}
    };
    let t; const later = ms => { clearTimeout(t); t = setTimeout(scan, ms); };
    later(900);
    const stopAt = Date.now() + 20000;
    const subObs = new MutationObserver(() => {
      if (Date.now() < stopAt) later(1000);
      else subObs.disconnect();
    });
    subObs.observe(document.documentElement, { childList: true, subtree: true });
    return;
  }

  const ssGet = k => { try { return sessionStorage.getItem(k); } catch { return null; } };
  const ssSet = (k, v) => { try { sessionStorage.setItem(k, v); } catch {} };
  const ssDel = k => { try { sessionStorage.removeItem(k); } catch {} };

  let alive = true, lastUrl = '', lastHash = '', settleUntil = 0, timer = null, state = null;
  let settings = { widget: true, widgetPos: 'br', widgetStyle: 'dock' };
  let userMin = ssGet('shortlist-min') === '1';
  let panelOpen = false;
  let expandedWhileOpen = false;
  const isMinimized = () => userMin || (panelOpen && !expandedWhileOpen);
  const isDock = () => settings.widgetStyle !== 'card';
  const dismissed = new Set();

  const send = msg => new Promise(res => {
    try { chrome.runtime.sendMessage(msg, r => { if (chrome.runtime.lastError) res(null); else res(r); }); }
    catch { alive = false; res(null); } // extension reloaded: this script is orphaned
  });
  const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return String(h); };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- font (Geist, bundled — injected lazily only when widget/drawer renders) ---------- */
  let fontLoaded = false;
  const ensureFont = () => {
    if (fontLoaded) return;
    fontLoaded = true;
    try {
      const f = document.createElement('style');
      f.textContent = `@font-face{font-family:"Shortlist Geist";src:url("${chrome.runtime.getURL('lib/fonts/Geist-Variable.woff2')}") format("woff2");font-weight:100 900;font-display:swap}`;
      document.documentElement.appendChild(f);
    } catch {}
  };

  /* ---------- shadow host (pure DOM, Trusted-Types safe on LinkedIn strict CSP) ---------- */
  const host = document.createElement('shortlist-card');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483646;';
  const root = host.attachShadow({ mode: 'open' });
  const baseStyle = document.createElement('style');
  baseStyle.textContent = `
    :host{--aibg:#eef3ff;--aifg:#16244a;--ailine:#d6e1fb;--bg:#fff;--fg:#0a0a0b;--mut:#6b6b74;--line:#e6e6ea;--soft:#f4f4f6;--good:#12804a;--goodbg:#e9f7ef;--warn:#b25e09;--warnbg:#fdf3e6;--bad:#c0322b;--badbg:#fdecea;--shadow:0 1px 2px rgba(0,0,0,.06),0 8px 28px rgba(0,0,0,.12)}
    @media (prefers-color-scheme:dark){:host(:not([data-theme=light])){--bg:#16161a;--fg:#f2f2f4;--mut:#9b9ba6;--line:#2a2a31;--soft:#1f1f25;--good:#3ccf86;--goodbg:#12301f;--warn:#f0a542;--warnbg:#33240f;--bad:#f2706a;--badbg:#3a1614;--shadow:0 1px 2px rgba(0,0,0,.4),0 10px 30px rgba(0,0,0,.5);--aibg:#152342;--aifg:#dbe6ff;--ailine:#22386a}}
    :host([data-theme=dark]){--bg:#16161a;--fg:#f2f2f4;--mut:#9b9ba6;--line:#2a2a31;--soft:#1f1f25;--good:#3ccf86;--goodbg:#12301f;--warn:#f0a542;--warnbg:#33240f;--bad:#f2706a;--badbg:#3a1614;--shadow:0 1px 2px rgba(0,0,0,.4),0 10px 30px rgba(0,0,0,.5);--aibg:#152342;--aifg:#dbe6ff;--ailine:#22386a}
    *{box-sizing:border-box;margin:0}
    .wrap{font:13px/1.4 "Shortlist Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg);-webkit-font-smoothing:antialiased;animation:in .28s cubic-bezier(.2,.8,.2,1)}
    @keyframes in{from{opacity:0;transform:translateY(8px) scale(.98)}}
    .card{width:292px;background:var(--bg);border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;animation:pop .22s cubic-bezier(.22,1,.36,1)}
    @keyframes pop{from{opacity:0;transform:scale(.95) translateY(4px)}to{opacity:1;transform:none}}
    .head{display:flex;align-items:center;gap:8px;padding:10px 10px 0 14px;cursor:grab;user-select:none;touch-action:none}
    .head:active,.pill:active,.dock:active{cursor:grabbing}
    .mark{width:18px;height:18px;border-radius:5px;background:var(--fg);display:grid;place-items:center}
    .mark svg{width:11px;height:11px;stroke:var(--bg)}
    .brand{font-weight:600;font-size:12.5px;letter-spacing:-.01em;flex:1}
    .ib{all:unset;cursor:pointer;width:24px;height:24px;display:grid;place-items:center;border-radius:6px;color:var(--mut);transition:background .15s,color .15s}
    .ib:hover{background:var(--soft);color:var(--fg)}
    .ib svg{width:14px;height:14px}
    .body{padding:10px 14px 14px}
    .score{display:flex;align-items:center;gap:10px}
    .score-meta{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}
    .ring{position:relative;display:inline-grid;place-items:center;flex:none}
    .ring svg{display:block;transform:rotate(-90deg)}
    .ring .rk{fill:none;stroke:var(--soft)}
    .ring .rp{fill:none;stroke-linecap:round;transition:stroke-dashoffset .55s cubic-bezier(.22,1,.36,1)}
    .ring-val{position:absolute;inset:0;display:grid;place-items:center;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.03em;color:var(--fg);line-height:1}
    .num{font-size:32px;font-weight:600;letter-spacing:-.04em;line-height:1;font-variant-numeric:tabular-nums}
    .num small{font-size:14px;color:var(--mut);font-weight:500;margin-left:1px}
    .verdict{font-size:12px;font-weight:600;padding:2px 8px;border-radius:99px}
    .bar{height:4px;border-radius:99px;background:var(--soft);margin:10px 0 10px;overflow:hidden}
    .bar i{display:block;height:100%;border-radius:99px;transition:width .6s cubic-bezier(.2,.8,.2,1)}
    .job{font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .sub{color:var(--mut);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .row{display:flex;justify-content:space-between;font-size:12px;color:var(--mut);margin-top:10px}
    .row b{color:var(--fg);font-weight:600;font-variant-numeric:tabular-nums}
    .tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
    .tag{font-size:11.5px;font-weight:500;padding:2px 7px;border-radius:6px;background:var(--badbg);color:var(--bad)}
    .btn{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:6px;width:100%;margin-top:12px;height:32px;border-radius:8px;background:var(--fg);color:var(--bg);font-weight:600;font-size:12.5px;transition:opacity .15s,transform .12s}
    .btn:hover{opacity:.88}
    .btn:active{transform:scale(.98)}
    .btn svg{width:13px;height:13px}
    .pill{all:unset;cursor:pointer;display:flex;align-items:center;gap:7px;padding:7px 12px 7px 8px;background:var(--bg);border:1px solid var(--line);border-radius:99px;box-shadow:var(--shadow);font-weight:600;font-variant-numeric:tabular-nums;animation:pop .2s cubic-bezier(.22,1,.36,1);transition:transform .15s,box-shadow .15s}
    .pill:hover{transform:translateY(-1px);box-shadow:0 4px 16px rgba(0,0,0,.14)}
    .dock{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:7px;padding:10px 7px 10px 9px;background:var(--bg);border:1px solid var(--line);border-right:none;border-radius:14px 0 0 14px;box-shadow:var(--shadow);user-select:none;touch-action:none;animation:dockIn .22s cubic-bezier(.22,1,.36,1);transition:padding-right .18s cubic-bezier(.22,1,.36,1),box-shadow .18s}
    .dock:hover{padding-right:13px;box-shadow:0 2px 4px rgba(0,0,0,.08),0 10px 28px rgba(0,0,0,.16)}
    @keyframes dockIn{from{opacity:0;transform:translateX(14px)}to{opacity:1;transform:none}}
    .dock-mark{display:flex;flex-direction:column;align-items:center;gap:4px}
    .dock-mark .mark{width:16px;height:16px;border-radius:5px}
    .dock-mark .mark svg{width:9.5px;height:9.5px}
    .dock-lbl{writing-mode:vertical-rl;transform:rotate(180deg);font-size:10px;font-weight:600;letter-spacing:.05em;color:var(--mut);line-height:1}
    .dock-badge{width:34px;height:34px;border-radius:99px;display:grid;place-items:center;background:var(--goodbg);color:var(--good)}
    .dock-badge svg{width:15px;height:15px}
    @media (prefers-reduced-motion:reduce){.card,.pill,.dock,.wrap{animation:none!important}}
    .pill .mark{width:20px;height:20px;border-radius:99px}
    .dot{width:7px;height:7px;border-radius:99px}
    .muted{color:var(--mut)}
    .track{display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12px;flex-wrap:wrap}
    .track .ok{color:var(--good);font-weight:600}
    .lnk{all:unset;cursor:pointer;font-weight:600;color:var(--fg);text-decoration:underline;text-underline-offset:2px}
    .toast{width:292px;margin-top:8px;padding:10px 12px;border-radius:12px;background:var(--bg);border:1px solid var(--line);box-shadow:var(--shadow);font-size:12.5px;display:flex;gap:8px;align-items:center}
    .note{margin-top:10px;font-size:12px;line-height:1.45;color:var(--fg);background:var(--soft);border-radius:8px;padding:8px 10px}
    .note b{font-weight:600;color:var(--warn)}
    .btns{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:12px}
    .btns .btn{margin-top:0}
    .btn.ai{background:#2563eb;color:#fff;box-shadow:0 1px 2px rgba(37,99,235,.3),inset 0 1px 0 rgba(255,255,255,.15)}
    .btn.ai svg{width:12px;height:12px}
    .btn.ai{position:relative}
    .btn.ai::after{content:"";position:absolute;top:0;bottom:0;left:-60%;width:45%;pointer-events:none;background:linear-gradient(105deg,transparent,rgba(255,255,255,.5) 50%,transparent);transform:skewX(-20deg);animation:sh 3.6s cubic-bezier(.4,0,.2,1) infinite}
    @keyframes sh{0%{left:-60%}38%,100%{left:130%}}
    @media (prefers-reduced-motion:reduce){.btn.ai::after{display:none}}
    .btn.ghost{background:var(--soft);color:var(--fg);box-shadow:inset 0 0 0 1px var(--line)}
    .btn svg{width:12px;height:12px}
    .btn{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 8px}
    .ai-box{margin-top:12px;padding:10px 11px;border-radius:10px;background:var(--aibg);color:var(--aifg);font-size:12.3px;line-height:1.5;max-height:240px;overflow:auto;border:1px solid var(--ailine)}
    .ai-box p{margin:0 0 6px}.ai-box ul{margin:2px 0 6px;padding-left:16px}.ai-box li{margin:2px 0}.ai-box b{font-weight:600}
    .cl-box{margin-top:10px;padding:9px 10px;border-radius:10px;background:var(--aibg);border:1px solid var(--ailine);font-size:12px;line-height:1.45;color:var(--aifg)}
    .cl-prev{margin-top:6px;padding:6px 8px;border-radius:7px;background:var(--bg);color:var(--fg);font-size:11.5px;max-height:84px;overflow:auto;white-space:pre-wrap;border:1px solid var(--line)}
    .cl-row{display:flex;gap:5px;margin-top:6px}
    .cl-in{flex:1;min-width:0;height:28px;padding:0 8px;border-radius:7px;border:1px solid var(--line);background:var(--bg);color:var(--fg);font:11.5px/1.3 inherit;outline:none}
    .cl-in:focus{border-color:#2563eb}
    .cl-row .btn{width:auto;margin-top:0;height:28px;padding:0 10px;font-size:11.5px;flex:none}
    .jr-top{display:flex;align-items:center;justify-content:space-between;font-size:12px;margin:8px 0 5px;font-variant-numeric:tabular-nums}
    .jr-bar{height:4px;border-radius:99px;background:var(--soft);overflow:hidden;margin-bottom:8px}
    .jr-bar i{display:block;height:100%;border-radius:99px;background:#10b981;transition:width .45s cubic-bezier(.22,1,.36,1)}
    .jr-list{border-left:2px solid #10b981;margin:6px 0 8px 6px;padding-left:10px;display:flex;flex-direction:column;gap:3px;font-size:11.5px}
    .jr-item{display:flex;align-items:center;justify-content:space-between;gap:6px;color:var(--fg);cursor:pointer;padding:2px 4px;margin:0 -4px;border-radius:5px;transition:background .12s}
    .jr-item:hover{background:var(--soft)}
    .jr-item.pend{color:var(--mut)}
    .jr-item .ok{color:#10b981;font-weight:700}
    .btn.em{background:#10b981;color:#052e16;font-weight:700;box-shadow:0 2px 10px rgba(16,185,129,.28)}
    .head-pill{all:unset;cursor:pointer;font-size:11px;font-weight:600;padding:2px 7px;border-radius:99px;font-variant-numeric:tabular-nums;transition:opacity .15s}
    .head-pill:hover{opacity:.82}
    .swap-box{margin-top:9px;padding:8px 10px;border-radius:10px;background:var(--aibg);border:1px solid var(--ailine);font-size:11.8px;line-height:1.4;color:var(--aifg)}
    .swap-box b{font-weight:600}
    .swap-box .btns{margin-top:7px}
    .swap-box .btn{height:28px;font-size:11.5px}
    .spin{width:12px;height:12px;border:1.75px solid currentColor;border-right-color:transparent;border-radius:50%;display:inline-block;animation:sp .7s linear infinite;vertical-align:-2px;margin-right:6px}
    @keyframes sp{to{transform:rotate(360deg)}}`;
  const W = document.createElement('div');
  W.className = 'wrap';
  W.id = 'w';
  root.append(baseStyle, W);

  // Trusted-Types-safe HTML setter: uses native innerHTML when allowed, and falls back to pure DOM nodes on strict CSP sites (e.g. LinkedIn).
  const SVG_TAGS = new Set(['svg', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'g']);
  const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'path', 'circle', 'rect', 'line']);
  const decodeEnt = s => s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|#39|nbsp);/gi, (_, e) => {
    const l = e.toLowerCase();
    if (l === 'amp') return '&';
    if (l === 'lt') return '<';
    if (l === 'gt') return '>';
    if (l === 'quot') return '"';
    if (l === '#39') return "'";
    if (l === 'nbsp') return '\u00a0';
    if (l.startsWith('#x')) return String.fromCodePoint(parseInt(l.slice(2), 16));
    if (l.startsWith('#')) return String.fromCodePoint(parseInt(l.slice(1), 10));
    return _;
  });
  let ttBlocked = false;
  function setHtml(el, html) {
    if (!ttBlocked) {
      try { el.innerHTML = html; return; }
      catch { ttBlocked = true; }
    }
    const frag = document.createDocumentFragment();
    const stack = [frag];
    const tokRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g;
    let m;
    while ((m = tokRe.exec(String(html || '')))) {
      if (m[5] != null) {
        stack[stack.length - 1].appendChild(document.createTextNode(decodeEnt(m[5])));
        continue;
      }
      const closing = m[1] === '/';
      const tag = m[2].toLowerCase();
      const attrStr = m[3] || '';
      const selfClose = m[4] === '/' || VOID_TAGS.has(tag);
      if (closing) {
        for (let i = stack.length - 1; i > 0; i--) {
          if (stack[i].nodeName.toLowerCase() === tag) { stack.length = i; break; }
        }
        continue;
      }
      const inSvg = SVG_TAGS.has(tag) || stack[stack.length - 1].namespaceURI === 'http://www.w3.org/2000/svg';
      const node = inSvg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
      const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let am;
      while ((am = attrRe.exec(attrStr))) {
        const k = am[1];
        const v = am[2] ?? am[3] ?? am[4] ?? '';
        try { node.setAttribute(k, decodeEnt(v)); } catch {}
      }
      stack[stack.length - 1].appendChild(node);
      if (!selfClose) stack.push(node);
    }
    el.replaceChildren(frag);
  }

  const ICON = {
    mark: '<svg viewBox="0 0 24 24" fill="none" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    min: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 12h12"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    bolt: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5l1.9 5.6 5.6 1.9-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  };
  const STATUS = { saved: 'Saved', applied: 'Applied', interview: 'Interviewing', offer: 'Offer', rejected: 'Rejected', ghosted: 'No response' };
  const ago = t => { const d = Math.max(0, Math.floor((Date.now() - t) / 864e5)); return d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };
  const tone = s => (s >= 75 ? ['var(--good)', 'var(--goodbg)'] : s >= 55 ? ['var(--warn)', 'var(--warnbg)'] : ['var(--bad)', 'var(--badbg)']);
  function scoreRingSvg(score, fg, size = 36, sw = 3.2, showPct = true) {
    const s = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
    const r = (size - sw) / 2;
    const c = 2 * Math.PI * r;
    const off = c * (1 - s / 100);
    const fs = size <= 36 ? 9.5 : 11.5;
    return `<span class="ring" style="width:${size}px;height:${size}px">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
        <circle class="rk" cx="${size / 2}" cy="${size / 2}" r="${r.toFixed(2)}" stroke-width="${sw}"/>
        <circle class="rp" cx="${size / 2}" cy="${size / 2}" r="${r.toFixed(2)}" stroke-width="${sw}" stroke="${fg}" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}"/>
      </svg>
      ${showPct ? `<span class="ring-val" style="font-size:${fs}px">${s}%</span>` : ''}
    </span>`;
  }
  function renderDockTab({ score = null, fg = 'var(--good)', label = 'Shortlist', title = 'Shortlist', icon = null } = {}) {
    const topVisual = score != null
      ? scoreRingSvg(score, fg, 36, 3.2, true)
      : `<span class="dock-badge">${icon || ICON.mark}</span>`;
    return `<button class="dock" data-a="expand" title="${esc(title)}">
      ${topVisual}
      <span class="dock-mark"><span class="mark">${ICON.mark}</span><span class="dock-lbl">${esc(label)}</span></span>
    </button>`;
  }

  let dragging = false, didDrag = false;
  function clampXY(x, y) {
    const r = host.getBoundingClientRect();
    const w = r.width || 292, h = r.height || 60;
    return {
      x: Math.max(8, Math.min(window.innerWidth - w - 8, x)),
      y: Math.max(8, Math.min(window.innerHeight - h - 8, y)),
    };
  }
  function clampDockY(y) {
    const r = host.getBoundingClientRect();
    const h = r.height || 108;
    return Math.max(8, Math.min(Math.max(8, window.innerHeight - h - 8), y));
  }
  function place() {
    if (isDock()) {
      if (isMinimized()) {
        host.style.right = '0px';
        host.style.left = 'auto';
        host.style.bottom = 'auto';
        host.style.top = typeof settings.dockY === 'number' ? clampDockY(settings.dockY) + 'px' : '42%';
        return;
      }
      if (settings.widgetXY && typeof settings.widgetXY.x === 'number' && typeof settings.widgetXY.y === 'number') {
        const { x, y } = clampXY(settings.widgetXY.x, settings.widgetXY.y);
        host.style.top = y + 'px';
        host.style.left = x + 'px';
        host.style.bottom = 'auto';
        host.style.right = 'auto';
        return;
      }
      const r = host.getBoundingClientRect();
      const h = r.height || 340;
      const prefY = typeof settings.dockY === 'number' ? settings.dockY : Math.round(window.innerHeight * 0.16);
      const y = Math.max(16, Math.min(Math.max(16, window.innerHeight - h - 16), prefY));
      host.style.top = y + 'px';
      host.style.right = '16px';
      host.style.left = 'auto';
      host.style.bottom = 'auto';
      return;
    }
    if (settings.widgetXY && typeof settings.widgetXY.x === 'number' && typeof settings.widgetXY.y === 'number') {
      const { x, y } = clampXY(settings.widgetXY.x, settings.widgetXY.y);
      host.style.top = y + 'px';
      host.style.left = x + 'px';
      host.style.bottom = 'auto';
      host.style.right = 'auto';
      return;
    }
    const p = settings.widgetPos || 'br';
    host.style.top = p[0] === 't' ? '16px' : 'auto';
    host.style.bottom = p[0] === 'b' ? '16px' : 'auto';
    host.style.left = p[1] === 'l' ? '16px' : 'auto';
    host.style.right = p[1] === 'r' ? '16px' : 'auto';
  }
  function mount() { ensureFont(); if (!host.isConnected) document.documentElement.appendChild(host); place(); }
  function hide() { host.remove(); state = null; }

  // Drag the card (by its header), minimized pill anywhere on screen, or dock tab vertically along the right edge.
  root.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('.ib')) return;
    const handle = e.target.closest('.head, .pill, .dock');
    if (!handle) return;
    const isDockDrag = handle.classList.contains('dock');
    const startX = e.clientX, startY = e.clientY;
    const rect = host.getBoundingClientRect();
    const origX = rect.left, origY = rect.top;
    let moved = false;
    const onMove = ev => {
      const dx = ev.clientX - startX, dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      moved = true; dragging = true; didDrag = true;
      if (isDockDrag) {
        const y = clampDockY(origY + dy);
        host.style.right = '0px';
        host.style.left = 'auto';
        host.style.bottom = 'auto';
        host.style.top = y + 'px';
        return;
      }
      const { x, y } = clampXY(origX + dx, origY + dy);
      host.style.left = x + 'px';
      host.style.top = y + 'px';
      host.style.right = 'auto';
      host.style.bottom = 'auto';
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) {
        const r = host.getBoundingClientRect();
        if (isDockDrag) {
          const dockY = clampDockY(r.top);
          settings = { ...settings, dockY };
          chrome.storage.local.get('settings', ({ settings: s }) => {
            chrome.storage.local.set({ settings: { ...(s || {}), dockY } });
          });
        } else {
          const xy = clampXY(r.left, r.top);
          settings = { ...settings, widgetXY: xy };
          chrome.storage.local.get('settings', ({ settings: s }) => {
            chrome.storage.local.set({ settings: { ...(s || {}), widgetXY: xy } });
          });
        }
        setTimeout(() => { dragging = false; didDrag = false; }, 60);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });
  window.addEventListener('resize', () => { if (host.isConnected) place(); });

  let preferScore = false, dismissTailorSwap = false;
  function rerenderCurrent() {
    if (form && !preferScore) renderForm();
    else if (state && lastJob) render(state, lastJob);
    else if (form) renderForm();
  }

  function findApplyButton() {
    const RE = /^(easy )?apply( now| for this (job|role|position)| manually)?$|^start (your )?application$/i;
    for (const el of document.querySelectorAll('button, a, [role="button"], input[type="submit"]')) {
      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none') continue;
      const label = (el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').replace(/\s*[→›>]$/, '').trim();
      if (!label || label.length > 36 || !RE.test(label)) continue;
      let key = el.getAttribute('data-shortlist-action');
      if (!key) { key = Math.random().toString(36).slice(2, 10); el.setAttribute('data-shortlist-action', key); }
      return { key, label };
    }
    return null;
  }
  let pageApplyAct = null;

  function render(r, job) {
    if (!settings.widget || dismissed.has(location.href)) return hide();
    mount();
    const minimized = isMinimized();
    if (r.state === 'noresume') {
      state = r;
      if (minimized) {
        setHtml(W, isDock()
          ? renderDockTab({ label: 'Shortlist', title: 'Shortlist — Add resume', icon: ICON.spark })
          : `<button class="pill" data-a="expand" title="Shortlist — Add resume"><span class="mark">${ICON.mark}</span>Shortlist</button>`);
        place();
        return;
      }
      setHtml(W, `<div class="card"><div class="head"><span class="mark">${ICON.mark}</span><span class="brand">Shortlist</span><button class="ib" data-a="min" title="Minimize">${ICON.min}</button><button class="ib" data-a="x" title="Hide">${ICON.x}</button></div>
        <div class="body"><div class="job">${esc(job.title)}</div><div class="sub">Job detected${job.company ? ' · ' + esc(job.company) : ''}</div>
        <p class="muted" style="margin-top:8px;font-size:12px">Add your resume once to see how well you match every job you open.</p>
        <button class="btn" data-a="open">Add resume ${ICON.arrow}</button></div></div>`);
      requestAnimationFrame(() => { if (host.isConnected) place(); });
      return;
    }
    state = r;
    const [fg, bg] = tone(r.score);
    if (minimized) {
      setHtml(W, isDock()
        ? renderDockTab({ score: r.score, fg, label: 'Shortlist', title: `Shortlist — ${r.score}% · ${r.verdict}` })
        : `<button class="pill" data-a="expand" title="Shortlist — ${esc(r.verdict)}"><span class="mark">${ICON.mark}</span>${r.score}%<span class="dot" style="background:${fg}"></span></button>`);
      place();
      return;
    }
    const missing = r.missing.slice(0, 4);
    pageApplyAct = r.app?.status === 'applied' ? null : findApplyButton();
    const formPill = form ? `<button class="head-pill" data-a="show-form" style="color:var(--good);background:var(--goodbg)" title="Back to application autofill">Autofill</button>` : '';
    setHtml(W, `<div class="card">
      <div class="head"><span class="mark">${ICON.mark}</span><span class="brand">Shortlist</span>${formPill}
        <button class="ib" data-a="min" title="Minimize">${ICON.min}</button><button class="ib" data-a="x" title="Hide on this page">${ICON.x}</button></div>
      <div class="body">
        <div class="score">
          ${scoreRingSvg(r.score, fg, 44, 4, false)}
          <div class="score-meta"><span class="num">${r.score}<small>%</small></span><span class="verdict" style="color:${fg};background:${bg}">${esc(r.verdict)}</span></div>
        </div>
        <div class="bar"><i style="width:${r.score}%;background:${fg}"></i></div>
        <div class="job" title="${esc(r.title)}">${esc(r.title)}</div>
        <div class="sub">${esc([r.company, r.yearsLine].filter(Boolean).join(' · '))}</div>
        ${r.bestResume ? `<div class="row"><span>Auto-matched resume</span><b>${esc(r.bestResume)}</b></div>` : ''}
        ${r.mustTotal ? `<div class="row"><span>Must-have skills</span><b>${r.mustHave}/${r.mustTotal}</b></div>` : ''}
        ${missing.length ? `<div class="tags">${missing.map(m => `<span class="tag">${esc(m)}</span>`).join('')}${r.missing.length > 4 ? `<span class="tag" style="background:var(--soft);color:var(--mut)">+${r.missing.length - 4}</span>` : ''}</div>` : `<div class="row"><span>No must-have skills missing</span></div>`}
        ${pageApplyAct ? `<button class="btn em" data-a="apply-now" style="margin-top:10px">${ICON.bolt} ${esc(pageApplyAct.label)} &amp; Autofill ▶</button>` : ''}
        <div class="btns" style="${pageApplyAct ? 'margin-top:6px' : ''}"><button class="btn ai" data-a="ai">${ICON.spark} AI insights</button><button class="btn" data-a="open">Full report ${ICON.arrow}</button></div>
        <div class="track">${r.app && r.app.status !== 'saved' ? `<span class="ok">✓ ${r.app.status === 'applied' ? `Applied ${r.app.appliedAt ? ago(r.app.appliedAt) : ''}` : esc(STATUS[r.app.status] || r.app.status)}</span><button class="lnk" data-a="open">Update</button>` : `<button class="lnk" data-a="applied">✓ Mark as applied</button><span class="muted">tracks it &amp; reminds you in a week</span>`}</div>
        ${aiHtml ? `<div class="ai-box">${aiHtml}</div>` : ''}
      </div></div>`);
    requestAnimationFrame(() => { if (host.isConnected) place(); });
  }

  root.addEventListener('click', async e => {
    if (didDrag) return;
    const el = e.target.closest('[data-a]');
    const a = el?.dataset.a;
    if (!a) return;
    if (el.tagName === 'A') e.preventDefault();
    if (a === 'x') { dismissed.add(location.href); hide(); }
    if (a === 'min') { userMin = true; expandedWhileOpen = false; ssSet('shortlist-min', '1'); rerenderCurrent(); }
    if (a === 'expand') { userMin = false; ssDel('shortlist-min'); if (panelOpen) expandedWhileOpen = true; rerenderCurrent(); }
    if (a === 'show-score') { preferScore = true; rerenderCurrent(); }
    if (a === 'show-form') { preferScore = false; rerenderCurrent(); }
    if (a === 'open') send({ type: 'open-panel' });
    if (a === 'ai') runAI();
    if (a === 'apply-now' && pageApplyAct) {
      const act = pageApplyAct;
      preferScore = false;
      try { sessionStorage.setItem('shortlist-auto-flow', JSON.stringify({ host: location.hostname, at: Date.now() })); } catch {}
      aiHtml = `<span class="spin"></span>Clicking “${esc(act.label)}” — auto-filling next step…`;
      render(state, lastJob);
      await send({ type: 'page-action', key: act.key, frameId: 0, label: `Click ${act.label}` });
      setTimeout(() => { formSig = ''; scheduleForm(350); }, 350);
      setTimeout(() => { if (/auto-filling next step/.test(aiHtml)) { aiHtml = ''; if (!form && state && lastJob) render(state, lastJob); } }, 4000);
    }
    if (a === 'applied' && lastJob) {
      const app = await send({ type: 'track', job: lastJob, patch: { status: 'applied' } });
      if (app && !app.error) { state = { ...state, app: { status: app.status, appliedAt: app.appliedAt } }; render(state, lastJob); }
    }
    if (a === 'undo-applied' && lastJob) {
      await send({ type: 'track', job: lastJob, patch: { status: 'saved', appliedAt: null } });
      if (state) state = { ...state, app: null };
      confirmNote = ''; render(state, lastJob); renderConfirm();
    }
    if (a === 'fill') runAutofill();
    if (a === 'undo-fill') {
      const res = await send({ type: 'undo-autofill' });
      formFilledFields = null;
      formNote = res?.restored ? `↩ Restored ${res.restored} field${res.restored === 1 ? '' : 's'} to previous values.` : 'Nothing to undo.';
      renderForm();
      scheduleForm(400);
    }
    if (a === 'scroll-field') {
      const fid = el.dataset.fid;
      const frameId = Number(el.dataset.frame || 0);
      if (fid) send({ type: 'scroll-to-field', id: fid, frameId });
    }
    if (a === 'mute-host') {
      const h = location.hostname.toLowerCase();
      chrome.storage.local.get('settings', ({ settings: s }) => {
        const cur = Array.isArray(s?.mutedHosts) ? s.mutedHosts : [];
        if (!cur.includes(h)) {
          chrome.storage.local.set({ settings: { ...(s || {}), mutedHosts: [...cur, h] } });
        }
      });
      dismissed.add(location.href);
      hide();
    }
    if (a === 'tailor-fill') runTailorAndFill(false);
    if (a === 'tailor-swap') runTailorAndFill(true);
    if (a === 'dismiss-tailor') { dismissTailorSwap = true; renderForm(); }
    if (a === 'cl-write') runCoverLetter('');
    if (a === 'cl-rewrite') {
      const inp = root.querySelector('.cl-in');
      runCoverLetter(inp?.value?.trim() || '');
    }
    if (a === 'open-studio') send({ type: 'open-studio' });
    if (a === 'goto-signup' && form?.signupAction) runSignupFlow(form.signupAction);
    if (a === 'act') {
      const act = form?.actions?.find(x => x.key === el.dataset.key);
      if (!act) return;
      preferScore = false;
      try { sessionStorage.setItem('shortlist-auto-flow', JSON.stringify({ host: location.hostname, fromUrl: location.href, fromSig: formSig, at: Date.now() })); } catch {}
      formNote = `Clicked “${esc(act.label)}” — watching for next step…`;
      renderForm();
      await send({ type: 'page-action', key: act.key, frameId: act.frameId, label: act.label });
      setTimeout(() => { formSig = ''; scheduleForm(900); }, 300);
    }
  });
  root.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.classList?.contains('cl-in')) {
      e.preventDefault();
      runCoverLetter(e.target.value.trim());
    }
  });

  /* ---------- AI insights: run in the side panel, where Chrome's built-in AI works reliably ---------- */
  function runAI() {
    // Must be sent inside the click (user gesture) so Chrome lets the background open the side panel.
    send({ type: 'open-panel-with', action: 'ai-insights' });
    aiHtml = 'Opening AI insights in the Shortlist panel →';
    render(state, lastJob);
    setTimeout(() => { if (/Opening AI insights/.test(aiHtml)) { aiHtml = ''; render(state, lastJob); } }, 2500);
  }

  /* ---------- Application / sign-up form card (pages with a form but no job description) ---------- */
  // Application systems only: job boards (LinkedIn, Indeed, Naukri…) have login, messaging and settings forms that aren't applications.
  const ATS_HOST = /myworkdayjobs|workday|greenhouse|lever\.co|ashbyhq|icims|taleo|smartrecruiters|successfactors|jobvite|bamboohr|workable|recruitee|teamtailor|personio|jazzhr|applytojob|breezy|zohorecruit/i;
  const JOB_BOARD = /(^|\.)(linkedin\.com|indeed\.|naukri\.com|glassdoor\.|foundit\.in|monster\.|dice\.com|wellfound\.com|angel\.co|instahyre\.com|hirist\.|iimjobs\.com|cutshort\.io|internshala\.com|shine\.com|apna\.co)/i;
  const JOBISH_URL = /apply|application|career|jobs?\b|job[-_/]|position|opening|vacanc|candidate|requisition|recruit/i;
  let form = null, formSig = '', formNote = '', clState = null, formFilledFields = null, formTimer = null, lastFormScan = 0;
  const KIND_TEXT = { signup: 'Create-account form', signin: 'Sign-in form', application: 'Application form' };
  function renderCoverBox() {
    const cl = form?.coverLetter;
    if (!cl || (!cl.text && !cl.file)) return '';
    const verb = cl.file && !cl.text ? 'Write & attach cover letter' : cl.text && cl.file ? 'Write, fill & attach cover letter' : 'Write & fill cover letter';
    if (clState?.loading) {
      return `<div class="cl-box"><span class="spin"></span>${esc(clState.msg || 'Writing your cover letter…')}</div>`;
    }
    if (clState?.body) {
      const doneBits = [];
      if (clState.textFilled) doneBits.push('filled text');
      if (clState.fileAttached) doneBits.push(`attached ${clState.fileName}`);
      return `<div class="cl-box">
        <div><b>✓ Cover letter ready</b>${doneBits.length ? ` · ${esc(doneBits.join(' & '))}` : ''}</div>
        <div class="cl-prev">${esc(clState.body)}</div>
        <div class="cl-row">
          <input type="text" class="cl-in" placeholder="Want changes? e.g. shorter, focus on React…">
          <button class="btn ai" data-a="cl-rewrite">${ICON.spark} Rewrite</button>
        </div>
      </div>`;
    }
    return `<div class="cl-box">
      <div>Cover letter field detected — want me to write one for this role to boost your chances?</div>
      <button class="btn ai" data-a="cl-write" style="margin-top:7px">${ICON.spark} ${verb}</button>
    </div>`;
  }
  function renderTailorSwapBox(offerTailor, showProgress) {
    if (!offerTailor || !showProgress || dismissTailorSwap) return '';
    const scoreBit = state?.score != null ? ` (${state.score}% match)` : '';
    return `<div class="swap-box">
      <div><b>✨ Boost your match${scoreBit}</b> — original resume attached. Tailor &amp; swap in an updated resume for this role right here?</div>
      <div class="btns">
        <button class="btn ai" data-a="tailor-swap">${ICON.spark} Tailor &amp; swap</button>
        <button class="btn ghost" data-a="dismiss-tailor">Keep original</button>
      </div>
    </div>`;
  }
  function renderForm() {
    if (!form || !settings.widget || dismissed.has(location.href)) return;
    mount();
    if (isMinimized()) {
      const scoreBit = state?.score != null ? ` · ${state.score}%` : '';
      if (isDock()) {
        const fg = state?.score != null ? tone(state.score)[0] : 'var(--good)';
        setHtml(W, renderDockTab({
          score: state?.score ?? null,
          fg,
          label: 'Autofill',
          title: `Shortlist — ${KIND_TEXT[form.kind] || 'Autofill'}${scoreBit}`,
          icon: ICON.bolt,
        }));
      } else {
        setHtml(W, `<button class="pill" data-a="expand" title="Shortlist — ${esc(KIND_TEXT[form.kind] || 'Autofill')}"><span class="mark">${ICON.mark}</span>Autofill${scoreBit}</button>`);
      }
      place();
      return;
    }
    const offerSignup = form.kind === 'signin' && !form.account && !!form.signupAction;
    const offerTailor = form.kind === 'application' && form.files > 0 && !form.tailoredResume && !!form.canQuickTailor;
    const prim = form.actions.filter(x => x.primary).slice(0, 2);
    const sec = form.actions.filter(x => !x.primary && !x.isSignup && x.label.length < 22).slice(0, 1);
    const fillLabel = form.kind === 'signin' ? (form.account ? 'Fill login' : 'Fill email') : 'Autofill';
    const heading = offerSignup ? 'No saved account yet' : (form.stepName || KIND_TEXT[form.kind]);

    // Jobright-style live progress bar & checkmark list across all visible form fields (never falsely 100% when manual questions remain)
    const allFields = form.fields || [];
    const filledSet = new Set((formFilledFields || []).filter(f => f.status === 'filled').map(f => f.id || f.label));
    const isFieldDone = f => f.status === 'filled' || filledSet.has(f.id) || filledSet.has(f.label);
    const doneCount = allFields.filter(isFieldDone).length;
    const readyRemaining = allFields.filter(f => f.status === 'ready' && !isFieldDone(f)).length;
    const missingCount = allFields.filter(f => f.status === 'missing' && !isFieldDone(f)).length;
    const pct = allFields.length ? Math.round((doneCount / allFields.length) * 100) : 0;
    const showProgress = !offerSignup && allFields.length > 0 && (doneCount > 0 || missingCount > 0);
    const shortLbl = s => { const t = String(s || '').replace(/^\s*\d+\.\s*/, ''); return t.length > 34 ? t.slice(0, 33) + '…' : t; };
    const progressHtml = showProgress ? `
      <div class="jr-top"><b>${pct >= 100 ? 'Completed' : readyRemaining ? `${readyRemaining} ready to autofill` : `${missingCount} need${missingCount === 1 ? 's' : ''} your input`}</b><span>${pct}%</span></div>
      <div class="jr-bar"><i style="width:${pct}%"></i></div>
      <div class="jr-list">${allFields.slice(0, 7).map(f => {
        const ok = isFieldDone(f);
        const tag = ok ? '<span class="ok">✓</span>' : f.status === 'missing' ? '<span style="color:var(--warn);font-size:10.5px;font-weight:600">Manual</span>' : '<span style="color:var(--mut);font-size:10.5px">Auto</span>';
        return `<div class="jr-item ${ok ? '' : 'pend'}" data-a="scroll-field" data-fid="${esc(f.id || '')}" data-frame="${f.frameId ?? 0}" title="Click to jump to ${esc(f.label)}"><span>${esc(shortLbl(f.label))}</span>${tag}</div>`;
      }).join('')}</div>` : '';

    const sub = offerSignup
      ? `No login saved for this site — click below to open “${esc(form.signupAction.label)}” and autofill your details + a strong password.`
      : offerTailor
        ? `Want to customize your resume for this role right here for a higher match, or attach your original resume?`
        : form.kind === 'signup' ? (form.account ? 'Your saved login for this site will be used.' : 'Fills your name and email, plus a strong password saved in Shortlist.')
        : form.kind === 'signin' ? (form.account ? `Saved login: ${esc(form.account.email || 'available')}` : 'No saved login for this site yet.')
        : `${form.empty} empty field${form.empty === 1 ? '' : 's'}${form.files ? (form.tailoredResume ? ` · tailored resume ready` : ' · resume upload') : ''}`;
    const hasRemaining = readyRemaining > 0;
    const mainBtns = offerSignup
      ? `<div class="btns"><button class="btn" data-a="goto-signup">${ICON.bolt} Sign up &amp; fill</button><button class="btn ghost" data-a="fill">${fillLabel}</button></div>`
      : showProgress && prim[0]
        ? (hasRemaining
          ? `<div class="btns"><button class="btn" data-a="fill">${ICON.bolt} Autofill (${readyRemaining})</button><button class="btn em" data-a="act" data-key="${prim[0].key}">${esc(prim[0].label)} ▶</button></div>`
          : `<button class="btn em" data-a="act" data-key="${prim[0].key}">${esc(prim[0].label)} ▶</button>`)
      : offerTailor
        ? `<div class="btns"><button class="btn ai" data-a="tailor-fill">${ICON.spark} Tailor &amp; fill</button><button class="btn ghost" data-a="fill">Use original</button></div>${prim[0] ? `<button class="btn em" data-a="act" data-key="${prim[0].key}" style="margin-top:6px">${esc(prim[0].label)} ▶</button>` : ''}`
        : `<div class="btns"><button class="btn" data-a="fill">${ICON.bolt} ${fillLabel}</button>${prim[0] ? `<button class="btn em" data-a="act" data-key="${prim[0].key}" title="Clicks this button on the page">${esc(prim[0].label)} ▶</button>` : `<button class="btn ghost" data-a="open">Open Shortlist</button>`}</div>
          ${prim[1] || sec[0] ? `<div class="btns" style="margin-top:6px">${[prim[1], sec[0]].filter(Boolean).map(x => `<button class="btn ghost" data-a="act" data-key="${x.key}">${esc(x.label)}</button>`).join('')}</div>` : ''}`;
    let scorePill = '';
    if (state?.score != null) {
      const [fg, bg] = tone(state.score);
      scorePill = `<button class="head-pill" data-a="show-score" style="color:${fg};background:${bg}" title="View job match score & AI insights">${state.score}% match</button>`;
    }
    setHtml(W, `<div class="card">
      <div class="head"><span class="mark">${ICON.mark}</span><span class="brand">Shortlist</span>${scorePill}<button class="ib" data-a="mute-host" title="Pause Shortlist on ${esc(location.hostname)}">⏸</button><button class="ib" data-a="min" title="Minimize">${ICON.min}</button><button class="ib" data-a="x" title="Hide on this page">${ICON.x}</button></div>
      <div class="body">
        <div class="job">${esc(heading)}</div>
        <div class="sub">${esc(form.host)}</div>
        ${progressHtml || `<p class="muted" style="margin-top:8px;font-size:12px">${sub}</p>`}
        ${renderTailorSwapBox(offerTailor, showProgress)}
        ${mainBtns}
        ${renderCoverBox()}
        ${formNote ? `<div class="note">${formNote}</div>` : ''}
      </div></div>`);
    requestAnimationFrame(() => { if (host.isConnected) place(); });
  }
  async function runCoverLetter(userPrompt = '') {
    clState = { loading: true, msg: userPrompt ? 'Rewriting with your prompt…' : 'Writing cover letter for this role…' };
    renderForm();
    const r = await send({ type: 'cover-letter-fill', userPrompt });
    if (!r || !r.ok) {
      clState = null;
      formNote = esc(r?.error || 'Could not generate cover letter.');
      return renderForm();
    }
    clState = { loading: false, body: r.body, fileName: r.fileName, textFilled: r.textFilled, fileAttached: r.fileAttached };
    renderForm();
  }
  async function runTailorAndFill(overwrite = false) {
    formNote = '<span class="spin"></span>Tailoring your resume in the background…';
    renderForm();
    const t = await send({ type: 'quick-tailor' });
    if (!t || !t.ok) { formNote = esc(t?.error || 'Could not tailor resume.'); return renderForm(); }
    if (form) { form.tailoredResume = true; form.canQuickTailor = false; form.resumeName = t.fileName; }
    formNote = `<span class="spin"></span>Tailored ${t.before}% → ${t.after}% (${esc(t.fileName)}) · ${overwrite ? 'swapping resume…' : 'filling form…'}`;
    renderForm();
    await runAutofill(`Tailored ${t.before}% → ${t.after}% · <button class="lnk" data-a="open-studio">Preview resume</button><br>`, overwrite);
  }
  async function runSignupFlow(act) {
    // Remember intent across full-page redirects (e.g. Workday/iCIMS /login -> /register).
    try { sessionStorage.setItem('shortlist-auto-signup', JSON.stringify({ host: location.hostname, at: Date.now() })); } catch {}
    formNote = `<span class="spin"></span>Opening “${esc(act.label)}”…`;
    renderForm();
    await send({ type: 'page-action', key: act.key, frameId: act.frameId, label: act.label });
    // Poll for SPA form switch to signup and auto-fill immediately once it appears.
    for (let i = 0; i < 10; i++) {
      await new Promise(r => setTimeout(r, 500));
      const r = await send({ type: 'form-scan' });
      if (r && r.kind === 'signup') {
        try { sessionStorage.removeItem('shortlist-auto-signup'); } catch {}
        form = r; formSig = '';
        await runAutofill();
        return;
      }
    }
    formSig = ''; scheduleForm(400);
  }
  async function runAutofill(prefixHtml = '', overwrite = false) {
    if (!prefixHtml) { formNote = '<span class="spin"></span>Filling…'; renderForm(); }
    const r = await send({ type: 'autofill', overwrite });
    if (!r || r.error) { formNote = prefixHtml + esc(r?.error || 'Couldn’t fill this page.'); return renderForm(); }
    formFilledFields = r.fields || [];
    const bits = [];
    if (r.filled) bits.push(`${r.filled} field${r.filled === 1 ? '' : 's'} filled`);
    if (r.passwordFilled) bits.push(r.generated ? 'strong password created & saved' : 'saved password filled');
    if (r.attached) bits.push(r.tailoredAttached ? `attached ${r.resumeName}` : 'resume attached');
    if (r.photo) bits.push('photo attached');
    formNote = prefixHtml + esc(bits.length ? bits.join(' · ') : 'Nothing to fill — fields already have values') + '.';
    if (r.canUndo) formNote += ' <button class="lnk" data-a="undo-fill">Undo</button>';
    if (r.noEmail) formNote += ' Add your email in Shortlist → Profile.';
    if (r.terms) formNote += ' <b>Tick the terms checkbox yourself.</b>';
    renderForm();
  }
  const NON_JOB_HOST = /(^|\.)(chatgpt\.com|openai\.com|claude\.ai|gemini\.google\.com|perplexity\.ai|poe\.com|mail\.google\.com|docs\.google\.com|drive\.google\.com|sheets\.google\.com|calendar\.google\.com|meet\.google\.com|outlook\.|github\.com|gitlab\.com|stackoverflow\.com|slack\.com|discord\.com|notion\.so|figma\.com|linear\.app|youtube\.com|twitter\.com|x\.com|reddit\.com|instagram\.com|facebook\.com|whatsapp\.com|telegram\.org|amazon\.|flipkart\.|netflix\.com|spotify\.com|vercel\.com|netlify\.com)$/i;
  const FORM_PLATFORM_HOST = /(^|\.)(forms\.gle|typeform\.com|tally\.so|airtable\.com|notion\.site|forms\.office\.com|jotform\.com)$/i;
  const isMultiPurposeForm = () =>
    (location.hostname === 'docs.google.com' && /^\/forms\//.test(location.pathname))
    || FORM_PLATFORM_HOST.test(location.hostname);
  // Strict hiring-form intent check for multi-purpose form platforms (Google Forms, Typeform, Tally, Notion, etc.):
  // requires >= 4 distinct hiring signals across the form heading + actual question/field labels so feedback surveys,
  // RSVPs, contact forms, and portfolios NEVER auto-trigger.
  function hiringSignalCount() {
    const inputs = document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]), textarea, select');
    if (inputs.length < 2) return 0;
    const headingText = [
      document.title,
      ...[...document.querySelectorAll('h1, h2, [role="heading"], .freebirdFormviewerViewHeaderTitle, .F9yp7e')].slice(0, 8).map(el => el.innerText || el.textContent || ''),
    ].join(' ').slice(0, 1200);
    const labelText = [
      ...[...document.querySelectorAll('label, legend, [role="listitem"] [role="heading"], .Qr7Oae, .freebirdFormviewerComponentsQuestionBaseTitle')].slice(0, 50).map(el => el.innerText || el.textContent || ''),
      ...[...inputs].slice(0, 40).map(el => [el.name, el.placeholder, el.getAttribute('aria-label')].filter(Boolean).join(' ')),
    ].join(' ').slice(0, 4000);
    let signals = 0;
    if (/\b(job application|apply for|hiring|careers?|internship|open (role|position)|software engineer|developer|product manager|designer|analyst|candidate application|join our team)\b/i.test(headingText)) signals++;
    if (/\b(resume|cv|curriculum vitae|upload.*cv|attach.*resume|resume link)\b/i.test(labelText)) signals++;
    if (/\b(linkedin|github|portfolio|behance|dribbble)\b/i.test(labelText)) signals++;
    if (/\b(ctc|salary|compensation|expected pay|stipend)\b/i.test(labelText)) signals++;
    if (/\b(notice period|joining date|earliest start|when can you start|serving notice|availability)\b/i.test(labelText)) signals++;
    if (/\b(years of experience|relevant experience|total experience|current (company|employer|role|designation)|work experience)\b/i.test(labelText)) signals++;
    if (/\b(full name|your name|first name|candidate name)\b/i.test(labelText) && /\b(e-?mail|phone|mobile|contact number)\b/i.test(labelText)) signals++;
    return signals;
  }
  const isHostMuted = () => Array.isArray(settings.mutedHosts) && settings.mutedHosts.includes(location.hostname.toLowerCase());
  async function runForm(force = false) {
    if (!alive) return;
    if (!force && (!settings.widget || isHostMuted())) return;
    const multiForm = isMultiPurposeForm();
    if (!force && NON_JOB_HOST.test(location.hostname) && !multiForm) { if (form) { form = null; hide(); } return; }
    if (!force && multiForm && hiringSignalCount() < 4) { if (form) { form = null; formSig = ''; hide(); } return; }
    const onBoard = JOB_BOARD.test(location.hostname);
    // Check actual form controls (never document.body.innerText!) for cover-letter or resume upload signals.
    const ctrlText = el => [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.closest('label, .field, .form-group, [class*="field"], [class*="upload"], [class*="modal"], [role="dialog"]')?.textContent?.slice(0, 160)].filter(Boolean).join(' ');
    const hasCoverCtrl = [...document.querySelectorAll('textarea, input[type=file]')].some(el => /cover[\s_-]*letter|letter of (interest|motivation)/i.test(ctrlText(el)));
    const hasResumeUpload = [...document.querySelectorAll('input[type=file]')].some(el => /resume|cv|curriculum/i.test(ctrlText(el)));
    // On job boards (LinkedIn, Indeed, Naukri…), only surface the form card when an actual application modal (resume upload or cover letter) is open.
    if (!force && onBoard && !hasCoverCtrl && !hasResumeUpload) {
      if (form) { form = null; formSig = ''; rerenderCurrent(); }
      return;
    }
    const inputs = document.querySelectorAll('input:not([type=hidden]), textarea, select').length;
    const hasKey = document.querySelector('input[type=email], input[type=password], [data-automation-id*="email" i], [data-automation-id*="password" i]');
    if (!force && !hasKey && !hasCoverCtrl && !hasResumeUpload && inputs < 3) {
      if (form) { form = null; formSig = ''; if (state && lastJob) render(state, lastJob); else hide(); }
      return;
    }
    const jobContext = force || !!lastHash || multiForm || ATS_HOST.test(location.hostname) || JOBISH_URL.test(location.pathname + location.search) || hasCoverCtrl || hasResumeUpload;
    if (!jobContext) return; // ordinary websites (even those with a generic file-attach button): never trigger
    if (!force && Date.now() - lastFormScan < 1800) return scheduleForm(1900);
    lastFormScan = Date.now();
    if (force) { dismissed.delete(location.href); userMin = false; expandedWhileOpen = true; preferScore = false; }
    const r = await send({ type: 'form-scan' });
    const hasCL = !!(r?.coverLetter?.text || r?.coverLetter?.file);
    if (!r || (r.kind === 'none' && !(force && r.fields?.length))) {
      if (force) {
        confirmNote = `<span class="muted">No fillable form fields found on this page.</span>`;
        renderConfirm();
        setTimeout(() => { if (confirmNote.includes('No fillable form')) { confirmNote = ''; renderConfirm(); } }, 4000);
        return;
      }
      if (form) { form = null; formSig = ''; if (state && lastJob) render(state, lastJob); else hide(); }
      return;
    }
    if (force && r.kind === 'none' && r.fields?.length) r.kind = 'application';
    if (!force && onBoard && !hasCL && !r.files) return;
    const sig = r.kind + '|' + r.actions.map(x => x.label).join(',') + '|' + r.empty + '|' + (r.fields || []).map(f => f.label + ':' + f.status).join(',') + '|' + (r.signupAction?.label || '') + '|' + (hasCL ? 'cl' : '');
    if (!force && sig === formSig) return;
    const isNewStep = !form || form.stepName !== r.stepName || (form.fields || []).map(f => f.label).join(',') !== (r.fields || []).map(f => f.label).join(',');
    formSig = sig; form = r; aiHtml = '';
    if (isNewStep || force) { formFilledFields = null; formNote = ''; preferScore = false; dismissTailorSwap = false; }
    rerenderCurrent();
    // Notify an open side panel so its Apply checklist auto-updates on multi-step SPA forms.
    send({ type: 'form-changed' });
    // Complete pending "Sign up & fill" or guided "Auto-fill next step" flow automatically on new step/page!
    const hasReadyFields = (r.fields || []).some(f => f.status === 'ready');
    if (r.kind === 'signup') {
      try {
        const pending = JSON.parse(ssGet('shortlist-auto-signup') || 'null');
        if (pending && pending.host === location.hostname && Date.now() - pending.at < 25000) {
          ssDel('shortlist-auto-signup');
          return runAutofill();
        }
      } catch {}
    }
    if (hasReadyFields) {
      try {
        const flow = JSON.parse(ssGet('shortlist-auto-flow') || 'null');
        const stepped = flow && (flow.fromUrl !== location.href || (flow.fromSig && flow.fromSig !== sig));
        if (flow && stepped && flow.host === location.hostname && Date.now() - flow.at < 15000) {
          ssDel('shortlist-auto-flow');
          runAutofill();
        }
      } catch {}
    }
  }
  const scheduleForm = ms => { clearTimeout(formTimer); formTimer = setTimeout(() => runForm(false), ms); };

  /* ---------- Auto-learn reusable structured profile fields when the user types them manually ---------- */
  const LEARN_RULES = [
    ['noticePeriod', /months of notice|notice period|serving notice|notice\s*\(?(?:days|months)\)?/i],
    ['currentSalary', /current (ctc|salary|compensation)/i],
    ['expectedSalary', /expected (ctc|salary|compensation)|desired salary|salary expectation/i],
    ['phone', /phone|mobile|contact number|\btel\b/i],
    ['linkedin', /linkedin/i],
    ['github', /github/i],
    ['portfolio', /website|portfolio|personal (site|url)/i],
    ['currentCompany', /current (company|employer)/i],
    ['targetTitle', /current (job )?title|designation|current role/i],
    ['jobSource', /where did you (see|hear|find)|how did you hear|referral source/i],
  ];
  const learnedSent = new Set();
  document.addEventListener('change', async e => {
    if (!alive || !form || !e.isTrusted) return;
    const el = e.target;
    if (!el || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
    const type = (el.type || '').toLowerCase();
    if (['password', 'checkbox', 'radio', 'file', 'hidden', 'submit', 'button'].includes(type)) return;
    const val = (el.tagName === 'SELECT' ? (el.options[el.selectedIndex]?.text || el.value) : el.value || '').trim();
    if (!val || val.length > 80) return;
    const fid = el.getAttribute('data-shortlist-field') || '';
    const scanned = (form.fields || []).find(f => f.id === fid);
    const lbl = (scanned?.label || el.getAttribute('aria-label') || el.placeholder || el.name || '').toLowerCase();
    let fieldKey = null;
    for (const [k, re] of LEARN_RULES) { if (re.test(lbl)) { fieldKey = k; break; } }
    if (fieldKey) {
      const dedupe = fieldKey + '|' + val;
      if (!learnedSent.has(dedupe)) {
        learnedSent.add(dedupe);
        const r = await send({ type: 'learn-profile-field', field: fieldKey, value: val });
        if (r?.saved && form) {
          formNote = `✓ Saved <b>${esc(r.label)}</b> (“${esc(r.value)}”) to Profile for future autofills.`;
          renderForm();
        }
      }
    }
    // Refresh live form progress after the user manually edits a field.
    scheduleForm(450);
  }, true);

  /* ---------- "Thank you for applying" detection -> mark the job as applied ---------- */
  const CONFIRM_RE = /(thank(s| you) for (applying|your (application|interest))|your application (was|has been) (sent|submitted|received)|application (submitted|received|sent)( successfully)?|we('|’)ve received your application|you('|’)ve applied|successfully applied)/i;
  let confirmedUrl = '', confirmNote = '', lastConfirmCheck = 0;
  function renderConfirm() {
    let t = root.getElementById('confirm');
    if (!confirmNote) { t?.remove(); if (!state && !form) hide(); return; }
    mount();
    if (!t) { t = document.createElement('div'); t.id = 'confirm'; t.className = 'toast'; W.after(t); }
    setHtml(t, confirmNote);
  }
  async function checkConfirmation() {
    if (!alive || confirmedUrl === location.href || Date.now() - lastConfirmCheck < 1500) return;
    if (!(lastHash || form || ATS_HOST.test(location.hostname) || JOB_BOARD.test(location.hostname) || JOBISH_URL.test(location.pathname + location.search))) return;
    lastConfirmCheck = Date.now();
    // Look at headings, dialogs and short status messages only — not the whole page.
    const spots = [...document.querySelectorAll('h1,h2,h3,[role=dialog],[role=alert],[role=status],[aria-live],.artdeco-modal,[data-automation-id*="ongratulations" i],[class*="confirmation" i],[class*="success" i]')].slice(0, 60);
    const hit = spots.some(el => { const t = (el.innerText || '').slice(0, 400); return t && CONFIRM_RE.test(t); });
    if (!hit) return;
    confirmedUrl = location.href;
    aiHtml = '';
    form = null;
    formSig = '';
    const r = await send({ type: 'applied-confirmation', job: lastHash ? lastJob : null });
    if (r?.ok) {
      const a = r.app;
      confirmNote = `<span class="ok" style="color:var(--good);font-weight:600">✓ Marked as applied</span><span class="muted" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc([a.title, a.company].filter(Boolean).join(' · '))}</span><button class="lnk" data-a="undo-applied">Undo</button>`;
      if (lastHash && state) { state = { ...state, app: { status: 'applied', appliedAt: a.appliedAt } }; rerenderCurrent(); }
      if (!lastJob) lastJob = a;
      renderConfirm();
      setTimeout(() => { if (confirmNote) { confirmNote = ''; renderConfirm(); } }, 12000);
    } else if (lastHash && state) {
      rerenderCurrent();
    }
  }

  /* ---------- detection loop ---------- */
  let lastJob = null, aiHtml = '', frameCard = false; // frameCard: the card shows a job found in an embedded frame
  const mdLite = t => {
    const fmt = x => x.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[\s([{"'—–-])\*([^*\n]+?)\*(?=[\s.,;:!?)\]}"'—–-]|$)/g, '$1<b>$2</b>');
    let html = '', list = false;
    for (const l of esc(t.trim()).split('\n')) {
      const x = l.trim();
      if (/^[-*•]\s+/.test(x)) { if (!list) { html += '<ul>'; list = true; } html += `<li>${fmt(x.replace(/^[-*•]\s+/, ''))}</li>`; continue; }
      if (list) { html += '</ul>'; list = false; }
      if (x) html += `<p>${fmt(x.replace(/^#+\s*/, ''))}</p>`;
    }
    return html + (list ? '</ul>' : '');
  };
  async function run() {
    if (!alive) return;
    setTimeout(checkConfirmation, 800);
    if (location.href !== lastUrl) { if (lastUrl) frameCard = false; lastUrl = location.href; lastHash = ''; form = null; formSig = ''; preferScore = false; dismissTailorSwap = false; settleUntil = Date.now() + 15000; }
    let job;
    try { job = __shortlistExtract({ auto: true }); } catch { return; }
    // No job here (e.g. LinkedIn switched from a job to the feed): remove a job card that is still showing.
    if (!job?.ok || !job.confident) { if (lastHash || (state && !form && !frameCard)) { lastHash = ''; if (!form) hide(); send({ type: 'no-job' }); } scheduleForm(400); return; }
    const h = hash(job.title + '|' + job.description.slice(0, 3000));
    if (h === lastHash) { scheduleForm(600); return; }
    lastHash = h; lastJob = job; aiHtml = '';
    const r = await send({ type: 'match', job });
    if (h !== lastHash) return;
    if (!r || r.state === 'not-job' || r.state === 'error') { if (!form) hide(); scheduleForm(400); return; }
    state = r;
    rerenderCurrent();
    // Also scan for an in-page Application Form drawer (e.g. split-pane ATS like Flowmings/Greenhouse/Lever/Ashby).
    scheduleForm(300);
  }
  const schedule = ms => { clearTimeout(timer); timer = setTimeout(run, ms); };

  const theme = () => { if (settings.theme === 'light' || settings.theme === 'dark') host.dataset.theme = settings.theme; else delete host.dataset.theme; };
  chrome.storage.local.get('settings', async ({ settings: s }) => {
    settings = { ...settings, ...(s || {}) };
    theme();
    const ps = await send({ type: 'get-panel-state' });
    if (ps && typeof ps.open === 'boolean') panelOpen = ps.open;
    schedule(700);
  });
  let confirmTimer = null;
  const scheduleConfirm = () => {
    if (!state && !form) return;
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(checkConfirmation, 600);
  };
  const urlInterval = setInterval(() => {
    if (!alive) { clearInterval(urlInterval); return; }
    if (document.visibilityState !== 'visible') return;
    if (location.href !== lastUrl) { formSig = ''; formNote = ''; schedule(500); }
  }, 700);
  const topObs = new MutationObserver(() => {
    if (!alive) { topObs.disconnect(); return; }
    if (Date.now() < settleUntil || JOB_BOARD.test(location.hostname)) schedule(800);
    if (!NON_JOB_HOST.test(location.hostname) || isMultiPurposeForm()) scheduleForm(900);
    scheduleConfirm();
  });
  topObs.observe(document.documentElement, { childList: true, subtree: true });
  /* ---------- Trusted-Types-safe DOM builders (zero innerHTML, works on LinkedIn strict CSP) ---------- */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function mkSvg(d, opts = {}) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', opts.stroke || 'currentColor');
    svg.setAttribute('stroke-width', opts.sw || '2');
    svg.setAttribute('stroke-linecap', 'round');
    if (opts.join) svg.setAttribute('stroke-linejoin', opts.join);
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
    return svg;
  }
  function mkEl(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  /* ---------- In-page Resume Studio modal drawer (no new tab needed) ---------- */
  let studioHost = null, studioEscHandler = null, studioMsgHandler = null, studioPrevTitle = null;
  function restoreStudioTitle() {
    if (studioPrevTitle !== null) {
      document.title = studioPrevTitle;
      studioPrevTitle = null;
    }
  }
  function closeStudioOverlay() {
    restoreStudioTitle();
    if (studioEscHandler) { window.removeEventListener('keydown', studioEscHandler, true); studioEscHandler = null; }
    if (studioMsgHandler) { window.removeEventListener('message', studioMsgHandler); studioMsgHandler = null; }
    if (studioHost) { studioHost.remove(); studioHost = null; }
  }
  function openStudioOverlay(hash = '') {
    closeStudioOverlay();
    let url = '';
    try { url = chrome.runtime.getURL('studio/studio.html' + (hash || '')); }
    catch { alive = false; return; }
    const h = document.createElement('shortlist-studio-modal');
    h.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;display:block;';
    if (settings.theme === 'light' || settings.theme === 'dark') h.dataset.theme = settings.theme;
    const sr = h.attachShadow({ mode: 'open' });
    const title = hash === '#letter' ? 'Cover Letter Studio' : 'Resume Studio';

    const style = document.createElement('style');
    style.textContent = `
      :host{--bg:#fff;--fg:#0a0a0b;--mut:#6b6b74;--line:#e6e6ea;--soft:#f4f4f6}
      @media (prefers-color-scheme:dark){:host(:not([data-theme=light])){--bg:#16161a;--fg:#f2f2f4;--mut:#9b9ba6;--line:#2a2a31;--soft:#1f1f25}}
      :host([data-theme=dark]){--bg:#16161a;--fg:#f2f2f4;--mut:#9b9ba6;--line:#2a2a31;--soft:#1f1f25}
      *{box-sizing:border-box;margin:0}
      .bd{position:fixed;inset:0;background:rgba(9,9,11,.54);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:20px;animation:fade .18s ease-out;font:13px/1.4 "Shortlist Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg)}
      @keyframes fade{from{opacity:0}to{opacity:1}}
      .sh{width:min(95vw,1400px);height:min(93vh,960px);background:var(--bg);border:1px solid var(--line);border-radius:16px;box-shadow:0 24px 80px rgba(0,0,0,.42),0 2px 10px rgba(0,0,0,.18);display:flex;flex-direction:column;overflow:hidden;animation:pop .22s cubic-bezier(.22,1,.36,1)}
      @keyframes pop{from{opacity:0;transform:translateY(14px) scale(.985)}to{opacity:1;transform:none}}
      .bar{height:44px;flex:none;display:flex;align-items:center;gap:10px;padding:0 12px 0 14px;background:var(--bg);border-bottom:1px solid var(--line);user-select:none}
      .mark{width:20px;height:20px;border-radius:6px;background:var(--fg);display:grid;place-items:center;flex:none}
      .mark svg{width:12px;height:12px;stroke:var(--bg)}
      .ttl{font-weight:600;font-size:13px;letter-spacing:-.01em}
      .hint{color:var(--mut);font-size:11.5px;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .btn{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border-radius:7px;font-size:12px;font-weight:500;color:var(--fg);background:var(--soft);border:1px solid var(--line);transition:background .15s,opacity .15s}
      .btn:hover{opacity:.85}
      .x{all:unset;cursor:pointer;width:28px;height:28px;display:grid;place-items:center;border-radius:7px;color:var(--mut);transition:background .15s,color .15s}
      .x:hover{background:var(--soft);color:var(--fg)}
      .x svg{width:15px;height:15px}
      iframe{width:100%;flex:1;border:0;display:block;background:var(--bg)}
      @media (prefers-reduced-motion:reduce){.bd,.sh{animation:none!important}}`;
    const bd = mkEl('div', 'bd');
    const sh = mkEl('div', 'sh');
    sh.setAttribute('role', 'dialog');
    sh.setAttribute('aria-modal', 'true');
    sh.setAttribute('aria-label', title);
    const bar = mkEl('div', 'bar');
    const mark = mkEl('span', 'mark');
    mark.appendChild(mkSvg('M5 12.5l4.5 4.5L19 7.5', { stroke: 'var(--bg)', sw: '3.2', join: 'round' }));
    const ttl = mkEl('span', 'ttl', title);
    const hint = mkEl('span', 'hint', 'Editing right on this page · Esc to close');
    const popout = mkEl('button', 'btn', '↗ Full tab');
    popout.title = 'Open in full browser tab';
    const closeBtn = mkEl('button', 'x');
    closeBtn.title = 'Close (Esc)';
    closeBtn.appendChild(mkSvg('M6 6l12 12M18 6L6 18'));
    bar.append(mark, ttl, hint, popout, closeBtn);

    const iframe = document.createElement('iframe');
    iframe.id = 'frame';
    iframe.allow = 'clipboard-read; clipboard-write; language-model; summarizer';
    iframe.src = url;

    sh.append(bar, iframe);
    bd.appendChild(sh);
    sr.append(style, bd);

    closeBtn.addEventListener('click', closeStudioOverlay);
    bd.addEventListener('click', e => { if (e.target === bd) closeStudioOverlay(); });
    popout.addEventListener('click', () => {
      closeStudioOverlay();
      send({ type: 'open-studio', newTab: true, hash });
    });
    studioMsgHandler = e => {
      if (e.source !== iframe.contentWindow || !e.data) return;
      if (e.data.type === 'shortlist-print-title' && typeof e.data.title === 'string' && e.data.title.trim()) {
        if (studioPrevTitle === null) studioPrevTitle = document.title;
        document.title = e.data.title.trim();
      } else if (e.data.type === 'shortlist-print-done') {
        restoreStudioTitle();
      } else if (e.data.type === 'shortlist-studio-attach') {
        closeStudioOverlay();
        if (form) {
          preferScore = false;
          if (userMin) { userMin = false; ssDel('shortlist-min'); }
          runAutofill('✓ Tailored resume saved & attached · ', true);
        } else {
          confirmNote = '<span class="ok" style="color:var(--good);font-weight:600">✓ Tailored resume saved &amp; ready for autofill</span>';
          renderConfirm();
          setTimeout(() => {
            if (confirmNote.includes('Tailored resume saved')) { confirmNote = ''; renderConfirm(); }
          }, 4000);
        }
      }
    };
    window.addEventListener('message', studioMsgHandler);
    studioEscHandler = e => { if (e.key === 'Escape') closeStudioOverlay(); };
    window.addEventListener('keydown', studioEscHandler, true);
    document.documentElement.appendChild(h);
    studioHost = h;
  }

  /* ---------- In-page Right-Edge Slide-Over Panel Drawer (Jobright-style, no Chrome side panel window) ---------- */
  let drawerHost = null, drawerEscHandler = null, drawerMsgHandler = null, drawerClosing = false;
  function isDrawerOpen() { return !!drawerHost && !drawerClosing; }
  function closePanelDrawer(silent = false) {
    if (!drawerHost || drawerClosing) return;
    drawerClosing = true;
    if (!silent) { try { sessionStorage.removeItem('shortlist-drawer-open'); } catch {} }
    if (drawerEscHandler) { window.removeEventListener('keydown', drawerEscHandler, true); drawerEscHandler = null; }
    if (drawerMsgHandler) { window.removeEventListener('message', drawerMsgHandler); drawerMsgHandler = null; }
    const shell = drawerHost.shadowRoot?.querySelector('.dr');
    const finish = () => {
      if (drawerHost) { drawerHost.remove(); drawerHost = null; }
      drawerClosing = false;
      host.style.display = '';
      panelOpen = false;
      expandedWhileOpen = false;
      rerenderCurrent();
    };
    if (shell) {
      shell.classList.add('out');
      setTimeout(finish, 200);
    } else {
      finish();
    }
  }
  function openPanelDrawer() {
    if (isDrawerOpen()) return;
    if (drawerHost) { drawerHost.remove(); drawerHost = null; drawerClosing = false; }
    let url = '';
    try { url = chrome.runtime.getURL('sidepanel/sidepanel.html?drawer=1'); }
    catch { alive = false; return; }
    try { sessionStorage.setItem('shortlist-drawer-open', '1'); } catch {}
    const h = document.createElement('shortlist-panel-drawer');
    h.style.cssText = 'all:initial;position:fixed;top:10px;right:10px;bottom:10px;z-index:2147483646;pointer-events:none;display:block;';
    if (settings.theme === 'light' || settings.theme === 'dark') h.dataset.theme = settings.theme;
    const sr = h.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host{--bg:#fff;--fg:#0a0a0b;--mut:#6b6b74;--line:#e6e6ea;--soft:#f4f4f6}
      @media (prefers-color-scheme:dark){:host(:not([data-theme=light])){--bg:#16161a;--fg:#f2f2f4;--mut:#9b9ba6;--line:#2a2a31;--soft:#1f1f25}}
      :host([data-theme=dark]){--bg:#16161a;--fg:#f2f2f4;--mut:#9b9ba6;--line:#2a2a31;--soft:#1f1f25}
      *{box-sizing:border-box;margin:0}
      .dr{pointer-events:auto;width:min(416px,calc(100vw - 20px));height:100%;background:var(--bg);border:1px solid var(--line);border-radius:16px;box-shadow:-10px 0 38px rgba(0,0,0,.18),0 2px 10px rgba(0,0,0,.08);display:flex;flex-direction:column;overflow:hidden;font:13px/1.4 "Shortlist Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg);transform:translateX(0);transition:transform .22s cubic-bezier(.22,1,.36,1),opacity .18s ease;animation:slIn .24s cubic-bezier(.22,1,.36,1)}
      @keyframes slIn{from{opacity:0;transform:translateX(calc(100% + 24px))}to{opacity:1;transform:translateX(0)}}
      .dr.out{opacity:0;transform:translateX(calc(100% + 24px))}
      .bar{height:38px;flex:none;display:flex;align-items:center;gap:8px;padding:0 8px 0 12px;background:var(--bg);border-bottom:1px solid var(--line);user-select:none}
      .mark{width:18px;height:18px;border-radius:5px;background:var(--fg);display:grid;place-items:center;flex:none}
      .mark svg{width:11px;height:11px;stroke:var(--bg)}
      .ttl{font-weight:600;font-size:12.5px;letter-spacing:-.01em;flex:1}
      .btn{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;border-radius:6px;font-size:11px;font-weight:500;color:var(--mut);background:var(--soft);border:1px solid var(--line);transition:color .15s,opacity .15s}
      .btn:hover{color:var(--fg)}
      .x{all:unset;cursor:pointer;width:26px;height:26px;display:grid;place-items:center;border-radius:6px;color:var(--mut);transition:background .15s,color .15s}
      .x:hover{background:var(--soft);color:var(--fg)}
      .x svg{width:14px;height:14px}
      iframe{width:100%;flex:1;border:0;display:block;background:var(--bg)}
      @media (prefers-reduced-motion:reduce){.dr{animation:none!important;transition:none!important}}`;
    const dr = mkEl('div', 'dr');
    dr.setAttribute('role', 'complementary');
    dr.setAttribute('aria-label', 'Shortlist panel');
    const bar = mkEl('div', 'bar');
    const mark = mkEl('span', 'mark');
    mark.appendChild(mkSvg('M5 12.5l4.5 4.5L19 7.5', { stroke: 'var(--bg)', sw: '3.2', join: 'round' }));
    const ttl = mkEl('span', 'ttl', 'Shortlist');
    const dockNative = mkEl('button', 'btn', '↗ Side panel');
    dockNative.title = 'Open in Chrome Side Panel instead';
    const closeBtn = mkEl('button', 'x');
    closeBtn.title = 'Close (Esc)';
    closeBtn.appendChild(mkSvg('M6 6l12 12M18 6L6 18'));
    bar.append(mark, ttl, dockNative, closeBtn);

    const iframe = document.createElement('iframe');
    iframe.id = 'panelFrame';
    iframe.allow = 'clipboard-read; clipboard-write; language-model; summarizer';
    iframe.src = url;

    dr.append(bar, iframe);
    sr.append(style, dr);

    closeBtn.addEventListener('click', () => closePanelDrawer());
    dockNative.addEventListener('click', () => {
      closePanelDrawer();
      send({ type: 'open-panel', native: true });
    });
    drawerMsgHandler = e => {
      if (e.source !== iframe.contentWindow || !e.data) return;
      if (e.data.type === 'shortlist-close-drawer') closePanelDrawer();
    };
    window.addEventListener('message', drawerMsgHandler);
    drawerEscHandler = e => {
      if (e.key === 'Escape' && !studioHost) closePanelDrawer();
    };
    window.addEventListener('keydown', drawerEscHandler, true);
    document.documentElement.appendChild(h);
    drawerHost = h;
    panelOpen = true;
    host.style.display = 'none';
  }
  function togglePanelDrawer() {
    if (isDrawerOpen()) closePanelDrawer();
    else openPanelDrawer();
  }
  // Keep drawer seamlessly open across same-origin multi-step ATS redirects.
  if (ssGet('shortlist-drawer-open') === '1') {
    setTimeout(() => { if (alive && settings.panelMode !== 'sidepanel') openPanelDrawer(); }, 250);
  }

  // A job detected inside an iframe of this page, manual force-scan, studio drawer, in-page panel drawer, or side panel notifications.
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!alive) return;
    if (msg?.type === 'agent-capture-prep') {
      if (drawerHost) drawerHost.style.visibility = msg.hide ? 'hidden' : '';
      if (host) host.style.visibility = msg.hide ? 'hidden' : '';
      reply?.({ ok: true });
      return;
    }
    if (msg?.type === 'toggle-panel-drawer') { togglePanelDrawer(); reply?.({ ok: true, open: isDrawerOpen() }); return; }
    if (msg?.type === 'open-panel-drawer') { openPanelDrawer(); reply?.({ ok: true, open: true }); return; }
    if (msg?.type === 'open-studio-overlay') { openStudioOverlay(msg.hash || ''); reply?.({ ok: true }); return; }
    if (msg?.type === 'force-scan-form') { runForm(true); return; }
    if (msg?.type === 'panel-state') {
      const next = !!msg.open || isDrawerOpen();
      if (next !== panelOpen) {
        panelOpen = next;
        expandedWhileOpen = false;
        rerenderCurrent();
      }
      return;
    }
    if (msg?.type !== 'render' || lastHash) return;
    lastJob = msg.job; frameCard = true; render(msg.result, msg.job);
  });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local' || !alive) return;
    if (ch.settings) {
      settings = { ...settings, ...(ch.settings.newValue || {}) };
      theme();
      if (drawerHost) {
        if (settings.theme === 'light' || settings.theme === 'dark') drawerHost.dataset.theme = settings.theme;
        else delete drawerHost.dataset.theme;
      }
      if (!settings.widget) hide(); else { rerenderCurrent(); place(); }
    }
    if (ch.resume || ch.resumes || ch.profile || ch.profileData || ch.tailored || ch.settings) { lastHash = ''; schedule(300); }
  });
})();
