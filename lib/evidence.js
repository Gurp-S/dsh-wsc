/**
 * Exact evidence access, ported from XENYON `wsc/evidence.py`.
 *
 * Evidence is a shadowed observation, not a live view: a read is authorized
 * against a recorded grant, re-hashed against the digest recorded when the
 * observation was shadowed, and returned as exact bytes with explicit chunk
 * bounds. Nothing here writes session events.
 */
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  closeSync,
  fsyncSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  writeSync,
} from 'node:fs'
import { join } from 'node:path'

import { sha256Hex } from './excerpts.js'
import { eventAt } from './session.js'
import {findLatestJsonlRow,JSONL_READ_CHUNK,sameFileRevision} from './jsonl-latest.js'

const REPARSE_POINT = 0x400
const COMPARE_CHUNK_BYTES = 65_536

/** @param {string} code @returns {never} */
const fail = (code) => {
  throw new Error(code)
}

/**
 * Canonical JSON, matching `contracts.encode` in the reference implementation:
 * sorted keys, no insignificant whitespace, non-ASCII preserved.
 *
 * @param {unknown} value JSON value.
 * @returns {string} canonical text.
 */
export function canonicalJson(value) {
  if (value === null) return 'null'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('invalid_json_value')
    return Number.isInteger(value) ? String(value) : JSON.stringify(value)
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  if (typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  fail('invalid_json_value')
}

/** @param {unknown} value JSON value @returns {string} lowercase hex sha256 of its canonical bytes. */
export const digest = (value) => sha256Hex(canonicalJson(value))

/** @param {Buffer|Uint8Array} bytes @returns {string} lowercase hex sha256. */
export const sha256Bytes = (bytes) => createHash('sha256').update(bytes).digest('hex')

/**
 * Refuse a read that the access policy does not grant.
 *
 * @param {object} store evidence store.
 * @param {(sessionId: string, sourceId: string, action: string) => boolean} access policy.
 * @param {string|number} sourceId addressed source.
 * @param {string} [action]
 */
export function authorize(store, access, sourceId, action = 'read') {
  if (access(store.sessionId, sourceId, action) !== true) fail('Permission denied: source')
}

/**
 * Read exact bytes of one source.
 *
 * Offsets and limits are bytes, and the digest of the whole object is compared
 * with the digest recorded when the observation was shadowed, so a read can
 * never return bytes that differ from the evidence it claims.
 *
 * @param {{ sessionId: string, sourceRow: (id: string|number) => object|undefined }} store
 * @param {(sessionId: string, sourceId: string, action: string) => boolean} access
 * @param {string|number} sourceId
 * @param {{ offset?: number, limit?: number|null }} [options]
 * @returns {{ source_id: string|number, content: string, offset: number, length: number, total_bytes: number, complete: boolean, read_sha256: string, object_sha256: string, representation: string, observed_at: string|undefined }}
 */
export function read(store, access, sourceId, options = {}) {
  const offset = options.offset ?? 0
  const limit = options.limit ?? null
  authorize(store, access, sourceId)
  if (!Number.isSafeInteger(offset) || offset < 0) fail('invalid_offset')
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) fail('invalid_limit')

  const record = store.sourceRow(sourceId)
  if (record === undefined || record === null) fail('source_unavailable')
  // Serialize once: the exact canonical bytes checked are the bytes returned.
  const payload = Buffer.from(canonicalJson(record.payload), 'utf8')
  const object_sha256 = sha256Bytes(payload)
  if (object_sha256 !== record.digest) fail('source_integrity_mismatch')
  if (record.kind === 'opaque') fail('opaque_source_public_read_unavailable')

  // Same UTF-8 boundary rules proven by R85 exact pages, applied to the
  // existing byte-range transport. Never move the client's start offset.
  if (offset > payload.length) fail('invalid_page_offset')
  const continuation = position => position < payload.length && (payload[position] & 0xc0) === 0x80
  if (continuation(offset)) fail('page_offset_not_utf8_boundary')
  let end = limit === null ? payload.length : offset + Math.min(limit, payload.length - offset)
  while (end > offset && continuation(end)) end--
  if (end === offset && offset < payload.length) fail('page_limit_too_small_for_utf8')
  const chunk = payload.subarray(offset, end)
  authorize(store, access, sourceId)
  const complete = offset === 0 && chunk.length === payload.length
  return {
    source_id: sourceId,
    content: chunk.toString('utf8'),
    offset,
    length: chunk.length,
    total_bytes: payload.length,
    complete,
    read_sha256: complete ? object_sha256 : sha256Bytes(chunk),
    object_sha256,
    representation: 'canonical_native_json_value',
    observed_at: record.observedAt,
  }
}

