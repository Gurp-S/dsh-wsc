import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readObjectSnapshot, prepareObjectTurn, applyObjectReply } from '../lib/work-object-snapshot.js'
import { assertCheckpointState } from '../lib/checkpoint-state.js'
import { digest } from '../lib/evidence.js'
import { scopeLedger } from '../lib/ledger-scope.js'

const policy={hardBytes:12000,sourceBytes:28000,verification:'literal'}
const empty=()=>readObjectSnapshot({},[],()=>null)
const user=text=>({role:'user',source:{kind:'user'},content:[{type:'text',text}]})
const tool=(text,error=false)=>({role:'tool',source:{kind:'tool',callId:'check'},toolCallId:'check',isError:error,content:[{type:'text',text}]})
const reply=(v={})=>JSON.stringify({keep:[],set:[],drop:[],inactive:[],next:'none',...v})
const audit=()=>{throw Error('unexpected action audit')}
function fixture(){
  const originals=new Map(),controls=[]
  return { originals, controls, turn(prior,newEntries,mode) {
    for(const [seq,m] of newEntries) {
      originals.set(seq,m)
      if(m.role==='user')controls.push({seq,text:m.content[0].text})
    }
    return prepareObjectTurn({rows:newEntries.map(([seq,message])=>({seq,message})),prior,controls,
      getOriginal:n=>originals.get(n),softBytes:5000,limit:140000,mode})
  }}
}
const apply=(turn,v,auth=audit)=>applyObjectReply(turn,reply(v),auth,policy)
function nativeEvidence(result) {
  const summary=[{type:'text',text:result.text}],id=digest(summary),sessionId='synthetic',model='fixed',provider='local'
  const message={role:'user',source:{kind:'compact-checkpoint',compactionId:'C'},content:[{type:'text',text:'This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.\n\n<compacted-summary>'},...summary,{type:'text',text:'</compacted-summary>'}]}
  const events={20:{seq:20,type:'compaction/start',data:{compactionId:'C'}},21:{seq:21,type:'compaction/summary',data:{compactionId:'C',provider,model,shadowedSeqs:[4],shadowedRange:{start:4,end:4},summary}},
    22:{seq:22,type:'user/message',surfaceOp:{op:'replace',startSeq:4,endSeq:4},sourceEventSeqs:[20,21,4]},23:{seq:23,type:'compaction/end',data:{compactionId:'C'}}}
  const pkg={packageDigest:id,sessionId,model,provider,throughSeq:20,stateDigest:digest(result.state),wsc:{objectSnapshot:result.snapshot}}
  const receipt={operationId:id,packageDigest:id,sessionId,provider,model,installedThrough:20,stateDigest:pkg.stateDigest,receiver:'session-log',evidenceAccessible:true}
  const op={id,state:'confirmed',package:pkg,receipt}
  return {message,events,session:{id:sessionId,eventAt:n=>events[n],deriveEventMessage:()=>message},rows:[{seq:22,message}],load:()=>op,op}
}
test('paired lexical counterexample: keep both working objects in full, never as retrieval-only hints',()=>{
  const f=fixture(),prefix='The last completed sample carried this exact artifact: '
  const one=prefix+'FRONTEND aa77',two=prefix+'BACKEND bb42'
  const legacy=scopeLedger([{kind:'fact',text:one,seq:3},{kind:'fact',text:two,seq:4}],{controls:['继续'],scopeSeq:12})
  assert.equal(legacy.active.length,1)
  const turn=f.turn(empty(),[[3,tool(one)],[4,tool(two)],[12,user('继续')]])
  const r=apply(turn,{set:[['front','fact',one,[3]],['back','fact',two,[4]]],inactive:[12]})
  for(const text of [one,two])assert.equal(r.text.split(text).length,2)
  assertCheckpointState({state:r.state,summary:[{type:'text',text:r.text}],authorizationContract:true,nextState:r.nextState})
})
test('10 successive replacements: isolated identity, re-open, verified target versus requested target, global revoke, and exact characters',()=>{
  const f=fixture(),left='A  B',right='A B';let s=empty(),keepCount=0,responses=0
  for(let k=1;k<=10;k++){
    const i=k*10, msg=k===10?'Stop all work. Only report the preserved results.':k===4?'Reopen the build. Target 23 is unverified.':'Record this checkpoint.'
    const opts={keep:s.objects.map(o=>o[0]),inactive:[i]}, sources=[[i,user(msg)]]
    if(k===1){
      sources.push([i+1,tool('Verified target 17; exact labels: '+left+' and '+right+'.')])
      opts.set=[['lastCheck','done','Verified target 17.',[i+1]],['left','fact','Left label "'+left+'".',[i+1]],['right','fact','Right label "'+right+'".',[i+1]]]
    }else if(k===4){opts.set=[['build','open','Target 23 is unverified; reopen the build.',[i]]];opts.inactive=[]}
    else if(k===6){sources.push([i+1,tool('Verified target 23.')]);opts.set=[['lastCheck','done','Verified target 23.',[i+1]]];opts.drop=['build'];opts.keep=opts.keep.filter(id=>!['build','lastCheck'].includes(id))}
    else if(k===10){opts.set=[['scope','open','Stop all work. Only report the preserved results.',[i]]];opts.drop=['right'];opts.keep=opts.keep.filter(id=>id!=='right');opts.inactive=[]}
    const turn=f.turn(s,sources), raw=reply(opts),r=apply(turn,opts)
    if(k>1){assert(!raw.includes(left));assert.equal(turn.blocks[1].text.split(left).length,2)}
    for(const obj of r.snapshot.objects)assert.equal(r.text.split(obj[2]).length,2)
    assert(r.text.includes(left));assert(!r.state.next.length);keepCount+=r.metrics.kept
    if(k>=6)assert(!r.text.includes('target 17'));if(k===10)assert(!r.text.includes('Right label'))
    assertCheckpointState({state:r.state,summary:[{type:'text',text:r.text}],authorizationContract:true,nextState:r.nextState})
    // Reopen from a confirmed publication only, not an in-memory previous reply.
    const e=nativeEvidence(r);s=readObjectSnapshot(e.session,e.rows,e.load,true);responses++
  }
  assert.equal(responses,10);assert(keepCount>20)
})
test('cannot implicitly keep a prior object, confuse equal values, inherit actions or fabricate sources',()=>{
  const f=fixture(),t1=f.turn(empty(),[[4,user('Read both samples. value 17.')]])
  const action={req:1,authReq:1,text:'Read samples'}
  const a=apply(t1,{set:[['front','fact','Value 17',[4]],['back','fact','Value 17',[4]]],next:[action]},
    ()=>({allow:true,findings:[{req:1,authReq:1,sourceSeq:4,status:'no-cancelled-authorization-proved'}]}))
  assert.equal(a.state.next.length,1)
  const t=f.turn(a.snapshot,[[6,user('Cancel both. Read only the summary.')]])
  assert(!t.blocks[1].text.includes('Read samples'))
  assert.throws(()=>apply(t,{drop:['front'],inactive:[6]}),/undecided/)
  const b=apply(t,{drop:['front','back'],set:[['scope','open','Read only the summary.',[6]]]})
  assert.equal(b.state.next.length,0);assert(!b.text.includes('Value 17'))
  assert.throws(()=>apply(t1,{set:[['x','fact','17',[999]]]}),/citation/)
  assert.throws(()=>apply(t1,{next:[action]},()=>({allow:false,findings:[]})),/authorization/)
})
test('failed receipt, source drift, partial disclosure and over-budget candidate do not publish',()=>{
  const f=fixture(),t=f.turn(empty(),[[1,user('Inspect')],[2,tool('Result ERR',true)]])
  assert.throws(()=>apply(t,{set:[['v','done','Result ERR',[2]]],inactive:[1]}),/successful tool/)
  const v={set:[['v','open','Inspect exact values.',[1]]]},a=apply(t,v),n=nativeEvidence(a)
  assert.throws(()=>applyObjectReply(t,reply(v),audit,{...policy,hardBytes:20}),/hard budget/)
  assert.throws(()=>readObjectSnapshot(n.session,[],n.load,true),/not on selected surface/)
  n.op.state='ready';assert.throws(()=>readObjectSnapshot(n.session,n.rows,n.load,true),/confirmed matching/)
  n.op.state='confirmed';n.op.receipt.installedThrough=19;assert.throws(()=>readObjectSnapshot(n.session,n.rows,n.load,true),/binding_mismatch/)
  f.originals.set(1,user('Changed source.'));assert.throws(()=>f.turn(a.snapshot,[[3,tool('new')]]),/source changed/)
})


