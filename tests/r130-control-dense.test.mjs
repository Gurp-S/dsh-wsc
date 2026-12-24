import test from 'node:test'
import assert from 'node:assert/strict'
import {validateControlHistory} from '../lib/control-identity.js'
const u=(seq,text,kind='user')=>Object.freeze({seq,type:'user/message',data:{role:'user',source:{kind},content:[{type:'text',text}]}})
const neutral=seq=>Object.freeze({seq,type:'tool/result',data:{message:{role:'tool'}}})
const summary=(seq,refs,type='compaction/summary')=>Object.freeze({seq,type,data:{shadowedSeqs:refs}})
const row=(seq,text)=>({seq,text})
const native=[u(0,'same'),neutral(1),u(2,'same'),summary(3,[2,0,1]),u(4,'future'),summary(5,[3,4,0]),neutral(6)]
const options={hasPriorCheckpoint:true,throughSeq:5}
const run=(arr,rows,extra={},derive=e=>e.data)=>validateControlHistory(arr,derive,rows,{...options,nativeSnapshot:Object.freeze([...arr]),...extra})
test('proved dense path keeps repeated same-text identities and unordered published source refs',()=>{
 const seen=[];run(native,[row(0,'same'),row(2,'same'),row(4,'future')],{},e=>{seen.push(e.seq);return e.data})
 assert.deepEqual(seen,[0,2,4,0,2,4])
})
test('dense and sparse fallback reject missing published source, duplicate and future control',()=>{
 assert.throws(()=>run(native,[row(0,'same'),row(4,'future')]),/published source control missing/)
 assert.throws(()=>run(native,[row(0,'same'),row(2,'same'),row(4,'future'),row(4,'future')]),/duplicate durable/)
 assert.throws(()=>run(native,[row(0,'same'),row(2,'same'),row(4,'future'),row(6,'future')]),/source event missing/)
 assert.throws(()=>run(native,[row(0,'same'),row(2,'same'),row(4,'future'),row(7,'future')]),/source event missing/)
 assert.throws(()=>run(native,[row(1,'tool')]),/not the matching original/)
})
test('tail duplicate in cut forces original map to reject, including future slots',()=>{
 const events=[...native,u(2,'duplicate')];assert.throws(()=>run(events,[row(0,'same'),row(2,'same'),row(4,'future')]),/duplicate original event address/)
 assert.doesNotThrow(()=>run([...native,native[2]],[row(0,'same'),row(2,'same'),row(4,'future')]))
})
test('unproved snapshot mismatch falls back to original event identities',()=>{
 const fake=Object.freeze([u(0,'wrong'),...native.slice(1)])
 assert.doesNotThrow(()=>run(native,[row(0,'same'),row(2,'same'),row(4,'future')],{nativeSnapshot:fake}))
 assert.throws(()=>run(native,[row(0,'wrong'),row(2,'same'),row(4,'future')],{nativeSnapshot:fake}),/not the matching original/)
})
test('snapshot protects original references even if derive callback changes live array',()=>{
 const live=[...native];const snapshot=Object.freeze([...live])
 assert.doesNotThrow(()=>run(live,[row(0,'same'),row(2,'same'),row(4,'future')],{nativeSnapshot:snapshot},e=>{live[2]=u(2,'changed live array');return e.data}))
})
test('dense negative selected cut and sparse invalid summary retain original failures',()=>{
 assert.throws(()=>run(native,[],{throughSeq:-1}),/prior checkpoint history unavailable/)
 assert.throws(()=>run([u(0,'a'),summary(1,[1])],[row(0,'a')]),/addresses unavailable or invalid/)
})
