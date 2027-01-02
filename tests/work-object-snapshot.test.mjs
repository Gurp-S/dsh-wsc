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


import {SOURCE_MODE,ASSIGNED_MODE,ASSIGNED_PROMPT} from '../lib/work-object-snapshot.js'
import {annotateSourceSlots} from '../lib/work-source-slots.js'
const add=(lane,body,refs)=>({lane,body,refs})
const assign=(turn,v,auth=audit)=>applyObjectReply({...turn,assignedRest:false},JSON.stringify({keep:[],add:[],inactive:[],next:'none',...v}),auth,policy)
const priorRows=turn=>expandAssignedPrior(JSON.parse(turn.blocks[1].text).previousObjects)
const pick=(turn,labels)=>priorRows(turn).filter(o=>Array.isArray(o.body)&&labels.includes(o.body[0])).map(o=>o.ref)
const semantic=s=>s.objects.map(r=>JSON.stringify(r.slice(1))).sort()
test('v6 exact source slots remain intact and independently address similar strings; new IDs are allocated only by host',()=>{
 const raw='Original seal [Qq  R-2]; approval [Qq R-2]; artifact "Bundle/9  U"; gate「 Gate  A 」.'
 const slots=new Map(),e=annotateSourceSlots({seq:6,role:'tool',blocks:[{text:raw}]},slots)
 assert.equal(e.blocks[0].text,raw);assert.deepEqual(e.blocks[0].exactValues,[[1,'Qq  R-2'],[2,'Qq R-2'],[3,'Bundle/9  U'],[4,' Gate  A ']])
 const f=fixture(),t=f.turn(readObjectSnapshot({},[],()=>null,false,SOURCE_MODE),[[1,user('Preserve the exact strings.')],[6,tool(raw)]],SOURCE_MODE)
 assert.equal(t.blocks[0].text,ASSIGNED_PROMPT);assert.equal(t.slots.size,4)
 const x=assign(t,{add:[add('fact',['original seal',1],[]),add('fact',['approval',2],[6]),add('fact',['artifact',3],[6]),add('fact',['gate',4],[6]),add('open','Preserve the exact strings.',[1])]})
 assert.equal(x.metrics.selectedSourceSlots,4);assert.equal(x.metrics.assignedIdentities,true)
 assert.deepEqual(x.snapshot.objects.find(r=>r[2]?.[0]==='original seal'),['w6_1','fact',['original seal','Qq  R-2'],[6]])
 assert.deepEqual(x.snapshot.objects.find(r=>r[2]?.[0]==='approval')[2],['approval','Qq R-2'])
 assert.equal(new Set(x.snapshot.objects.map(r=>r[0])).size,5)
 assertCheckpointState({state:x.state,summary:[{type:'text',text:x.text}],authorizationContract:true,nextState:x.nextState})
 const ev=nativeEvidence(x),prior=readObjectSnapshot(ev.session,ev.rows,ev.load,true,SOURCE_MODE)
 const nt=f.turn(prior,[[9,user('Revoke the gate; report only.')],[10,tool('New gate [Gate  B] active.')]],SOURCE_MODE)
 const y=assign(nt,{keep:pick(nt,['original seal','approval','artifact']),add:[add('fact',['gate',1],[]),add('open','Report only; previous gate revoked.',[9])]})
 assert.equal(y.metrics.selectedSourceSlots,1);assert.equal(y.metrics.keptFields,3)
 assert.deepEqual(y.snapshot.objects.find(o=>o[2]?.[0]==='original seal'),x.snapshot.objects[0])
 assert(!y.text.includes('Gate\u0020\u0020A'));assert.equal(y.state.next.length,0)
})
test('v6 keeps distinct equal and conflicting observations without folding; repeated selection is the same identity, not another fact',()=>{
 const f=fixture(),t=f.turn(readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE),[[3,tool('Front [A  B]; back [A  B]; new [A B].')]],ASSIGNED_MODE)
 const a=assign(t,{add:[add('fact',['front',1],[]),add('fact',['back',2],[]),add('fact',['front requested',3],[]),add('fact',['another observation',1],[])]})
 assert.equal(a.snapshot.objects.length,4);assert.equal(new Set(a.snapshot.objects.map(r=>r[0])).size,4)
 const nt=f.turn(a.snapshot,[[12,user('Keep these two observations.')]],ASSIGNED_MODE)
 const kept=pick(nt,['front','back'])
 const b=assign(nt,{keep:[...kept,kept[0]],inactive:[12]})
 assert.equal(b.snapshot.objects.length,2);assert.equal(b.metrics.kept,2);assert.equal(b.metrics.retired,2)
 assert.deepEqual(b.snapshot.objects,a.snapshot.objects.filter(r=>['front','back'].includes(r[2][0])))
 assert.throws(()=>assign(nt,{keep:[99],inactive:[12]}),/unknown prior object ref/)
 assert.throws(()=>assign(nt,{keep:['w3_1'],inactive:[12]}),/unknown prior object ref/)
 assert.throws(()=>assign(nt,{add:[{id:'invented',...add('fact','new',[12])}]}),/invalid new object row/)
 assert.throws(()=>assign(nt,{add:[['fact','new',[12]]]}),/invalid new object row/)
})
test('v6 retains v2 semantic rows and source/authorization binding; omitted old objects do not continue',()=>{
 const a=fixture(),b=fixture(),source=[[11,user('Inspect north. Preserve the identifiers.')],[16,tool('Seal [Qq  R-2]; approval [Qq R-2]; gate [Gate  A]; verified f.1.')]]
 const t4=a.turn(readObjectSnapshot({},[],()=>null,false,FIELD_MODE),source,FIELD_MODE)
 const t6=b.turn(readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE),source,ASSIGNED_MODE)
 const env=JSON.parse(t6.blocks[1].text);assert.deepEqual(env.freshUserSeqs,[11]);assert.deepEqual(env.requestSeqs,[11])
 assert.equal(env.events[1].blocks[0].text,source[1][1].content[0].text)
 const auth=actions=>{assert.deepEqual(actions,[{req:1,authReq:1,text:'Inspect north'}]);return {allow:true,findings:[{req:1,authReq:1,sourceSeq:11,status:'no-cancelled-authorization-proved'}]}}
 const oldRows=[['seal','fact',['seal','Qq  R-2'],[16]],['approval','fact',['approval','Qq R-2'],[16]],['oldGate','fact',['gate','Gate  A'],[16]],['scope','open','Inspect north.',[11]]]
 const first4=apply(t4,{set:oldRows,next:[{req:1,authReq:1,text:'Inspect north'}]},auth)
 const first6=assign(t6,{add:[add('fact',['seal',1],[]),add('fact',['approval',2],[]),add('fact',['gate',3],[]),add('open','Inspect north.',[11])],next:[{req:11,authReq:11,text:'Inspect north'}]},auth)
 assert.deepEqual(semantic(first6.snapshot),semantic(first4.snapshot));assert.deepEqual(first6.snapshot.actions,first4.snapshot.actions)
 const e=nativeEvidence(first6),bound=readObjectSnapshot(e.session,e.rows,e.load,true,ASSIGNED_MODE)
 const changes=[[43,user('Revoke the old gate. Report only.')],[47,tool('Current gate [Gate  B] active.')]]
 const out4=apply(a.turn(first4.snapshot,changes,FIELD_MODE),{keep:['seal','approval'],set:[['newGate','fact',['gate','Gate  B'],[47]],['scope','open','Report only; old gate revoked.',[43]]],drop:['oldGate']})
 const turn=b.turn(bound,changes,ASSIGNED_MODE)
 const out6=assign(turn,{keep:pick(turn,['seal','approval']),add:[add('fact',['gate',1],[]),add('open','Report only; old gate revoked.',[43])]})
 assert.deepEqual(semantic(out6.snapshot),semantic(out4.snapshot));assert.equal(out6.metrics.retired,2)
 assert.equal(out6.metrics.keptFields,2);assert.equal(out6.state.next.length,0)
 assert.deepEqual(JSON.parse(turn.blocks[1].text).freshUserSeqs,[43])
 assert.deepEqual(JSON.parse(turn.blocks[1].text).requestSeqs,[11,43])
 assertCheckpointState({state:out6.state,summary:[{type:'text',text:out6.text}],authorizationContract:true,nextState:out6.nextState})
})
test('v6 fake slot, citation, inactive user, invalid/unauthorized Next still fail closed',()=>{
 const f=fixture(),t=f.turn(readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE),[[12,user('Only report value [A B].')],[13,tool('Other [A C].')]],ASSIGNED_MODE)
 assert.throws(()=>assign(t,{add:[add('fact',['value',9],[])],inactive:[12]}),/unknown exact source slot/)
 assert.throws(()=>assign(t,{add:[add('fact',['value',1],[77])]}),/unbound object citation/)
 assert.throws(()=>assign(t,{add:[add('fact',['value',1],[])],inactive:[12]}),/invalid inactive user/)
 assert.throws(()=>assign(t,{inactive:[1]}),/invalid inactive user/)
 assert.throws(()=>assign(t,{next:[{req:13,authReq:13,text:'Read'}]}),/invalid action declaration/)
 assert.throws(()=>assign(t,{next:[{req:12,authReq:12,text:'Read'}]},()=>({allow:false,findings:[]})),/authorization/)
 const long='x'.repeat(265),sourceAuth=()=>({allow:true,findings:[{req:1,authReq:1,sourceSeq:12,status:'no-cancelled-authorization-proved'}]})
 const full=assign(t,{next:[{req:12,authReq:12,text:long}]},sourceAuth)
 assert(full.state.next[0].startsWith(long+' [auth u1 @#12] (承 u1)'))
 assertCheckpointState({state:full.state,summary:[{type:'text',text:full.text}],authorizationContract:true,nextState:full.nextState})
 assert.throws(()=>applyObjectReply(t,JSON.stringify({keep:[],add:[],inactive:[],next:[{req:12,authReq:12,text:long}]}),sourceAuth,{...policy,hardBytes:120}),/hard budget/)
 assert.throws(()=>assign(t,{next:[{req:12,authReq:12,text:long+' [auth u1 @#12]'}]},sourceAuth),/authorization/)
 assert.throws(()=>assign(t,{next:[{req:12,authReq:12,text:long}]},()=>({allow:false,findings:[{req:1,authReq:1,sourceSeq:12,status:'cancelled-authorization-origin'}]})),/authorization/)
 const x=assign(t,{add:[add('open','Only report value.',[12]),add('fact',['value',1],[])]})
 const nt=f.turn(x.snapshot,[[26,user('Discard previous values.')]],ASSIGNED_MODE)
 assert.throws(()=>assign(nt,{keep:[1]}),/fresh user not considered/)
 const y=assign(nt,{inactive:[26]})
 assert.equal(y.snapshot.objects.length,0);assert.equal(y.metrics.retired,2);assert.equal(y.state.next.length,0)
})
test('v6 slot-free and over-presentation-budget inputs retain original text and identical short contract',()=>{
 const f=fixture(),p=readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE)
 const t=f.turn(p,[[4,tool('Unquoted ticket SV-86J.')]],ASSIGNED_MODE)
 assert.equal(t.blocks[0].text,ASSIGNED_PROMPT);assert.equal(t.slots.size,0)
 assert.equal(assign(t,{add:[add('fact',['ticket','SV-86J'],[4])]}).snapshot.objects[0][2][1],'SV-86J')
 const m=tool('Exact span ['+'X'.repeat(300)+']')
 const withSlots=prepareObjectTurn({rows:[{seq:9,message:m}],prior:p,controls:[],getOriginal:()=>m,softBytes:5000,limit:140000,mode:ASSIGNED_MODE})
 const fallback=prepareObjectTurn({rows:[{seq:9,message:m}],prior:p,controls:[],getOriginal:()=>m,softBytes:5000,limit:withSlots.inputBytes-100,mode:ASSIGNED_MODE})
 assert.equal(fallback.blocks[0].text,ASSIGNED_PROMPT);assert.equal(fallback.slots.size,0);assert.equal(JSON.parse(fallback.blocks[1].text).events[0].blocks[0].text,m.content[0].text)
})

