// Backend calls for guardian updates (apps-script/Guardians.gs). Every wrapper resolves { ok, data | error, unavailable? } and never throws.
// An older backend answers unknown_action, which friendlyError() turns into a sentence a teacher can act on.

import { adminCall, publicCall } from './api.js';

const admin = (action) => (payload, opts) => adminCall(action, payload, opts);

export const guardianList = admin('guardianList');             // { classId } -> { guardians, settings, log }
export const guardianSave = admin('guardianSave');             // { classId, guardian }
export const guardianRemove = admin('guardianRemove');         // { classId, studentEmail, guardianEmail }
export const guardianImport = admin('guardianImport');         // { classId, csv } -> { added, updated, skipped, errors }
export const guardianImportClassroom = admin('guardianImportClassroom');
export const guardianSaveSettings = admin('guardianSaveSettings'); // { classId, settings }
export const guardianPreview = admin('guardianPreview');       // { classId, studentEmail, language? } -> { summary, subject, text, html }
export const guardianSendTest = admin('guardianSendTest');     // { classId, studentEmail }

/** Public (no sign-in): the token is the credential. */
export const guardianSummary = (t, opts) => publicCall('guardianSummary', { t }, opts);
export const guardianUnsubscribe = (t, opts) => publicCall('guardianUnsubscribe', { t }, opts);

const MESSAGES = {
  unknown_action: 'The backend does not have guardian updates yet. Paste the latest apps-script files and deploy a new version.',
  unknown_class: 'That class was not found.',
  student_not_on_roster: 'That student is not on this class roster.',
  bad_student_email: 'The student email is not valid.',
  bad_guardian_email: 'The guardian email is not valid.',
  missing_columns: 'Add the student email and guardian email, separated by a comma.',
  empty_csv: 'Paste or choose a file with at least one row.',
  too_many_rows: 'That is too many rows at once. Import up to 1,000 at a time.',
  preview_required: 'Preview an email first. Updates can only be turned on after you have looked at one.',
  invalid_weekday: 'Choose a day of the week.',
  invalid_url: 'The site address must start with https://.',
  no_email: 'Sign in with your Google account to send a test to yourself.',
  quota_low: 'The daily email limit is nearly used up. Try again tomorrow.',
  send_failed: 'The test email could not be sent.',
  not_found: 'That guardian was not found.',
  classroom_not_linked: 'Link this class to Google Classroom first.',
  classroom_not_teacher: 'Google Classroom did not allow this. Guardian access needs an extra permission in the backend. Import a CSV instead.',
  classroom_error: 'Google Classroom is not available for the backend. Import a CSV instead.',
  invalid_token: 'This link is not valid. Ask the school for a new update email.',
  expired_token: 'This link has expired. A new one comes with the next update email.',
};

/** A sentence for a backend error code (or the code's own text when it is not one we know). */
export function friendlyError(code) {
  const c = String(code || '');
  if (MESSAGES[c]) return MESSAGES[c];
  const head = c.split(':')[0];
  if (MESSAGES[head]) return MESSAGES[head];
  return c ? 'Something went wrong. Try again in a moment.' : '';
}
