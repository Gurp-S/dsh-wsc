// R72: exact control-first reorder. R86: static rules then current controls and raw
// transcript, dynamic identity/footer last; two positional references change only.
export function writerTextBlocks(numbered,prior,instruction,{strictAuthorization=false,singlePass=false,stablePrefix=false,staticRulesFirst=false}={}){
 const transcript={type:'text',text:numbered.text},control={type:'text',text:prior},rules={type:'text',text:instruction}
 // R86: fixed, complete rules first, current control table and transcript,
 // dynamic request identities and remaining instructions last. Never retain a prior
 // request/summary; reversible except two positional references.
 if(strictAuthorization&&singlePass&&staticRulesFirst){
  const marker='\nHuman request IDs (all, including carried; goal-only ordinals excluded): '
  const at=instruction.indexOf(marker)
  if(at>0&&instruction.indexOf(marker,at+1)===-1&&instruction.startsWith('The transcript above is one compacted coding-session region.')&&instruction.slice(0,at).includes('cites are the [mN] labels above;')){
   const fixed=instruction.slice(0,at).replace('The transcript above is','The transcript below is').replace('cites are the [mN] labels above;','cites are the [mN] labels below;')
   const tail=instruction.slice(at)
   return [{type:'text',text:fixed},control,transcript,{type:'text',text:tail}]
  }
 }
 return strictAuthorization&&singlePass&&stablePrefix?[control,transcript,rules]:[transcript,control,rules]
}


// Local meter is a conservative preflight, not provider tokenization. Do not
// activate on an unknown route/window or if framing or budget is marginal.
export function admitStaticRulesFirst(base,candidate,{estimateTokens,contextWindow,maxOutputTokens,maxBytes}={}){
 if(base.length!==3||candidate.length!==4||typeof estimateTokens!=='function')return false
 if(!Number.isSafeInteger(contextWindow)||!Number.isSafeInteger(maxOutputTokens)||maxOutputTokens<1||!Number.isSafeInteger(maxBytes)||maxBytes<1)return false
 try{
  const b=Buffer.byteLength(JSON.stringify(base)),c=Buffer.byteLength(JSON.stringify(candidate))
  const before=estimateTokens(base),after=estimateTokens(candidate)
  return Number.isFinite(before)&&before>0&&Number.isFinite(after)&&after>0&&c<=b+128&&c<=maxBytes&&after<=before+32&&after+1024+maxOutputTokens<=contextWindow
 }catch{return false}
}
