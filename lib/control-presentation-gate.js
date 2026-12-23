import {decodeControlTemplate,renderControlTemplate} from './control-template-presentation.js'
// Experimental, conservative presentation-only candidate. Does not change the
// state, budget planner, journal, or controls omitted/previewed by policy.
import {isDeepStrictEqual} from 'node:util'
import {decodeControlPresentation,renderControlPresentation} from './control-presentation.js'
import {readCheckpointState,readNextState} from './checkpoint-state.js'
const bytes=x=>Buffer.byteLength(x,'utf8')
export function ordinaryNumberedControl(entries) {
  return 'User requirements (verbatim; session log; authoritative over workspace):\n'+
    entries.map(e=>`${e.number}. "${e.text}"`).join('\n')
}
export function selectControlPresentation({checkpoint,entries,fullWindow,previewed=0,numbered=true,budget=Infinity,templates=false}) {
  const fallback=reason=>({text:checkpoint,used:false,savedBytes:0,reason})
  if(typeof checkpoint!=='string'||!Array.isArray(entries)||!entries.length||!fullWindow||previewed!==0||!numbered) return fallback('unsupported-window')
  if(entries.some((e,i)=>e.number!==i+1))return fallback('non-full-number-space')
  try{
    const ordinary=ordinaryNumberedControl(entries)
    const at=checkpoint.indexOf(ordinary)
    if(at===-1||checkpoint.indexOf(ordinary,at+ordinary.length)!==-1||
       (at!==0&&checkpoint.slice(at-2,at)!=='\n\n')||
       (at+ordinary.length!==checkpoint.length&&checkpoint.slice(at+ordinary.length,at+ordinary.length+2)!=='\n\n'))return fallback('baseline-block-unverified')
    const exact=renderControlPresentation(entries)
    if(!isDeepStrictEqual(decodeControlPresentation(exact.text),entries))return fallback('roundtrip')
    const choices=exact.aliases.length?[{...exact,format:'exact-alias'}]:[]
    if(templates){const templated=renderControlTemplate(entries)
      if(!isDeepStrictEqual(decodeControlTemplate(templated.text),entries))return fallback('template-roundtrip')
      if(templated.groups)choices.push({...templated,format:'literal-template'})
    }
    if(!choices.length)return fallback(templates?'no-profitable-template-or-alias':'no-alias')
    const rendered=choices.sort((a,b)=>a.bytes-b.bytes)[0]
    const text=checkpoint.slice(0,at)+rendered.text+checkpoint.slice(at+ordinary.length)
    const savedBytes=bytes(checkpoint)-bytes(text)
    if(savedBytes<=0)return fallback('not-smaller')
    if(bytes(text)>budget)return fallback('over-budget')
    if(!isDeepStrictEqual(readCheckpointState(checkpoint),readCheckpointState(text))||
       readNextState(checkpoint)!==readNextState(text))return fallback('state-reader-drift')
    return {text,used:true,savedBytes,aliases:rendered.aliases??[],...(templates?{format:rendered.format,groups:rendered.groups??0,grouped:rendered.grouped??0}:{})}
  }catch{return fallback('unverified-presentation')}
}
