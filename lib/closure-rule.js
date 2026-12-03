// Write-then-verify discipline for retrieval loops.
//
// Placement is the whole effect. Measured on the E4 T3 pair with identical
// summaries (2026-12-02/03, 3 reps each):
// - appended after the task statement: 11/12 pass vs 4/12 baseline (two batches);
// - appended at the checkpoint tail, i.e. before the task statement: 3/6 vs 3/6,
//   no effect.
// Production cannot edit the user message, but it owns the retrieval tool's
// return value, which the model reads immediately before choosing its next
// action. The nudge is appended there once the model has searched enough.
export const NUDGE_AFTER = 4

export const nudgeText = (count) =>
  `提示：本次任务已完成 ${count} 次检索。若上面的结果已包含回答所需依据，` +
  '立即写出任务要求的答案或文件并读回确认，不要再检索已确认的事实。'

// A checkpoint-tail variant of the same discipline, for the mid-turn case where
// the checkpoint is the last message before generation. That path is not
// covered by E4 (which always states the task after the checkpoint), so the
// setting ships off; the nudge above is the measured mechanism.
export const CLOSURE_RULE = [
  '执行纪律：只要已有检索结果给出明确依据，就立刻写出当前任务要求的答案或文件并读回确认；',
  '不要在已经确认的事实上反复检索；也不要把上一轮任务的下一步当成当前任务。',
].join('')
