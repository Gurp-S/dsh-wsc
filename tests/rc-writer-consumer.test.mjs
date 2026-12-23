import assert from 'node:assert/strict'
import {authorizationSinglePrompt, omitUnusedSingleFields, readSingle} from '../lib/single.js'
import {verifyExtraction,runSinglePass} from '../lib/nosig.js'
import {prepareActionAuthorization} from '../lib/action-epoch-v2.js'
const original=authorizationSinglePrompt([1,2]),lean=omitUnusedSingleFields(original)
for(const k of ['"intent":','"headline":','"headline_req":','"serves":','Intent — newest request:'])assert.ok(original.includes(k)&&!lean.includes(k))
for(const k of ['"relations":','"cites":','"done":','"open":','"omitted":','"next":','"authReq":','"nextState":','Human request IDs','currently authorized action','The current value wins:'])assert.ok(lean.includes(k))
assert.throws(()=>omitUnusedSingleFields(lean),/contract mismatch/)
const events=[{type:'turn/start',data:{turn:1}},{type:'user/message',data:{}},{type:'assistant/message',data:{turn:1}},{type:'turn/end',data:{turn:1}},{type:'turn/start',data:{turn:2}},{type:'user/message',data:{}},{type:'assistant/message',data:{turn:2}},{type:'turn/end',data:{turn:2}},{type:'turn/start',data:{turn:3}},{type:'user/message',data:{}}].map((e,seq)=>({...e,seq}))
const proof=prepareActionAuthorization({events,deriveEventMessage:e=>e.type==='user/message'?{role:'user',source:{kind:'user'}}:null,boundary:{end:6,watermark:9,nextRetained:9},controlRows:[{seq:1,text:'record x'},{seq:5,text:'run test.js'}]})
const limits={strictAuthorization:true,strictLifecycle:true,controlCount:2,requestIds:[1,2],maxRows:10,authorizeNext:proof.audit}
const rich={relations:[{key:'test.js#count',text:'test.js count=7',cites:[1],serves:[1,2]}],done:[{req:1,fact:'count=7',check:1}],open:[{req:2,fact:'test pending'}],omitted:[],next:[{req:2,authReq:2,text:'Run test.js'}],nextState:'',intent:{req:2,goal:'legacy intent',constraint:'legacy constraint'},headline:'legacy headline',headline_req:2}
const compact=structuredClone(rich);delete compact.intent;delete compact.headline;delete compact.headline_req;delete compact.relations[0].serves
const a=readSingle(JSON.stringify(rich),limits),b=readSingle(JSON.stringify(compact),{...limits,omitUnusedWriterFields:true}),old=readSingle(JSON.stringify(rich),{...limits,omitUnusedWriterFields:true})
const meaningful=x=>Object.fromEntries(Object.entries(x).filter(([k])=>k!=='intent'))
assert.deepEqual(meaningful(a.state),meaningful(b.state))
assert.deepEqual(a.state.next,['Run test.js [auth u2 @#5] (承 u2)'])
assert.deepEqual(meaningful(old.state),meaningful(b.state))
assert.deepEqual(old.unusedWriterFields,{topLevel:3,relationServes:1})
assert.deepEqual(b.unusedWriterFields,{topLevel:0,relationServes:0})
const numbered={items:[{index:1,seq:2,role:'tool',text:'test.js count=7'}]}
const verify=x=>verifyExtraction({entries:x.relations},numbered,{mode:'literal',entries:30,stableSourceAddresses:true})
assert.deepEqual(verify(a),verify(b));assert.equal(verify(b).entries[0].sourceSeq,2)
const invalid=structuredClone(compact);invalid.next[0].authReq=3
assert.throws(()=>readSingle(JSON.stringify(invalid),{...limits,omitUnusedWriterFields:true}))
invalid.next[0].authReq=2;invalid.open=[]
assert.throws(()=>readSingle(JSON.stringify(invalid),{...limits,omitUnusedWriterFields:true}))
assert.equal(readSingle(JSON.stringify(compact).replace('"nextState":"",','"nextState":"",'),{...limits,omitUnusedWriterFields:true}).state.next.length,1)
assert.equal(readSingle(JSON.stringify(compact).replace('"nextState":""','"nextState":"","nextState":"none"'),{...limits,omitUnusedWriterFields:true}),null)
await assert.rejects(runSinglePass([], {order:0}, {omitUnusedWriterFields:true,callModel:async()=>{throw Error('unexpected call')}}),/requires strict lifecycle/)
console.log('R110 consumer contract, real authorization source, exact relation identity, compatibility and rejection checks passed')
