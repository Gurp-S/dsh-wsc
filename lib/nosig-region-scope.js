import {isDeepStrictEqual} from 'node:util'
import {eventAt,sessionEvents} from './session.js'
const fail=m=>{throw new Error(`wsc nosig region scope: ${m}; compaction declined`)}
const addr=n=>Number.isSafeInteger(n)&&n>=0
const idOf=m=>typeof m?.id==='string'&&m.id!==''?m.id:null
const sameNodes=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i])
// RC2 idle manual compactNow may select the complete surface. This is scoped
// to a fresh original session and an exact closed turn, never an automatic,
// in-flight, previously compacted, imported, or provenance-ambiguous tail.
function freshClosedManual(session, nodes, rows, end, watermark){
 const events=sessionEvents(session), last=events.at(-1), e=rows.at(-1)?.event;
 if(rows.map(r=>r.seq).some((n,i,a)=>i>0&&n<=a[i-1]) ||
    !Array.isArray(events)||!events.every((v,i)=>v?.seq===i)||nodes.at(-1)!==end||
    !e||e.seq!==end||!['assistant/message','tool/result'].includes(e.type)||
    last?.seq!==watermark||last?.type!=='compaction/start'||last.data?.turn!==null||
    typeof last.data?.compactionId!=='string'||!last.data.compactionId||
    events.slice(0,-1).some(v=>v.type.startsWith('compaction/')||v.type==='session/end-seed'))return false
 const {turn,step}=e.data??{}, after=events.slice(end+1,-1)
 return addr(turn)&&addr(step)&&after.length===2&&after[0]?.type==='step/end'&&
   after[0].data?.turn===turn&&after[0].data?.step===step&&after[1]?.type==='turn/end'&&
   after[1].data?.turn===turn&&after[1].data?.reason?.kind==='completed'&&
   events.slice(0,end).some(v=>v.type==='turn/start'&&v.data?.turn===turn)&&
   events.slice(0,end).some(v=>v.type==='step/start'&&v.data?.turn===turn&&v.data?.step===step)
}
export function resolveNosigRegion(session,inputMessages,{known,manual=false}={}){
 if(!Array.isArray(inputMessages)||!inputMessages.length||!Array.isArray(session?.surface?.nodes)||typeof session?.deriveEventMessage!=='function')fail('source surface unavailable')
 const nodes=[...session.surface.nodes],watermark=sessionEvents(session).at(-1)?.seq
 if(!nodes.length||!addr(watermark)||nodes.some(n=>!addr(n)||n>watermark)||new Set(nodes).size!==nodes.length)fail('invalid surface addresses or watermark')
 if(!known&&!manual)fail('no verified range from unsupported entry')
 // For legacy sparse arrays, index only the requested addresses.
 let lookup=seq=>eventAt(session,seq)
 if(typeof session.eventAt!=='function'){
   const source=Array.isArray(session.eventsSnapshot)?session.eventsSnapshot:session.events
   if(Array.isArray(source)&&!nodes.every(seq=>source[seq]?.seq===seq)){
     const wanted=new Set(nodes),index=new Map()
     for(const event of source)if(event&&wanted.has(event.seq)){
       if(index.has(event.seq))fail('ambiguous source event address')
       index.set(event.seq,event)
     }
     lookup=seq=>index.get(seq)
   }
 }
 const all=nodes.map((seq,i)=>{const event=lookup(seq);if(!event||event.seq!==seq)fail('source event unavailable');let message;try{message=session.deriveEventMessage(event)}catch{fail('source projection unavailable')}if(message!==null&&message!==undefined&&typeof message!=='object')fail('invalid projected message');return{seq,i,event,message:message??null}})
 const refs=new Map(),ids=new Map();for(const r of all)if(r.message){refs.set(r.message,(refs.get(r.message)??0)+1);const id=idOf(r.message);if(id!==null)ids.set(id,(ids.get(id)??0)+1)}
 const matches=(actual,provided)=>{if(!actual||!provided||typeof provided!=='object')return false;if(actual===provided)return refs.get(actual)===1;const id=idOf(actual);return id!==null&&id===idOf(provided)&&ids.get(id)===1&&isDeepStrictEqual(actual,provided)}
 const head=all[0].event.type==='system/message'?all[0]:null,first=head?1:0;let messages=[...inputMessages]
 if(head?.message&&head.message.role!=='system')fail('invalid projected system head')
 if(head?.message){if(!matches(head.message,messages[0]))fail('provided system head differs from source');messages.shift()}
 if(!messages.length||first>=all.length)fail('selected message span empty')
 let emptyManualTail=false,lo,hi,rows,seqByInput=new Map()
 if(known){lo=nodes.indexOf(known.start);hi=nodes.indexOf(known.end);if(lo<first||hi<lo||hi>=nodes.length-1)fail('known span or retained tail invalid');rows=all.slice(lo,hi+1).filter(r=>r.message!==null);if(rows.length!==messages.length)fail('known span/projected input length mismatch');for(let i=0;i<rows.length;i++){if(!matches(rows[i].message,messages[i])||seqByInput.has(messages[i]))fail('known span identity/order mismatch');seqByInput.set(messages[i],rows[i].seq)}}
 else{lo=first;if(!all[lo].message)fail('unverifiable manual leading edge');let at=lo;rows=[];for(const m of messages){while(at<all.length&&!all[at].message)at++;if(at>=all.length||!matches(all[at].message,m)||seqByInput.has(m))fail('manual prefix identity/order mismatch');rows.push(all[at]);seqByInput.set(m,all[at].seq);at++}hi=at-1;if(at===all.length){if(!freshClosedManual(session,nodes,rows,nodes[hi],watermark))fail('manual retained tail missing');emptyManualTail=true}else if(!all[at].message)fail('ambiguous manual trailing null boundary');if(all.slice(lo,hi+1).some(r=>r.seq>nodes[hi]))fail('manual nonmonotone scope not covered by numeric control guard')}
 if(!sameNodes(nodes,session.surface.nodes)||sessionEvents(session).at(-1)?.seq!==watermark)fail('surface or watermark changed during proof')
 return {start:nodes[lo],end:nodes[hi],rows:rows.map(({seq,message})=>({seq,message})),seqByInput,watermark,recovered:!known,...(emptyManualTail?{emptyManualTail:true}:{})}
}
