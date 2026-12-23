import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {LifecycleContractError,validateLifecycle} from '../lib/lifecycle-contract.js'
import {SINGLE_PROMPT,lifecycleSinglePrompt,readSingle} from '../lib/single.js'
import {runSinglePass,LedgerJournal} from '../lib/nosig.js'
import {asCheckpointState} from '../lib/state.js'
import {renderCheckpointState,readCheckpointState,readNextState,assertCheckpointState,carryCheckpointState,NEXT_NONE,LIFECYCLE_NEXT_NONE,LIFECYCLE_NEXT_HEADING} from '../lib/checkpoint-state.js'
const limits={strictLifecycle:true,controlCount:4,requestIds:[1,3,4],maxRows:10}
const base=()=>({relations:[],done:[{req:1,fact:'first answer',check:0}],open:[{req:3,fact:'work remaining'}],omitted:[{req:4,why:'folded into 3'}],next:[],nextState:'none'})
const parse=x=>readSingle(JSON.stringify(x),limits).state
const throws=(x,re)=>assert.throws(()=>parse(x),e=>e instanceof LifecycleContractError&&re.test(e.message))
const stateOf=x=>asCheckpointState({done:x.done,open:x.open,next:x.next,unknown:x.unknown},{stateRows:10})
test('lifecycle prompt: three state slots, independent authorization action, explicit real human ids',()=>{
 const text=lifecycleSinglePrompt([1,3,4]);assert.match(text,/exactly one lifecycle slot: done\/open\/omitted/);assert.match(text,/Next is not a lifecycle slot/);assert.match(text,/current user authorization/);assert.match(text,/Human request IDs[^\n]+u1, u3, u4/);assert.doesNotMatch(text,/exactly one of done\/open\/next\/omitted/);assert.match(SINGLE_PROMPT,/exactly one of done\/open\/next\/omitted/)
})
test('lifecycle: distinct state/action axes (not hard-coupled to Open) and multiple actions on covered req',()=>{
 const p=base();p.next=[{req:1,text:'follow through only within approved scope'},{req:1,text:'another authorized action'},{req:'u3',text:'continue permitted work (承 u3)'}];p.nextState='';const s=parse(p);assert.equal(s.lifecycleContract,true);assert.equal(s.done.length,1);assert.equal(s.open.length,1);assert.equal(s.omitted.length,1);assert.deepEqual(s.next,['follow through only within approved scope (承 u1)','another authorized action (承 u1)','continue permitted work (承 u3)']);assert.equal(s.nextState,'')
})
test('lifecycle: goal gap, missing, duplicate and nonhuman status identities reject before parse',()=>{
 for(const [p,re] of [[{...base(),open:[{req:2,fact:'goal not human'}]},/invalid lifecycle req/],[{...base(),open:[]},/coverage incomplete/],[{...base(),open:[{req:1,fact:'duplicate'},{req:3,fact:'work'}]},/duplicate lifecycle req/],[{...base(),done:[{req:1,fact:'answer',check:-1}]},/done check/]])throws(p,re)
 assert.throws(()=>validateLifecycle(base(),{controlCount:4,maxRows:10}),/identity set missing/)
})
test('lifecycle: Next alone never supplies request lifecycle coverage; invalid refs and conflicting suffix reject',()=>{
 throws({...base(),open:[],next:[{req:3,text:'act'}],nextState:''},/coverage incomplete/)
 for(const req of [2,5,'m3','3',null])throws({...base(),next:[{req,text:'act'}],nextState:''},/lacks covered human req/)
 throws({...base(),next:[{req:3,text:'act (承 u1)'}],nextState:''},/suffix conflict/)
 throws({...base(),next:[{req:3,text:'act (承 u3) more'}],nextState:''},/suffix conflict/)
})
test('lifecycle: nextState conflict rejects, no action requires explicit declaration; duplicate exact actions reject',()=>{
 for(const nextState of ['none','unknown'])throws({...base(),next:[{req:3,text:'act'}],nextState},/next and nextState disagree/)
 throws({...base(),nextState:''},/next and nextState disagree/)
 throws({...base(),next:[{req:3,text:'act'},{req:3,text:'act'}],nextState:''},/duplicate next action/)
 const s=parse({...base(),next:[{req:1,text:'same text'},{req:3,text:'same text'}],nextState:''});assert.equal(s.next.length,2);assert.equal(parse({...base(),nextState:'unknown'}).nextState,'unknown')
})
test('lifecycle: action provenance roundtrips render and historical carry never reactivates Next',()=>{
 const parsed=parse({...base(),next:[{req:3,text:'x'.repeat(160)}],nextState:''});const state=stateOf(parsed);assert.ok(state.next[0].endsWith('(承 u3)'));const text=renderCheckpointState(state,parsed.nextState,{lifecycle:true});assert.match(text,/Next step \(current authorization; model account\)/);assert.match(text,/Open \(work remaining; not authorization\)/);const fromText=readCheckpointState(text);assert.deepEqual(fromText,state);assertCheckpointState({summary:[{type:'text',text}],state,nextState:''});assert.deepEqual(Object.keys(fromText).sort(),['done','next','open','unknown']);
 const carried=carryCheckpointState(fromText,10);assert.deepEqual(carried.next,[]);assert.ok(carried.unknown.some(row=>row.includes('Previous proposed action; current authorization unverified')));const carriedText=renderCheckpointState(carried);assert.ok(carriedText.includes(LIFECYCLE_NEXT_HEADING));assert.equal(readNextState(carriedText),'unknown');assert.equal(readCheckpointState(carriedText).next.length,0)
 assert.equal(readCheckpointState(text.replace(' (承 u3)','')),null)
 assert.equal(readCheckpointState(text.replace(LIFECYCLE_NEXT_HEADING,LIFECYCLE_NEXT_HEADING+'\n- '+LIFECYCLE_NEXT_NONE)),null)
})
test('lifecycle: new no-authorization marker distinct and legacy parser/renderer stays compatible',()=>{
 const parsed=parse(base());const state=stateOf(parsed);const modern=renderCheckpointState(state,'none',{lifecycle:true});assert.match(modern,/None \(no currently authorized action\)/);assert.equal(readNextState(modern),'none');assertCheckpointState({summary:[{type:'text',text:modern}],state,nextState:'none'});
 const legacy=renderCheckpointState(state,'none');assert.ok(legacy.includes(NEXT_NONE));assert.equal(readNextState(legacy),'none');assert.deepEqual(readCheckpointState(legacy),state)
 const old=readSingle(JSON.stringify({done:[],open:[{req:3,fact:'legacy'}],next:[{text:'old action without req'}],nextState:'none'}),{controlCount:4});assert.deepEqual(old.state.next,['old action without req']);assert.equal(old.state.nextState,'')
})
const messages=[{role:'user',content:[{type:'text',text:'A'}]},{role:'user',source:{kind:'goal'},content:[{type:'text',text:'goal round'}]},{role:'user',content:[{type:'text',text:'B'}]},{role:'user',content:[{type:'text',text:'C'}]}]
const labels=[1,undefined,3,4]
const callOpts={...limits,stateRows:10,relationsCap:30,labelOf:m=>labels[messages.indexOf(m)],seqOf:m=>10+messages.indexOf(m)}
test('lifecycle: actual single-pass writer seam uses strict prompt and emits identity through parser',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wsc-lifecycle-'));try{const j=new LedgerJournal(path.join(dir,'j.jsonl'));let calls=0;const result=await runSinglePass(messages,j,{...callOpts,callModel:async (numbered,prior,prompt)=>{calls++;assert.match(numbered.text,/\[u1 m1 user\]/);assert.match(numbered.text,/\[m2 user\]/);assert.match(numbered.text,/\[u3 m3 user\]/);assert.match(prompt,/Human request IDs[^\n]+u1, u3, u4/);return JSON.stringify({...base(),next:[{req:3,text:'authorized action'}],nextState:''})}});assert.equal(calls,1);assert.equal(result.attempted,1);assert.equal(result.single.lifecycleContract,true);assert.deepEqual(result.single.next,['authorized action (承 u3)']);assert.equal(j.entries().length,0)}finally{fs.rmSync(dir,{recursive:true,force:true})}
})
test('lifecycle: actual single-pass writer seam rejects conflicted raw contract with one mock call and no ledger commit',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wsc-lifecycle-'));try{const j=new LedgerJournal(path.join(dir,'j.jsonl'));let calls=0;const bad={...base(),relations:[{key:'a#b',text:'A',cites:[1]}],next:[{req:3,text:'action'}],nextState:'none'};await assert.rejects(()=>runSinglePass(messages,j,{...callOpts,callModel:async()=>{calls++;return JSON.stringify(bad)}}),/next and nextState disagree/);assert.equal(calls,1);assert.equal(j.entries().length,0)}finally{fs.rmSync(dir,{recursive:true,force:true})}
})
test('lifecycle: RC production engine strict default wiring fails closed outside covered single path',()=>{
 const engine=fs.readFileSync(new URL('../engine.js',import.meta.url),'utf8'),config=fs.readFileSync(new URL('../index.js',import.meta.url),'utf8');assert.match(config,/nosigLifecycleActions: live\(z.boolean\(\), true\)/);assert.match(engine,/strictLifecycle: lifecycleMode/);assert.match(engine,/no legacy fallback/);assert.match(engine,/experimental lifecycle requires single-pass region/);assert.match(engine,/validated action identity lost during state projection/)
})
