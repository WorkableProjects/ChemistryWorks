// ChemistryWorks public site: the motion layer and the staff list.
// Nav state, sliding nav pill, phone menu, entry reveals, cursor-lit cards, pause buttons, the expanding frame,
// and the Staff page (data/staff.json). Plain script, no dependencies. Everything rests under reduced motion.
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;

  // ---------- Nav ----------
  const nav = document.querySelector('.site-nav');
  if (nav) {
    const onScroll = () => nav.toggleAttribute('data-scrolled', scrollY > 8);
    onScroll();
    addEventListener('scroll', onScroll, { passive: true });

    // Theme (issue #119): System / Light / Dark, saved on this device under the app's key (cw:theme), so a choice made here or
    // in the app carries over both ways. System follows the device, live. The head script already applied it before first paint.
    const seg = nav.querySelector('.site-theme');
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const readPref = () => { try { const t = JSON.parse(localStorage.getItem('cw:theme') || '"system"'); return t === 'light' || t === 'dark' ? t : 'system'; } catch { return 'system'; } };
    const applyTheme = () => {
      const pref = readPref();
      const resolved = pref === 'system' ? (dark.matches ? 'dark' : 'light') : pref;
      document.documentElement.dataset.theme = resolved;
      const bg = getComputedStyle(document.documentElement.classList.contains('site') ? document.body : document.documentElement).getPropertyValue('--ink-950').trim();
      if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
      seg?.querySelectorAll('[data-theme-pick]').forEach((b) => { const on = b.dataset.themePick === pref; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
    };
    // A switch fades over 450 ms (a whole-page cross-fade where View Transitions exist, colour transitions otherwise), so going
    // from dark to light is not a sudden flash. Reduced motion switches at once.
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const fadeTheme = () => {
      const el = document.documentElement;
      if (calm.matches) { applyTheme(); return; }
      if (typeof document.startViewTransition === 'function') {
        el.classList.add('site-theme-fading');
        try { document.startViewTransition(applyTheme).finished.finally(() => el.classList.remove('site-theme-fading')); return; } catch { el.classList.remove('site-theme-fading'); }
      }
      el.classList.add('site-theme-fade');
      applyTheme();
      setTimeout(() => el.classList.remove('site-theme-fade'), 500);
    };
    seg?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-theme-pick]');
      if (!b) return;
      if (b.getAttribute('aria-checked') === 'true') return;
      try { localStorage.setItem('cw:theme', JSON.stringify(b.dataset.themePick)); } catch { /* storage blocked */ }
      fadeTheme();
    });
    seg?.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const btns = [...seg.querySelectorAll('[data-theme-pick]')];
      const i = btns.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      const n = btns[(i + (e.key === 'ArrowRight' ? 1 : btns.length - 1)) % btns.length];
      n.focus(); n.click();
    });
    dark.addEventListener?.('change', fadeTheme);
    addEventListener('storage', (e) => { if (e.key === 'cw:theme') fadeTheme(); });
    applyTheme();

    const btn = nav.querySelector('.site-nav__menu');
    const setOpen = (open) => {
      nav.toggleAttribute('data-open', open);
      btn.setAttribute('aria-expanded', String(open));
      btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      document.body.style.overflow = open ? 'hidden' : '';
    };
    btn?.addEventListener('click', () => setOpen(!nav.hasAttribute('data-open')));
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.hasAttribute('data-open')) { setOpen(false); btn.focus(); } });

    // Sliding pill: follows the pointer across the links and settles back on the current page.
    const list = nav.querySelector('.site-nav__links');
    if (list) {
      const pill = document.createElement('span');
      pill.className = 'site-nav__pill';
      pill.setAttribute('aria-hidden', 'true');
      list.prepend(pill);
      const links = [...list.querySelectorAll('li:not(.site-nav__menu-only) a')];
      const moveTo = (a) => {
        if (!a) { list.style.setProperty('--po', '0'); return; }
        list.style.setProperty('--px', `${a.parentElement.offsetLeft}px`);
        list.style.setProperty('--pw', `${a.offsetWidth}px`);
        list.style.setProperty('--po', '1');
      };
      const home = () => moveTo(links.find((a) => a.getAttribute('aria-current') === 'page'));
      links.forEach((a) => { a.addEventListener('mouseenter', () => moveTo(a)); a.addEventListener('focus', () => moveTo(a)); });
      list.addEventListener('mouseleave', home);
      list.addEventListener('focusout', (e) => { if (!list.contains(e.relatedTarget)) home(); });
      if (document.fonts?.ready) document.fonts.ready.then(home); else home();
      addEventListener('resize', home);
    }
  }

  // ---------- Pause buttons (hero flask, room tiles) ----------
  document.querySelectorAll('.site-hero__pause').forEach((btn) => {
    const host = btn.closest('[data-pausable]');
    btn.addEventListener('click', () => {
      const paused = !host.hasAttribute('data-paused');
      host.toggleAttribute('data-paused', paused);
      btn.setAttribute('aria-pressed', String(paused));
      btn.setAttribute('aria-label', (paused ? 'Play' : 'Pause') + btn.getAttribute('aria-label').replace(/^(Play|Pause)/, ''));
      btn.querySelector('[data-icon="pause"]')?.toggleAttribute('hidden', paused);
      btn.querySelector('[data-icon="play"]')?.toggleAttribute('hidden', !paused);
    });
  });

  // ---------- Entry reveals: each [data-reveal] rises once as it enters, staggered among its siblings ----------
  const reveal = (root = document) => {
    const items = [...root.querySelectorAll('[data-reveal]:not(.is-in)')];
    if (reduce || !('IntersectionObserver' in window)) { items.forEach((el) => el.classList.add('is-in')); return; }
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    items.forEach((el) => {
      const sibs = [...el.parentElement.children].filter((c) => c.hasAttribute('data-reveal'));
      el.style.setProperty('--ri', String(Math.max(0, sibs.indexOf(el))));
      io.observe(el);
    });
  };

  // ---------- Cursor-lit card edges ----------
  const lightCards = (root = document) => {
    if (!fine || reduce) return;
    root.querySelectorAll('.site-card, .site-person').forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${e.clientX - r.left}px`);
        card.style.setProperty('--my', `${e.clientY - r.top}px`);
      });
    });
  };

  // ---------- Staff page: data/staff.json (or staff.example.json with ?mock=1) ----------
  const staff = document.querySelector('[data-staff-src]');
  if (staff) {
    const list = staff.querySelector('[data-staff-list]');
    const empty = staff.querySelector('[data-staff-empty]');
    const mock = new URLSearchParams(location.search).has('mock');
    const base = staff.getAttribute('data-staff-src');
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
    const icon = (d, cls) => {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.75'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('aria-hidden', 'true');
      if (cls) svg.setAttribute('class', cls);
      const path = document.createElementNS(ns, 'path'); path.setAttribute('d', d); svg.append(path);
      return svg;
    };
    const initials = (name) => name.replace(/^(Mr|Ms|Mrs|Mx|Dr)\.?\s+/i, '').split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();
    const avatar = (p, big) => {
      if (p.photo) {
        const img = el('img', `site-person__photo${big ? ' is-big' : ''}`);
        img.src = `${base}../assets/staff/${p.photo}`;
        img.alt = big ? `Photo of ${p.name}` : '';
        img.loading = 'lazy';
        return img;
      }
      const mono = el('span', `site-person__mono${big ? ' is-big' : ''}`, initials(p.name));
      mono.setAttribute('aria-hidden', 'true');
      return mono;
    };
    const tagList = (p) => {
      const tags = el('div', 'site-person__tags');
      (Array.isArray(p.tags) ? p.tags : []).forEach((t) => tags.append(el('span', 'site-tag', String(t))));
      return tags;
    };

    // Profile dialog: one native <dialog>, filled per person. It grows out of the card that opened it.
    const dlg = el('dialog', 'site-dialog');
    dlg.setAttribute('aria-labelledby', 'site-dialog-name');
    document.body.append(dlg);
    let opener = null;
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => { opener?.querySelector('.site-person__open')?.focus(); });
    const showProfile = (p, card) => {
      opener = card;
      const r = card.getBoundingClientRect();
      dlg.style.setProperty('--ox', `${r.left + r.width / 2 - innerWidth / 2}px`);
      dlg.style.setProperty('--oy', `${r.top + r.height / 2 - innerHeight / 2}px`);
      dlg.replaceChildren();
      const close = el('button', 'site-dialog__close');
      close.type = 'button';
      close.setAttribute('aria-label', 'Close profile');
      close.append(icon('M6 6l12 12M18 6 6 18'));
      close.addEventListener('click', () => dlg.close());
      const head = el('div', 'site-dialog__head');
      const who = el('div');
      const name = el('h2', 'site-h2', p.name);
      name.id = 'site-dialog-name';
      who.append(name);
      if (p.role) who.append(el('span', 'site-person__role', p.role));
      head.append(avatar(p, true), who);
      const body = el('div', 'site-dialog__body');
      if (p.group) body.append(el('span', 'site-tag', p.group));
      if (p.bio) body.append(el('p', 'site-lede', p.bio));
      if (p.details) body.append(el('p', '', p.details));
      body.append(tagList(p));
      // Only staff who approved publishing it have an email in data/staff.json (issue #110).
      if (typeof p.email === 'string' && /^[^\s@]+@[^\s@]+$/.test(p.email)) {
        const mail = el('a', 'site-person__email', p.email);
        mail.href = `mailto:${p.email}`;
        body.append(mail);
      }
      const actions = el('div', 'site-dialog__actions');
      if (p.book) {
        const a = el('a', 'site-btn', 'Book a session');
        a.href = `${base}../Scheduler/`;
        a.append(icon('M5 12h14M13 6l6 6-6 6', 'site-arrow'));
        actions.append(a);
      }
      const done = el('button', 'site-btn site-btn--ghost', 'Close');
      done.type = 'button';
      done.addEventListener('click', () => dlg.close());
      actions.append(done);
      dlg.append(close, head, body, actions);
      dlg.showModal();
    };
    // States (issue #110): loading placeholders that reserve the grid, empty, malformed/partial (bad rows skipped), and a fetch
    // error with Retry. Never shows a profile without a name.
    const errorBox = staff.querySelector('[data-staff-error]');
    const loadStaff = () => {
      empty.hidden = true; if (errorBox) errorBox.hidden = true;
      list.replaceChildren(...Array.from({ length: 3 }, () => { const s = el('div', 'site-person site-person--skeleton'); s.setAttribute('aria-hidden', 'true'); return s; }));
      list.setAttribute('aria-busy', 'true');
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = setTimeout(() => ctl?.abort(), 10000);
      return fetch(`${base}${mock ? 'staff.example.json' : 'staff.json'}`, { cache: 'no-cache', signal: ctl?.signal })
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((data) => {
        clearTimeout(timer);
        list.removeAttribute('aria-busy');
        list.replaceChildren();
        const people = Array.isArray(data && data.people) ? data.people.filter((p) => p && typeof p.name === 'string' && p.name.trim() && p.hidden !== true) : [];
        if (!people.length) { empty.hidden = false; return; }
        const groups = [...new Set([...(data.groups || []), ...people.map((p) => p.group || 'Staff')])];
        for (const g of groups) {
          const inGroup = people.filter((p) => (p.group || 'Staff') === g);
          if (!inGroup.length) continue;
          const sec = el('div', 'site-staff__group');
          const head = el('div', 'site-head');
          head.setAttribute('data-reveal', '');
          const hd = el('div');
          hd.append(el('h2', 'site-h2', g));
          head.append(hd);
          const grid = el('div', 'site-staff__grid');
          for (const p of inGroup) {
            const card = el('article', 'site-person');
            card.setAttribute('data-reveal', '');
            card.append(avatar(p));
            // The name is the button; its ::after stretches over the whole card, so any click opens the profile.
            const h = el('h3', 'site-h3');
            const open = el('button', 'site-person__open', p.name);
            open.type = 'button';
            open.setAttribute('aria-haspopup', 'dialog');
            open.addEventListener('click', () => showProfile(p, card));
            h.append(open);
            card.append(h);
            if (p.role) card.append(el('span', 'site-person__role', p.role));
            if (p.bio) card.append(el('p', '', p.bio));
            card.append(tagList(p));
            const more = el('span', 'site-person__more', 'View profile');
            more.setAttribute('aria-hidden', 'true');
            card.append(more);
            grid.append(card);
          }
          sec.append(head, grid);
          list.append(sec);
        }
        reveal(list);
        lightCards(list);
      })
      .catch(() => {
        clearTimeout(timer);
        list.removeAttribute('aria-busy');
        list.replaceChildren();
        if (errorBox) errorBox.hidden = false; else empty.hidden = false;
      });
    };
    staff.querySelector('[data-staff-retry]')?.addEventListener('click', () => loadStaff());
    loadStaff();
  }

  // ---------- Public data (issue #110): announcements on Home, open tutoring times on Services ----------
  // Reads the backend URL from js/config.js (dynamic import works from this plain script). One request per action per page,
  // 8 s timeout; the last good reply is kept in sessionStorage and shown if a refresh fails. Signed-out safe: these actions
  // return no student or tutor identity.
  const publicFetch = async (root, action) => {
    const key = `cw:pub:${action}`;
    let cached = null;
    try { cached = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch { /* storage blocked */ }
    try {
      const { CONFIG } = await import(`${root}js/config.js`);
      if (!CONFIG.GAS_WEB_APP_URL) return cached;
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = setTimeout(() => ctl?.abort(), 8000);
      const r = await fetch(CONFIG.GAS_WEB_APP_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action }), signal: ctl?.signal });
      clearTimeout(timer);
      const d = await r.json();
      if (!d || d.result !== 'success' || !Array.isArray(d.list)) return cached;
      try { sessionStorage.setItem(key, JSON.stringify(d)); } catch { /* storage blocked */ }
      return d;
    } catch { return cached; }
  };
  const ann = document.querySelector('[data-announce]');
  if (ann) {
    publicFetch(ann.getAttribute('data-public-src'), 'publicAnnouncements').then((d) => {
      const list = d && Array.isArray(d.list) ? d.list.filter((a) => a && a.title) : [];
      if (!list.length) return;
      const ul = ann.querySelector('[data-announce-list]');
      for (const a of list) {
        const li = document.createElement('li'); li.className = 'site-announce__item';
        const t = document.createElement('strong'); t.textContent = a.title; li.append(t);
        if (a.body) { const p = document.createElement('p'); p.textContent = a.body; li.append(p); }
        if (a.link && /^https:\/\//.test(a.link)) { const l = document.createElement('a'); l.href = a.link; l.rel = 'noopener'; l.textContent = 'Read more'; li.append(l); }
        ul.append(li);
      }
      ann.hidden = false;
    });
  }
  const times = document.querySelector('[data-tutoring]');
  if (times) {
    publicFetch(times.getAttribute('data-public-src'), 'publicTutoring').then((d) => {
      if (!d) return; // no backend reachable: the section stays hidden, the Book tutoring button still works
      const ul = times.querySelector('[data-tutoring-list]');
      const note = times.querySelector('[data-tutoring-note]');
      const list = Array.isArray(d.list) ? d.list : [];
      const day = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
      const hm = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
      for (const t of list.slice(0, 8)) {
        const s = new Date(t.start), e = new Date(t.end);
        if (Number.isNaN(s.getTime())) continue;
        const li = document.createElement('li'); li.className = 'site-times__item';
        const when = document.createElement('span'); when.textContent = `${day.format(s)} · ${hm.format(s)}–${hm.format(e)}`;
        const spots = document.createElement('span'); spots.className = 'site-times__spots';
        spots.textContent = t.spots === null || t.spots === undefined ? 'Open' : `${t.spots} ${t.spots === 1 ? 'spot' : 'spots'} open`;
        li.append(when, spots); ul.append(li);
      }
      note.textContent = list.length ? 'Sign in to see who is tutoring and where.' : 'No open times left this week. Check back Monday.';
      times.hidden = false;
    });
  }

  // ---------- Signed in? (2027 overhaul) ----------
  // The ChemWorks app keeps the signed-in student in this tab's sessionStorage (cw:user). When it's there, the public
  // pages greet them like the ChemWorks home ("Good afternoon, Caden") and point Log in links back into the app.
  try {
    const user = JSON.parse(sessionStorage.getItem('cw:user') || 'null');
    if (user && (user.name || user.email)) {
      const first = String(user.name || user.email.split('@')[0]).trim().split(/\s+/)[0];
      const hr = new Date().getHours();
      const greeting = `Good ${hr < 12 ? 'morning' : hr < 18 ? 'afternoon' : 'evening'}${first ? `, ${first}` : ''}.`;
      document.querySelectorAll('[data-greet]').forEach((el) => { el.textContent = greeting; });
      document.querySelectorAll('[data-signed-in-text]').forEach((el) => { el.textContent = el.getAttribute('data-signed-in-text'); });
      // Role hint from the app (js/lib/app-nav.js): 'student' | 'teacher' | 'tutor', nothing personal. Unknown -> the app root.
      let role = '';
      try { role = sessionStorage.getItem('cw:nav-role') || ''; } catch { /* storage blocked */ }
      const SUFFIX = { teacher: '?admin=true', tutor: '?admin=true&app=cs' };
      document.querySelectorAll('[data-signed-in-href]').forEach((a) => {
        a.setAttribute('href', a.getAttribute('data-signed-in-href') + (SUFFIX[role] || ''));
        const label = a.querySelector('[data-label]');
        if (label && a.hasAttribute('data-signed-in-label')) label.textContent = a.getAttribute('data-signed-in-label');
      });
      document.documentElement.setAttribute('data-signed-in', '');
    }
  } catch { /* storage blocked: the signed-out page is fine */ }

  reveal();
  lightCards();

  // ---------- Expanding frame ----------
  if (reduce) return;
  const frames = [...document.querySelectorAll('.site-expand')];
  if (!frames.length) return;
  let ticking = false;
  const update = () => {
    ticking = false;
    for (const sec of frames) {
      const r = sec.getBoundingClientRect();
      const run = Math.max(1, r.height - innerHeight);
      const p = Math.min(1, Math.max(0, -r.top / (run * 0.8)));
      sec.querySelector('.site-expand__frame')?.style.setProperty('--p', p.toFixed(4));
    }
  };
  update();
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
  addEventListener('resize', update);
})();
