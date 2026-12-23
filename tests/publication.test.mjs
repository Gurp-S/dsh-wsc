import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  checkBinding,
  confirm,
  discard,
  install,
  loadOperations,
  loadOperationAt,
  recordOperation,
} from '../lib/publication.js'

const pkg = {
  sessionId: 's1',
  provider: 'deepseek',
  model: 'v4',
  throughSeq: 42,
  packageDigest: 'abc123',
}

const receipt = (over = {}) => ({
  operationId: 'op1',
  packageDigest: 'abc123',
  sessionId: 's1',
  provider: 'deepseek',
  model: 'v4',
  installedThrough: 42,
  receiver: 'session-log',
  evidenceAccessible: true,
  ...over,
})

const ready = () => ({ id: 'op1', state: 'ready', package: pkg })

test('publication: a bound reply confirms the operation', () => {
  const done = confirm(ready(), receipt())
  assert.equal(done.state, 'confirmed')
  assert.equal(done.receipt.operationId, 'op1')
})

test('publication: state-bearing operations require the persisted state digest', () => {
  const operation = { ...ready(), package: { ...pkg, stateDigest: 'state-1' } }
  assert.throws(() => confirm(operation, receipt()), /host_receipt_binding_mismatch/)
  assert.throws(() => confirm(operation, receipt({ stateDigest: 'state-2' })), /host_receipt_binding_mismatch/)
  assert.equal(confirm(operation, receipt({ stateDigest: 'state-1' })).state, 'confirmed')
})

test('publication: a reply bound to another package is refused', () => {
  assert.throws(() => checkBinding(ready(), receipt({ sessionId: 's2' })), /host_receipt_binding_mismatch/)
  assert.throws(() => checkBinding(ready(), receipt({ installedThrough: 41 })), /host_receipt_binding_mismatch/)
  assert.throws(() => checkBinding(ready(), receipt({ evidenceAccessible: false })), /host_receipt_binding_mismatch/)
  assert.throws(() => checkBinding(ready(), receipt({ receiver: '  ' })), /host_receipt_binding_mismatch/)
})

test('publication: confirming twice is idempotent only for the same reply', () => {
  const done = confirm(ready(), receipt())
  assert.equal(confirm(done, receipt()), done)
  assert.throws(() => confirm(done, receipt({ model: 'other' })), /host_receipt_conflict/)
})

test('publication: an install is refused unless the package is ready', () => {
  assert.throws(() => install({ ...ready(), state: 'preparing' }, { install: () => receipt() }), /installation_outcome_unknown/)
  const { operation } = install(ready(), { install: () => receipt() })
  assert.equal(operation.state, 'confirmed')
})

test('publication: a failed host call leaves an unknown outcome, not a silent success', () => {
  const { operation, error } = install(ready(), { install: () => { throw new Error('socket closed') } })
  assert.equal(operation.state, 'unknown')
  assert.equal(error.message, 'socket closed')
})

test('publication: an unknown outcome stops explicitly; only a bound receipt confirms it', () => {
  const unknown = { ...ready(), state: 'unknown' }
  assert.throws(() => install(unknown, { install: () => receipt() }), /installation_outcome_unknown/)
  assert.throws(() => discard(unknown), /publication_outcome_unknown/)
  assert.equal(confirm(unknown, receipt()).state, 'confirmed')
  assert.throws(() => confirm({ ...ready(), state: 'preparing' }, receipt()), /installation_not_started/)
})

test('publication: only an unsubmitted operation can be discarded', () => {
  assert.equal(discard(ready()).state, 'cancelled')
  assert.throws(() => discard({ ...ready(), state: 'installing' }), /publication_outcome_unknown/)
})

test('publication: the journal keeps the newest row per operation', () => {
  const home = mkdtempSync(join(tmpdir(), 'wsc-ops-'))
  recordOperation(home, 's1', { id: 'op1', state: 'ready' })
  recordOperation(home, 's1', { id: 'op1', state: 'confirmed' })
  recordOperation(home, 's1', { id: 'op2', state: 'unknown' })
  const operations = loadOperations(home, 's1')
  assert.equal(operations.size, 2)
  assert.equal(operations.get('op1').state, 'confirmed')
  assert.equal(loadOperations(home, 'other').size, 0)
})


test('exact operation lookup preserves latest-valid row, malformed and large-row behavior', () => {
 const home = mkdtempSync(join(tmpdir(),'wsc-op-at-')),dir=join(home,'wsc','operations'),id='scope/session',file=join(dir,'scope_session.jsonl')
 mkdirSync(dir,{recursive:true})
 try {
  const compare=ids=>{const full=loadOperations(home,id);for(const k of ids)assert.deepEqual(loadOperationAt(home,id,k),full.get(k))}
  writeFileSync(file,[JSON.stringify(ready()),'{invalid',JSON.stringify({id:'op1',state:'unknown'}),JSON.stringify({id:1,state:'ready'})].join('\r\n'))
  compare(['op1','none','1']);assert.equal(loadOperationAt(home,id,'op1').state,'unknown')
  appendFileSync(file,'\n'+Array.from({length:1000},(_,i)=>JSON.stringify({id:'x'+i,state:'ready',payload:'中文😀'.repeat(50)})).join('\n')+'\n'+JSON.stringify({id:'op1',state:'confirmed'}))
  compare(['op1','x1','x500','x999','none'])
  assert.equal(loadOperationAt(home,id,'op1').state,'confirmed')
  appendFileSync(file,'\n'+JSON.stringify({id:'huge',payload:'z'.repeat(500000)})+'\n')
  compare(['op1','huge','none'])
  assert.deepEqual(loadOperationAt(home,id,'huge'),loadOperations(home,id).get('huge'))
  const old=loadOperationAt(home,id,'op1');assert.throws(()=>confirm(old,receipt()),/host_receipt_conflict/)
  assert.equal(loadOperationAt(home,'other','op1'),undefined)
 }finally{rmSync(home,{recursive:true,force:true})}
})
