import test from 'node:test';import assert from 'node:assert/strict';
import {compactHistoryPage} from '../lib/history-page-view.js';
import {read,canonicalJson,digest,sha256Bytes} from '../lib/evidence.js';
const message={id:'source-id',role:'tool',toolCallId:'call-a',isError:true,source:{kind:'tool',callId:'call-a',toolName:'read'},content:[{type:'text',text:'中🙂'.repeat(1000)}]};
const store={sessionId:'s',sourceRow:()=>({payload:message,digest:digest(message),kind:'message'})};
const r=read(store,()=>true,7,{offset:0,limit:256});
const suffix='\n'+r.content+'\n[bytes '+r.offset+'-'+(r.offset+r.length)+' of '+r.total_bytes+']\n[read_sha256='+r.read_sha256+'; object_sha256='+r.object_sha256+']';
const evidence={result:r,text:suffix},adjacentSuffix='\n↳ tool result #8: separate result';
test('R94 compact only duplicate preview; exact page, independent event and error, adjacent preserved',()=>{
 const ordinary=message.content[0].text+adjacentSuffix+suffix;
 const got=compactHistoryPage({ordinary,evidence,message,seq:7,adjacentSuffix});
 assert.ok(got.length<ordinary.length);const header=JSON.parse(got.slice('[evidence page '.length,got.indexOf(']\n')));assert.equal(header.seq,7);assert.equal(header.role,'tool');assert.equal(header.tool_call_id,'call-a');assert.equal(header.is_error,true);assert.deepEqual(header.source,message.source);assert.equal(header.next_offset,r.offset+r.length);assert.equal(header.eof,false);
 assert.ok(got.endsWith(adjacentSuffix+suffix));assert.equal(sha256Bytes(Buffer.from(r.content)),r.read_sha256);
});
test('R94 exact byte positive gate, malformed/missing sources fail to ordinary, no preview suppression',()=>{
 const ordinary='short'+suffix;
 assert.equal(compactHistoryPage({ordinary,evidence,message,seq:7}),ordinary);
 assert.equal(compactHistoryPage({ordinary:'old',evidence,message,seq:8}),'old');
 assert.equal(compactHistoryPage({ordinary:'old',evidence,message:null,seq:7}),'old');
});