test('old Next-only authorization is not inherited; a retained user source still needs fresh authorization judgment',()=>{
 const f=fixture(),t=f.turn(readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE),[[10,user('Read the north file.')]],ASSIGNED_MODE)
 const allow=()=>({allow:true,findings:[{req:1,authReq:1,sourceSeq:10,status:'no-cancelled-authorization-proved'}]})
 const next=[{req:10,authReq:10,text:'Read the north file'}]
 const actionOnly=assign(t,{next},allow)
 assert.equal(actionOnly.snapshot.sources.length,0)
 const u=f.turn(actionOnly.snapshot,[[30,user('Report only.')]],ASSIGNED_MODE)
 assert.deepEqual(JSON.parse(u.blocks[1].text).requestSeqs,[30])
 assert.throws(()=>assign(u,{next:[{req:30,authReq:10,text:'Read the north file'}]}),/invalid action declaration/)
 const kept=assign(t,{add:[add('open','Read the north file.',[10])],next},allow)
 const v=f.turn(kept.snapshot,[[40,user('Cancel any read; report only.')]],ASSIGNED_MODE)
 assert.deepEqual(JSON.parse(v.blocks[1].text).requestSeqs,[10,40])
 assert.throws(()=>assign(v,{keep:[1],next:[{req:40,authReq:10,text:'Read'}]},()=>({allow:false,findings:[{req:3,authReq:1,sourceSeq:10,status:'cancelled-authorization-origin'}]})),/authorization/)
 const stopped=assign(v,{add:[add('open','Cancel any read; report only.',[40])]})
 assert.equal(stopped.state.next.length,0);assert(!stopped.snapshot.sources.some(([n])=>n===10))
})

