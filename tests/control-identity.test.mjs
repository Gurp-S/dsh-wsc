import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {LedgerJournal} from '../lib/nosig.js'
import {goalObjective,engineState} from '../lib/state.js'
import {messageText,toolResultOf} from '../lib/projection.js'
import {requirementBoard} from '../lib/requirement-board.js'
import {collectNosigControlEntries as entries} from '../lib/control-identity.js'
const row=(seq,text,kind='user')=>({seq,message:{role:'user',source:{kind},content:[{type:'text',text}]}})
const withFile=(fn)=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'wsc-control-test-'));try{return fn(path.join(d,'session.jsonl'))}finally{fs.rmSync(d,{recursive:true,force:true})}}
const seqs=(xs)=>xs.map(x=>x.seq)
const reopen=(file,session='s',prior=true)=>new LedgerJournal(file).load().beginControlIdentity(session,{hasPriorCheckpoint:prior})
test('control identity: same wording at different addresses survives actual reload, same address is idempotent',()=>withFile(file=>{
 let j=reopen(file,'s',false)
 assert.deepEqual(seqs(entries([row(100,'repeat'),row(101,'repeat'),row(102,'other')],j)),[100,101,102])
 const bytes=fs.readFileSync(file);j.addControl('repeat',100);assert.deepEqual(fs.readFileSync(file),bytes)
 j=reopen(file);assert.deepEqual(seqs(j.controlRows),[100,101,102]);assert.equal(j.controls.length,3);assert.equal(j.controlSeqs.has('repeat'),false)
 assert.deepEqual(seqs(entries([row(103,'new')],j)),[100,101,102,103]);assert.deepEqual(seqs(reopen(file).controlRows),[100,101,102,103])
}))
test('control identity: same event conflicting text fails before any row writes',()=>withFile(file=>{
 const j=reopen(file,'s',false);entries([row(100,'repeat')],j);const bytes=fs.readFileSync(file)
 assert.throws(()=>entries([row(101,'first new'),row(100,'conflict')],j),/conflicting text/)
 assert.deepEqual(fs.readFileSync(file),bytes);assert.deepEqual(seqs(j.controlRows),[100]);assert.throws(()=>j.addControl('other',100),/conflicting text/)
}))
test('control identity: disk reload rejects a same-address conflicting op',()=>withFile(file=>{
 const j=reopen(file,'s',false);j.addControl('first',100)
 fs.appendFileSync(file,JSON.stringify({op:'control',identityVersion:2,text:'other',seq:100})+'\n')
 assert.throws(()=>new LedgerJournal(file).load(),/conflicting text/)
}))
test('control identity: old anonymous and addressed text never merge, old journal cannot migrate automatically',()=>withFile(file=>{
 fs.writeFileSync(file,[{op:'control',text:'legacy'},{op:'control',text:'legacy',seq:100},{op:'control',text:'legacy',seq:101}].map(JSON.stringify).join('\n')+'\n')
 const bytes=fs.readFileSync(file);const j=new LedgerJournal(file).load();assert.deepEqual(seqs(j.controlRows),[null,100,101]);assert.equal(j.controlSeqs.has('legacy'),false)
 assert.throws(()=>j.beginControlIdentity('s',{hasPriorCheckpoint:true}),/verified rebuild/);assert.deepEqual(fs.readFileSync(file),bytes)
}))
test('control identity: missing marker with existing checkpoint refuses before write; session marker isolates files',()=>withFile(file=>{
 assert.throws(()=>reopen(file,'s',true),/verified rebuild/);assert.equal(fs.existsSync(file),false)
 reopen(file,'s',false);assert.throws(()=>reopen(file,'another',true),/session mismatch/)
}))
test('control identity: malformed journal and write failure do not publish controls',()=>withFile(file=>{
 fs.writeFileSync(file,'{broken\n');assert.throws(()=>reopen(file,'s',false),/malformed/)
 fs.unlinkSync(file);const j=reopen(file,'s',false);j.storage.writeFailed=true
 assert.throws(()=>entries([row(100,'request')],j),/write failed/)
}))
test('control identity: first addressed rows do not require legacy text and missing prior identity stays rejected',()=>withFile(file=>{
 assert.throws(()=>reopen(file,'s',true),/verified rebuild/);
 const j=reopen(file,'s',false);
 assert.deepEqual(seqs(entries([row(100,'same')],j)),[100]);
 assert.deepEqual(seqs(entries([row(101,'same')],j)),[100,101]);
 const bytes=fs.readFileSync(file);
 assert.throws(()=>entries([row(undefined,'unaddressed')],j),/invalid event address/);
 assert.deepEqual(fs.readFileSync(file),bytes);
}))
test('control identity: fallback state binds served duplicate to its own ordinal and later receipt interval',()=>{
 const controls=['Edit src/a.js','Edit src/a.js'];const controlEntries=[{text:controls[0],seq:10},{text:controls[1],seq:20}]
 const receipt={path:'src/a.js',edit:15,editSeq:15,check:16,checkSeq:16,result:'pass 1',editText:'new code',summary:{kind:'summary',pass:1,fail:0}}
 const state=engineState([],[],[receipt],{controls,controlEntries,served:[2]})
 assert.ok(state.unknown.some(x=>x.includes('req#2')));assert.ok(!state.done.some(x=>x.includes('req#')))
 const pending=engineState([],[],[],{controls,controlEntries,served:[]})
 assert.ok(pending.unknown.some(x=>x.includes('req#2')));assert.ok(!pending.unknown.some(x=>x.includes('req#1')))
})
test('control identity: requirement board preserves explicit original ordinal and later address',()=>{
 const a=requirementBoard([{text:'Update src/a.js',seq:20,number:7}],[{path:'src/a.js',edit:15,check:16}]);assert.deepEqual(a.missing,[7]);assert.equal(a.covered,0)
})


