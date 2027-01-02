import test from 'node:test';import assert from 'node:assert/strict';import {bindAuthorizationRows,parseAuthorizationActionRow} from '../lib/authorization-row.js';import {AUTH_NEXT_HEADING,renderCheckpointState,readCheckpointState,readNextState,carryCheckpointState,fitCheckpointState,assertCheckpointState} from '../lib/checkpoint-state.js';
const gate={allow:true,findings:[{req:1,authReq:2,sourceSeq:3340,status:'no-cancelled-authorization-proved'}]};const state={done:['req#2; reported'],open:['req#1; pending'],next:bindAuthorizationRows(['Continue allowed task (承 u1)'],gate),unknown:[]};const text=renderCheckpointState(state,'',{authorization:true});
test('source-bound next renders and reads all identities',()=>{assert.ok(text.includes(AUTH_NEXT_HEADING));const s=readCheckpointState(text);assert.deepEqual(parseAuthorizationActionRow(s.next[0]),{text:'Continue allowed task',authReq:2,sourceSeq:3340,req:1});assert.equal(renderCheckpointState(s),text);assertCheckpointState({summary:[{type:'text',text}],state,nextState:'',authorizationContract:true})});
test('carry removes active action and preserves original verified-source proposal only',()=>{const c=carryCheckpointState(readCheckpointState(text));assert.deepEqual(c.next,[]);assert.ok(c.unknown.some(r=>r.includes('current authorization unverified')&&r.includes(state.next[0])));assert.equal(readNextState(renderCheckpointState(c)),'unknown');assert.ok(renderCheckpointState(c).includes(AUTH_NEXT_HEADING))});
test('source marker corruption cannot be read in authorization mode',()=>{for(const t of [text.replace(' [auth u2 @#3340]',''),text.replace('auth u2','auth u0'),text.replace('@#3340','@#999999999999999999'),text.replace('Continue','[auth u3 @#9] Continue')])assert.equal(readCheckpointState(t),null);const old=renderCheckpointState(state,'',{lifecycle:true});assert.throws(()=>assertCheckpointState({summary:[{type:'text',text:old}],state,authorizationContract:true}),/state_required/)});
test('bind refuses missing mismatched and cancelled auth; fit never cuts active Next',()=>{assert.throws(()=>bindAuthorizationRows(['Continue (承 u3)'],gate));assert.throws(()=>bindAuthorizationRows(state.next,{...gate,allow:false}));const s=readCheckpointState(text);assert.equal(fitCheckpointState(s,20),null);const f=fitCheckpointState(s,Buffer.byteLength(text)+1);assert.deepEqual(f.next,s.next);assert.equal(renderCheckpointState(f),text)});

test('row provenance parsing and whole-checkpoint budget are separate; legacy producer cap remains',()=>{
 const action='x'.repeat(265)+' (承 u1)'
 assert.throws(()=>bindAuthorizationRows([action],gate))
 const rows=bindAuthorizationRows([action],gate,{wholeCheckpointBudget:true})
 assert.deepEqual(parseAuthorizationActionRow(rows[0]),{text:'x'.repeat(265),req:1,authReq:2,sourceSeq:3340})
 const proposed={done:[],open:[],next:rows,unknown:[]},published=renderCheckpointState(proposed,'',{authorization:true})
 assert.equal(renderCheckpointState(readCheckpointState(published)),published)
 assertCheckpointState({summary:[{type:'text',text:published}],state:proposed,nextState:'',authorizationContract:true})
 assert.equal(fitCheckpointState(readCheckpointState(published),50),null)
 assert.throws(()=>bindAuthorizationRows([action],{...gate,allow:false},{wholeCheckpointBudget:true}))
})