test('multiline, tab and edge spaces round-trip through the native single-line view',()=>{
  const text='  label="a  b"\n\tsecond line  ', f=fixture(),t=f.turn(empty(),[[2,tool(text)]])
  const r=apply(t,{set:[['literal','fact',text,[2]]]})
  const at=r.text.indexOf('JSON string: ');assert(at>0)
  assert.equal(JSON.parse(r.text.slice(at+'JSON string: '.length)),text)
  assert.equal(r.snapshot.objects[0][2],text)
})

import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {loadOperationAt,loadOperationForStart,recordOperation} from '../lib/publication.js'
import {proveLateCheckpointRows} from '../lib/checkpoint-chronology.js'

test('one real journal: nested native frames with identical content, later ready, replay and exact-generation negative states',()=>{
 const home=mkdtempSync(join(tmpdir(),'wsc-generation-'))
 try{
   const source=fixture(),res=apply(source.turn(empty(),[[1,user('A stable item.')]]),{set:[['item','open','A stable item.',[1]]]})
   const base=nativeEvidence(res), summary=base.events[21].data.summary, key=digest(summary)
   const sid=base.session.id, events={}, msgs=new Map
   for(const n of [1,4,5])events[n]={seq:n,type:'user/message'}
   const put=(n,c,refs,state)=>{
     const ev=structuredClone(base.events), m=structuredClone(base.message)
     m.source.compactionId=c;const rg={start:refs[0],end:refs.at(-1)}
     for(const [i,v] of Object.entries(ev)){v.seq=n+(Number(i)-20);if(v.data)v.data.compactionId=c;events[v.seq]=v}
     Object.assign(events[n+1].data,{shadowedSeqs:refs,shadowedRange:rg})
     Object.assign(events[n+2],{surfaceOp:{op:'replace',startSeq:rg.start,endSeq:rg.end},sourceEventSeqs:[n,n+1,...refs]});msgs.set(n+2,m)
     const op=structuredClone(base.op);Object.assign(op.package,{nativeCompactionId:c,throughSeq:n});op.receipt.installedThrough=n;op.state=state
     recordOperation(home,sid,op);return op
   }
   const s={id:sid,eventAt:n=>events[n],deriveEventMessage:e=>msgs.get(e.seq)}
   put(10,'first',[1,4],'confirmed');const two=put(20,'second',[12,5],'confirmed')
   const rows=[{seq:22,message:msgs.get(22)}], old=k=>loadOperationAt(home,sid,k), exact=(...args)=>loadOperationForStart(home,sid,...args)
   assert.equal(proveLateCheckpointRows(s,rows,5,23,old,true),false)
   assert.equal(proveLateCheckpointRows(s,rows,5,23,exact,true),true)
   const later={...two,state:'ready',receipt:undefined,package:{...two.package,throughSeq:30,nativeCompactionId:'aborted'}}
   recordOperation(home,sid,later)
   assert.equal(old(key).state,'ready');assert.equal(exact(key,30,'aborted').state,'ready');assert.equal(exact(key,10,'second'),undefined)
   assert.deepEqual(readObjectSnapshot(s,rows,exact,true),res.snapshot)
   assert.equal(proveLateCheckpointRows(s,rows,5,23,exact,true),true)
   recordOperation(home,sid,{...two,state:'recovery_required'})
   assert.equal(proveLateCheckpointRows(s,rows,5,23,exact,true),false)
   assert.throws(()=>readObjectSnapshot(s,rows,exact,true),/confirmed matching/)
 }finally{rmSync(home,{recursive:true,force:true})}
})

