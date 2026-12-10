// Backend calls for lab notebooks (apps-script/Labs.gs). Every wrapper resolves { ok, data | error, unavailable? } and never throws.
// A backend without Labs.gs answers unknown_action; friendlyError() turns the codes into sentences.
// The notebook is also kept on this device (loadLocal/saveLocal), so a student never loses work when the backend is slow or missing.

import { adminCall, csStudentCall } from './api.js';
import { load, save } from './storage.js';

const admin = (action) => (payload, opts) => adminCall(action, payload, opts);
const student = (action) => (payload, opts) => csStudentCall(action, payload, opts);

export const labPublish = admin('labPublish');          // { lab, status? }
export const labSetStatus = admin('labSetStatus');      // { code, status: 'open'|'closed'|'deleted' }
export const labDelete = admin('labDelete');            // { code }
export const labAdminList = admin('labAdminList');      // {} -> { labs }
export const labAdminGet = admin('labAdminGet');        // { code } -> { lab, status, groups }
export const labSaveGroups = admin('labSaveGroups');    // { code, groups }
export const labResults = admin('labResults');          // { code } -> { students, groups, rubric }
export const labNotebook = admin('labNotebook');        // { code, email } -> { lab, group, sections, submission, log }
export const labGrade = admin('labGrade');              // { code, email, grades, feedback, release }
export const labReturn = admin('labReturn');            // { code, email }
export const labLog = admin('labLog');                  // { code, groupId }

export const labGet = student('labGet');                // { code } -> { lab, status, group, sections, log, submission }
export const labMyList = student('labMyList');          // {} -> { labs }
export const labSave = student('labSave');              // { code, sectionId, value, baseVersion?, summary? } -> { version, at, conflict?, previous? }
export const labPoll = student('labPoll');              // { code, since } -> { sections, log, group }
export const labJoinGroup = student('labJoinGroup');    // { code, groupCode }
export const labSubmit = student('labSubmit');          // { code, auto? }

const MESSAGES = {
  unknown_action: 'The backend does not have lab notebooks yet. Paste the latest apps-script files and deploy a new version.',
  not_found: 'That lab was not found. Check the code.',
  not_in_class: 'This lab is for another class.',
  closed: 'This lab is closed. Your teacher can open it again.',
  unknown_section: 'That part of the notebook is not part of this lab.',
  too_large: 'That is too much to save in one place. Remove a photo or shorten the text.',
  no_group: 'Join your lab group first.',
  no_groups: 'This lab does not use groups.',
  unknown_group_code: 'That group code was not found. Check it with your group.',
  group_full: 'That group is full.',
  already_submitted: 'You already handed this notebook in. Your teacher can return it if you need to change it.',
  safety_required: 'Pass the safety check first.',
  not_submitted: 'This student has not handed the notebook in yet.',
  invalid_code: 'The lab code must be 2 to 32 characters: A to Z, 0 to 9, "_" or "-".',
  missing_title: 'Add a title for the lab.',
  invalid_lab: 'The lab is not valid. Check the section ids.',
  lab_too_large: 'This lab is too large to publish. Remove some questions or text.',
  invalid_token: 'Sign in again to keep working.',
  unauthorized: 'Sign in to open this lab.',
};

/** A sentence for a backend error code. */
export function friendlyError(code) {
  const c = String(code || '');
  if (MESSAGES[c]) return MESSAGES[c];
  const head = c.split(':')[0];
  if (MESSAGES[head]) return MESSAGES[head];
  return c ? 'Something went wrong. Try again in a moment.' : '';
}

/* ------------------------------------------------------------------ this device */

const localKey = (email, code) => `lab:${String(email || '').toLowerCase()}:${String(code || '').toUpperCase()}`;

/** { sections: { id: { value, version? } }, pending: { id: true } } as last kept on this device. */
export function loadLocal(email, code) {
  const o = load(localKey(email, code), null);
  return o && typeof o === 'object' && !Array.isArray(o) ? { sections: o.sections && typeof o.sections === 'object' ? o.sections : {}, pending: o.pending && typeof o.pending === 'object' ? o.pending : {} } : { sections: {}, pending: {} };
}
export function saveLocal(email, code, state) {
  return save(localKey(email, code), { sections: state.sections, pending: state.pending });
}
