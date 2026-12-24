import test from 'node:test';import assert from 'node:assert/strict';
import {droppedIndexSourceCount,historyIndex,hardLimitIndex} from '../lib/evidence-index.js';
import {cleanEntryText} from '../lib/ledger-denoise.js';
import {indexSourceCount} from '../lib/evidence-index.js';
const dedupeValues = (values, ledger) => {
  const ledgerText = (ledger ?? [])
    .map((entry) => cleanEntryText(entry.text).toLowerCase().replace(/\\/g, '/'))
  const seen = new Set()
  const kept = []
  const rows = [...(values ?? [])]
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]
    const text = cleanEntryText(row.text ?? row.label).toLowerCase().replace(/\\/g, '/')
    if (text === '' || seen.has(text)) continue
    if (text.length >= 8 && ledgerText.some((line) => line.includes(text))) continue
    seen.add(text)
    kept.push(row)
  }
  return kept.reverse()
}

function oldCount(index,rows,durableValues,denoisedEntries){const values=denoisedEntries===null?durableValues:dedupeValues(durableValues,denoisedEntries);const shownSeqs=new Set([...index.map(row=>row.seq),...values.map(row=>row.seq)]);return Math.max(0,indexSourceCount(rows)-shownSeqs.size)}

import {renderPassage,indexText} from '../lib/passage.js';
const rows=Array.from({length:300},(_,i)=>({seq:i+1,message:{role:i%7===0?'user':'assistant',content:[{type:'text',text:'Fixture fact '+i}]}}));
const vals=Array.from({length:90},(_,i)=>({seq:i*2+1,text:'value fixture '+i%17}));
const ledger=Array.from({length:30},(_,i)=>({text:'fixture mentions value fixture '+(i*2)}));
const idx=hardLimitIndex(historyIndex(rows).filter(r=>r.kind!=='value'),2);
test('empty index never visits values, denoise or region rows',()=>{
 const noAccess=new Proxy([],{get(){throw Error('unused projection accessed')}});
 assert.equal(droppedIndexSourceCount([],noAccess,noAccess,noAccess),0);
});
test('nonempty index keeps exact legacy and denoised dropped accounting',()=>{
 assert(idx.length>0);
 for(const l of [null,[],ledger])for(const v of [[],vals,vals.slice(0,13)]){
  assert.equal(droppedIndexSourceCount(idx,rows,v,l),oldCount(idx,rows,v,l));
 }
 assert.notEqual(indexText(idx,[],0),indexText(idx,[],oldCount(idx,rows,vals,ledger)));
});
test('empty index old count unused across renderer budgets and legacy options',()=>{
 for(const denoise of [null,ledger])for(const budget of [600,1000,5000]){
   const dropped=oldCount([],rows,vals,denoise),base={ledger:[],control:['Fixture constraint unchanged'],stateBlock:'## Current state (model account; unverified)\nOpen: fixture pending',index:[],values:[],budget};
   assert(dropped>0);assert.equal(renderPassage({...base,dropped}),renderPassage({...base,dropped:droppedIndexSourceCount([],rows,vals,denoise)}));
 }
});
test('nonzero configured index can become empty after value filtering',()=>{
 const only=[{seq:4,message:{role:'tool',toolCallId:'a',source:{kind:'tool',callId:'a'},content:[{type:'text',text:'MAX_LINES = 24'}]}}];
 const index=historyIndex(only);assert(index.length===1&&index[0].kind==='value');
 const filtered=hardLimitIndex(index.filter(r=>r.kind!=='value'),2);assert.equal(filtered.length,0);
 assert.equal(droppedIndexSourceCount(filtered,only,vals,ledger),0);
});