import {ASSIGNED_REST_PROMPT,ASSIGNED_GROUPED_REST_PROMPT,ASSIGNED_UPDATE_PROMPT,ASSIGNED_GROUPED_UPDATE_PROMPT,groupAssignedPrior,expandAssignedPrior} from '../lib/work-object-snapshot.js'
const put=(from,lane,body,refs)=>({from,lane,body,refs})
const rest=(turn,v,auth=audit,opts=policy)=>applyObjectReply(turn,JSON.stringify({retain:'rest',remove:[],add:[],inactive:[],next:'none',...v}),auth,opts)
const refOf=(turn,label)=>priorRows(turn).find(x=>Array.isArray(x.body)&&x.body[0]===label)?.ref
const compareRest=(turn,change,auth=audit,legacyInactive=change.inactive??[])=>{
 const out=rest(turn,change,auth),drop=new Set([...(change.remove??[]).map(x=>x[0]),...(change.add??[]).flatMap(x=>x.from===null?[]:[x.from])])
 const keep=turn.prior.objects.map((_,i)=>i+1).filter(n=>!drop.has(n))
 const direct=assign(turn,{keep,add:(change.add??[]).map(({from,...row})=>row),inactive:legacyInactive,next:change.next??'none'},auth)
 assert.deepEqual(out.snapshot,direct.snapshot);assert.deepEqual(out.state,direct.state);assert.equal(out.text,direct.text);assert.equal(out.metrics.confirmedAssignedRest,true)
 return out
}
test('R328 first contract unchanged; rest not accepted before a confirmed nonempty prior',()=>{
 const f=fixture(),t=f.turn(readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE),[[1,user('Preserve the ticket [A  B].')]],ASSIGNED_MODE)
 assert.equal(t.blocks[0].text,ASSIGNED_PROMPT);assert.equal(t.assignedRest,false)
 assert.throws(()=>rest(t,{inactive:[1]}),/invalid assigned change set/)
 const x=assign(t,{add:[add('fact',['ticket',1],[])]}),nt=f.turn(x.snapshot,[[8,user('Report only.')]],ASSIGNED_MODE)
 assert.equal(nt.blocks[0].text,ASSIGNED_UPDATE_PROMPT);assert(nt.assignedRest)
 assert.throws(()=>applyObjectReply(nt,JSON.stringify({remove:[],add:[],inactive:[8],next:'none'}),audit,policy),/invalid assigned update confirmation/)
 assert.throws(()=>rest(nt,{retain:'all',inactive:[8]}),/invalid assigned update confirmation/)
 assert.throws(()=>rest(nt,{remove:[[99,'scope_ended',[8]]],inactive:[8]}),/unknown prior update ref/)
 const y=compareRest(nt,{add:[put(null,'open','Report only.',[8])]})
 assert.deepEqual(y.snapshot.objects.find(o=>o[0]===x.snapshot.objects[0][0]),x.snapshot.objects[0])
})
test('R328 40 and 70 independent exact facts, 10 generations changing one: full native body, identities and source binding match',()=>{
 for(const count of [40,70]){
  const f=fixture(),body=Array.from({length:count},(_,i)=>'component '+i+' code [V'+i+'  Z]').join('; '),t=f.turn(readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE),[[2,tool(body)]],ASSIGNED_MODE)
  let snap=assign(t,{add:Array.from({length:count},(_,i)=>add('fact',['component '+i,i+1],[]))}).snapshot
  assert.equal(snap.objects.length,count)
  for(let k=1;k<=10;k++){
   const seq=k*10,nt=f.turn(snap,[[seq,tool('Updated component 0 code [NEW  '+k+'].')]],ASSIGNED_MODE),ref=refOf(nt,'component 0')
   const before=snap.objects.filter(o=>o[2][0]!=='component 0'),change={add:[put(ref,'fact',['component 0',1],[])]}
   const out=compareRest(nt,change);assert.equal(out.metrics.kept,count-1);assert.equal(out.metrics.retired,1);assert.deepEqual(out.snapshot.objects.filter(o=>o[2][0]!=='component 0'),before)
   assertCheckpointState({state:out.state,summary:[{type:'text',text:out.text}],authorizationContract:true,nextState:out.nextState})
   assert.throws(()=>rest(nt,change,audit,{...policy,hardBytes:40}),/hard budget/)
   const e=nativeEvidence(out);snap=readObjectSnapshot(e.session,e.rows,e.load,true,ASSIGNED_MODE)
  }
 }
})
test('R328 rest has no semantic dedup, explicitly retires changed scope/gate/target, and does not inherit Next authorization',()=>{
 const f=fixture(),t=f.turn(readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE),[[11,user('Inspect north only; report.')],[16,tool('Front [X  Y], back [X  Y], gate [Gate  A], verified f.1 and b.1.')]],ASSIGNED_MODE)
 const auth=()=>({allow:true,findings:[{req:1,authReq:1,sourceSeq:11,status:'no-cancelled-authorization-proved'}]})
 const x=assign(t,{add:[add('fact',['front',1],[]),add('fact',['back',2],[]),add('fact',['gate',3],[]),add('done',['front verified','f.1'],[16]),add('done',['back verified','b.1'],[16]),add('open','Inspect north only; report.',[11])],next:[{req:11,authReq:11,text:'Inspect north'}]},auth)
 const nt=f.turn(x.snapshot,[[43,user('Revoke north inspection and old gate; report only.')],[47,tool('New gate [Gate  B], front requested [X Y]; front f.2 not verified; last verified f.1.')]],ASSIGNED_MODE)
 const scope=priorRows(nt).find(r=>r.lane==='open').ref
 const retire=[refOf(nt,'front'),refOf(nt,'gate'),scope]
 const y=compareRest(nt,{add:[put(retire[0],'fact',['front',2],[]),put(retire[1],'fact',['gate',1],[]),put(scope,'open','Report only; north inspection and old gate revoked.',[43])]})
 assert.equal(y.snapshot.actions.length,0);assert(!y.text.includes('Gate\u0020\u0020A'))
 for(const name of ['back','back verified','front verified'])assert.deepEqual(y.snapshot.objects.find(o=>o[2]?.[0]===name),x.snapshot.objects.find(o=>o[2]?.[0]===name))
 assert.throws(()=>rest(nt,{add:[put(retire[1],'fact',['gate',999],[]),put(scope,'open','Report only.',[43])]}),/unknown exact source slot/)
 assert.throws(()=>rest(nt,{remove:[[retire[0],'invalidated',[47]],[retire[1],'invalidated',[43]]],add:[put(scope,'open','Report only.',[43])],next:[{req:43,authReq:11,text:'Read north'}]},()=>({allow:false,findings:[]})),/authorization/)
 const st=f.turn(y.snapshot,[[60,user('Allow inspection of south now.')],[62,tool('South verified [Z Z].')]],ASSIGNED_MODE)
 assert(!JSON.parse(st.blocks[1].text).requestSeqs.includes(11),'retired-only old authorization was resurrected')
 const allowed=()=>({allow:true,findings:[{req:3,authReq:3,sourceSeq:60,status:'no-cancelled-authorization-proved'}]})
 const z=compareRest(st,{add:[put(priorRows(st).find(r=>r.lane==='open').ref,'open','Allow inspection of south now.',[60]),put(null,'done',['south verified',1],[])],next:[{req:60,authReq:60,text:'Inspect south'}]},allowed)
 assert.equal(z.snapshot.actions.length,1);assert(z.snapshot.actions[0].includes('@#60'))
})