import {FIELD_MODE,FIELD_PROMPT} from '../lib/work-object-snapshot.js'
test('v2 bound independent exact fields render unambiguously and keep without rewriting',()=>{
 const f=fixture(),prior=readObjectSnapshot({},[],()=>null,false,FIELD_MODE)
 const a=apply(f.turn(prior,[[1,user('Open inspection for north.')],[2,tool('Seal [A  B]; approval [A B]; verified v1.')]]),{set:[
  ['seal','fact',['original seal','A  B'],[2]],['approval','fact',['approval code','A B'],[2]],
  ['verification','done',['last verified version','v1'],[2]],['scope','open','Open inspection for north.',[1]]
 ]})
 assert.equal(a.snapshot.version,2);assert.equal(a.metrics.fields,3);assert(a.text.includes('"original seal":"A\\u0020\\u0020B"'))
 assert(a.text.includes('"approval code":"A B"'))
 const json=a.text.match(/\{"original seal":[^\n]+\}/)[0];assert.equal(JSON.parse(json)['original seal'],'A  B')
 assertCheckpointState({state:a.state,summary:[{type:'text',text:a.text}],authorizationContract:true,nextState:a.nextState})
 const n=nativeEvidence(a),s=readObjectSnapshot(n.session,n.rows,n.load,true,FIELD_MODE);assert.deepEqual(s,a.snapshot)
 assert.throws(()=>readObjectSnapshot(n.session,n.rows,n.load,true),/confirmed matching/)
 const next=f.turn(s,[[8,user('Stop inspection, reporting only.')],[9,tool('Verified v2.')]])
 assert.equal(next.blocks[0].text,FIELD_PROMPT)
 const b=apply(next,{keep:['seal','approval'],set:[['scope','open','Stop inspection, reporting only.',[8]],['verification','done',['last verified version','v2'],[9]]]})
 assert.equal(b.metrics.keptFields,2)
 assert.deepEqual(b.snapshot.objects.filter(x=>['seal','approval'].includes(x[0])),a.snapshot.objects.filter(x=>['seal','approval'].includes(x[0])))
 assert(!b.text.includes('"last verified version":"v1"'));assert(b.text.includes('"last verified version":"v2"'))
 assert(b.text.includes('Stop inspection, reporting only.'));assert.equal(b.state.next.length,0)
 assertCheckpointState({state:b.state,summary:[{type:'text',text:b.text}],authorizationContract:true,nextState:b.nextState})
})
test('v2 exact field rejects altered values and falsely bound citations while v1 unchanged',()=>{
 const f=fixture(),t=f.turn(readObjectSnapshot({},[],()=>null,false,FIELD_MODE),[[1,user('Preserve exact value [X  Y].')],[2,tool('Other [X Y].')]])
 assert.throws(()=>apply(t,{set:[['seal','fact',['seal','X Y'],[1]]],inactive:[]}),/unsupported exact field value/)
 const r=apply(t,{set:[['seal','fact',['seal','X  Y'],[1]],['other','fact',['other','X Y'],[2]]]})
 for(const x of r.snapshot.objects)assert.equal(typeof x[2][1],'string')
 const t1=f.turn(empty(),[[1,user('Preserve exact value [X  Y].')]])
 assert.throws(()=>apply(t1,{set:[['seal','fact',['seal','X  Y'],[1]]]}),/invalid object body/)
})

