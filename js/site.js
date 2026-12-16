// ChemistryWorks public site: the small motion layer (nav state, phone menu, hero pause, expanding frame).
// Plain script, no dependencies. Everything rests under prefers-reduced-motion.
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const nav = document.querySelector('.site-nav');
  if (nav) {
    const onScroll = () => nav.toggleAttribute('data-scrolled', scrollY > 8);
    onScroll();
    addEventListener('scroll', onScroll, { passive: true });
    const btn = nav.querySelector('.site-nav__menu');
    btn?.addEventListener('click', () => {
      const open = !nav.hasAttribute('data-open');
      nav.toggleAttribute('data-open', open);
      btn.setAttribute('aria-expanded', String(open));
      btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      document.body.style.overflow = open ? 'hidden' : '';
    });
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.hasAttribute('data-open')) btn?.click(); });
  }

  document.querySelectorAll('.site-hero__pause').forEach((btn) => {
    const hero = btn.closest('[data-pausable]');
    btn.addEventListener('click', () => {
      const paused = !hero.hasAttribute('data-paused');
      hero.toggleAttribute('data-paused', paused);
      btn.setAttribute('aria-pressed', String(paused));
      btn.setAttribute('aria-label', (paused ? 'Play' : 'Pause') + btn.getAttribute('aria-label').replace(/^(Play|Pause)/, ''));
      btn.querySelector('[data-icon="pause"]')?.toggleAttribute('hidden', paused);
      btn.querySelector('[data-icon="play"]')?.toggleAttribute('hidden', !paused);
    });
  });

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
