import {openSync,fstatSync,statSync,readFileSync,readSync,closeSync} from 'node:fs'
export const JSONL_READ_CHUNK = 65_536
export const sameFileRevision = (a,b) => a.dev === b.dev && a.ino === b.ino &&
  a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs

// undefined = compatibility loader needed; null = stable scan found no match.
// Caller preserves its own parse validity and address equality rules.
export function findLatestJsonlRow(file, parseRow, matches, longRowLimit = 4 * JSONL_READ_CHUNK) {
  let fd
  try {
    fd = openSync(file, 'r')
    const before = fstatSync(fd,{bigint:true})
    if (!before.isFile() || before.size > BigInt(Number.MAX_SAFE_INTEGER)) return undefined
    if(before.size<=BigInt(JSONL_READ_CHUNK)){
      // Same whole-file read and last-valid-row rule as the old loader, but
      // one already-open fd and no unrelated grants in the result map.
      let match=null
      for(const line of readFileSync(fd,'utf8').split('\n')){
        const row=parseRow(line);if(matches(row))match=row
      }
      return match
    }
    let position = Number(before.size)
    let tail = Buffer.alloc(0)
    let match = null
    while (position > 0 && match === null) {
      const size = Math.min(position, JSONL_READ_CHUNK)
      position -= size
      const chunk = Buffer.allocUnsafe(size)
      let received = 0
      while (received < size) {
        const n = readSync(fd,chunk,received,size-received,position+received)
        if (n <= 0) return undefined
        received += n
      }
      const joined = tail.length === 0 ? chunk : Buffer.concat([chunk,tail])
      let end = joined.length
      // LF framing is byte-exact; UTF-8 decoding only after the whole row
      // is assembled retains the full loader's replacement/CRLF semantics.
      while (end > 0) {
        const newline = joined.lastIndexOf(10,end-1)
        if (newline < 0) break
        if (end-newline-1 > longRowLimit) return undefined
        const row = parseRow(joined.subarray(newline+1,end).toString('utf8'))
        if (matches(row)) {match=row;break}
        end = newline
      }
      if (match !== null) break
      if (end > longRowLimit) return undefined
      tail = joined.subarray(0,end)
    }
    if (match === null && position === 0) {
      const row=parseRow(tail.toString('utf8'))
      if (matches(row)) match=row
    }
    // Never retain a grant across calls or accept a partial observation from
    // an append/truncate/replacement detected during this scan.
    if (!sameFileRevision(before,fstatSync(fd,{bigint:true})) ||
        !sameFileRevision(before,statSync(file,{bigint:true}))) return undefined
    return match
  } catch { return undefined }
  finally { if(fd!==undefined) {try{closeSync(fd)}catch{return undefined}} }
}

