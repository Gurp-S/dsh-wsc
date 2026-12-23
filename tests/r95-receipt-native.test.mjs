import test from 'node:test';import assert from 'node:assert/strict';
import {originalReceiptEvents,readReceiptHistory,readReceiptHistoryFromSession} from '../lib/receipt-history.js';
import {toolResultOf} from '../lib/projection.js';
const call={seq:1,type:'assistant/message',data:{role:'assistant',content:[{type:'tool-call',id:'c',name:'read',arguments:'{"path":"a"}'}]}};
const receipt={seq:2,type:'tool/result',data:{role:'tool',source:{kind:'tool',callId:'c'},toolCallId:'c',isError:false,content:[{type:'text',text:'x'.repeat(3000)+'literal-target'}]}};
const prune={seq:3,type:'compaction/prune',data:{shadowedSeqs:[2]}};
const replacement={seq:4,type:'tool/result',sourceEventSeqs:[2],surfaceOp:{op:'replace',startSeq:2,endSeq:2},data:{...receipt.data,content:[{type:'text',text:'pruned'}]}};
const sessionFor=events=>({events,deriveEventMessage:e=>e.data});
test('R95 public async immutable snapshot, no fallback on native failure',async()=>{
 let calls=0;const s={...sessionFor([]),readEvents:async()=>{calls++;return Object.freeze([call,receipt])}};
 const r=JSON.parse((await readReceiptHistoryFromSession(s,2,{query:'literal-target'})).text);
 assert.equal(calls,1);assert.equal(r.receipt_seq,2);assert.equal(r.call_seq,1);assert.equal(r.result.match_offset_chars,3000);assert.equal(r.result.truncated,true);assert.ok(r.result.text.includes('literal-target'));
 await assert.rejects(readReceiptHistoryFromSession({...s,events:[call,receipt],readEvents:async()=>{throw Error('native read unavailable')}},2),/native read unavailable/);
 await assert.rejects(readReceiptHistoryFromSession({...s,readEvents:async()=>null},2),/snapshot unavailable/);
});
test('R95 native exact replacement, legacy alias, chained original only',()=>{
 const secondPrune={seq:5,type:'compaction/prune',data:{shadowedSeqs:[4]}};
 const second={...replacement,seq:6,sourceEventSeqs:[4],surfaceOp:{op:'replace',startSeq:4,endSeq:4}};
 const events=[call,receipt,prune,replacement,secondPrune,second];const s=sessionFor(events);
 assert.deepEqual(originalReceiptEvents(events,e=>e.data).map(e=>e.seq),[1,2]);
 assert.equal(JSON.parse(readReceiptHistory(s,2).text).receipt_seq,2);assert.throws(()=>readReceiptHistory(s,4),/unbound/);assert.throws(()=>readReceiptHistory(s,6),/unbound/);
 const legacy={...replacement,surfaceOp:{op:'replace',start:2,end:2}};assert.deepEqual(originalReceiptEvents([call,receipt,prune,legacy],e=>e.data).map(e=>e.seq),[1,2]);
});
test('R95 mixed alias conflicts, half present, wrong source and missing prune cannot hide second completion',()=>{
 for(const r of [{...replacement,surfaceOp:{op:'replace',startSeq:2,endSeq:2,start:2,end:3}},
  {...replacement,surfaceOp:{op:'replace',startSeq:2}},
  {...replacement,sourceEventSeqs:[1]},
  {...replacement,sourceEventSeqs:[2,1]}]){
  assert.throws(()=>readReceiptHistory(sessionFor([call,receipt,prune,r]),2),/unbound/);
 }
 assert.throws(()=>readReceiptHistory(sessionFor([call,receipt,replacement]),2),/unbound/);
 assert.throws(()=>readReceiptHistory(sessionFor([call,{...call,seq:0},receipt]),2),/unbound/);
 assert.throws(()=>readReceiptHistory(sessionFor([receipt,call]),2),/unbound/);
 assert.throws(()=>readReceiptHistory(sessionFor([call,receipt,{...receipt,seq:7}]),2),/unbound/);
});