test('R329 clarification is continuation-only; new requested/unverified and prior success are separate source-bound state roles',()=>{
 const f=fixture(),t=f.turn(readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE),[[11,user('Report requested and last verified revisions separately.')],[16,tool('Module revision [v.1] requested and verified.')]],ASSIGNED_MODE)
 assert.equal(t.blocks[0].text,ASSIGNED_PROMPT);assert(!t.blocks[0].text.includes('Equal values in distinct state roles'))
 const first=assign(t,{add:[add('fact',['requested',1],[]),add('done',['last verified',1],[]),add('open','Report requested and last verified revisions separately.',[11])]})
 const nt=f.turn(first.snapshot,[[43,user('Request another check.')],[47,tool('Module revision v.2 requested; not verified.')]],ASSIGNED_MODE)
 const msg=nt.blocks[0].text;assert.equal(msg,ASSIGNED_UPDATE_PROMPT);assert(msg.includes('Equal values in distinct state roles are not duplicates.'));assert(msg.includes('does not by itself supersede a separate last successful observation'))
 assert.equal(nt.slots.size,0);assert(!JSON.parse(nt.blocks[1].text).events.some(e=>e.blocks.some(b=>b.text?.includes('v.1'))))
 const prior=first.snapshot.objects.find(x=>x[2]?.[0]==='last verified'),req=refOf(nt,'requested'),verified=refOf(nt,'last verified')
 const correct=compareRest(nt,{add:[put(req,'fact',['requested','v.2'],[47]),put(null,'open','Request another check.',[43])]})
 assert.deepEqual(correct.snapshot.objects.find(x=>x[2]?.[0]==='last verified'),prior)
 assert(correct.snapshot.objects.some(x=>x[2]?.[0]==='requested'&&x[2]?.[1]==='v.2'))
 // No new program semantic inference. The model must choose the independent
 // facts; a later explicit scope retirement can still retire an old result.
 const omitted=rest(nt,{remove:[[verified,'invalidated',[47]]],add:[put(req,'fact',['requested','v.2'],[47]),put(null,'open','Request another check.',[43])]})
 assert(!omitted.snapshot.objects.some(x=>x[2]?.[0]==='last verified'))
 const revoked=f.turn(correct.snapshot,[[60,user('Retire this entire module from this handover.')]],ASSIGNED_MODE)
 const retired=rest(revoked,{remove:revoked.prior.objects.map((_,i)=>[i+1,'scope_ended',[60]]),add:[put(null,'open','Retire this entire module from this handover.',[60])]})
 assert(!retired.snapshot.objects.some(x=>Array.isArray(x[2])));assert.equal(retired.snapshot.actions.length,0)
})

