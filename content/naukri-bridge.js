// Passive MAIN-world observer for Naukri's own search API responses (zero extra network requests).
// Forwards untruncated jobDescription + full tagsAndSkills from Naukri's search payload to content/list-badges.js.
(() => {
  if (window.top !== window || window.__shortlistNaukriBridge) return;
  window.__shortlistNaukriBridge = true;

  const isSearchApi = url => typeof url === 'string' && /\/jobapi\/v[34]\/search\b/i.test(url);

  function publish(data) {
    try {
      const list = Array.isArray(data?.jobDetails) ? data.jobDetails : null;
      if (!list || !list.length) return;
      const jobs = [];
      for (const j of list) {
        const id = String(j?.jobId || '').trim();
        if (!id) continue;
        jobs.push({
          id,
          title: String(j.title || ''),
          company: String(j.companyName || ''),
          description: String(j.jobDescription || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
          skills: String(j.tagsAndSkills || '').split(',').map(s => s.trim()).filter(Boolean),
          experience: String(j.experienceText || (j.minimumExperience != null && j.maximumExperience != null ? `${j.minimumExperience}-${j.maximumExperience} Yrs` : '')),
        });
      }
      if (jobs.length) window.postMessage({ type: 'shortlist-naukri-search', jobs }, location.origin);
    } catch {}
  }

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url;
      const p = origFetch.apply(this, args);
      if (isSearchApi(reqUrl)) {
        p.then(res => {
          if (res && res.ok) res.clone().json().then(publish).catch(() => {});
        }).catch(() => {});
      }
      return p;
    };
  }

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__slUrl = typeof url === 'string' ? url : '';
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (isSearchApi(this.__slUrl)) {
      this.addEventListener('load', () => {
        try { if (this.status >= 200 && this.status < 300) publish(JSON.parse(this.responseText)); } catch {}
      });
    }
    return origSend.apply(this, args);
  };
})();
