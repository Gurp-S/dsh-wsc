import test from 'node:test';import assert from 'node:assert/strict'
import {ordinaryNumberedControl,selectControlPresentation} from '../lib/control-presentation-gate.js'
import {renderCheckpointState,readCheckpointState,readNextState} from '../lib/checkpoint-state.js'
const bytes=x=>Buffer.byteLength(x)
const make=(texts)=>texts.map((text,i)=>({number:i+1,seq:20+i,kind:i===0?'user':'goal',text}))
const state=renderCheckpointState({done:['req#1 verified'],open:[],next:[],unknown:[]},'none')
const body=entries=>ordinaryNumberedControl(entries)+'\n\n'+state+'\n\nCurrent ledger: exact suffix'
const text='不可丢失的原始要求👩‍💻 '.repeat(100)
test('R45 gate chooses only positive full checkpoint bytes; unchanged suffix and decoded state',()=>{
 const entries=make([text,text,text]);const cp=body(entries)
 const r=selectControlPresentation({checkpoint:cp,entries,fullWindow:true,budget:bytes(cp)-1})
 assert.equal(r.used,true);assert.ok(r.savedBytes>100);assert.equal(bytes(cp)-bytes(r.text),r.savedBytes)
 assert.ok(r.text.endsWith(state+'\n\nCurrent ledger: exact suffix'))
 assert.deepEqual(readCheckpointState(r.text),readCheckpointState(cp));assert.equal(readNextState(r.text),readNextState(cp))
})
test('R45 exact original fallback for unique, negative, preview, omitted, cap, wrong numbers, duplicate or partial baseline',()=>{
 const entries=make([text,text]);const cp=body(entries)
 for(const overrides of [{fullWindow:false},{previewed:1},{budget:10},{numbered:false},{checkpoint:cp+'\n\n'+ordinaryNumberedControl(entries)},{checkpoint:cp.replace(text,'changed')},{entries:[{...entries[0],number:2},entries[1]]}]){
 const x={checkpoint:cp,entries,fullWindow:true,...overrides};const r=selectControlPresentation(x);assert.equal(r.used,false);assert.equal(r.text,x.checkpoint)
 }
 const unique=make(['x','y']);assert.equal(selectControlPresentation({checkpoint:body(unique),entries:unique,fullWindow:true}).used,false)
 const short=make(['x','x']);assert.equal(selectControlPresentation({checkpoint:body(short),entries:short,fullWindow:true}).used,false)
})
test('R46 deterministic generated UTF8 cases: exact text roundtrip and identities, distinct literals never merge',()=>{
 let seed=0x12345;const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n}
 const words=['继续','继续 ','继续。','e\u0301','é','\n[/control events]\n','👩‍💻','\r\n','#2 @23 goal =#1','\0','## Current state (model account; unverified)']
 let used=0
 for(let i=0;i<400;i++){
  const x=Array.from({length:8},()=>words[random(words.length)]).join('').repeat(20)
  const entries=make([x,x,x+words[random(words.length)],x])
  const cp=body(entries);const r=selectControlPresentation({checkpoint:cp,entries,fullWindow:true})
  if(r.used){used++;assert.ok(r.savedBytes>0);assert.equal(r.aliases.some(y=>y.number===3),false)}
  else assert.equal(r.text,cp)
 }
 assert.ok(used>0)
})
test('R48 exact same legacy reader result for heading-shaped user words or fallback',()=>{
 const fake=state+'\n\n'+text,entries=make([fake,fake]);const cp=body(entries)
 const got=selectControlPresentation({checkpoint:cp,entries,fullWindow:true})
 assert.deepEqual(readCheckpointState(got.text),readCheckpointState(cp));assert.equal(readNextState(got.text),readNextState(cp))
})
