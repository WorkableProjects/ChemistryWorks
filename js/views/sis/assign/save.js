// Shared by the Assignments page: save score changes in sisSaveScores-sized chunks and read the class record fresh.
import { chunk, mergeReplies } from '../bulk/model.js';

export const fetchClassFresh = (ctx, classId) => (ctx.api.fresh ? ctx.api.fresh('sisGetClass', { classId }) : ctx.api('sisGetClass', { classId }));

/** -> { replies, merged } where merged = { ok, saved, conflicts, error, done }. Drops the short-lived read memo afterwards. */
export async function saveScores(ctx, changes) {
  const replies = [];
  for (const part of chunk(changes)) {
    const r = await ctx.api('sisSaveScores', { changes: part });
    replies.push(r || { result: 'error', error: 'unknown_error' });
    if (!r || r.result !== 'success') break;
  }
  ctx.api.forget?.();
  return { replies, merged: mergeReplies(replies) };
}