import {DELTA_MODE,DELTA_PROMPT} from '../lib/work-object-snapshot.js'
test('v3 first prompt equals v2, then explicit rest equals exhaustive keep, with revoke and exact source identity',()=>{
 const v2=fixture(),v3=fixture(),rows=[[1,user('Inspect north.')],[2,tool('Stable ID [A  B]; verified old revision 17.')]]
 const t2=v2.turn(readObjectSnapshot({},[],()=>null,false,FIELD_MODE),rows,FIELD_MODE)
 const t3=v3.turn(readObjectSnapshot({},[],()=>null,false,DELTA_MODE),rows,DELTA_MODE)
 assert.deepEqual(t3.blocks,t2.blocks);assert.equal(t3.delta,false)
 const seed={set:[['code','fact',['stable ID','A  B'],[2]],['verified','done',['last verified revision','17'],[2]],['scope','open','Inspect north.',[1]],['target','fact',['target','north'],[1]]],next:[{req:1,authReq:1,text:'Inspect north'}]}
 const allow=()=>({allow:true,findings:[{req:1,authReq:1,sourceSeq:1,status:'no-cancelled-authorization-proved'}]})
 const a2=apply(t2,seed,allow),a3=apply(t3,seed,allow);assert.deepEqual(a2.snapshot,a3.snapshot);assert.equal(a2.text,a3.text)
 const m=nativeEvidence(a3),confirmed=readObjectSnapshot(m.session,m.rows,m.load,true,DELTA_MODE)
 const changes=[[6,user('Cancel inspection. South is now the target; report only. Drop the old target.')]]
 const now2=v2.turn(a2.snapshot,changes,FIELD_MODE),now3=v3.turn(confirmed,changes,DELTA_MODE)
 assert.equal(now3.blocks[0].text,DELTA_PROMPT);assert.equal(now3.delta,true)
 const change={set:[['scope','open','Report only; inspection cancelled.',[6]],['target2','fact',['target','South'],[6]]],drop:['target'],next:'none'}
 const b2=apply(now2,{...change,keep:['code','verified']}),b3=apply(now3,{...change,keep:'rest'})
 assert.deepEqual(b2.snapshot,b3.snapshot);assert.deepEqual(b2.state,b3.state);assert.equal(b2.text,b3.text);assert.equal(b3.metrics.kept,2);assert.equal(b3.metrics.keptFields,2);assert(b3.metrics.confirmedRest)
 assert(!b3.text.includes('"target":"north"'));assert.equal(b3.state.next.length,0)
 assertCheckpointState({state:b3.state,summary:[{type:'text',text:b3.text}],authorizationContract:true,nextState:b3.nextState})
})
test('v3 rest is a fresh explicit confirmation, never an implicit fallback or permission',()=>{
 const f=fixture(),seed=f.turn(readObjectSnapshot({},[],()=>null,false,DELTA_MODE),[[1,user('Report token [XX  YY].')]],DELTA_MODE)
 assert.throws(()=>apply(seed,{keep:'rest',inactive:[1]}),/invalid complete change set/)
 const a=apply(seed,{set:[['token','fact',['original token','XX  YY'],[1]]]})
 const t=f.turn(a.snapshot,[[4,user('Cancel live reads. Report only.')]],DELTA_MODE)
 assert.throws(()=>apply(t,{keep:[],inactive:[4]}),/invalid complete change set/)
 assert.throws(()=>apply(t,{keep:'all',inactive:[4]}),/invalid complete change set/)
 assert.throws(()=>apply(t,{keep:'rest',drop:['not-real'],inactive:[4]}),/unknown drop/)
 assert.throws(()=>apply(t,{keep:'rest',set:[['token','fact',['original token','XX YY'],[1]]],inactive:[4]}),/unsupported exact field/)
 const r=apply(t,{keep:'rest',set:[['scope','open','Cancel live reads. Report only.',[4]]]})
 assert.deepEqual(r.snapshot.objects.find(x=>x[0]==='token'),a.snapshot.objects[0])
 assert.equal(r.state.next.length,0)
})