import {validateControlHistory} from '../lib/control-identity.js'
const ev=(seq,text,kind='user')=>({seq,type:'user/message',data:row(seq,text,kind).message})
const neutral=(seq)=>({seq,type:'tool/result',data:{message:{role:'tool',content:[{type:'text',text:'test result'}]}}})
const comp=(seq,shadowedSeqs,type='compaction/summary')=>({seq,type,data:{shadowedSeqs}})
const deriveEventMessage=(e)=>e.data?.message??e.data
const strict=(events,rows,options={})=>validateControlHistory(events,deriveEventMessage,rows,{throughSeq:100,hasPriorCheckpoint:true,...options})
const ctl=(seq,text)=>({seq,text})
test('control history: actual host-shaped prior summaries; sorted source addresses, repeated shadowed event, uncommitted true row',()=>{
 const events=[comp(40,[20,10,30]),ev(30,'new'),neutral(20),ev(10,'same'),ev(50,'same'),comp(60,[50,10,40]),ev(70,'unpublished retry')].reverse()
 const rows=[ctl(10,'same'),ctl(30,'new'),ctl(50,'same'),ctl(70,'unpublished retry')]
 assert.doesNotThrow(()=>strict(events,rows))
 assert.throws(()=>strict(events,rows.slice(0,2)),/published source control missing/)
 assert.throws(()=>strict(events,[rows[1],rows[0],rows[2]]),/out of order/)
 assert.throws(()=>strict(events,[rows[0],{seq:70,text:'not original'}]),/not the matching original/)
 assert.throws(()=>strict(events,[]),/published source control missing/)
})
test('control history: tool-only summary/prune is legal; true pruned control cannot be dropped',()=>{
 const events=[neutral(10),comp(20,[10],'compaction/prune'),neutral(30),comp(40,[20,30])]
 assert.doesNotThrow(()=>strict(events,[]))
 assert.doesNotThrow(()=>strict(events.slice(0,2),[],{hasPriorCheckpoint:false}))
 const pruned=[ev(10,'user request'),comp(20,[10],'compaction/prune')]
 assert.throws(()=>strict(pruned,[],{hasPriorCheckpoint:false}),/published source control missing/)
 assert.doesNotThrow(()=>strict(pruned,[ctl(10,'user request')],{hasPriorCheckpoint:false}))
})
test('control history: unavailable history, missing original source and invalid summary addresses reject',()=>{
 assert.throws(()=>strict([ev(10,'a')],[ctl(10,'a')]),/prior checkpoint history unavailable/)
 assert.throws(()=>strict([comp(20,[10])],[]),/original source event missing/)
 assert.throws(()=>strict([ev(10,'a'),comp(20,[25])],[ctl(10,'a')]),/source addresses unavailable or invalid/)
 assert.throws(()=>strict([ev(10,'a'),comp(20,undefined)],[ctl(10,'a')]),/source addresses unavailable or invalid/)
 const e=ev(10,'a');delete e.data.source
 assert.throws(()=>strict([e,comp(20,[10])],[]),/original user origin unavailable/)
})
test('control history: future events beyond selected end never satisfy prior identity',()=>{
 assert.throws(()=>strict([ev(10,'a'),comp(20,[10]),ev(120,'future')],[ctl(10,'a'),ctl(120,'future')]),/original source event missing/)
})

