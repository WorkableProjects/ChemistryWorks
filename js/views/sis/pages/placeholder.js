// A page that is not built yet: a proper empty frame (what, why, one way out) instead of a blank screen.
import { SHELL } from '../copy.js';

export const placeholder = (page) => async function mount(_root, ctx) {
  ctx.setStatus('empty', { title: SHELL.comingSoon.title, body: SHELL.comingSoon[page], action: { label: SHELL.comingSoon.action, onClick: () => ctx.go('home') } });
};
