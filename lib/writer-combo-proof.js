// R90 independent experimental composition; does not inspect semantics.
import {writerTextBlocks,admitStaticRulesFirst} from './writer-prefix.js'
import {prepareToolDictionary,decodeToolDictionary} from './writer-tool-dictionary.js'
const size=blocks=>Buffer.byteLength(JSON.stringify(blocks))
const fallback=(blocks,reason)=>({used:false,blocks,reason})
export function prepareWriterCombo({numbered,messages,hostBlock,prior,instruction,base,previous,estimateTokens,contextWindow,maxOutputTokens,maxBytes,coldGate=false}){
 const staticBlocks=writerTextBlocks(numbered,prior,instruction,{strictAuthorization:true,singlePass:true,staticRulesFirst:true})
 if(!admitStaticRulesFirst(base,staticBlocks,{estimateTokens,contextWindow,maxOutputTokens,maxBytes}))return fallback(base,'static-preflight')
 // If every current tool body is unique, dictionary construction only moves
 // each existing string into a JSON row and introduces per-event metadata.
 // The cold-only gate has no possible body-copy saving in this shape.
 if(coldGate){
  const seen=new Set();let duplicate=false,hasTools=false
  for(const item of numbered.items??[]){if(item?.role!=='tool')continue;hasTools=true;if(seen.has(item.text)){duplicate=true;break}seen.add(item.text)}
  if(hasTools&&!duplicate)return fallback(staticBlocks,'no-current-duplicate')
 }
 const dict=prepareToolDictionary({numbered,messages,hostBlock,blocks:base,previous,estimateTokens,maxInputTokens:contextWindow-maxOutputTokens-1024,maxBytes})
 if(!dict.used)return fallback(staticBlocks,dict.reason)
 const [body,transformed,control,originalRules]=dict.blocks
 // Exact component admission, no ambiguous positional rule, no source/call identity changes.
 if(dict.blocks.length!==4||control.text!==prior||originalRules.text!==instruction||
    decodeToolDictionary(body.text,transformed.text,dict.refs)!==numbered.text)return fallback(staticBlocks,'component-identity')
 const combo=[staticBlocks[0],body,staticBlocks[1],transformed,staticBlocks[3]]
 const before=size(base),staticBytes=size(staticBlocks),comboBytes=size(combo)
 const baseTokens=estimateTokens(base),staticTokens=estimateTokens(staticBlocks),comboTokens=estimateTokens(combo)
 if(![baseTokens,staticTokens,comboTokens].every(x=>Number.isFinite(x)&&x>0)||comboBytes>maxBytes||
    comboBytes-before>Math.min(4096,Math.ceil(before*.04))+128||
    comboTokens-baseTokens>Math.ceil(baseTokens*.05)+32||comboTokens+maxOutputTokens+1024>contextWindow)return fallback(staticBlocks,'combo-budget')
 const telemetry={...dict.telemetry,staticBytes,comboBytes,staticTokens,comboTokens,coldExtraBytes:comboBytes-staticBytes,coldExtraTokens:comboTokens-staticTokens}
 // Conservative cold-independent admission. Proof arm may observe otherwise bounded
 // overhead, but a tested potential prefix is never auto-assumed to be a cache hit.
 if(coldGate&&(comboBytes>staticBytes||comboTokens>staticTokens))return {...fallback(staticBlocks,'cold-negative'),telemetry}
 return {used:true,blocks:combo,rows:dict.rows,refs:dict.refs,telemetry,mode:'r90'}
}
