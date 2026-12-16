/**
 * 按 docs/noise-ab-process.md §2 的口径，把一个检查点分成「有效 / 噪音」字符。
 *
 * 判据（写死在这里，避免每次人工分类漂移）：
 *   有效 = 续作要用的事实、状态、路径、读取/检查地址、恢复指针、必要披露；
 *   噪音 = 重复、过期快照、索引密文、失效/截断清单、结构开销。
 *
 * 具体归属：
 *   - 宿主 wrapper（<compacted-summary> 之外）                 -> 噪音（插件不可控）
 *   - req 里的完整错误日志原文（被 preview 前的 [error] 长文本） -> 噪音（可回查）
 *   - Working set 中被编辑文件保留的当前正文（含编号正文行）     -> 有效（工作态，非过期）
 *   - Working set 中标了 "body omitted (stale/read-only)" 的条目 -> 有效（只剩路径+delta）
 *   - Ledger 末尾的 "N older entries archived ..." 计数行        -> 噪音（披露计数）
 *   - Evidence index 的 "| terms:" 密文                          -> 噪音（机械标签）
 *   - Unresolved error 带 file:line 或 command                   -> 有效（真实可定位失败）
 *   - Unresolved error 两者皆无                                  -> 噪音（失效披露）
 *
 * 用法：
 *   node classify.mjs <checkpoint.md> [more.md ...]
 * 输出：每个文件的 JSON 一行（ sections 为逐段字符，noise 为各类噪音字符）。
 */
import { readFileSync } from 'node:fs'

const MARKS = [
  'Latest request', 'Latest (u10)', 'Latest (', 'User requirements',
  '## Current state', '## Next step', '## Open / Unknown', '## Unresolved error',
  '## Working set', 'Ledger (current):', 'Current ledger:', '## Recent changes',
  'Checks:', 'Evidence index',
]

const sum = (obj) => Object.values(obj).reduce((a, b) => a + b, 0)

function bodyOf(raw) {
  const i = raw.indexOf('<compacted-summary>')
  const j = raw.lastIndexOf('</compacted-summary>')
  return i < 0 ? raw : raw.slice(i + '<compacted-summary>'.length, j)
}

function splitSections(text) {
  const found = MARKS.map((m) => ({ m, i: text.indexOf(m) })).filter((x) => x.i >= 0)
    .sort((a, b) => a.i - b.i)
  const out = {}
  for (let k = 0; k < found.length; k++) {
    out[found[k].m] = text.slice(found[k].i, k + 1 < found.length ? found[k + 1].i : text.length)
  }
  return out
}

const pick = (sec, keys) => keys.filter((k) => sec[k] !== undefined).map((k) => sec[k]).join('')

export function classify(path) {
  const raw = readFileSync(path, 'utf8')
  const body = bodyOf(raw)
  const sec = splitSections(body)
  const eff = {}
  const noise = {}

  // 结构开销：宿主包装，插件不可控
  noise.wrapper = raw.length - body.length

  // Latest：最新请求的 salience，逐字保留
  eff.latest = pick(sec, ['Latest request', 'Latest (u10)', 'Latest (']).length

  // User requirements：完整错误日志原文算噪音，其余（含 preview+指针披露）算有效
  const ur = sec['User requirements'] || ''
  const errLog = ur.match(/\n\d+\. ("?\[error\][\s\S]*?)"\n\d+\./)
    || ur.match(/\n\d+\. (\[error\][\s\S]*?)\n\d+\./)
  noise.reqErrorLog = errLog ? errLog[0].replace(/\n\d+\.$/, '').length : 0
  eff.requirements = ur.length - noise.reqErrorLog

  // State / Next / Open / Recent changes：续作事实
  eff.state = pick(sec, ['## Current state', '## Next step', '## Open / Unknown', '## Recent changes']).length

  // Unresolved error：带地址的算有效，无地址的算噪音
  const unresolved = sec['## Unresolved error'] || ''
  if (unresolved !== '') {
    const hasAddress = /[\\/][^\s]+\.\w+:\d+|command:/.test(unresolved)
    if (hasAddress) eff.unresolved = unresolved.length
    else noise.unresolved = unresolved.length
  }

  // Working set：按文件条目切分，逐条判正文归属。
  //   条目含 "edited #N"  -> 该文件被编辑过，保留的正文是工作态，算有效；
  //   条目含 "lines omitted" 且无 edited -> 只读文件的过期截断快照，正文算噪音；
  //   条目标 "body omitted" -> 无正文，路径/delta 都算有效。
  // 这样 OLD（bodies=all）的只读长文件正文被正确计为噪音，
  // 而 A5（bodies=current）里文件头的简短正文与 constraint 的 CHANGELOG 正文算有效。
  const ws = sec['## Working set'] || ''
  const entries = ws.split(/\n(?=(?:[A-Za-z]:[\\/]|[./][\w.]|[\w.-]+\.(?:js|md|json|mjs|yml|yaml|ts|py))\S*\s+—\s+read\b)/)
  let wsNoise = 0
  for (const entry of entries) {
    const numbered = entry.split('\n').filter((line) => /^\s*\d+:\s/.test(line))
    if (numbered.length > 0 && !/edited #/.test(entry)) {
      // 只读文件的正文快照：整块编号正文 + omitted 提示都是过期快照
      wsNoise += numbered.reduce((a, line) => a + line.length + 1, 0)
      const omitted = entry.match(/\s*…\s*\d+ lines omitted\s*…\s*/)
      if (omitted) wsNoise += omitted[0].length
    }
  }
  noise.workingSetBody = wsNoise
  eff.workingSet = ws.length - wsNoise

  // Ledger：事实有效，末尾归档计数行是噪音
  const ledger = sec['Ledger (current):'] || sec['Current ledger:'] || ''
  const archived = ledger.match(/\n\d+ older ledger entries archived[^\n]*/)
  noise.archivalNote = archived ? archived[0].length : 0
  eff.ledger = ledger.length - noise.archivalNote

  // Checks：机械回查记录，有效
  eff.checks = pick(sec, ['Checks:']).length

  // Evidence index：指针有效，terms 密文噪音
  const ei = sec['Evidence index'] || ''
  noise.evidenceTerms = [...ei.matchAll(/\s*\| terms:[^\]]*/g)].map((m) => m[0]).join('').length
  eff.evidenceIndex = ei.length - noise.evidenceTerms

  const E = sum(eff)
  const N = sum(noise)
  return {
    file: path,
    total: raw.length,
    effective: E,
    noise: N,
    noisePct: +((N / (E + N)) * 100).toFixed(1),
    noisePerEffective: +(N / E).toFixed(2),
    sections: eff,
    noiseKinds: noise,
  }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  for (const path of process.argv.slice(2)) {
    try {
      console.log(JSON.stringify(classify(path)))
    } catch (error) {
      console.error(`${path}: ${error.message}`)
      process.exitCode = 1
    }
  }
}
