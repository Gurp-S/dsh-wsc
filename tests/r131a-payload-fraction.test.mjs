import test from 'node:test';import assert from 'node:assert/strict'
import {resolvePayloadPolicy,PAYLOAD_DEFAULTS} from '../lib/payload.js'
import {resolveWscSettings} from '../index.js'
import {checkpointBudget} from '../lib/checkpoint-budget.js'
test('actual public payloadFraction controls byte planning and default remains unchanged',()=>{
 assert.deepEqual(resolvePayloadPolicy(),PAYLOAD_DEFAULTS)
 assert.equal(resolveWscSettings({}).payload.sourceFraction,PAYLOAD_DEFAULTS.sourceFraction)
 const policy=resolveWscSettings({payloadFraction:.05}).payload
 assert.equal(policy.sourceFraction,.05)
 const messages=[{role:'user',content:[{type:'text',text:'中'.repeat(10000)}]}]
 const b=checkpointBudget(messages,{payload:policy})
 assert.equal(b.budget,Math.max(600,Math.floor(b.sourceBytes*.05)))
})
test('existing direct and historical aliases keep priority over public config',()=>{
 assert.equal(resolvePayloadPolicy({sourceFraction:.2,payloadSourceFraction:.3,payloadFraction:.4}).sourceFraction,.2)
 assert.equal(resolvePayloadPolicy({payloadSourceFraction:.3,payloadFraction:.4}).sourceFraction,.3)
 assert.equal(resolvePayloadPolicy({sourceFraction:null,payloadFraction:.4}).sourceFraction,.35)
 assert.equal(resolvePayloadPolicy({payloadSourceFraction:0,payloadFraction:.4}).sourceFraction,.35)
 assert.equal(resolvePayloadPolicy({payloadFraction:0}).sourceFraction,.35)
})
test('absolute ceiling, floor and existing other policies unchanged',()=>{
 const p=resolveWscSettings({payloadFraction:1.2,payloadMaxChars:4000}).payload
 assert.equal(p.maxChars,4000);assert.equal(p.sourceFraction,1.2)
 const tiny=[{role:'user',content:[{type:'text',text:'x'}]}]
 assert.equal(checkpointBudget(tiny,{payload:p}).budget,600)
})
