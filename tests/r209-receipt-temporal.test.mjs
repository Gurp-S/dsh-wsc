import {test} from 'node:test'
import assert from 'node:assert/strict'
import {receiptsText} from '../lib/passage.js'
test('R209: chronologically linked command is not file coverage proof; preserve result and both IDs',()=>{
 const receipts=[{path:'src/alpha.js',edit:4,check:14,command:'node --test src/beta.test.js',result:'tests 4',stale:true},{path:'src/gamma.js',edit:19,check:null},{path:'src/delta.js',edit:22,check:30,command:'node --test src/other.test.js',result:'ERROR: test command failed'}]
 const snapshot=JSON.stringify(receipts),text=receiptsText(receipts)
 assert.equal(text,'Checks: check #14 (node --test src/beta.test.js → tests 4) after src/alpha.js (edit #4, later edit recorded). check #30 (node --test src/other.test.js → ERROR: test command failed) after src/delta.js (edit #22). src/gamma.js was edited at #19 with no linked check.')
 assert.equal(JSON.stringify(receipts),snapshot)
 assert.doesNotMatch(text,/covers|not covered|passed|never tested/)
})
test('R209: an observed report can itself state coverage; preserve the tool report, do not infer it from ordering',()=>{
 const receipts=[{path:'src/alpha.js',edit:4,check:14,command:'node --test alpha.test.js',result:'tool reports alpha.test.js covers alpha.js'}]
 const text=receiptsText(receipts);assert.match(text,/tool reports alpha.test.js covers alpha.js\) after src\/alpha.js \(edit #4\)/)
 assert.match(text,/Checks:/)
})
