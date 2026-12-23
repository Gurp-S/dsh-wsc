import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadEvidence,loadEvidenceAt,sessionStore,read,digest } from '../lib/evidence.js'
function fixture(fn){
 const home=mkdtempSync(join(tmpdir(),'wsc-evidence-at-'))
 const dir=join(home,'wsc','evidence');mkdirSync(dir,{recursive:true})
 const id='fixture/sess',file=join(dir,'fixture_sess.jsonl')
 try{return fn({home,id,file})}finally{rmSync(home,{recursive:true,force:true})}
}
const row=(seq,digest='hash-'+seq)=>({seq,digest,bytes:seq,observedAt:'中文😀'})
const json=x=>JSON.stringify(x)
function same(home,id,seq){
 const expected=loadEvidence(home,id).get(seq),index=loadEvidenceAt(home,id,seq)
 assert.deepEqual(index.get(seq),expected)
 assert.equal(index.size,expected===undefined?0:1)
}
test('direct evidence grant has exact newest-valid-row semantics for small, corrupt, CRLF and unframed logs',()=>fixture(({home,id,file})=>{
 writeFileSync(file,[json(row(0)),json(row(1)),json({seq:1,digest:null}),'{truncated',json(row(1,'last'))].join('\r\n'))
 for(const seq of [0,1,2,-1])same(home,id,seq)
 appendFileSync(file,'\n'+json(row(1,'new'))+'\n');same(home,id,1)
 assert.equal(loadEvidenceAt(home,id,1).get(1).digest,'new')
}))
test('large reverse scan matches full map across chunk boundaries, duplicate addresses and Unicode',()=>fixture(({home,id,file})=>{
 const rows=Array.from({length:5000},(_,i)=>json(row(i)))
 rows.splice(172,0,'', '{malformed', json({seq:9,digest:null}))
 rows.push(json(row(122,'最新😀')),json(row(4999,'最后无LF')))
 writeFileSync(file,rows.join('\n'))
 assert.ok(statSync(file).size>65_536)
 for(const seq of [0,1,122,172,799,1500,2500,4998,4999,5000,-1])same(home,id,seq)
 // Force line assembly across a chunk; CRLF, invalid UTF8 and valid trailing line.
 appendFileSync(file,Buffer.concat([Buffer.from('\n'),Buffer.from([0xff]),Buffer.from('\n'+json(row(0,'最新CRLF'))+'\r\n')]))
 for(const seq of [0,122,4999,5001])same(home,id,seq)
 // A long abnormal line must take full fallback, not drop an otherwise valid grant.
 appendFileSync(file,json({...row(9999,'giant'),observedAt:'字'.repeat(100_000)})+'\n')
 same(home,id,9999);same(home,id,0)
 // File revision changes must be observed fresh, including same-length rewrites and truncation.
 writeFileSync(file,json(row(122,'new-A'))+'\n');same(home,id,122)
 writeFileSync(file,json(row(122,'new-B'))+'\n');assert.equal(loadEvidenceAt(home,id,122).get(122).digest,'new-B')
 assert.equal(loadEvidenceAt(home,id,4999).size,0)
}))
test('target grant does not bypass canonical payload integrity or authorization',()=>fixture(({home,id,file})=>{
 const message={id:'tool-source',role:'tool',source:{kind:'tool',callId:'c'},content:[{type:'text',text:'中文😀原文'}]}
 const payload=digest(message),event={seq:42,type:'tool/result'}
 const session={id,eventAt:n=>n===42?event:undefined,deriveEventMessage:e=>e===event?message:null}
 writeFileSync(file,Array.from({length:4000},(_,i)=>json(row(i))).join('\n')+'\n'+json(row(42,payload))+'\n')
 let x=sessionStore(session,loadEvidenceAt(home,id,42),()=>''),r=read(x.store,x.access,42)
 assert.equal(r.object_sha256,payload);assert.equal(r.read_sha256,payload)
 assert.throws(()=>read(x.store,x.access,43),/Permission denied: source/)
 appendFileSync(file,json(row(42,'new mismatching digest'))+'\n')
 x=sessionStore(session,loadEvidenceAt(home,id,42),()=>'')
 assert.throws(()=>read(x.store,x.access,42),/source_integrity_mismatch/)
}))
