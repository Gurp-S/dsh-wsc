import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {proveLegacyMigration,stageLegacyMigration,syncMigrationDirectory} from '../lib/control-migration.js'
import {LedgerJournal} from '../lib/nosig.js'
import {renderCheckpointState} from '../lib/checkpoint-state.js'
import {validateControlHistory} from '../lib/control-identity.js'
const control=(seq,text)=>({seq,type:'user/message',data:{message:{role:'user',id:'u'+seq,source:{kind:'user'},content:[{type:'text',text}]}}})
const derive=e=>e.data.message
const tx=(start,sh,texts,state={done:['req#1 verified'],open:['req#2 pending'],next:[],unknown:[]})=>{
 const id='c'+start,summary=[{type:'text',text:'User requirements (verbatim; session log; authoritative over workspace):\n'+texts.map((t,i)=>`${i+1}. "${t}"`).join('\n')+'\n\n'+renderCheckpointState(state,'none')}]
 return [{seq:start,type:'compaction/start',data:{compactionId:id,turn:null}},
 {seq:start+1,type:'compaction/summary',data:{compactionId:id,shadowedSeqs:sh,shadowedRange:{start:sh[0],end:sh.at(-1)},summary}},
 {seq:start+2,type:'user/message',data:{message:{role:'user',id:'cp'+start,source:{kind:'compact-checkpoint',compactionId:id},content:[{type:'text',text:'Fixture preamble\n\n<compacted-summary>'},...summary,{type:'text',text:'</compacted-summary>'}]}},surfaceOp:{op:'replace',startSeq:sh[0],endSeq:sh.at(-1)},sourceEventSeqs:[start,start+1,...sh]},
 {seq:start+3,type:'compaction/end',data:{compactionId:id,turn:null}}]
}
const same='保留相同字面但独立身份'
const other='请暂停并报告'
const fourth='明确完成报告'
const rel={op:'add',entry:{id:'L1',rev:1,text:'fixture fact',kind:'fact',order:1,seq:2,covers:[2],sourceSeq:2,cites:[2]}}
const fixture=()=>({sessionId:'synthetic-session',events:[control(1,same),control(2,same),...tx(3,[1,2],[same,same])],deriveEventMessage:derive,throughSeq:6,legacyBytes:Buffer.from(JSON.stringify({op:'control',text:same,seq:1})+'\n'+JSON.stringify(rel)+'\n')})
test('recover missing duplicate using exact published source addresses and preserve existing refs bytewise',()=>{
 const f=fixture(),p=proveLegacyMigration(f);assert.deepEqual(p.controls.map(e=>e.seq),[1,2]);assert.equal(p.missingRecovered,1);assert.ok(p.output.includes(Buffer.from(JSON.stringify(rel)+'\n')))
})
test('staging is non-destructive, no-clobber, reload idempotent, and two-cycle authoritative identities 4/4',()=>{
 const dir=mkdtempSync(join(tmpdir(),'wsc-migration-'));try{
 const f=fixture(),legacyFile=join(dir,'legacy.jsonl'),destinationFile=join(dir,'candidate.jsonl');writeFileSync(legacyFile,f.legacyBytes)
 assert.equal(stageLegacyMigration({...f,legacyFile,destinationFile}).reused,false);const before=readFileSync(destinationFile)
 assert.equal(stageLegacyMigration({...f,legacyFile,destinationFile}).reused,true);assert.deepEqual(readFileSync(destinationFile),before);assert.deepEqual(readFileSync(legacyFile),f.legacyBytes)
 const j=new LedgerJournal(destinationFile).load();j.beginControlIdentity(f.sessionId,{hasPriorCheckpoint:true});assert.deepEqual(j.controlRows.map(r=>r.seq),[1,2]);assert.deepEqual(j.entries()[0].covers,[2]);j.addControl(other,7);j.addControl(fourth,8)
 const next=new LedgerJournal(destinationFile).load();next.beginControlIdentity(f.sessionId,{hasPriorCheckpoint:true})
 assert.deepEqual(next.controlRows.map(r=>r.seq),[1,2,7,8]);const events=[...f.events,control(7,other),control(8,fourth),...tx(9,[5,7,8],[same,same,other,fourth])]
 validateControlHistory(events,derive,next.controlRows,{hasPriorCheckpoint:true,throughSeq:12});assert.deepEqual(readFileSync(legacyFile),f.legacyBytes)
 // Once new output advances, staging cannot replace it; rollback is old file.
 assert.throws(()=>stageLegacyMigration({...f,legacyFile,destinationFile}),/existing destination differs/)
 }finally{rmSync(dir,{recursive:true,force:true})}
})
test('refuse previously collapsed/renumbered checkpoint; preserve original',()=>{
 const f=fixture();f.events.splice(2,4,...tx(3,[1,2],[same]));assert.throws(()=>proveLegacyMigration(f),/ordinal mapping/)
 const dir=mkdtempSync(join(tmpdir(),'wsc-migration-'));try{const legacyFile=join(dir,'legacy'),destinationFile=join(dir,'new');writeFileSync(legacyFile,f.legacyBytes);assert.throws(()=>stageLegacyMigration({...f,legacyFile,destinationFile}),/ordinal mapping/);assert.equal(existsSync(destinationFile),false);assert.deepEqual(readFileSync(legacyFile),f.legacyBytes)}finally{rmSync(dir,{recursive:true,force:true})}
})
test('refuse unaddressed ambiguous same wording and wrong addressed original',()=>{const f=fixture();for(const bad of [{op:'control',text:same},{op:'control',text:'wrong',seq:1},{op:'control',text:same,seq:99}])assert.throws(()=>proveLegacyMigration({...f,legacyBytes:Buffer.from(JSON.stringify(bad)+'\n')}),/ambiguous|exact published source/)})
test('refuse absent history, malformed journal, unknown op, duplicate address, future retry',()=>{
 const f=fixture();for(const [event,pattern] of [[tx(3,[1,99],[same,same]),/unverified published/],[tx(3,[1,1],[same,same]),/unverified published/]])assert.throws(()=>proveLegacyMigration({...f,events:[...f.events.slice(0,2),...event]}),pattern)
 assert.throws(()=>proveLegacyMigration({...f,legacyBytes:Buffer.from('{broken\n')}),/malformed/)
 assert.throws(()=>proveLegacyMigration({...f,legacyBytes:Buffer.from('{"op":"unknown"}\n')}),/unrecognized/)
 assert.throws(()=>proveLegacyMigration({...f,events:[...f.events,control(7,other)],legacyBytes:Buffer.concat([f.legacyBytes,Buffer.from(JSON.stringify({op:'control',text:other,seq:7})+'\n')])}),/exact published source/)
})
test('refuse covered relation without exact published scope or ordinal in bound',()=>{
 const f=fixture();for(const bad of [{...rel,entry:{...rel.entry,seq:99}},{...rel,entry:{...rel.entry,covers:[3]}}])assert.throws(()=>proveLegacyMigration({...f,legacyBytes:Buffer.from(JSON.stringify(bad)+'\n')}),/ordinal scope/)
})
test('reject legacy source order conflict and older checkpoint activation even if prior proof matches',()=>{
 const f=fixture();const reversed=[2,1].map(seq=>JSON.stringify({op:'control',text:same,seq})).join('\n')+'\n'
 assert.throws(()=>proveLegacyMigration({...f,legacyBytes:Buffer.from(reversed)}),/out of source order/)
 assert.throws(()=>proveLegacyMigration({...f,events:[...f.events,control(7,other),...tx(8,[5,7],[same,same,other])]}),/later published/)
})

