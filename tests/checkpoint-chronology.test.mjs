import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {canonicalJson} from '../lib/evidence.js'
import {proveLateCheckpointRows} from '../lib/checkpoint-chronology.js'
const pre='This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.\n\n<compacted-summary>'
function fixture(){
 const events=new Map(),ops=new Map(),session={id:'test',eventAt:n=>events.get(n),deriveEventMessage:e=>e?.data}
 for(const seq of [1,2,3,4,6,8,9,11,15,16,21])events.set(seq,{seq,type:'user/message',data:{role:'user',source:{kind:'user'}}})
 function cp(seq,refs){
  const id='id'+seq,s=[{type:'text',text:'fixture'+seq}],range={start:refs[0],end:refs.at(-1)},digest=createHash('sha256').update(canonicalJson(s)).digest('hex')
  events.set(seq-2,{seq:seq-2,type:'compaction/start',data:{compactionId:id,turn:seq}})
  events.set(seq-1,{seq:seq-1,type:'compaction/summary',data:{compactionId:id,shadowedSeqs:refs,shadowedRange:range,summary:s,provider:'p',model:'m'}})
  events.set(seq,{seq,type:'user/message',data:{role:'user',source:{kind:'compact-checkpoint',compactionId:id},content:[{type:'text',text:pre},...s,{type:'text',text:'</compacted-summary>'}]},sourceEventSeqs:[seq-2,seq-1,...refs],surfaceOp:{op:'replace',startSeq:range.start,endSeq:range.end}})
  events.set(seq+1,{seq:seq+1,type:'compaction/end',data:{compactionId:id,turn:seq}})
  const pkg={sessionId:session.id,provider:'p',model:'m',throughSeq:seq-2,packageDigest:digest}
  ops.set(digest,{id:digest,state:'confirmed',package:pkg,receipt:{operationId:digest,packageDigest:digest,sessionId:session.id,provider:'p',model:'m',installedThrough:seq-2,receiver:'session-log',evidenceAccessible:true}})
  return ops.get(digest)
 }
 // Both created after original cut 6, nested on first surface node.
 const a=cp(12,[1,2]),b=cp(19,[12,3,4])
 const rows=[{seq:19,message:events.get(19).data},{seq:6,message:events.get(6).data}]
 return {events,ops,session,a,b,rows,run:()=>proveLateCheckpointRows(session,rows,6,22,d=>ops.get(d))}
}
test('ordered native nested checkpoint materializations are not future user events',()=>assert.equal(fixture().run(),true))
test('ordinary unchanged path needs no operation lookup',()=>{const f=fixture();assert.equal(proveLateCheckpointRows(f.session,[{seq:6}],6,22,()=>{throw Error('must not lookup')}),true)})
for(const [name,mutate] of Object.entries({
 'future real user':f=>{f.rows.unshift({seq:8,message:f.events.get(8).data})},
 'late node not first':f=>f.rows.reverse(),
 'missing child replacement':f=>f.events.delete(12),
 'missing summary':f=>f.events.delete(18),
 'missing finish':f=>f.events.delete(20),
 'same-ID unbound content':f=>f.events.get(19).data.content[1].text='tampered',
 'sourceEventSeq mismatch':f=>f.events.get(19).sourceEventSeqs.pop(),
 'replace end mismatch':f=>f.events.get(19).surfaceOp.endSeq=3,
 'unconfirmed prior operation':f=>f.a.state='recovery_required',
 'missing confirmed operation':f=>f.ops.delete(f.b.id),
 'other session':f=>f.b.package.sessionId='foreign',
 'bad receipt':f=>f.a.receipt.evidenceAccessible=false,
 'wrong operation epoch':f=>f.b.package.throughSeq--,
 'future underlying user':f=>{const e=f.events.get(18);e.data.shadowedSeqs.push(8);e.data.shadowedRange.end=8;f.events.get(19).sourceEventSeqs.push(8);f.events.get(19).surfaceOp.endSeq=8},
 'duplicate source':f=>{const e=f.events.get(18);e.data.shadowedSeqs.splice(2,0,3);f.events.get(19).sourceEventSeqs.splice(4,0,3)}
}))test('fails closed: '+name,()=>{const f=fixture();mutate(f);assert.equal(f.run(),false)})
