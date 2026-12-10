// Differentiated assignments: one variant (extra time, fewer choices, read-aloud) for a group of students on one test.
// Pure. The variant is applied through the existing per-student accommodations (saveAccommodation, `merge: true`).

/** Extra time choices as a percentage on top of the normal time limit. */
export const EXTRA_TIME_CHOICES = [0, 25, 50, 100, 200];

/** True when the variant changes nothing. */
export const isEmptyVariant = (v) => !v || (!(Number(v.extraTimePercent) > 0) && !v.fewerChoices && !v.readAloud);

/** Multiplier used by accommodations (1 to 4) for an extra-time percentage. */
export const timeFactor = (pct) => Math.min(4, Math.max(1, 1 + (Number(pct) || 0) / 100));

/**
 * The saveAccommodation body for one student. `existing` is that student's accommodation row for this test (or null);
 * a stronger existing setting is never weakened and the notes, extra attempts and deadline extension stay.
 */
export function accommodationBody(email, testCode, variant, existing = null) {
  const cur = existing || {};
  return {
    email: String(email || '').trim().toLowerCase(), testCode: String(testCode || '').trim().toUpperCase(), merge: true,
    extraTime: Math.max(Number(cur.extraTime) || 1, timeFactor(variant && variant.extraTimePercent)),
    reducedChoices: !!(cur.reducedChoices || (variant && variant.fewerChoices)),
    readAloud: !!(cur.readAloud || (variant && variant.readAloud)),
  };
}

/** Short text for a variant, e.g. "+50% time, fewer choices, read-aloud". */
export function describeVariant(v) {
  const parts = [];
  if (Number(v && v.extraTimePercent) > 0) parts.push(`+${Number(v.extraTimePercent)}% time`);
  if (v && v.fewerChoices) parts.push('fewer choices');
  if (v && v.readAloud) parts.push('read-aloud');
  return parts.join(', ') || 'no changes';
}
