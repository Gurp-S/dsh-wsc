import {test} from 'node:test'
import assert from 'node:assert/strict'
import {writerTextBlocks,admitStaticRulesFirst} from '../lib/writer-prefix.js'
import {authorizationSinglePrompt,doneArchiveSinglePrompt,SINGLE_PROMPT} from '../lib/single.js'
const n={text:'[u1 m1 user] Preserve exact 样本 and source @seq7.\n[m2 tool] failed'},prior='Current ledger: empty.\n\nu1 @seq7 user turn=1'
const prompt=doneArchiveSinglePrompt(authorizationSinglePrompt([1,3,5]).replace('{relations}','60'),10)
const opts={strictAuthorization:true,singlePass:true}
test('R86 strict single pass output is inverse-equivalent for all current inputs',()=>{
 const baseline=writerTextBlocks(n,prior,prompt,opts)
 const candidate=writerTextBlocks(n,prior,prompt,{...opts,staticRulesFirst:true})
 assert.equal(candidate.length,4);assert.equal(candidate[1].text,baseline[1].text);assert.equal(candidate[2].text,baseline[0].text)
 const reconstructed=candidate[0].text.replace('The transcript below is','The transcript above is').replace('cites are the [mN] labels below;','cites are the [mN] labels above;')+candidate[3].text
 assert.equal(reconstructed,baseline[2].text);assert.match(candidate[3].text,/Human request IDs.*u1, u3, u5/)
 assert.equal(candidate.map(x=>x.text).join('').length,baseline.map(x=>x.text).join('').length)
 const next=writerTextBlocks({text:'[u6 m1 user] new'},prior+'\n u6 ...',doneArchiveSinglePrompt(authorizationSinglePrompt([1,3,5,6]).replace('{relations}','60'),10),{...opts,staticRulesFirst:true})
 assert.equal(next[0].text,candidate[0].text);assert.notEqual(next[2].text,candidate[2].text);assert.match(next[3].text,/u6/)
})
test('R86 default, legacy, segmented, unknown shape remain baseline',()=>{
 for(const options of [{},{singlePass:true,staticRulesFirst:true},{strictAuthorization:true,staticRulesFirst:true},{...opts,staticRulesFirst:false}]){
   assert.deepEqual(writerTextBlocks(n,prior,prompt,options),writerTextBlocks(n,prior,prompt,opts))
 }
 const unsupported=writerTextBlocks(n,prior,SINGLE_PROMPT,{...opts,staticRulesFirst:true})
 assert.equal(unsupported.length,3)
 const decorated=writerTextBlocks(n,prior,'Evidence\n'+prompt,{...opts,staticRulesFirst:true});assert.equal(decorated.length,3)
})
test('R86 cap, capacity, reserve, meter and overhead fail closed locally',()=>{
 const b=writerTextBlocks(n,prior,prompt,opts),c=writerTextBlocks(n,prior,prompt,{...opts,staticRulesFirst:true})
 const good={estimateTokens:x=>Math.ceil(JSON.stringify(x).length/4),contextWindow:100000,maxOutputTokens:8192,maxBytes:2000000}
 assert.ok(admitStaticRulesFirst(b,c,good))
 for(const change of [{contextWindow:1000},{maxOutputTokens:99999},{maxBytes:1},{estimateTokens:()=>undefined},{estimateTokens:()=>{throw Error('no meter')}},{estimateTokens:x=>x.length===4?9000:1000},{contextWindow:undefined}]){
   assert.equal(admitStaticRulesFirst(b,c,{...good,...change}),false)
 }
 assert.equal(admitStaticRulesFirst(b,b,good),false)
})