test('refuse noncanonical native framing, missing close and altered transaction source list',()=>{const f=fixture();for(const change of [e=>e[4].sourceEventSeqs[0]=1,e=>e[4].surfaceOp.endSeq=1,e=>e[4].data.message.content[1]={type:'text',text:'tampered'},e=>e.pop()]){const events=structuredClone(f.events);change(events);assert.throws(()=>proveLegacyMigration({...f,events}),/unverified/)}})

test('only verified Windows directory fsync EPERM gets an explicit degraded durability result',()=>{
 const directory=()=>({isDirectory:()=>true}),e=(code,syscall='fsync')=>Object.assign(Error(code),{code,syscall})
 let closes=0
 const args={open:()=>99,stat:directory,close:()=>closes++}
 assert.equal(syncMigrationDirectory('fixture',{...args,platform:'win32',sync:()=>{throw e('EPERM')}}),'win32-directory-fsync-unavailable')
 assert.equal(syncMigrationDirectory('fixture',{...args,platform:'linux',sync:()=>{}}),'synced')
 assert.throws(()=>syncMigrationDirectory('fixture',{...args,platform:'linux',sync:()=>{throw e('EPERM')}}),/EPERM/)
 for(const code of ['EIO','ENOSPC','EACCES','EBADF','EINVAL'])assert.throws(()=>syncMigrationDirectory('fixture',{...args,platform:'win32',sync:()=>{throw e(code)}}),new RegExp(code))
 assert.throws(()=>syncMigrationDirectory('fixture',{...args,platform:'win32',sync:()=>{throw e('EPERM','open')}}),/EPERM/)
 assert.throws(()=>syncMigrationDirectory('fixture',{...args,platform:'win32',stat:()=>({isDirectory:()=>false}),sync:()=>{}}),/not a directory/)
 assert.throws(()=>syncMigrationDirectory('fixture',{...args,platform:'win32',open:()=>{throw e('EPERM','open')},sync:()=>{}}),/EPERM/)
 assert.equal(closes,10)
})

test('staging file data sync failure still aborts without replacing or creating a candidate',async t=>{
 const fs=(await import('node:fs')).default,{syncBuiltinESMExports}=await import('node:module')
 const dir=mkdtempSync(join(tmpdir(),'wsc-migration-sync-')),f=fixture(),legacyFile=join(dir,'legacy'),destinationFile=join(dir,'new')
 writeFileSync(legacyFile,f.legacyBytes)
 const m=t.mock.method(fs,'fsyncSync',()=>{throw Object.assign(Error('fixture file sync failed'),{code:'EPERM',syscall:'fsync'})});syncBuiltinESMExports()
 try{
  assert.throws(()=>stageLegacyMigration({...f,legacyFile,destinationFile}),/fixture file sync failed/)
  assert.equal(existsSync(destinationFile),false);assert.deepEqual(readFileSync(legacyFile),f.legacyBytes);assert.deepEqual(fs.readdirSync(dir),['legacy'])
 }finally{m.mock.restore();syncBuiltinESMExports();rmSync(dir,{recursive:true,force:true})}
})
