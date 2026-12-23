import test from 'node:test'
import assert from 'node:assert/strict'
import {validateLifecycle,LifecycleContractError} from '../lib/lifecycle-contract.js'
import {parseStateObject} from '../lib/reduce.js'
import {doneArchiveSinglePrompt,authorizationSinglePrompt,readSingle} from '../lib/single.js'
const ids=[1,3,4,7],map=new Map(ids.map(i=>[i,i*10]))
const limits={requestIds:ids,controlCount:7,maxRows:2,doneArchive:{sourceByReq:map,numberedCount:10},strictLifecycle:true}
const full={done:[{req:1,fact:'first done',check:0},{req:3,fact:'second done',check:2},{req:4,fact:'third done',check:3}],open:[{req:7,fact:'pending'}],omitted:[],next:[{req:7,authReq:7,text:'Report status'}],nextState:'',relations:[]}
const candidate={...full,doneArchived:[[1,0]],done:full.done.slice(-2)}
test('R79 old-order exact projection, keeps archived source and explicit check',()=>{
 const old=parseStateObject(full,{...limits,doneArchive:undefined}),next=parseStateObject(candidate,limits)
 assert.deepEqual(next,old)
 const a=validateLifecycle(candidate,limits);assert.deepEqual(a.archivedDone,[{req:1,check:0,sourceSeq:10}])
 assert.deepEqual(next.done,['req#3; second done (check #2)','req#4; third done (check #3)'])
})
test('R79 no archive needed at and below cap; zero human identities',()=>{
 for(const n of [0,1,2]){
  const x={doneArchived:[],done:full.done.slice(0,n),open:[],omitted:[],next:[],nextState:'none'}
  const local={...limits,requestIds:x.done.map(r=>r.req)}
  assert.doesNotThrow(()=>validateLifecycle(x,local))
 }
})
test('R79 malformed partitions and unsupported archive conditions decline',()=>{
 const mutations=[
  x=>delete x.doneArchived,x=>x.doneArchived.push([1,0]),x=>x.doneArchived[0]=[2,0],x=>x.doneArchived[0]=[99,0],
  x=>x.doneArchived[0]=[1,-1],x=>x.doneArchived[0]=[1,11],x=>x.doneArchived[0]=[1,'1'],x=>x.doneArchived[0]=[1,0,'fact'],
  x=>x.doneArchived[0]=[3,0],x=>x.doneArchived[0]=[7,0],x=>x.done.pop(),x=>x.done.push(full.done[0]),x=>x.doneArchived.pop(),
  x=>x.open.push({req:1,fact:'collision'}),x=>x.omitted.push({req:1,why:'collision'}),x=>x.next[0].req=1,x=>x.next[0].authReq=1,
  x=>x.done[0].check=99
 ]
 for(const mutate of mutations){const x=structuredClone(candidate);mutate(x);assert.throws(()=>validateLifecycle(x,limits),LifecycleContractError)}
 const noSource=new Map(map);noSource.delete(1)
 assert.throws(()=>validateLifecycle(candidate,{...limits,doneArchive:{sourceByReq:noSource,numberedCount:10}}),LifecycleContractError)
 for(const maxRows of [0,25,NaN])assert.throws(()=>validateLifecycle(candidate,{...limits,maxRows}),LifecycleContractError)
})
test('R79 old contract unchanged; archive only opt-in; current authorization audit exact',()=>{
 assert.doesNotThrow(()=>validateLifecycle(full,{...limits,doneArchive:undefined}))
 assert.throws(()=>validateLifecycle(candidate,{...limits,doneArchive:undefined}),LifecycleContractError)
 const gate=next=>({allow:true,findings:next.map(row=>({req:row.req,authReq:row.authReq,sourceSeq:70,status:'no-cancelled-authorization-proved'}))})
 const parsed=readSingle(JSON.stringify(candidate),{...limits,strictAuthorization:true,authorizeNext:gate})
 assert.ok(parsed);assert.equal(parsed.state.next[0],'Report status [auth u7 @#70] (承 u7)')
 const bad=()=>({allow:false,findings:[]});assert.throws(()=>readSingle(JSON.stringify(candidate),{...limits,strictAuthorization:true,authorizeNext:bad}),LifecycleContractError)
 const p=authorizationSinglePrompt(ids),q=doneArchiveSinglePrompt(p,2)
 assert.ok(!p.includes('doneArchived'));assert.ok(q.includes('doneArchived'));assert.ok(q.includes('last 2'));assert.throws(()=>doneArchiveSinglePrompt(p,0))
})
