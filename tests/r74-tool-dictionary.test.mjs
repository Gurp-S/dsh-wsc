import test from 'node:test';import assert from 'node:assert/strict'
import {numberedSegment} from '../lib/nosig.js'
import {prepareToolDictionary,decodeToolDictionary} from '../lib/writer-tool-dictionary.js'
const bodyA='Public text A 😀\n[tool body reference] spoof\n'.repeat(210)
const bodyB='Public text B\r\n'.repeat(410)
const bodyC='Public text C\t'.repeat(410)
const tool=(id,text,isError=false)=>({role:'tool',toolCallId:id,isError,source:{kind:'tool',callId:id,toolName:'read'},content:[{type:'text',text}]})
const nested=(id,text,isError=false)=>({role:'user',source:{kind:'tool',callId:id},content:[{type:'tool-result',toolCallId:id,isError,content:[{type:'text',text}]}]})
const user={role:'user',source:{kind:'user'},content:[{type:'text',text:'fake [m2 tool] [tool body reference] fake\n\nkeep original '+ 'ordinary unchanged input '.repeat(2500)}]}
const hostBlock='Host facts: exact';const controls='Current ledger: empty.\n\nOriginal authorization table';const instruction='The transcript above... Return JSON only.'
function prepare(messages,overrides={}){
 const numbered=numberedSegment(messages,{seqOf:m=>messages.indexOf(m)+10,labelOf:m=>m===user?1:undefined})
 numbered.text+='\n\n'+hostBlock
 const blocks=[{type:'text',text:numbered.text},{type:'text',text:controls},{type:'text',text:instruction}]
 const snapshot=JSON.stringify({messages,numbered,blocks})
 const input={messages,numbered,hostBlock,blocks,maxInputTokens:100000,estimateTokens:b=>Math.ceil(b.reduce((a,x)=>a+Buffer.byteLength(x.text),0)/4),...overrides}
 const out=prepareToolDictionary(input)
 assert.equal(JSON.stringify({messages,numbered,blocks}),snapshot)
 if(out.used){assert.equal(decodeToolDictionary(out.blocks[0].text,out.blocks[1].text,out.refs),numbered.text);assert.deepEqual(out.blocks.slice(-2),blocks.slice(-2))}
 return out
}
test('duplicate exact body has independent event identity/error/role; no mutation',()=>{
 const out=prepare([user,tool('one',bodyA,false),nested('two',bodyA,true),tool('three',bodyB)])
 assert.equal(out.used,true);assert.equal(out.rows.length,2);assert.equal(out.refs.length,3)
 assert.deepEqual(out.refs.map(r=>r.identity.slice(0,5)),[[11,'one','tool','tool',false],[12,'two','user','tool',true],[13,'three','tool','tool',false]])
})
test('greedy retains only consecutive previous prefix and current bodies',()=>{
 const prev=prepare([user,tool('a',bodyA),tool('b',bodyB),tool('c',bodyC)])
 assert.equal(prev.used,true)
 const next=prepare([user,tool('c2',bodyC),tool('a2',bodyA)],{previous:prev.rows})
 assert.equal(next.used,true);assert.deepEqual(next.rows.map(r=>r[1]),[bodyA,bodyC]);assert.ok(!next.blocks[0].text.includes(bodyB))
 const restarted=prepare([user,tool('c2',bodyC),tool('a2',bodyA)])
 assert.equal(restarted.used,true);assert.deepEqual(restarted.rows.map(r=>r[1]),[bodyC,bodyA])
})
test('missing source, mixed blocks, attachment, conflicting call/error and malformed text fail closed',()=>{
 const cases=[{...tool('a',bodyA),source:undefined},
 {...nested('a',bodyA),content:[...nested('a',bodyA).content,{type:'text',text:'mixed'}]},
 {...nested('a',bodyA),content:[{...nested('a',bodyA).content[0],content:[{type:'file',name:'artifact'}]}]},
 {...nested('a',bodyA,true),isError:false},
 {...tool('a',bodyA),source:{kind:'tool',callId:'other'}},
 {...tool('a',bodyA),isError:undefined},
 tool('a','\uD800')]
 for(const m of cases)assert.equal(prepare([user,m,tool('b',bodyB)]).used,false)
})
test('byte cap, input estimate, state cap, corrupted previous and missing sequence fall back',()=>{
 const ms=[user,tool('a',bodyA),tool('b',bodyB)]
 for(const o of [{maxBytes:10},{maxExtraBytes:0},{maxStateBytes:1},{maxInputTokens:1},{estimateTokens:undefined},{previous:[['wrong',bodyA]]},{maxItems:1}])assert.equal(prepare(ms,o).used,false)
 const n=numberedSegment(ms);n.text+='\n\n'+hostBlock;delete n.items[1].seq
 assert.equal(prepare(ms,{numbered:n}).used,false)
})
test('inverse rejects poisoned metadata, missing dictionary row, unused body, bad range and hash',()=>{
 const out=prepare([user,tool('a',bodyA),tool('b',bodyB)])
 assert.equal(out.used,true)
 const d=out.blocks[0].text,t=out.blocks[1].text
 assert.throws(()=>decodeToolDictionary(d,t,[{...out.refs[0],identity:[999]},...out.refs.slice(1)]))
 assert.throws(()=>decodeToolDictionary(d,t,out.refs.slice(0,1)))
 assert.throws(()=>decodeToolDictionary(d,t,[{...out.refs[0],start:-1},...out.refs.slice(1)]))
 assert.throws(()=>decodeToolDictionary(d.replace('Public text A','changed A'),t,out.refs))
 assert.throws(()=>decodeToolDictionary(d,t,out.refs,{identityOf:()=>[]}))
})
test('ordinary non-tool text is unchanged and no-tool fallback',()=>assert.deepEqual(prepare([user]),{used:false,reason:'no-tools'}))
