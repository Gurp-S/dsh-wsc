import test from 'node:test'
import assert from 'node:assert/strict'
import {Config,resolveWscSettings} from '../index.js'
const enabled=['nosigSinglePass','nosigLifecycleActions','nosigAuthorizationSources','nosigExactControlPresentation','nosigMultiSourceRefs','historyCompactPages','nosigTurnBoundaryAlignment','nosigWriterConsumerContract','nosigLocalProjectionElision']
const disabled=['continuityReceipts','nosigTemplateControlPresentation','nosigWriterStablePrefix','nosigWriterStaticRulesFirst','nosigWriterToolDictionary','nosigWriterComboProof','nosigWriterDoneArchive','nosigSingleEvidence','nosigReduce','pruneBeforeCheckpoint']
test('RC default and actual DSH schema resolve precisely the verified mechanism combination',()=>{
 for(const value of [{},Config({})]){
  const s=resolveWscSettings(value)
  for(const k of enabled)assert.equal(s[k],true,k)
  for(const k of disabled)assert.equal(s[k],false,k)
  assert.equal(s.strategy,'nosig');assert.equal(s.mode,'active');assert.equal(s.ledgerCapBytes,8000);assert.equal(s.warnRatio,.8);assert.equal(s.forceRatio,.85);assert.equal(s.effectiveWindowTokens,512000);assert.equal(s.controlItemMaxBytes,4000);assert.equal(s.retainRatio,0)
  assert.equal('nosigWriterControlReuse' in s,false);assert.equal('nosigWriterArchivedConfirm' in s,false)
 }
})
test('RC preserves explicit legacy switches and original custom capacity, retain and budget',()=>{
 const s=resolveWscSettings({nosigSinglePass:false,nosigLifecycleActions:false,nosigAuthorizationSources:false,nosigTurnBoundaryAlignment:false,nosigWriterConsumerContract:false,nosigLocalProjectionElision:false,nosigMultiSourceRefs:false,historyCompactPages:false,nosigExactControlPresentation:false,ledgerCapBytes:9000,retainRatio:.14,capacityMode:'tokens',capacityTokens:98765})
 for(const k of enabled)assert.equal(s[k],false,k)
 assert.equal(s.ledgerCapBytes,9000);assert.equal(s.retainRatio,.14);assert.equal(s.capacityTokens,98765)
})
