// Phone and tablet helpers for the test console: notch / home-indicator safe areas, a focused text box that stays
// visible above the on-screen keyboard and the sticky bottom bar, and a `--vvh` custom property that follows the
// visual viewport (the part of the page the keyboard leaves visible).

import { prefersReducedMotion } from '../../ui.js';

const TEXT_INPUT = 'input:not([type="radio"]):not([type="checkbox"]):not([type="button"]):not([type="range"]), textarea, select';

/** Installs the helpers for the life of the runner. Returns a function that removes them. */
export function installViewportHelpers(rt) {
  const root = rt.runnerEl;
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;

  // env(safe-area-inset-*) is 0 unless the page opts in with viewport-fit=cover. Opt in only while the runner is open.
  const meta = document.querySelector('meta[name="viewport"]');
  const before = meta ? meta.getAttribute('content') : null;
  if (meta && before && !/viewport-fit/.test(before)) meta.setAttribute('content', `${before}, viewport-fit=cover`);

  const inRunner = (el) => !!el && root.contains(el) && !el.closest('.nav-drawer, .modal-overlay');
  let timer = null;
  const reveal = (el) => {
    if (!inRunner(el) || !el.matches?.(TEXT_INPUT)) return;
    // The bottom bar is sticky, so leave its height free under the field; scroll-margin does that (see runner.css).
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  };
  const onFocusIn = (e) => {
    clearTimeout(timer);
    // The keyboard takes a moment to open; the visualViewport resize below handles the slower case.
    timer = setTimeout(() => reveal(e.target), 250);
  };
  const onViewport = () => {
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
    reveal(document.activeElement);
  };
  // The question map sits just above the bottom bar, so it needs the bar's real height (it grows with the home-indicator inset).
  const setBarHeight = () => root.style.setProperty('--footer-h', `${rt.footer.offsetHeight}px`);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(setBarHeight) : null;
  ro?.observe(rt.footer);
  setBarHeight();
  document.addEventListener('focusin', onFocusIn);
  if (vv) { vv.addEventListener('resize', onViewport); onViewport(); }

  return () => {
    clearTimeout(timer);
    ro?.disconnect();
    document.removeEventListener('focusin', onFocusIn);
    vv?.removeEventListener('resize', onViewport);
    if (meta && before != null) meta.setAttribute('content', before);
  };
}