test('R331 grouping is reversible by exact lane/ordered original refs; independent equal values/labels never merge',()=>{
 const flat=[
  {ref:1,lane:'fact',body:['first','A  B'],refs:[6]},
  {ref:2,lane:'fact',body:['second','A  B'],refs:[6]},
  {ref:3,lane:'done',body:['observed','A  B'],refs:[6]},
  {ref:4,lane:'open',body:'Report only.',refs:[9,6]},
  {ref:5,lane:'open',body:'Another independent constraint.',refs:[6,9]},
  {ref:6,lane:'fact',body:['new fact','Z'],refs:[12]}
 ]
 const groups=groupAssignedPrior(flat)
 assert.equal(groups.length,5);assert.deepEqual(expandAssignedPrior(groups),flat)
 assert.deepEqual(groups.map(g=>g.lane),['done','open','open','fact','fact'])
 assert.deepEqual(groups.find(g=>g.lane==='fact'&&g.refs[0]===6).members,flat.slice(0,2).map(({ref,body})=>({ref,body})))
 assert.deepEqual(groups.filter(g=>g.lane==='open').map(g=>g.refs),[[9,6],[6,9]])
 assert.deepEqual(groups.filter(g=>g.lane==='fact').map(g=>g.refs),[[12],[6]])
})
test('R331 shared-source prior saves view bytes, retains original numeric identities and independent retirement; native state unchanged',()=>{
 const f=fixture(),p=readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE),source=Array.from({length:40},(_,i)=>'code '+i+' [V'+i+'  Z]').join('; '),t=f.turn(p,[[1,user('Report each code.')],[2,tool(source)]],ASSIGNED_MODE)
 assert.equal(t.blocks[0].text,ASSIGNED_PROMPT)
 const x=assign(t,{add:[...Array.from({length:40},(_,i)=>add('fact',['code '+i,i+1],[])),add('open','Report each code.',[1])]}),nt=f.turn(x.snapshot,[[9,user('Change only code 1; continue to report the rest.')],[10,tool('New code 1 [NEXT  X].')]],ASSIGNED_MODE)
 const e=JSON.parse(nt.blocks[1].text),flat=x.snapshot.objects.map(([,lane,body,refs],i)=>({ref:i+1,lane,body,refs}))
 assert.equal(nt.blocks[0].text,ASSIGNED_GROUPED_UPDATE_PROMPT);assert.deepEqual(expandAssignedPrior(e.previousObjects),flat)
 assert(e.previousObjects.some(g=>g.members.length===40&&g.lane==='fact'))
 assert(Buffer.byteLength(JSON.stringify(e.previousObjects))+Buffer.byteLength(ASSIGNED_GROUPED_REST_PROMPT)<Buffer.byteLength(JSON.stringify(flat))+Buffer.byteLength(ASSIGNED_REST_PROMPT))
 assert(ASSIGNED_GROUPED_UPDATE_PROMPT.includes('from: its member ref'))
 // A smaller prior must not alter the original flat wire's source-slot
 // fallback decision. Both presentations still offer the same original text.
 const limit=Buffer.byteLength(ASSIGNED_REST_PROMPT)+Buffer.byteLength(JSON.stringify({...e,previousObjects:flat}))-1
 const constrained=prepareObjectTurn({rows:[...nt.fresh].map(([seq,message])=>({seq,message})),prior:x.snapshot,controls:f.controls,getOriginal:n=>f.originals.get(n),softBytes:5000,limit,mode:ASSIGNED_MODE})
 assert.equal(constrained.blocks[0].text,ASSIGNED_GROUPED_UPDATE_PROMPT);assert.equal(constrained.slots.size,0)
 assert(JSON.parse(constrained.blocks[1].text).events.some(e=>e.blocks.some(b=>b.text==='New code 1 [NEXT  X].'&&!b.exactValues)))

 const y=compareRest(nt,{add:[put(refOf(nt,'code 1'),'fact',['code 1',1],[]),put(null,'open','Change only code 1; continue to report the rest.',[9])]})
 assert(y.snapshot.objects.some(o=>o[2]?.[0]==='code 1'&&o[2][1]==='NEXT  X'))
 for(const o of x.snapshot.objects.filter(o=>Array.isArray(o[2])&&o[2][0]!=='code 1'))assert.deepEqual(y.snapshot.objects.find(z=>z[0]===o[0]),o)
 assertCheckpointState({state:y.state,summary:[{type:'text',text:y.text}],authorizationContract:true,nextState:y.nextState})
 assert.throws(()=>rest(nt,{remove:[[999,'scope_ended',[9]]],inactive:[9]}),/unknown prior update ref/)
 assert.throws(()=>rest(nt,{add:[put(null,'fact',['bad','NO_SUCH_SOURCE'],[10]),put(null,'open','Report.',[9])]}),/unsupported exact field value/)
})
test('R331 no net view benefit uses exact previous flat contract, not extra format',()=>{
 const f=fixture(),p=readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE),t=f.turn(p,[[2,tool('One [A]')],[3,tool('Two [B]')]],ASSIGNED_MODE)
 assert.equal(t.blocks[0].text,ASSIGNED_PROMPT)
 const x=assign(t,{add:[add('fact',['one',1],[]),add('fact',['two',2],[])]}),nt=f.turn(x.snapshot,[[9,user('Report only.')]],ASSIGNED_MODE)
 assert.equal(nt.blocks[0].text,ASSIGNED_UPDATE_PROMPT)
 assert.deepEqual(JSON.parse(nt.blocks[1].text).previousObjects,x.snapshot.objects.map(([,lane,body,refs],i)=>({ref:i+1,lane,body,refs})))
})


