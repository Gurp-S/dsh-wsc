import assert from 'node:assert/strict'
import {selectCompactableRange, inspectTurnBoundary} from '../lib/range.js'
const records = [
 ['request/header'],['turn/start',1],['user/message'],['assistant/message'],['turn/end',1],
 ['turn/start',2],['user/message'],['assistant/message'],['turn/end',2],
 ['turn/start',2],['user/message'],['assistant/message'],['turn/end',2],
].map(([type,turn],seq)=>({seq,type,data:turn===undefined?{}:{turn}}))
function run({events=records,nodes=[2,3,6,7,10,11],costs=[40,40,24,100,30,30],retain=100,align=true,floor=0,balance=()=>true}={}){
 const session={events,surface:{nodes},eventAt:seq=>events.find(e=>e.seq===seq)}
 return selectCompactableRange(session,{nodes:nodes.map((seq,i)=>({seq,tokens:costs[i]}))},retain,balance,align,floor)
}
assert.deepEqual(run({align:false}),{start:2,end:6,tokens:104})
const a=run();assert.equal(a.end,3);assert.equal(a.tokens,80);assert.equal(a.boundaryAlignment.reason,'aligned');assert.equal(a.boundaryAlignment.extraRetainedTokens,24);assert.equal(a.boundaryAlignment.actualSplit,false)
assert.equal(run({floor:81}).boundaryAlignment.reason,'reclaim-floor')
assert.equal(run({floor:80}).boundaryAlignment.reason,'aligned')
assert.equal(run({costs:[40,40,101,100,30,30]}).boundaryAlignment.reason,'extra-retain-budget')
assert.equal(run({balance:(_session,seq)=>seq!==6}).boundaryAlignment.reason,'tool-pairing')
assert.equal(run({retain:60}).boundaryAlignment.reason,'already-separated')
assert.equal(inspectTurnBoundary(records,7,10).split,false) // reused numerical turn label
assert.equal(inspectTurnBoundary(records.slice(0,8),6,7).closed,false)
assert.equal(inspectTurnBoundary(records.filter(e=>e.seq!==5),6,7).split,null)
assert.equal(inspectTurnBoundary(records.map(e=>e.seq===8?{...e,data:{turn:99}}:e),6,7).split,null)
assert.equal(run({events:records.filter(e=>e.seq!==5)}).boundaryAlignment.reason,'unproved-envelope')
const partial=records.slice(0,8).concat([{seq:8,type:'assistant/message',data:{}},{seq:9,type:'turn/end',data:{turn:2}},{seq:10,type:'turn/start',data:{turn:3}},{seq:11,type:'user/message',data:{}},{seq:12,type:'assistant/message',data:{}},{seq:13,type:'turn/end',data:{turn:3}}])
assert.equal(run({events:partial,nodes:[2,3,7,8,11,12]}).boundaryAlignment.reason,'first-message-unavailable')
assert.equal(run({events:records.slice(0,8)}).boundaryAlignment.reason,'unclosed-turn')
assert.equal(run({nodes:[6,7,10,11],costs:[24,100,30,30]}).boundaryAlignment.reason,'first-message-unavailable')
console.log('R109 range contract: 16 checks passed')
