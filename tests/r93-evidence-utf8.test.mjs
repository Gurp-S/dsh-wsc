import test from 'node:test';import assert from 'node:assert/strict';
import {canonicalJson,digest,read,sha256Bytes} from '../lib/evidence.js';
const payload={role:'tool',content:[{type:'text',text:'A中🙂é𝄞B e\u0301\u0000\n\ud800'}]},whole=Buffer.from(canonicalJson(payload));
const row={payload,digest:digest(payload),kind:'message'},store={sessionId:'public-fixture',sourceRow:()=>row};const allow=()=>true;
test('R93 exhaustive accepted byte pages always exact and nonempty before EOF',()=>{
 let success=0,rejected=0;
 for(let offset=0;offset<=whole.length;offset++)for(let limit=1;limit<=8;limit++){
  try{const r=read(store,allow,1,{offset,limit}),b=Buffer.from(r.content);
   assert.ok(b.equals(whole.subarray(offset,offset+r.length)));assert.equal(b.length,r.length);assert.equal(r.read_sha256,sha256Bytes(b));assert.equal(r.object_sha256,row.digest);assert.ok(r.length<=limit);assert.ok(r.length>0||offset===whole.length);success++;
  }catch(e){assert.match(e.message,/page_offset_not_utf8_boundary|page_limit_too_small_for_utf8/);rejected++}
 }
 assert.ok(success&&rejected);
});
test('R93 full UTF8 traversal across small ranges, zero EOF and invalid offsets reject',()=>{
 for(const limit of [4,5,7,8,17,4096]){
  let offset=0;const parts=[];while(offset<whole.length){const r=read(store,allow,1,{offset,limit});parts.push(Buffer.from(r.content));offset+=r.length}
  assert.ok(Buffer.concat(parts).equals(whole));
 }
 const start=whole.indexOf(Buffer.from('中'));
 assert.throws(()=>read(store,allow,1,{offset:start+1,limit:4}),/boundary/);
 assert.throws(()=>read(store,allow,1,{offset:start,limit:1}),/too_small/);
 assert.throws(()=>read(store,allow,1,{offset:whole.length+1,limit:4}),/invalid_page_offset/);
 assert.throws(()=>read(store,allow,1,{limit:0}),/invalid_limit/);
 assert.throws(()=>read(store,allow,1,{offset:Number.MAX_SAFE_INTEGER+1}),/invalid_offset/);
 const eof=read(store,allow,1,{offset:whole.length,limit:4});assert.equal(eof.length,0);assert.equal(eof.read_sha256,sha256Bytes(Buffer.alloc(0)));
 assert.equal(read(store,allow,1,{offset:start}).content,whole.subarray(start).toString());
 const full=read(store,allow,1);assert.equal(full.read_sha256,full.object_sha256);assert.ok(Buffer.from(full.content).equals(whole));
});
test('R93 permission checks before and after, integrity remains fail closed',()=>{
 assert.throws(()=>read(store,()=>false,1,{limit:4}),/Permission denied/);
 let calls=0;assert.throws(()=>read(store,()=>++calls===1,1,{limit:4}),/Permission denied/);assert.equal(calls,2);
 assert.throws(()=>read({...store,sourceRow:()=>({...row,digest:'wrong'})},allow,1,{limit:4}),/integrity/);
});
