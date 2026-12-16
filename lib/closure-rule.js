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
