import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { renderPassage } from '../lib/passage.js'
const hash=s=>createHash('sha256').update(s).digest('hex')
const sample=budget=>({
 control:Array.from({length:12},(_,i)=>'第'+i+'项 控制😀 '+('x'.repeat(45))+'\uD83D'),
 controlNumbers:Array.from({length:12},(_,i)=>i+1),
 numbered:true,compactLabels:true,compactNotes:true,latestDedupe:true,latestControl:'额外最新指令😀',latestNumber:12,
 stateBlock:'## Work state\nOpen — 保留原文',recent:'最近更新',workingSet:'已读内容',board:'要求',nextBanner:false,
 ledger:Array.from({length:16},(_,i)=>({id:'L'+i,rev:1,kind:'fact',text:i===0?'MAX = 2':'条目'+i+' 证据',...(i%2?{key:'k'+i}:{}),status:'active',seq:i+1,sourceSeq:i+1,cites:[1]})),
 ledgerMaxBytes:8000,ledgerCurrentIds:new Set(Array.from({length:10},(_,i)=>'L'+i)),bullets:true,
 values:Array.from({length:20},(_,i)=>({key:'V'+i,seq:i+1,text:'MAX = 2',label:'fixture: MAX = 2'})),
 index:Array.from({length:25},(_,i)=>({key:'E'+i,seq:i+1,text:'原始证据'+i,label:'Label '+i,kind:'fact',terms:['Label']})),
 indexCompact:true,indexLabelChars:48,dropped:3,budget,
})
const expected=[[0,1551,"dbb8014f9a6ae439c8e97b55514da354dbc93d91c63d29092e434b6f38f8b8c6"],[1,1551,"dbb8014f9a6ae439c8e97b55514da354dbc93d91c63d29092e434b6f38f8b8c6"],[400,1551,"dbb8014f9a6ae439c8e97b55514da354dbc93d91c63d29092e434b6f38f8b8c6"],[900,1551,"dbb8014f9a6ae439c8e97b55514da354dbc93d91c63d29092e434b6f38f8b8c6"],[1300,1551,"dbb8014f9a6ae439c8e97b55514da354dbc93d91c63d29092e434b6f38f8b8c6"],[2000,1996,"51e940d1c6d60f21043bc21653e33ac5385f536acce5190fde8a32d274539655"],[3000,2976,"82eccb8229823d5540496801756f7d527415a674dd9a2e19657abb3460f30bb6"],[5000,3186,"eae730ee205bd84958743257c21d005c8e76ddac21990ffb8bd73ce4ce3b4c3f"],[10000,3186,"eae730ee205bd84958743257c21d005c8e76ddac21990ffb8bd73ce4ce3b4c3f"]]
test('passage budget accounting preserves exact pre-R115 UTF-8 bytes at index/value/ledger cuts and fast path',()=>{
 for(const [budget,bytes,digest] of expected){const actual=renderPassage(sample(budget));assert.equal(Buffer.byteLength(actual),bytes);assert.equal(hash(actual),digest)}
})
