// Zero-model positive control, not an end-to-end task or cost comparison.
import assert from 'node:assert/strict'
import { scopeLedger } from '../../lib/ledger-scope.js'
import { renderPassage } from '../../lib/passage.js'
import { readObjectSnapshot, prepareObjectTurn, applyObjectReply } from '../../lib/work-object-snapshot.js'

const facts=[
  'The two-operator approval receipt for the frontend suite is FRONT-62.',
  'The two-operator approval receipt for the backend suite is BACK-95.'
]
const ids=['frontend','backend'], input=new Map(), controls=[]
const msg=(kind,text)=>kind==='user'?{role:'user',source:{kind:'user'},content:[{type:'text',text}]}:{role:'tool',source:{kind:'tool',callId:'fixture'},content:[{type:'text',text}],toolCallId:'fixture',isError:false}
const add=(n,m)=>{input.set(n,m);if(m.role==='user')controls.push({seq:n,text:m.content[0].text});return {seq:n,message:m}}
const oldLedger=facts.map((text,i)=>({id:ids[i],key:ids[i]+'#receipt',kind:'fact',status:'active',text,seq:i+1,sourceSeq:i+1,order:i+1}))
const rows=[...facts.map((s,i)=>add(i+1,msg('tool',s))),add(3,msg('user','Continue the handover.'))]
const turn=(prior,rows)=>prepareObjectTurn({prior,rows,controls,getOriginal:n=>input.get(n),softBytes:6400,limit:1000000})
const options={hardBytes:12000,sourceBytes:10000,verification:'literal'}
let s=readObjectSnapshot({},[],()=>null), bytes=0, rewriteBytes=0, cbytes=0, hits=[]
for(let k=1;k<=10;k++){
 const t=turn(s,k===1?rows:[add(3+k,msg('user','Continue the handover.'))])
 const set=facts.map((fact,i)=>[ids[i],'fact',fact,[i+1]])
 const full={keep:[],set,drop:[],inactive:[k===1?3:3+k],next:'none'}
 const change=k===1?full:{...full,set:[],keep:ids}
 const raw=JSON.stringify(change),r=applyObjectReply(t,raw,()=>{throw Error('unexpected action')},options)
 assert(facts.every(f=>r.text.split(f).length===2))
 s=r.snapshot;bytes+=Buffer.byteLength(raw);rewriteBytes+=Buffer.byteLength(JSON.stringify(full));cbytes=Buffer.byteLength(r.text)
 hits.push(facts.filter(x=>r.text.includes(x)).length)
}
const scope=scopeLedger(oldLedger,{controls:['Continue the handover.'],scopeSeq:3})
const oldRendered=renderPassage({budget:12000,ledger:scope.active,ledgerCurrentIds:[],control:['Continue the handover.'],bullets:true})
const allActivePast=renderPassage({budget:12000,ledger:oldLedger,ledgerCurrentIds:[],control:['Continue the handover.'],bullets:true})
assert.equal(typeof oldRendered,'string')
assert.equal(scope.active.length,1)
assert.equal(facts.filter(x=>oldRendered.includes(x)).length,0)
assert.equal(facts.filter(x=>allActivePast.includes(x)).length,0)
console.log(JSON.stringify({zeroModelCalls:true,measurement:'fixed accepted facts, projection only; no semantic quality score, no token or price inference',oldScopeRetains:scope.active.length,baselinePastRenderExactFacts:0,baselineBothActivePastRenderExactFacts:0,candidateExactFactsByRound:hits,baselineFinalProjectionBytes:Buffer.byteLength(oldRendered),candidateFinalProjectionBytes:cbytes,stableObjectReplyComparison:{note:'same candidate protocol, explicit keep vs whole object rewrite, not measured 1.2.8 Writer output',incrementalUtf8:bytes,fullRewriteUtf8:rewriteBytes}},null,2))