test('R334 explicit replacement and pure removal normalize exactly without losing same-value roles or duplicating predecessor',()=>{
 const f=fixture(),t=f.turn(readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE),[[1,user('Report current and verified; inspect north only.')],[3,tool('Revision [v.1] requested and verified. Obsolete component [OLD].')]],ASSIGNED_MODE)
 const seed=assign(t,{add:[add('fact',['requested',1],[]),add('done',['verified',1],[]),add('fact',['component',2],[]),add('open','Inspect north only.',[1])]})
 const nt=f.turn(seed.snapshot,[[8,user('Suspend inspection. Retire obsolete component from handover.')],[9,tool('New requested revision [v.2], not verified.')]],ASSIGNED_MODE)
 const req=refOf(nt,'requested'),verified=refOf(nt,'verified'),component=refOf(nt,'component'),scope=priorRows(nt).find(r=>r.lane==='open').ref
 const change={add:[put(req,'fact',['requested',1],[]),put(scope,'open','Inspection suspended.',[8])],remove:[[component,'scope_ended',[8]]]}
 const r=compareRest(nt,change);assert.equal(r.metrics.replacementCount,2);assert.equal(r.metrics.pureRemovalCount,1);assert.equal(r.metrics.replacementsWithFreshEvidence,2);assert.equal(r.metrics.removalsWithFreshEvidence,1)
 assert.deepEqual(r.snapshot.objects.find(o=>o[2]?.[0]==='verified'),seed.snapshot.objects[verified-1]);assert(!r.snapshot.objects.some(o=>o[0]===seed.snapshot.objects[req-1][0]||o[0]===seed.snapshot.objects[component-1][0]));assert.equal(r.snapshot.objects.filter(o=>o[2]?.[0]==='requested').length,1)
 assert.throws(()=>rest(nt,{...change,remove:[[req,'invalidated',[9]]]}),/repeated prior update ref/)
 assert.throws(()=>rest(nt,{...change,add:[...change.add,put(req,'fact',['requested','v.2'],[9])]}),/repeated prior update ref/)
 assert.throws(()=>rest(nt,{...change,remove:[[component,'scope_ended',[3]]]}),/removal lacks fresh evidence/)
 assert.throws(()=>rest(nt,{...change,remove:[[component,'invalidated',[777]]]}),/unbound removal evidence/)
 assert.throws(()=>rest(nt,{...change,remove:[[component,'guess',[8]]]}),/invalid pure removal/)
 assert.throws(()=>rest(nt,{...change,add:[put(req,'fact',['requested','v.1'],[]),put(scope,'open','Inspection suspended.',[8])]}),/unbound object citation/)
 assert.throws(()=>rest(nt,{...change,add:[put(req,'fact',['requested','NO_SOURCE'],[9]),put(scope,'open','Inspection suspended.',[8])]}),/unsupported exact field value/)
 // Explicit pure deletion that cites a real event can still be semantically
 // wrong: the host does NOT infer or override the model's applicability.
 const wrong=rest(nt,{...change,remove:[...change.remove,[verified,'invalidated',[9]]]});assert(!wrong.snapshot.objects.some(o=>o[2]?.[0]==='verified'))
 // Conversely, a wrongly declared new object leaves the old role intact. The
 // experiment scores contradictory values but production does not dedup labels.
 const conflict=rest(nt,{...change,add:[put(null,'fact',['requested',1],[]),put(scope,'open','Inspection suspended.',[8])]});assert.equal(conflict.snapshot.objects.filter(o=>o[2]?.[0]==='requested').length,2)
})
test('R334 corrections may cite an available old source; remove-only citations do not become retained authority',()=>{
 const f=fixture(),t=f.turn(readObjectSnapshot({},[],()=>null,false,ASSIGNED_MODE),[[1,user('Inspect north only.')],[3,tool('Verified [A  B].')]],ASSIGNED_MODE)
 const seed=assign(t,{add:[add('fact',['incorrect role',1],[]),add('fact',['duplicate',1],[]),add('open','Inspect north only.',[1])]})
 const nt=f.turn(seed.snapshot,[[8,user('Stop all reads; report only.')]],ASSIGNED_MODE)
 const old=refOf(nt,'incorrect role'),duplicate=refOf(nt,'duplicate'),scope=priorRows(nt).find(r=>r.lane==='open').ref
 const q={add:[put(old,'done',['correct verified role','A  B'],[3])],remove:[[duplicate,'correction',[3]],[scope,'invalidated',[8]]]}
 const r=compareRest(nt,q,audit,[8]);assert.equal(r.metrics.replacementCount,1);assert.equal(r.metrics.replacementsWithFreshEvidence,0);assert.equal(r.metrics.pureRemovalCount,2);assert.equal(r.metrics.removalsWithFreshEvidence,1);assert.deepEqual(r.snapshot.sources.map(x=>x[0]),[3]);assert.equal(r.snapshot.actions.length,0)
 const again=f.turn(r.snapshot,[[10,user('Continue report.')]],ASSIGNED_MODE);assert(!JSON.parse(again.blocks[1].text).requestSeqs.includes(1));assert(!JSON.parse(again.blocks[1].text).requestSeqs.includes(8))
 assert.throws(()=>rest(nt,{...q,inactive:[8]}),/invalid inactive user/)
 assert.throws(()=>rest(nt,{...q,next:[{req:8,authReq:1,text:'Read north'}]},()=>({allow:false,findings:[]})),/authorization/)
})
