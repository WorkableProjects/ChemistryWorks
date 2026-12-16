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
    const initials = (name) => name.replace(/^(Mr|Ms|Mrs|Mx|Dr)\.?\s+/i, '').split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();
    fetch(`${base}${mock ? 'staff.example.json' : 'staff.json'}`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : { people: [] }))
      .catch(() => ({ people: [] }))
      .then((data) => {
        const people = Array.isArray(data.people) ? data.people.filter((p) => p && p.name) : [];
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
            if (p.photo) {
              const img = el('img', 'site-person__photo');
              img.src = `${base}../assets/staff/${p.photo}`;
              img.alt = `Photo of ${p.name}`;
              img.loading = 'lazy';
              card.append(img);
            } else {
              const mono = el('span', 'site-person__mono', initials(p.name));
              mono.setAttribute('aria-hidden', 'true');
              card.append(mono);
            }
            card.append(el('h3', 'site-h3', p.name));
            if (p.role) card.append(el('span', 'site-person__role', p.role));
            if (p.bio) card.append(el('p', '', p.bio));
            if (Array.isArray(p.tags) && p.tags.length) {
              const tags = el('div', 'site-person__tags');
              p.tags.forEach((t) => tags.append(el('span', 'site-tag', String(t))));
              card.append(tags);
            }
            grid.append(card);
          }
          sec.append(head, grid);
          list.append(sec);
        }
        reveal(list);
        lightCards(list);
      });
  }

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
