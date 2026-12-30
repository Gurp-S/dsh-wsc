// Offline, deliberately narrow migration. Never rebind an old ordinal from
// text alone or replace live session files. Caller must stop the owner before
// taking the verified journal and event snapshot and later activating it.
import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {readFileSync,openSync,writeFileSync,fsyncSync,closeSync,fstatSync,linkSync,unlinkSync,existsSync} from 'node:fs'
import {dirname,resolve} from 'node:path'
import {goalObjective} from './state.js'
import {messageText,toolResultOf} from './projection.js'
import {readCheckpointState} from './checkpoint-state.js'
import {validateControlHistory} from './control-identity.js'
import {LedgerJournal} from './nosig.js'

const fail=m=>{throw new Error('wsc migration: '+m)}
const digest=b=>createHash('sha256').update(b).digest('hex')
const safe=n=>Number.isSafeInteger(n)&&n>=0
const h='User requirements (verbatim; session log; authoritative over workspace):'
const numbered=rows=>h+'\n'+rows.map((r,i)=>`${i+1}. "${r.text}"`).join('\n')
function uniqueBlock(text,block){
 const p=text.indexOf(block)
 return p>=0&&text.indexOf(block,p+block.length)<0&&(p===0||text.slice(p-2,p)==='\n\n')&&
   (p+block.length===text.length||text.slice(p+block.length,p+block.length+2)==='\n\n')
}
function originalControl(event,derive){
 if(event?.type!=='user/message')return null
 const m=derive(event)
 if(m?.role!=='user'||typeof m.source?.kind!=='string')fail('source user projection missing')
 if(toolResultOf(m)!==undefined)return null
 const kind=m.source.kind,text=kind==='goal'?goalObjective(messageText(m)):kind==='user'?messageText(m).trim():''
 return text?{seq:event.seq,text}:null
}
export function proveLegacyMigration({legacyBytes,sessionId,events,deriveEventMessage,throughSeq}){
 if(typeof sessionId!=='string'||!sessionId||!safe(throughSeq)||!Array.isArray(events)||typeof deriveEventMessage!=='function')fail('trusted snapshot required')
 const bytes=Buffer.from(legacyBytes),str=bytes.toString('utf8')
 if(!bytes.equals(Buffer.from(str)))fail('invalid journal UTF8')
 const bySeq=new Map(),controls=[],seen=new Set(),summaries=[],scopeBySeq=new Map()
 let last=-1
 for(const e of events){
   if(!safe(e?.seq)||e.seq<=last)fail('nonmonotone or duplicate event log')
   last=e.seq;if(e.seq>throughSeq){if(e.type==='compaction/summary'||e.type==='compaction/prune')fail('later published compaction exists');continue}
   bySeq.set(e.seq,e)
 }
 for(const e of bySeq.values()){
   if(e.type!=='compaction/summary'&&e.type!=='compaction/prune')continue
   // Unknown legacy prune shapes are not assumed to identify source nodes.
   const sh=e.data?.shadowedSeqs
   if(!Array.isArray(sh)||!sh.length||new Set(sh).size!==sh.length||sh.some(q=>!safe(q)||q>=e.seq||!bySeq.has(q)))fail('unverified published source list')
   for(const q of sh){
     if(seen.has(q))continue
     seen.add(q)
     const row=originalControl(bySeq.get(q),deriveEventMessage)
     if(row)controls.push(row)
   }
   // Pruning cannot establish the old request-number namespace. A later
   // summary must still prove that all cumulative source controls were shown.
   if(e.type==='compaction/prune')continue
   const replace=bySeq.get(e.seq+1),close=bySeq.get(e.seq+2),range=e.data.shadowedRange,source=replace?.sourceEventSeqs,start=bySeq.get(source?.[0]);const id=e.data.compactionId
   if(typeof id!=='string'||!id||start?.type!=='compaction/start'||start.data.compactionId!==id||start.seq>=e.seq||replace?.type!=='user/message'||replace.surfaceOp?.op!=='replace'||range?.start!==sh[0]||range?.end!==sh.at(-1)||replace.surfaceOp.startSeq!==range.start||replace.surfaceOp.endSeq!==range.end||!isDeepStrictEqual(source,[start.seq,e.seq,...sh])||close?.type!=='compaction/end'||close.data.compactionId!==id)fail('published transaction/source addresses unverified')
   const cp=deriveEventMessage(replace),packed=e.data.summary
   if(cp?.role!=='user'||cp.source?.kind!=='compact-checkpoint'||cp.source.compactionId!==id||!Array.isArray(packed)||!packed.length||packed.some(b=>b?.type!=='text'||typeof b.text!=='string')||!Array.isArray(cp.content)||cp.content.length!==packed.length+2||cp.content[0]?.type!=='text'||!cp.content[0].text.endsWith('\n\n<compacted-summary>')||cp.content.at(-1)?.type!=='text'||cp.content.at(-1).text!=='</compacted-summary>'||!isDeepStrictEqual(cp.content.slice(1,-1),packed))fail('published replacement projection unverified')
   const text=messageText({content:packed})
   if(controls.length&&!uniqueBlock(text,numbered(controls)))fail('published ordinal mapping not canonical/full; explicit checkpoint regeneration required')
   if(!readCheckpointState(text))fail('published state block not verifiable')
   for(const q of sh)if(!scopeBySeq.has(q))scopeBySeq.set(q,controls.length)
   summaries.push({seq:e.seq,closeSeq:close.seq,controls:controls.length})
 }
 if(!summaries.length||summaries.at(-1).closeSeq!==throughSeq)fail('migration requires exact last published checkpoint boundary')
 // Ensure R29 historical guard agrees with the recovered source ordering.
 validateControlHistory(events,deriveEventMessage,controls,{hasPriorCheckpoint:true,throughSeq})
 const byAddress=new Map(controls.map(r=>[r.seq,r])),byText=new Map()
 for(const r of controls){if(!byText.has(r.text))byText.set(r.text,[]);byText.get(r.text).push(r)}
 const nonControl=[],legacyAddresses=new Set(),ordinalBySeq=new Map(controls.map((r,i)=>[r.seq,i]));let priorOrdinal=-1
 // Split while preserving every non-control line byte-for-byte.
 for(const line of str.match(/[^\n]*\n|[^\n]+$/g)??[]){
   if(!line.trim()){nonControl.push(line);continue}
   let row;try{row=JSON.parse(line)}catch{fail('malformed legacy journal')}
   if(row?.op==='control-format')fail('already versioned or unknown format')
   if(row?.op==='control'){
     if(row.identityVersion!==undefined)fail('unexpected control version')
     if(typeof row.text!=='string'||!row.text||row.text!==row.text.trim())fail('malformed legacy control')
     let r
     if(safe(row.seq))r=byAddress.get(row.seq)
     else if(row.seq===undefined||row.seq===null){const matches=byText.get(row.text)??[];if(matches.length!==1)fail('unaddressed control ambiguous');r=matches[0]}
     if(!r||r.text!==row.text)fail('legacy control lacks exact published source')
     if(!legacyAddresses.has(r.seq)){const ordinal=ordinalBySeq.get(r.seq);if(ordinal<=priorOrdinal)fail('legacy controls out of source order');priorOrdinal=ordinal}
     legacyAddresses.add(r.seq);continue
   }
   if(!['add','revise','supersede','receipt','value'].includes(row?.op))fail('unrecognized legacy operation')
   if(row.op==='add'||row.op==='revise'){
     const e=row.entry
     if(!e||typeof e.id!=='string')fail('malformed relation')
     // All existing ordinal references remain byte-identical. For covered
     // relations require a source/region address bound to a published scope.
     if(e.covers!==undefined){
       const cap=scopeBySeq.get(e.seq??e.sourceSeq)
       if(!Array.isArray(e.covers)||!Number.isInteger(cap)||e.covers.some(n=>!Number.isSafeInteger(n)||n<1||n>cap))fail('relation ordinal scope unverified')
     }
   }
   nonControl.push(line)
 }
 const header=JSON.stringify({op:'control-format',version:2,sessionId})+'\n'
 const rows=controls.map(r=>JSON.stringify({op:'control',identityVersion:2,...r})+'\n').join('')
 const output=Buffer.from(header+rows+nonControl.join(''),'utf8')
 return {output,controls,summaries,legacyAddresses:legacyAddresses.size,missingRecovered:controls.length-legacyAddresses.size,legacySha256:digest(bytes),candidateSha256:digest(output)}
}
// A read-only directory handle cannot be flushed by Win32/Node on some
// filesystems (EPERM). The staged file itself must always be flushed and
// the hard link must always succeed. Do not claim POSIX directory durability
// when the platform cannot provide it; all other errors still propagate.
export function syncMigrationDirectory(directory,{platform=process.platform,open=openSync,stat=fstatSync,sync=fsyncSync,close=closeSync}={}){
 const fd=open(directory,'r')
 try{
   if(!stat(fd).isDirectory())fail('migration destination parent is not a directory')
   try{sync(fd)}catch(error){
     if(platform==='win32'&&error?.code==='EPERM'&&error?.syscall==='fsync')return 'win32-directory-fsync-unavailable'
     throw error
   }
   return 'synced'
 }finally{close(fd)}
}
export function stageLegacyMigration({legacyFile,destinationFile,...proof}){
 if(resolve(legacyFile)===resolve(destinationFile)||dirname(resolve(legacyFile))!==dirname(resolve(destinationFile)))fail('stage into a distinct sibling path')
 const legacyBytes=readFileSync(legacyFile)
 const p=proveLegacyMigration({...proof,legacyBytes})
 if(existsSync(destinationFile)){
   if(!readFileSync(destinationFile).equals(p.output))fail('existing destination differs; untouched')
   return {...p,output:undefined,reused:true,directorySync:syncMigrationDirectory(dirname(destinationFile))}
 }
 const tmp=destinationFile+'.tmp-'+randomUUID()
 let fd
 try{
   fd=openSync(tmp,'wx',0o600);writeFileSync(fd,p.output);fsyncSync(fd);closeSync(fd);fd=undefined
   const check=new LedgerJournal(tmp).load()
   check.beginControlIdentity(proof.sessionId,{hasPriorCheckpoint:true})
   validateControlHistory(proof.events,proof.deriveEventMessage,check.controlRows,{hasPriorCheckpoint:true,throughSeq:proof.throughSeq})
   if(!readFileSync(legacyFile).equals(legacyBytes))fail('legacy journal changed; no publication')
   // Atomic no-clobber linking, old journal never renamed or deleted.
   linkSync(tmp,destinationFile)
   const directorySync=syncMigrationDirectory(dirname(destinationFile))
   return {...p,output:undefined,reused:false,directorySync}
 }finally{
   if(fd!==undefined)closeSync(fd)
   if(existsSync(tmp))unlinkSync(tmp)
 }
}