/**
 * Whether a path is a symlink or a Windows reparse point. An absent path is not
 * a link.
 *
 * @param {string} path
 * @returns {boolean}
 */
export function linkLike(path) {
  try {
    const info = lstatSync(path)
    if (info.isSymbolicLink()) return true
    if (process.platform !== 'win32') return false
    if ((info.mode & REPARSE_POINT) !== 0) return true
    return realpathSync(path) !== path
  } catch {
    return false
  }
}

/**
 * Compare a file with bytes in bounded chunks; the object is never read whole.
 *
 * @param {string} path
 * @param {Buffer} payload
 * @returns {boolean}
 */
export function sameBytes(path, payload) {
  const info = lstatSync(path)
  if (info.size !== payload.length) return false
  const fd = openSync(path, 'r')
  try {
    const buffer = Buffer.alloc(COMPARE_CHUNK_BYTES)
    let offset = 0
    for (;;) {
      const readBytes = readSync(fd, buffer, 0, COMPARE_CHUNK_BYTES, offset)
      if (readBytes === 0) return offset === payload.length
      if (!buffer.subarray(0, readBytes).equals(payload.subarray(offset, offset + readBytes))) return false
      offset += readBytes
    }
  } finally {
    closeSync(fd)
  }
}

/**
 * Write an evidence object once. An existing object is never replaced and a
 * link leaf is never followed.
 *
 * @param {string} path
 * @param {Buffer} payload
 * @param {{ sync?: boolean }} [options]
 */
