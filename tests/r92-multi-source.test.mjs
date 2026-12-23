import test from 'node:test';import assert from 'node:assert/strict';
import {verifyExtraction,runSinglePass,LedgerJournal,applyExtraction} from '../lib/nosig.js';
import {ledgerLines,ledgerSentences,renderPassage,capLedger} from '../lib/passage.js';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
const msg=(role,text)=>({role,source:{kind:role==='tool'?'tool':role},content:[{type:'text',text}]});
const messages=[msg('user','compare observations'),msg('tool','alpha 1.25'),msg('tool','beta 3.75'),msg('tool','alpha 1.25'),msg('assistant','proposed comparison')];
const seg={items:messages.map((x,i)=>({index:i+1,role:x.role,text:x.content[0].text,seq:[3,17,23,31,50][i]}))};
const relation={key:'config#comparison',kind:'fact',text:'alpha 1.25 beta 3.75',cites:[2,3]};
const opt={preserveMultiSources:true,stableSourceAddresses:true};
const verify=(r,opts=opt,s=seg)=>verifyExtraction({entries:[r]},s,{requireKey:true,...opts});
test('R92 verified multiple distinct actual seqs, same body identities and mixed roles',()=>{
 assert.deepEqual(verify({...relation,cites:[2,3,4,1,5]}).entries[0].sourceSeqs,[17,23,31,3,50]);
 const legacy=verify(relation,{}).entries[0];assert.equal(legacy.sourceSeq,17);assert.equal(legacy.sourceSeqs,undefined);
 assert.equal(verify(relation,{preserveMultiSources:true}).entries[0].sourceSeqs,undefined);
 const single=verify({...relation,text:'alpha 1.25',cites:[2]}).entries[0];assert.equal(single.sourceSeq,17);assert.equal(single.sourceSeqs,undefined);
 assert.equal(verify({...relation,cites:[2]}).entries.length,0);
});
test('R92 invalid stable identity and relocated literals never promote direct source',()=>{
 const bad={items:seg.items.map((r,i)=>i===2?{...r,seq:17}:r)};
 assert.equal(verify(relation,opt,bad).rejected[0].reason,'invalid-direct-source-identity');
 const missing={items:seg.items.map((r,i)=>i===2?{...r,seq:undefined}:r)};
 assert.equal(verify(relation,opt,missing).rejected[0].reason,'invalid-direct-source-identity');
 const relocated=verify({key:'config#name',text:'CONFIG_VALUE',cites:[1]},opt,{items:[{index:1,role:'user',seq:3,text:'unrelated'},{index:2,role:'tool',seq:9,text:'CONFIG_VALUE'}]});
 assert.equal(relocated.recovered,1);assert.equal(relocated.entries[0].sourceSeqs,undefined);assert.equal(relocated.entries[0].sourceSeq,undefined);
});
test('R92 multi-source journal restart, revisions bind current source set, stale refuses',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'r92-'));try{
 const file=join(dir,'ledger.jsonl');let j=new LedgerJournal(file).load();
 const answer={relations:[relation],done:[{req:1,fact:'comparison delivered',check:0}],open:[],omitted:[],next:[],nextState:'none'};
 const result=await runSinglePass(messages,j,{...opt,strictLifecycle:true,requestIds:[1],controlCount:1,strictAuthorization:true,authorizationContext:{hostBlock:'fixture host',controlBlock:'fixture controls'},authorizeNext:()=>({allow:true,findings:[]}),seqOf:m=>seg.items[messages.indexOf(m)].seq,labelOf:m=>m.role==='user'?1:undefined,callModel:async()=>JSON.stringify(answer)});
 assert.equal(result.accepted,1);j=new LedgerJournal(file).load();const [row]=j.entries();assert.deepEqual(row.cites,[2,3]);assert.deepEqual(row.sourceSeqs,[17,23]);
 const r=applyExtraction(j.ledger,{entries:[],revise:[{ref:row.id+'@1',kind:'fact',text:'new values',cites:[2,3],sourceSeq:200,sourceSeqs:[200,201]}],rejected:[]},{prefix:'s2',order:2});j.commit(r.added,r.applied);j=new LedgerJournal(file).load();assert.deepEqual(j.entries()[0].sourceSeqs,[200,201]);
 const stale=applyExtraction(j.ledger,{entries:[],revise:[{ref:row.id+'@1',text:'stale',cites:[1],sourceSeqs:[17,23]}],rejected:[]},{prefix:'s3',order:3});assert.equal(stale.rejected[0].reason,'stale-ref');
 const single=applyExtraction(j.ledger,{entries:[],revise:[{ref:row.id+'@2',text:'updated to single',cites:[1],sourceSeq:400}],rejected:[]},{prefix:'s3',order:3});assert.equal(single.applied[0].sourceSeqs,undefined);assert.equal(single.applied[0].sourceSeq,400);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('R92 complete bounded source list, legacy output equal, no text-identity merge',()=>{
 const a={id:'x',status:'active',kind:'fact',text:'alpha 1.25 beta 3.75',sourceSeq:17,sourceSeqs:[17,23]};
 const b={...a,id:'y',sourceSeq:41,sourceSeqs:[41,45]};
 assert.match(ledgerLines([a]).join(' '),/read_history #17, #23; cited events/);
 assert.match(ledgerSentences([a,b]),/#17, #23.*#41, #45/);
 const old={...a,sourceSeqs:undefined};assert.equal(ledgerLines([old]).join(' '),'Context: alpha 1.25 beta 3.75 (read_history #17).');
 const many={...a,sourceSeqs:Array.from({length:100},(_,i)=>i+17)};
 assert.equal(capLedger([many],100,{floor:false}).entries.length,0);
 const prior=renderPassage({control:['example'],ledger:[a,b],ledgerCurrentIds:new Set(['x']),budget:4000,ledgerMaxBytes:4000});
 assert.match(prior,/#17, #23/);assert.match(prior,/#41, #45/);
});
test('R92 corrupt persisted direct list fails closed',()=>{
 const dir=mkdtempSync(join(tmpdir(),'r92-invalid-'));try{
 const file=join(dir,'ledger.jsonl');writeFileSync(file,JSON.stringify({op:'add',entry:{id:'x',text:'x',sourceSeq:17,sourceSeqs:[17,17]}})+'\n');
 assert.throws(()=>new LedgerJournal(file).load(),/invalid direct source identities/);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
