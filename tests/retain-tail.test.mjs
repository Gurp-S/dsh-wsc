import test from 'node:test'
import assert from 'node:assert/strict'
import { admitCompaction } from '../lib/admission.js'
import { selectCompactableRange } from '../lib/range.js'

const surface = (n) => ({ nodes: Array.from({ length: n }, (_, i) => i) })

test('a 4k verbatim tail never splits a tool call/result pair', () => {
  // 5000 tokens of head, then three 3000-token nodes; the 4096-token tail
  // reaches node 2, but the pair boundary there is unsafe, so the kept tail
  // grows to include node 1 and only the head is compacted.
  const session = { surface: surface(4) }
  const nodes = [5000, 3000, 3000, 3000].map((tokens, seq) => ({ seq, tokens }))
  const range = selectCompactableRange(session, { nodes }, 4096, (_, seq) => seq !== 2)
  assert.deepEqual(range, { start: 0, end: 0, tokens: 5000 })
})

test('a 4k tail on a 128k budget still reclaims far above the floor', () => {
  const budget = 131072
  const retainTokens = Math.floor(budget * (4096 / 131072))
  const verdict = admitCompaction({ tokens: 60000, capacity: budget, action: 'model' }, {
    budget,
    retainTokens,
    minReclaimRatio: 0.15,
  })
  assert.equal(verdict.admit, true)
  assert.equal(verdict.reclaimTokens, 60000 - 4096)
  assert.equal(verdict.reason, 'reclaim-above-floor')
})

test('an extreme retain ratio leaves nothing reclaimable and skips compaction', () => {
  // retainRatio 0.5 of a 32k budget keeps 16384 tokens; a 26k surface then has
  // no compactable head at all and the range must be null (compaction skipped).
  const session = { surface: surface(3) }
  const nodes = [10000, 8000, 8000].map((tokens, seq) => ({ seq, tokens }))
  assert.equal(selectCompactableRange(session, { nodes }, 16384, () => true), null)
})

test('an extreme retain ratio can fall below the reclaim floor', () => {
  const verdict = admitCompaction({ tokens: 20000, capacity: 32768, action: 'model' }, {
    budget: 32768,
    retainTokens: 16384,
    minReclaimRatio: 0.15,
  })
  assert.equal(verdict.admit, false)
  assert.equal(verdict.reason, 'reclaim-below-floor')
})
