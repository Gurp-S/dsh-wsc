import {isDeepStrictEqual} from 'node:util'
import {createHash} from 'node:crypto'
import {canonicalJson} from './evidence.js'
import {eventAt} from './session.js'
import {checkBinding} from './publication.js'
const addr=n=>Number.isSafeInteger(n)&&n>=0
const preamble='This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.\n\n<compacted-summary>'
const close='</compacted-summary>'
const rc2Preamble='This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Do not acknowledge this checkpoint: respond to the messages that follow it, or, when none follow, continue the task from the next steps in <compacted-summary>.\n\n<compacted-summary>'
export function exactNativeCheckpointFrame(content,summary,allowRc2=false){
 return Array.isArray(summary)&&(allowRc2?[preamble,rc2Preamble]:[preamble]).some(text=>isDeepStrictEqual(content,[{type:'text',text},...summary,{type:'text',text:close}]))
}
// A native replacement is inserted at an earlier surface position, but its
// append-log identity is later. Never use that materialization time as the
// historical cut. Only explicitly confirmed, exactly bound replacement
// checkpoints may cross the numeric cut; real events still cannot.
export function proveLateCheckpointRows(session,rows,end,watermark,loadOperation,allowRc2=false){
 if(!addr(end)||!addr(watermark)||end>watermark||!Array.isArray(rows))return false
 const late=rows.filter(r=>r.seq>end)
 if(!late.length)return true
 if(late.length!==1||late[0]!==rows[0])return false
 const seen=new Set(),todo=[late[0].seq]
 try{
  while(todo.length){
   const seq=todo.pop()
   if(seq<=end)continue
   if(seen.has(seq)||seq>watermark)return false
   seen.add(seq)
   const cp=eventAt(session,seq),sum=eventAt(session,seq-1),start=eventAt(session,seq-2),finish=eventAt(session,seq+1)
   if(cp?.seq!==seq||cp.type!=='user/message'||sum?.seq!==seq-1||sum.type!=='compaction/summary'||start?.seq!==seq-2||start.type!=='compaction/start'||finish?.seq!==seq+1||finish.type!=='compaction/end'||finish.seq>watermark)return false
   const m=session.deriveEventMessage(cp),d=sum.data,id=d?.compactionId
   if(typeof id!=='string'||!id||m?.role!=='user'||m.source?.kind!=='compact-checkpoint'||m.source.compactionId!==id||start.data?.compactionId!==id||finish.data?.compactionId!==id||start.data?.turn!==finish.data?.turn)return false
   if(seq===late[0].seq&&!isDeepStrictEqual(m,late[0].message))return false
   const refs=d.shadowedSeqs,range=d.shadowedRange
   if(!Array.isArray(refs)||!refs.length||new Set(refs).size!==refs.length||refs.some(n=>!addr(n)||n>=start.seq)||range?.start!==refs[0]||range?.end!==refs.at(-1))return false
   if(!isDeepStrictEqual(cp.surfaceOp,{op:'replace',startSeq:range.start,endSeq:range.end})||!isDeepStrictEqual(cp.sourceEventSeqs,[start.seq,sum.seq,...refs]))return false
   if(!Array.isArray(d.summary)||!exactNativeCheckpointFrame(m.content,d.summary,allowRc2))return false
   const digest=createHash('sha256').update(canonicalJson(d.summary)).digest('hex'),op=loadOperation(digest,start.seq,id)
   if(op?.state!=='confirmed'||op.id!==digest||op.package?.packageDigest!==digest||op.package.sessionId!==session.id||op.package.provider!==d.provider||op.package.model!==d.model||op.package.throughSeq!==start.seq||op.receipt?.receiver!=='session-log')return false
   checkBinding(op,op.receipt)
   for(let i=0;i<refs.length;i++){
    const n=refs[i],e=eventAt(session,n)
    if(e?.seq!==n)return false
    if(n>end){if(i!==0)return false;todo.push(n)}
   }
  }
  return true
 }catch{return false}
}
