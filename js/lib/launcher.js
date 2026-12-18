// Workable Launcher sign-in (issue #129): API calls for one-time codes and Launcher devices.
// Every function resolves { ok, data?, error? } and never throws (publicCall).

import { publicCall } from './api.js';
import { CONFIG } from '../config.js';
import { getFreshIdToken, signInWithLauncherToken } from './auth.js';

const opts = (o = {}) => ({ gasUrl: o.gasUrl ?? CONFIG.GAS_WEB_APP_URL, fetchImpl: o.fetchImpl });

/** Make a one-time code for the signed-in Google user -> { ok, data: { code, expiresAt, expiresIn } }. */
export async function createCode(o = {}) {
  const idToken = o.idToken || await getFreshIdToken();
  if (!idToken) return { ok: false, error: 'unauthorized' };
  return publicCall('launcherCode', { idToken }, opts(o));
}

/** Trade a code for a device token and sign this page in with it. */
export async function redeemCode(code, o = {}) {
  const r = await publicCall('launcherRedeem', { code: String(code || '').trim(), device: o.device || 'Workable Launcher' }, opts(o));
  if (!r.ok) return r;
  try { signInWithLauncherToken({ token: r.data.token, user: r.data.user }); } catch (e) { return { ok: false, error: 'invalid_response' }; }
  return r;
}

export async function listDevices(o = {}) {
  const idToken = o.idToken || await getFreshIdToken();
  if (!idToken) return { ok: false, error: 'unauthorized' };
  return publicCall('launcherDevices', { idToken }, opts(o));
}

/** Sign out one device (`id`), every device (`all`), or with neither the device whose token is `idToken`. */
export async function signOutDevice(o = {}) {
  const idToken = o.idToken || await getFreshIdToken();
  if (!idToken) return { ok: false, error: 'unauthorized' };
  return publicCall('launcherSignOut', { idToken, id: o.id, all: o.all || undefined }, opts(o));
}

/** Plain words for the errors a person can meet here. */
export function launcherErrorText(error) {
  switch (error) {
    case 'invalid_code': return 'That code did not work. Codes last 10 minutes and work once. Make a new one in Settings.';
    case 'locked': return 'Too many wrong codes. Try again in an hour.';
    case 'rate_limited': return 'Too many codes this hour. Try again later.';
    case 'google_required': return 'Make the code on the website, signed in with Google.';
    case 'unauthorized': case 'invalid_token': return 'Your sign-in expired. Sign in again, then try once more.';
    case 'unknown_action': return 'The backend is out of date. Ask your teacher to update the Apps Script.';
    default: return 'Could not reach ChemistryWorks. Check your connection and try again.';
  }
}
