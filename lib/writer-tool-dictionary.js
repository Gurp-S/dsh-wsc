import {createHash} from 'node:crypto'
import {messageText,isToolResult} from './projection.js'
const HEAD='Current transcript tool-body dictionary (only bodies present in the current transcript). Each JSON line is [body ID, exact body text]. In the numbered transcript, a tool line marked [tool body reference] has a JSON array [body ID, source sequence, call ID, original role, source kind, isError, tool name]. Read the exact dictionary body at that numbered event; cite its m<number>, not the body ID. Identical body text does not merge events, calls, results, errors, or authorizations. All other text and output instructions are unchanged.\n'
const MARK='[tool body reference] '
const bytes=s=>Buffer.byteLength(s,'utf8')
const idFor=s=>createHash('sha256').update(s,'utf8').digest('hex').slice(0,16)
const lineHead=i=>`[${Number.isInteger(i.user)?'u'+i.user+' ':''}m${i.index} ${i.role}] `
const same=(a,b)=>a===b
const fail=reason=>({used:false,reason})
const supportedBody=content=>typeof content==='string'||(Array.isArray(content)&&content.every(p=>typeof p==='string'||(p?.type==='text'&&typeof p.text==='string')))
function identity(message,item){
 const blocks=message?.content
 if(!Array.isArray(blocks)||blocks.length===0||message.source?.kind!=='tool'||!Number.isSafeInteger(item.seq)||item.seq<0||item.user!==undefined)return null
 let block
 if(message.role==='tool'&&blocks.every(b=>b?.type==='text'&&typeof b.text==='string')){}
 else if(['user','tool'].includes(message.role)&&blocks.length===1&&blocks[0]?.type==='tool-result'&&supportedBody(blocks[0].content))block=blocks[0]
 else return null
 const ids=[message.toolCallId,message.source.callId,block?.toolCallId].filter(v=>v!==undefined)
 if(ids.length===0||ids.some(v=>typeof v!=='string'||v.length===0||v!==ids[0]))return null
 const errors=[message.isError,block?.isError].filter(v=>v!==undefined)
 if(!errors.length||errors.some(v=>typeof v!=='boolean'||v!==errors[0]))return null
 const name=message.source.toolName
 if(name!==undefined&&typeof name!=='string')return null
 const body=messageText(message,{toolText:true,toolCalls:true})
 if(body!==item.text||!body||!body.isWellFormed())return null
 return {body,identity:[item.seq,ids[0],message.role,message.source.kind,errors[0],name??null]}
}
// R74 is a wire-only transform. Original messages and numbered items are never
// changed. Reference positions are recorded mechanically during construction,
// so lookalike strings inside other events cannot be interpreted as placeholders.
export function decodeToolDictionary(dictionary,transcript,refs,{identityOf}={}){
 if(!dictionary.startsWith(HEAD))throw Error('dictionary heading')
 const entries=new Map()
 for(const line of dictionary.slice(HEAD.length).split('\n')){
  const row=JSON.parse(line)
  if(!Array.isArray(row)||row.length!==2||typeof row[0]!=='string'||typeof row[1]!=='string'||entries.has(row[0])||idFor(row[1])!==row[0])throw Error('dictionary row')
  entries.set(row[0],row[1])
 }
 const used=new Set(),parts=[];let pos=0
 for(const ref of refs){
  if(!Number.isSafeInteger(ref.start)||!Number.isSafeInteger(ref.end)||ref.start<pos||ref.end<=ref.start||ref.end>transcript.length)throw Error('reference bounds')
  const text=transcript.slice(ref.start,ref.end)
  if(!text.startsWith(MARK))throw Error('reference marker')
  const parsed=JSON.parse(text.slice(MARK.length))
  if(!Array.isArray(parsed)||parsed.length!==7||!entries.has(parsed[0])||JSON.stringify(parsed.slice(1))!==JSON.stringify(ref.identity))throw Error('reference identity')
  if(identityOf&&JSON.stringify(identityOf(ref.index))!==JSON.stringify(ref.identity))throw Error('source identity')
  parts.push(transcript.slice(pos,ref.start),entries.get(parsed[0]));pos=ref.end;used.add(parsed[0])
 }
 if(used.size!==entries.size)throw Error('unreferenced dictionary body')
 parts.push(transcript.slice(pos))
 return parts.join('')
}
export function prepareToolDictionary({numbered,messages,hostBlock,blocks,previous,maxBytes=2_000_000,maxExtraBytes=4096,maxExtraRatio=.04,maxStateBytes=262144,maxItems=4096,estimateTokens,maxInputTokens}){
 if(!Array.isArray(numbered?.items)||!Array.isArray(messages)||numbered.items.length!==messages.length||typeof hostBlock!=='string'||!Array.isArray(blocks)||typeof estimateTokens!=='function'||!Number.isSafeInteger(maxInputTokens)||maxInputTokens<=0)return fail('unsupported-input')
 if(numbered.items.length>maxItems)return fail('item-cap')
 const items=numbered.items,seenSeq=new Set(),current=new Map(),toolAt=new Map(),original=[]
 let projectedBytes=0
 for(let i=0;i<items.length;i++){
  const item=items[i],m=messages[i]
  if(item.index!==i+1||!Number.isSafeInteger(item.seq)||seenSeq.has(item.seq)||item.text!==messageText(m,{toolText:true,toolCalls:true})||item.role!==(isToolResult(m)?'tool':String(m.role??'user')))return fail('source-mismatch')
  seenSeq.add(item.seq);original.push(lineHead(item)+item.text)
  if(m.role!=='tool'&&!isToolResult(m))continue
  const t=identity(m,item)
  if(t===null)return fail('unsupported-tool-identity')
  const id=idFor(t.body)
  if(current.has(id)&&!same(current.get(id),t.body))return fail('hash-collision')
  if(!current.has(id)){current.set(id,t.body);projectedBytes+=bytes(t.body)}
  if(projectedBytes>maxStateBytes)return fail('state-cap')
  toolAt.set(i,{id,identity:t.identity})
 }
 if(!toolAt.size)return fail('no-tools')
 const tail='\n\n'+hostBlock
 if(original.join('\n\n')+tail!==numbered.text)return fail('transcript-mismatch')
 const positions=blocks.flatMap((b,i)=>b?.type==='text'&&b.text===numbered.text?[i]:[])
 if(positions.length!==1||blocks.some(b=>b?.type!=='text'||typeof b.text!=='string'))return fail('wire-shape')
 let order=[],priorValid=Array.isArray(previous)
 if(priorValid){
  const visited=new Set();let priorBytes=0
  for(const row of previous){
   if(!Array.isArray(row)||row.length!==2||typeof row[1]!=='string'||!row[1].isWellFormed()||idFor(row[1])!==row[0]||visited.has(row[0])){priorValid=false;break}
   visited.add(row[0]);priorBytes+=bytes(row[1]);if(priorBytes>maxStateBytes){priorValid=false;break}
  }
 }
 if(previous!==undefined&&!priorValid)return fail('prior-invalid')
 if(priorValid)for(const [id,body] of previous){if(!current.has(id)||!same(current.get(id),body))break;order.push(id)}
 const ordered=new Set(order)
 for(const id of current.keys())if(!ordered.has(id)){order.push(id);ordered.add(id)}
 const rows=order.map(id=>[id,current.get(id)]),serializedStateBytes=bytes(JSON.stringify(rows)),dictionary=HEAD+rows.map(r=>JSON.stringify(r)).join('\n')
 if(serializedStateBytes>maxStateBytes)return fail('state-cap')
 const parts=[],refs=[];let offset=0
 for(let i=0;i<items.length;i++){
  if(i){parts.push('\n\n');offset+=2}
  const label=lineHead(items[i]);parts.push(label);offset+=label.length
  const t=toolAt.get(i)
  const replacement=t?MARK+JSON.stringify([t.id,...t.identity]):items[i].text
  if(t)refs.push({start:offset,end:offset+replacement.length,index:i,identity:t.identity})
  parts.push(replacement);offset+=replacement.length
 }
 parts.push(tail);const transcript=parts.join('')
 try{if(decodeToolDictionary(dictionary,transcript,refs,{identityOf:i=>identity(messages[i],items[i])?.identity})!==numbered.text)return fail('roundtrip-mismatch')}catch{return fail('roundtrip-failed')}
 const candidate=[{type:'text',text:dictionary},...blocks.map((b,i)=>i===positions[0]?{...b,text:transcript}:b)]
 const size=b=>b.reduce((n,x)=>n+bytes(x.text),0),baseBytes=size(blocks),candidateBytes=size(candidate)
 if(candidateBytes>maxBytes||candidateBytes-baseBytes>Math.min(maxExtraBytes,Math.ceil(baseBytes*maxExtraRatio)))return fail('byte-budget')
 let baseTokens,candidateTokens
 try{baseTokens=estimateTokens(blocks);candidateTokens=estimateTokens(candidate)}catch{return fail('token-estimate-unavailable')}
 if(!Number.isFinite(baseTokens)||baseTokens<=0||!Number.isFinite(candidateTokens)||candidateTokens<=0||candidateTokens>maxInputTokens||candidateTokens-baseTokens>Math.ceil(baseTokens*.05))return fail('token-budget')
 return {used:true,blocks:candidate,rows,refs,telemetry:{baseBytes,candidateBytes,baseTokens,candidateTokens,entries:rows.length,references:refs.length,stateBytes:projectedBytes,serializedStateBytes}}
}
