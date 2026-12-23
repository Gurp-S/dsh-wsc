import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, statSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadHistoryIndex, loadHistoryMatchIndex, recordHistoryIndex, HISTORY_PROJECTION_VERSION as pv } from '../lib/evidence.js'
const row=(seq,text,version=pv)=>JSON.stringify({seq,pv:version,text})
function fixture(fn){
 const home=mkdtempSync(join(tmpdir(),'wsc-history-match-')),id='fixture'
 const dir=join(home,'wsc','evidence');mkdirSync(dir,{recursive:true});const file=join(dir,id+'.history.jsonl')
 try{return fn({home,id,file})}finally{rmSync(home,{recursive:true,force:true})}
}
function same(home,id,needle){const expected=new Map([...loadHistoryIndex(home,id)].map(([seq,text])=>[seq,text.includes(needle)]));assert.deepEqual(loadHistoryMatchIndex(home,id,needle),expected)}
test('literal query match map preserves latest valid current pv row, distinct false vs missing, CRLF and trailing row',()=>fixture(({home,id,file})=>{
 writeFileSync(file,[row(1,'alpha'),row(2,'中文😀needle'),row(1,'no hit'),row(1,'old needle',pv+1),row(2,null),'{bad',row(3,'needle')].join('\r\n'))
 same(home,id,'needle');same(home,id,'中文😀');same(home,id,'NEEDLE')
 const m=loadHistoryMatchIndex(home,id,'needle');assert.equal(m.get(1),false);assert.equal(m.get(2),true);assert.equal(m.get(999),undefined)
}))
test('streaming large history query equals full map across UTF8 chunk boundaries and long abnormal row fallback',()=>fixture(({home,id,file})=>{
 const list=Array.from({length:512},(_,i)=>row(i,(i%7===0?'needle':'none')+'中文😀'.repeat(320)))
 list.splice(100,0,row(5,'old needle',pv+1),'{bad')
 list.push(row(7,'latest missing'),row(0,'latest needle'))
 writeFileSync(file,list.join('\n'));assert.ok(statSync(file).size>65_536)
 same(home,id,'needle');same(home,id,'中文😀');same(home,id,'NO')
 appendFileSync(file,Buffer.concat([Buffer.from('\n'),Buffer.from([0xff]),Buffer.from('\n'+row(7,'needle')+'\r\n')]))
 same(home,id,'needle');assert.equal(loadHistoryMatchIndex(home,id,'needle').get(7),true)
 appendFileSync(file,row(513,'x'.repeat(8*1024*1024+1)+'needle')+'\n');same(home,id,'needle')
 writeFileSync(file,row(7,'fresh'));same(home,id,'needle');assert.equal(loadHistoryMatchIndex(home,id,'needle').get(0),undefined)
}))
test('streaming append max uses original producer contract even when current version row is missing text',()=>fixture(({home,id,file})=>{
 const list=Array.from({length:512},(_,i)=>row(i,'long 中文😀'.repeat(200)))
 list.push(JSON.stringify({seq:600,pv}),row(900,'old',pv+1),'{bad')
 writeFileSync(file,list.join('\n')+'\n')
 const before=readFileSync(file)
 assert.equal(recordHistoryIndex(home,id,[{seq:599,text:'skip'},{seq:601,text:'MiXeD中文'},{seq:602,text:'hello'},{seq:600,text:'skip'}]),2)
 assert.deepEqual(readFileSync(file),Buffer.concat([before,Buffer.from(row(601,'mixed中文')+'\n'+row(602,'hello')+'\n')]))
 same(home,id,'mixed中文')
 assert.equal(recordHistoryIndex(home,id,[{seq:601,text:'dup'}]),0)
}))
