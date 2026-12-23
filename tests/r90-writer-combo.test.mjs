import {test} from 'node:test'
import assert from 'node:assert/strict'
import {prepareWriterCombo} from '../lib/writer-combo-proof.js'
import {writerTextBlocks} from '../lib/writer-prefix.js'
import {numberedSegment} from '../lib/nosig.js'
import {authorizationSinglePrompt,doneArchiveSinglePrompt} from '../lib/single.js'
import {decodeToolDictionary} from '../lib/writer-tool-dictionary.js'
const user={role:'user',source:{kind:'user'},content:[{type:'text',text:'public synthetic request '+ 'unchanged '.repeat(8000)}]}
const t=(id,text,isError=false)=>({role:'tool',toolCallId:id,isError,source:{kind:'tool',callId:id,toolName:'read'},content:[{type:'text',text}]})
const a='A public text 😀 \n'.repeat(1000),b='B public output \n'.repeat(1000),c='C unique history \n'.repeat(1000)
function make(messages,opts={}){
 const numbered=numberedSegment(messages,{seqOf:m=>messages.indexOf(m)+10,labelOf:m=>m===user?1:undefined}),hostBlock='Host facts: exact';numbered.text+='\n\n'+hostBlock
 const prior='Current ledger: empty.\n\nOriginal authorization table';const instruction=doneArchiveSinglePrompt(authorizationSinglePrompt([1]).replace('{relations}','30'),10)
 const base=writerTextBlocks(numbered,prior,instruction,{strictAuthorization:true,singlePass:true})
 const staticBlocks=writerTextBlocks(numbered,prior,instruction,{strictAuthorization:true,singlePass:true,staticRulesFirst:true})
 const snap=JSON.stringify({numbered,messages,base})
 const out=prepareWriterCombo({numbered,messages,hostBlock,prior,instruction,base,estimateTokens:x=>Math.ceil(Buffer.byteLength(JSON.stringify(x))/4),contextWindow:200000,maxOutputTokens:16384,maxBytes:2e6,...opts})
 assert.equal(JSON.stringify({numbered,messages,base}),snap)
 if(out.used){
  assert.equal(out.blocks.length,5)
  assert.equal(out.blocks[0].text.replace('The transcript below is','The transcript above is').replace('cites are the [mN] labels below;','cites are the [mN] labels above;')+out.blocks[4].text,instruction)
  assert.equal(out.blocks[2].text,prior)
  assert.equal(decodeToolDictionary(out.blocks[1].text,out.blocks[3].text,out.refs),numbered.text)
 }
 return {out,base,staticBlocks}
}
test('R90 only exact current text shares body, independent errors/call identities and Unicode survive',()=>{
 const {out}=make([user,t('a',a),t('b',a,true),t('c',b)],{coldGate:true})
 assert.ok(out.used);assert.ok(out.telemetry.coldExtraBytes<0&&out.telemetry.coldExtraTokens<0)
 assert.equal(out.rows.length,2);assert.deepEqual(out.refs.map(x=>x.identity.slice(0,5)),[[11,'a','tool','tool',false],[12,'b','tool','tool',true],[13,'c','tool','tool',false]])
})
test('R90 unique bodies cold-negative: fall back to exact R86; diagnostic proof may permit bounded cold overhead',()=>{
 const ms=[user,t('a',a),t('b',b),t('c',c)]
 const {out,staticBlocks}=make(ms,{coldGate:true});assert.equal(out.reason,'no-current-duplicate');assert.deepEqual(out.blocks,staticBlocks)
 const p=make(ms,{coldGate:false}).out;assert.ok(p.used);assert.ok(p.telemetry.coldExtraBytes>0)
})
test('R90 prior current-only greedy sequence; dropped/invalid history does not leak into current dictionary',()=>{
 const prev=make([user,t('a',a),t('b',b),t('c',c)],{coldGate:false}).out
 const next=make([user,t('b2',b),t('a2',a),t('a3',a,true)],{previous:prev.rows,coldGate:true}).out
 assert.ok(next.used);assert.deepEqual(next.rows.map(x=>x[1]),[a,b]);assert.ok(!next.blocks[1].text.includes('C unique history'))
 const bad=make([user,t('a',a)],{previous:[['bad',a]],coldGate:false});assert.equal(bad.out.reason,'prior-invalid');assert.deepEqual(bad.out.blocks,bad.staticBlocks)
})
test('R90 no tools, missing identity, marginal/unknown meter or capacity fail closed',()=>{
 for(const [ms,options,reason] of [[[user],{},'no-tools'],[[user,{...t('a',a),isError:undefined}],{},'unsupported-tool-identity'],[[user,t('a',a)],{contextWindow:1000},'static-preflight'],[[user,t('a',a)],{estimateTokens:undefined},'static-preflight']]){
  const {out,base,staticBlocks}=make(ms,options);assert.equal(out.used,false);assert.equal(out.reason,reason);assert.deepEqual(out.blocks,reason==='static-preflight'?base:staticBlocks)
 }
})
