// The screens the visual regression suite photographs (issue #131 section 10). Fixture data only: the made-up students in
// test/fixtures/sis/seed.json, the demo test and "Ada Lovelace". Time is frozen (NOW), fonts are blocked by the e2e session so
// the system font is used everywhere, and every screen is shot at each width in both themes.
//
// A surface is { id, title, open(s) } where open() leaves the page ready and returns the selector to photograph.
import fs from 'node:fs';
import { tid, signIn, signInStudentAs, unlockAdmin } from '../e2e/helpers.mjs';
import { makeSisGas, F } from '../unit/helpers/sis-seed.mjs';
import { mockScheduler } from '../e2e/scheduler-helpers.mjs';

export const NOW = new Date('2026-12-12T09:30:00-08:00');
export const THEMES = ['light', 'dark'];
/** Phone, tablet and desktop by default; the full list from the plan (375, 390, 768, 1024, 1280, 1440) with VISUAL_WIDTHS=all. */
export const WIDTHS = process.env.VISUAL_WIDTHS === 'all' ? [375, 390, 768, 1024, 1280, 1440]
  : (process.env.VISUAL_WIDTHS ? process.env.VISUAL_WIDTHS.split(',').map(Number) : [375, 768, 1280]);

const DEMO = () => JSON.parse(fs.readFileSync('test/fixtures/demo/DEMOV3.json', 'utf8'));
const ME = F.staff[Object.keys(F.staff)[0]].students[0];

const sisStaff = (s) => { const g = makeSisGas(); s.onGas = (b) => (/^sis/.test(String(b.action)) ? g.staff(b) : null); };

export const SURFACES = [
  { id: 'student-home', title: 'Student home bar', async open(s) {
    await s.page.goto(`${s.url}/`);
    await signIn(s.page);
    await s.page.locator('.home-bar').waitFor();
    return '.home-bar';
  } },
  { id: 'status-header', title: 'Student app header (status page)', async open(s) {
    s.onGas = (b) => (b.action === 'getStudentStatus' ? { result: 'success', submitted: true, blocking: true, attempts: 1, latest: { submission_id: 'x', submitted_at: '2026-11-01T10:00:00Z', released: false } } : null);
    s.serveTest('SINGLE1', { ...DEMO(), code: 'SINGLE1', singleSubmission: true });
    await s.page.goto(`${s.url}/`);
    await signIn(s.page);
    await s.page.locator(tid('home-code-input')).fill('SINGLE1');
    await s.page.locator(tid('home-code-submit')).click();
    await s.page.locator(tid('already-submitted')).waitFor();
    return '.app-header';
  } },
  { id: 'teacher-launcher', title: 'Teacher launcher (apps)', async open(s) {
    await s.page.goto(`${s.url}/?admin=true`);
    await s.page.locator(tid('apps')).waitFor();
    return tid('apps');
  } },
  { id: 'admin-shell', title: 'ChemWorks teacher top bar', async open(s) {
    await unlockAdmin(s.page, s.url, { dashboard: true });
    return '.ash-top';
  } },
  { id: 'sis-staff', title: 'ChemSIS teacher top bar', async open(s) {
    sisStaff(s);
    await s.page.goto(`${s.url}/?admin=true&app=sis&page=home`);
    await s.page.locator(tid('sis-top')).waitFor();
    return tid('sis-top');
  } },
  { id: 'sis-student', title: 'ChemSIS student header', async open(s) {
    const g = makeSisGas();
    s.onGas = (b) => (b.action === 'sisMyRecord' ? g.as(ME.email, { action: b.action }) : null);
    await signInStudentAs(s, { name: ME.name, email: ME.email });
    await s.page.goto(`${s.url}/?view=sis`);
    await s.page.locator(tid('sis-student')).waitFor();
    return '.sis-student .app-header';
  } },
  { id: 'scheduler-student', title: 'Chem Scheduler student top', async open(s) {
    s.onGas = (b) => (b.action === 'csGetWeek' ? { result: 'success', window: { from: '2026-12-12', to: '2026-12-19' }, classId: 'c1', policies: { studentCancel: true, cancelCutoffHours: 0, maxPerWindow: 1 }, times: [], events: [], sessions: [] } : null);
    await s.page.goto(`${s.url}/`);
    await signIn(s.page);
    await s.page.goto(`${s.url}/?view=scheduler`);
    await s.page.locator(tid('cs-page')).waitFor();
    return '.cs-page__top';
  } },
  { id: 'scheduler-admin', title: 'Chem Scheduler teacher top bar', async open(s) {
    mockScheduler(s, { slots: [] });
    await s.page.goto(`${s.url}/?admin=true&app=cs`);
    await s.page.locator(tid('csa-root')).waitFor();
    return '.csa-top';
  } },
  { id: 'public-home', title: 'Public site top', async open(s) {
    await s.page.goto(`${s.url}/site/`);
    await s.page.locator('.site-hero h1').waitFor();
    return '.site-nav';
  } },
];