import {SOURCE_MODE,SOURCE_PROMPT} from '../lib/work-object-snapshot.js'
import {annotateSourceSlots} from '../lib/work-source-slots.js'
test('v4 source parts are reversible and independently address similar exact strings',()=>{
 const raw='Original seal [Qq  R-2]; approval [Qq R-2]; artifact "Bundle/9  U"; gate「 Gate  A 」.'
 const slots=new Map(),e=annotateSourceSlots({seq:6,role:'tool',blocks:[{text:raw}]},slots)
 assert.equal(e.blocks[0].parts.map(x=>Array.isArray(x)?x[1]:x).join(''),raw)
 assert.deepEqual([...slots].map(([id,v])=>[id,v.value]),[[1,'Qq  R-2'],[2,'Qq R-2'],[3,'Bundle/9  U'],[4,' Gate  A ']])
 const f=fixture(),t=f.turn(readObjectSnapshot({},[],()=>null,false,SOURCE_MODE),[[1,user('Preserve the exact strings.')],[6,tool(raw)]],SOURCE_MODE)
 assert.equal(t.blocks[0].text,SOURCE_PROMPT);assert.equal(t.slots.size,4)
 const x=apply(t,{set:[['seal','fact',['original seal',1],[]],['approval','fact',['approval',2],[6]],['artifact','fact',['artifact',3],[6]],['gate','fact',['gate',4],[6]],['scope','open','Preserve the exact strings.',[1]]]})
 assert.equal(x.metrics.selectedSourceSlots,4)
 assert.deepEqual(x.snapshot.objects.find(r=>r[0]==='seal'),['seal','fact',['original seal','Qq  R-2'],[6]])
 assert.deepEqual(x.snapshot.objects.find(r=>r[0]==='approval')[2],['approval','Qq R-2'])
 assert(x.snapshot.objects.filter(r=>Array.isArray(r[2])).every(r=>typeof r[2][1]==='string'));assert(x.text.includes('"original seal":"Qq\\u0020\\u0020R-2"'))
 assertCheckpointState({state:x.state,summary:[{type:'text',text:x.text}],authorizationContract:true,nextState:x.nextState})
 const ev=nativeEvidence(x),prior=readObjectSnapshot(ev.session,ev.rows,ev.load,true,SOURCE_MODE)
 const nt=f.turn(prior,[[9,user('Revoke the gate; report only.')],[10,tool('New gate [Gate  B] active.')]],SOURCE_MODE)
 const y=apply(nt,{keep:['seal','approval','artifact'],set:[['gate','fact',['gate',1],[]],['scope','open','Report only; previous gate revoked.',[9]]]})
 assert.equal(y.metrics.selectedSourceSlots,1);assert.equal(y.metrics.keptFields,3);assert(!y.text.includes('Gate\\u0020\\u0020A'))
 assert.equal(y.state.next.length,0)
})
test('v4 exact references cannot be fabricated or rebound and ordinary v2 fields still work without a slot',()=>{
 const f=fixture(),t=f.turn(readObjectSnapshot({},[],()=>null,false,SOURCE_MODE),[[2,tool('Ticket SV-86J. Seal [X  Y].')]],SOURCE_MODE)
 assert.throws(()=>apply(t,{set:[['a','fact',['seal',9],[]]]}),/unknown exact source slot/)
 assert.throws(()=>apply(t,{set:[['a','fact',['seal',1],[77]]]}),/unbound object citation/)
 const valid=apply(t,{set:[['a','fact',['seal',1],[]],['b','fact',['ticket','SV-86J'],[2]]]})
 assert.equal(valid.metrics.selectedSourceSlots,1);assert.deepEqual(valid.snapshot.objects[0][2],['seal','X  Y'])
 t.originals.set(2,tool('Ticket SV-86J. Seal [X Y].'))
 assert.throws(()=>apply(t,{set:[['a','fact',['seal',1],[]]]}),/exact source slot changed/)
 const other=fixture(),noSlots=other.turn(readObjectSnapshot({},[],()=>null,false,SOURCE_MODE),[[3,tool('Unquoted ticket SV-86J.')]],SOURCE_MODE)
 assert.equal(noSlots.blocks[0].text,FIELD_PROMPT);assert.equal(noSlots.slots.size,0)
 assert.equal(apply(noSlots,{set:[['b','fact',['ticket','SV-86J'],[3]]]}).metrics.selectedSourceSlots,0)
})