export function writeOnce(path, payload, options = {}) {
  const sync = options.sync ?? true
  let fd
  try {
    fd = openSync(path, 'wx')
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error
    if (linkLike(path)) fail('evidence_path_symlink')
    if (!sameBytes(path, payload)) fail('evidence_object_conflict')
    return
  }
  try {
    writeSync(fd, payload)
    if (sync) fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/**
 * Export sources into a content-addressed directory.
 * @param {(sessionId: string, sourceId: string, action: string) => boolean} access
 * @param {readonly (string|number)[]} sourceIds
 * @param {string} directory
 * @param {{ writeObject?: (path: string, payload: Buffer) => void }} [options]
 * @returns {Record<string, object>} locators keyed by source id.
 */
export function exportSources(store, access, sourceIds, directory, options = {}) {
  const writeObject = options.writeObject ?? writeOnce
  mkdirSync(directory, { recursive: true })
  const target = realpathSync(directory)
  const locators = {}
  for (const sourceId of sourceIds) {
    authorize(store, access, sourceId, 'export')
    const record = store.sourceRow(sourceId)
    if (record === undefined || record === null) fail('source_unavailable')
    if (digest(record.payload) !== record.digest) fail('source_integrity_mismatch')
    const raw = Buffer.from(canonicalJson(record.payload), 'utf8')
    const hash = sha256Bytes(raw)
    const filePath = join(target, `${hash}.json`)
    writeObject(filePath, raw)
    const locator = {
      source_id: sourceId,
      file_path: filePath,
      sha256: hash,
      representation: 'canonical_native_json_value',
      observed_at: record.observedAt,
    }
    if (record.text !== null && record.text !== undefined) {
      const text = Buffer.from(String(record.text), 'utf8')
      const textHash = sha256Bytes(text)
      const readablePath = join(target, `${textHash}.txt`)
      writeObject(readablePath, text)
      locator.readable_path = readablePath
      locator.readable_sha256 = textHash
    }
    locators[sourceId] = locator
  }
  return locators
}

const EVIDENCE_INDEX_DIR = 'evidence'

const safeSessionId = (sessionId) => String(sessionId ?? 'session').replace(/[^A-Za-z0-9._-]/g, '_')

/**
 * Evidence store and access policy over a DSH session and its recorded index.
 *
 * Only seqs the ledger recorded are evidence, and only for the session that
 * recorded them, so an unrecorded seq is refused before its bytes are touched.
 *
 * @param {{ id: string, eventAt: (seq: number) => object|undefined, deriveEventMessage: (event: object) => object|null|undefined }} session
 * @param {Map<number, { seq: number, digest: string }>} index rows loaded by `loadEvidence`.
 * @param {(message: object) => string | undefined} [textOf] optional readable text projection for export; canonical reads do not need it.
 * @returns {{ store: object, access: (sessionId: string, sourceId: string|number, action: string) => boolean }}
 */
export function sessionStore(session, index, textOf) {
  const store = {
    sessionId: session.id,
    sourceRow: (sourceId) => {
      const recorded = index.get(Number(sourceId))
      if (recorded === undefined) return undefined
      const event = eventAt(session, recorded.seq)
      if (event === undefined) return undefined
      const message = session.deriveEventMessage(event)
      if (message === null || message === undefined) return undefined
      return {
        seq: recorded.seq,
        kind: 'message',
        payload: message,
        text: textOf?.(message),
        digest: recorded.digest,
      }
    },
  }
  const access = (sessionId, sourceId) => sessionId === session.id && index.has(Number(sourceId))
  return { store, access }
}

/**
 * Append the shadowed-observation index for a session.
 *
 * A row records the digest of the observation at the moment it was shadowed, so
 * a later read can prove the bytes it returns are the bytes that were hidden.
 * Re-recording a seq is allowed; the newest row wins on load.
 *
 * @param {string} home DSH home directory.
 * @param {string} sessionId session id.
 * @param {readonly { seq: number, digest: string, bytes?: number, observedAt?: string }[]} entries rows.
 * @returns {number} rows written.
 */
export function recordEvidence(home, sessionId, entries) {
  if (typeof home !== 'string' || home === '') fail('evidence_home_unavailable')
  const rows = entries
    .filter((entry) => Number.isInteger(entry?.seq) && typeof entry.digest === 'string')
    .map((entry) =>
      JSON.stringify({
        seq: entry.seq,
        digest: entry.digest,
        bytes: entry.bytes ?? 0,
        ...(entry.observedAt === undefined ? {} : { observedAt: entry.observedAt }),
      }),
    )
  if (rows.length === 0) return 0
  const dir = join(home, 'wsc', EVIDENCE_INDEX_DIR)
  mkdirSync(dir, { recursive: true })
  appendFileSync(join(dir, `${safeSessionId(sessionId)}.jsonl`), `${rows.join('\n')}\n`, 'utf8')
  return rows.length
}

/**
 * Load the shadowed-observation index for a session.
 *
 * @param {string} home DSH home directory.
 * @param {string} sessionId session id.
 * @returns {Map<number, { seq: number, digest: string, bytes: number, observedAt?: string }>} rows by seq.
 */
function evidenceRow(line) {
  if (line.trim().length === 0) return undefined
  try {
    const row = JSON.parse(line)
    return Number.isInteger(row?.seq) && typeof row.digest === 'string' ? row : undefined
  } catch { return undefined }
}

export function loadEvidence(home, sessionId) {
  const index = new Map()
  if (typeof home !== 'string' || home === '') return index
  let raw
  try {
    raw = readFileSync(join(home, 'wsc', EVIDENCE_INDEX_DIR, `${safeSessionId(sessionId)}.jsonl`), 'utf8')
  } catch {
    return index
  }
  for (const line of raw.split('\n')) {
    const row = evidenceRow(line)
    if (row !== undefined) index.set(row.seq, row)
    // A corrupt row is not evidence; skip it rather than fail the whole index.
  }
  return index
}

/** The exact grant needed by read_history(seq), without loading other rows. */
export function loadEvidenceAt(home, sessionId, seq) {
  const index = new Map()
  if (typeof home !== 'string' || home === '') return index
  const address=Number(seq)
  if(!Number.isInteger(address))return index
  const file=join(home,'wsc',EVIDENCE_INDEX_DIR,`${safeSessionId(sessionId)}.jsonl`)
  const match=findLatestJsonlRow(file,evidenceRow,row=>row?.seq===address)
  const row=match===undefined?loadEvidence(home,sessionId).get(address):match
  if(row!==undefined&&row!==null)index.set(address,row)
  return index
}

const HISTORY_INDEX_CAP_BYTES = 100 * 1024 * 1024
// Bump when projectMessageText changes shape: rows written by an older
// projection are ignored on load, so queries fall back to live scanning
// instead of trusting stale text.
export const HISTORY_PROJECTION_VERSION = 1
const historyIndexFile = (home, sessionId) =>
  join(home, 'wsc', EVIDENCE_INDEX_DIR, `${safeSessionId(sessionId)}.history.jsonl`)

// One forward scan supplies only the history-index metadata each consumer
// needs. Complete lines are decoded together, so splitting an UTF-8 code point
// between chunks never changes the old whole-file JSON.parse semantics.
const HISTORY_LONG_ROW_LIMIT=8*1024*1024
function parsedHistoryRow(line){
  if(!line.trim())return undefined
  try{return JSON.parse(line)}catch{return undefined}
}
function scanHistoryRows(file,visit){
  let fd
  try{
    fd=openSync(file,'r')
    const before=fstatSync(fd,{bigint:true})
    if(!before.isFile()||before.size>BigInt(Number.MAX_SAFE_INTEGER))return false
    if(before.size<=BigInt(JSONL_READ_CHUNK)){
      for(const line of readFileSync(fd,'utf8').split('\n')){
        const row=parsedHistoryRow(line);if(row!==undefined)visit(row)
      }
      return true
    }
    let position=0,pieces=[],lineBytes=0
    const size=Number(before.size)
    const addPiece=(piece)=>{if(piece.length){lineBytes+=piece.length;if(lineBytes>HISTORY_LONG_ROW_LIMIT)return false;pieces.push(piece)}return true}
    const emit=()=>{
      const line=pieces.length===1?pieces[0].toString('utf8'):Buffer.concat(pieces,lineBytes).toString('utf8')
      const row=parsedHistoryRow(line);if(row!==undefined)visit(row)
      pieces=[];lineBytes=0
    }
    while(position<size){
      const length=Math.min(JSONL_READ_CHUNK,size-position),chunk=Buffer.allocUnsafe(length)
      let received=0
      while(received<length){const n=readSync(fd,chunk,received,length-received,position+received);if(n<=0)return false;received+=n}
      position+=length
      let start=0
      while(start<chunk.length){
        const newline=chunk.indexOf(10,start)
        if(newline<0){if(!addPiece(chunk.subarray(start)))return false;break}
        if(!addPiece(chunk.subarray(start,newline)))return false
        emit();start=newline+1
      }
    }
    if(lineBytes>0)emit()
    return sameFileRevision(before,fstatSync(fd,{bigint:true}))&&sameFileRevision(before,statSync(file,{bigint:true}))
  }catch{return false}
  finally{if(fd!==undefined){try{closeSync(fd)}catch{return false}}}
}

/**
 * Delete oldest history-index files until the index dir fits the cap.
 * Evidence indexes (`<session>.jsonl`) share this directory and are the
 * only record authorizing read_evidence, so they are never pruned here;
 * only the rebuildable `*.history.jsonl` projection cache is.
 */
export function pruneIndexDir(dir, capBytes = HISTORY_INDEX_CAP_BYTES) {
  let names
  try { names = readdirSync(dir) } catch { return 0 }
  const files = []
  for (const name of names) {
    try {
      const stat = statSync(join(dir, name))
      if (stat.isFile()) files.push({ name, stat })
    } catch { /* vanished mid-scan */ }
  }
  let total = files.reduce((sum, f) => sum + f.stat.size, 0)
  let removed = 0
  const candidates = files
    .filter((f) => f.name.endsWith('.history.jsonl'))
    .sort((a, b) => a.stat.mtimeMs - b.stat.mtimeMs)
  for (const f of candidates) {
    if (total <= capBytes) break
    try { unlinkSync(join(dir, f.name)); total -= f.stat.size; removed += 1 } catch { /* keep going */ }
  }
  return removed
}

/**
 * Append projected text of newly shadowed events to the on-disk history
 * index, so read_history queries skip deriving those messages again.
 * Rows at or below the last recorded seq are skipped (second compaction
 * appends only its new segment).
 */
export function recordHistoryIndex(home, sessionId, entries) {
  if (typeof home !== 'string' || home === '') return 0
  const file = historyIndexFile(home, sessionId)
  // Only current-projection rows count as recorded: a seq indexed by an
  // older projection may be re-recorded, and the newest row wins on load.
  let lastSeq = -1
  const observe = row => {
    if (row?.pv===HISTORY_PROJECTION_VERSION&&Number.isInteger(row.seq)) lastSeq=Math.max(lastSeq,row.seq)
  }
  if(!scanHistoryRows(file,observe)){
    // Discard partial results. Preserve the old whole-file behavior on
    // changing, abnormal, unsupported or unreadable files.
    lastSeq=-1
    try { for(const line of readFileSync(file,'utf8').split('\n'))observe(parsedHistoryRow(line)) }
    catch { /* no index yet */ }
  }
  const rows = entries
    .filter((e) => Number.isInteger(e?.seq) && e.seq > lastSeq && typeof e.text === 'string')
    .sort((a, b) => a.seq - b.seq)
    .map((e) => JSON.stringify({ seq: e.seq, pv: HISTORY_PROJECTION_VERSION, text: e.text.toLowerCase() }))
  if (rows.length === 0) return 0
  mkdirSync(join(home, 'wsc', EVIDENCE_INDEX_DIR), { recursive: true })
  appendFileSync(file, `${rows.join('\n')}\n`, 'utf8')
  pruneIndexDir(join(home, 'wsc', EVIDENCE_INDEX_DIR))
  return rows.length
}

/** Load the history index as seq -> lowercased projected text. */
export function loadHistoryIndex(home, sessionId) {
  const index = new Map()
  if (typeof home !== 'string' || home === '') return index
  let raw
  try { raw = readFileSync(historyIndexFile(home, sessionId), 'utf8') } catch { return index }
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (row?.pv === HISTORY_PROJECTION_VERSION && Number.isInteger(row.seq) && typeof row.text === 'string') index.set(row.seq, row.text)
    } catch { /* corrupt row: caller falls back to scanning that event */ }
  }
  return index
}

/** For a single literal query the caller only needs each latest row's match,
 * not its entire lowercased projected text. No persistent query cache. */
export function loadHistoryMatchIndex(home,sessionId,lower){
  if(typeof home!=='string'||home==='')return new Map()
  const result=new Map()
  const observed=row=>{
    if(row?.pv===HISTORY_PROJECTION_VERSION&&Number.isInteger(row.seq)&&typeof row.text==='string')
      result.set(row.seq,row.text.includes(lower))
  }
  if(scanHistoryRows(historyIndexFile(home,sessionId),observed))return result
  const fallback=new Map()
  for(const [seq,text] of loadHistoryIndex(home,sessionId))fallback.set(seq,text.includes(lower))
  return fallback
}
