import test from 'node:test'
import assert from 'node:assert/strict'
import {errorPinOf} from '../lib/error-pin.js'
const call=(seq,id,command,cwd)=>({seq,message:{role:'assistant',content:[{type:'tool-call',id,name:'bash',arguments:JSON.stringify({command,cwd})}]}})
const result=(seq,id,text,isError=false)=>({seq,message:{role:'user',content:[{type:'tool-result',toolCallId:id,isError,content:[{type:'text',text}]}]}})
const err='Error: ALPHA v17 failed at src/alpha.js:12.'
const base=[call(3,'a','npm test','ALPHA'),result(4,'a',err,true)]
test('R210: later same command text is not recovery, only detected-error observation with result identity',()=>{
 const rows=[...base,call(13,'b','npm test','BETA'),result(14,'b','BETA v23 verified; ALPHA not tested.')]
 const pin=errorPinOf(rows,{requireActionable:true})
 assert.equal(pin,'## Last error\n- src/alpha.js:12: '+err+'\n- command: npm test\n- same text: later #14 no error detected')
 assert.doesNotMatch(pin,/blocking|recovered|unresolved/i)
})
test('R210: absent later same-text non-error result is not evidence that a different command did not resolve the error',()=>{
 const rows=[...base,call(13,'b','node --test src/alpha.test.js','ALPHA'),result(14,'b','ALPHA v17 verified 4/4.')]
 const pin=errorPinOf(rows,{requireActionable:true})
 assert.equal(pin,'## Last error\n- src/alpha.js:12: '+err+'\n- command: npm test\n- same text: no later result without detected error')
 assert.doesNotMatch(pin,/blocking|recovered|unresolved/i)
 assert.equal(errorPinOf([call(1,'b','npm test','ALPHA'),result(2,'b','ok')]),'')
})
