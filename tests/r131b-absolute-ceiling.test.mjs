import test from 'node:test';import assert from 'node:assert/strict'
import {assertCheckpointCeiling,checkpointBudget} from '../lib/checkpoint-budget.js'
test('hard payload ceiling is UTF-8 bytes inclusive, not codepoint count',()=>{
 assert.doesNotThrow(()=>assertCheckpointCeiling('中'.repeat(2),{maxChars:6}))
 assert.throws(()=>assertCheckpointCeiling('中'.repeat(2),{maxChars:5}),/absolute byte ceiling exceeded/)
})
test('relative planning fraction and absolute ceiling remain distinct',()=>{
 const messages=[{role:'user',content:[{type:'text',text:'a'.repeat(1000)}]}]
 const {budget,policy}=checkpointBudget(messages,{payload:{sourceFraction:.05,maxChars:4000}})
 assert.equal(budget,600)
 assert.doesNotThrow(()=>assertCheckpointCeiling('a'.repeat(601),policy))
 assert.throws(()=>assertCheckpointCeiling('a'.repeat(4001),policy),/absolute byte ceiling exceeded/)
})
