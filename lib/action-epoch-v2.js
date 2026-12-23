import {hostExecutionFacts} from './host-execution.js';
const addr=n=>Number.isSafeInteger(n)&&n>=0;
const ref=x=>typeof x==='string'&&/^u[1-9]\d*$/.test(x)?Number(x.slice(1)):x;
const fail=m=>{throw Error('wsc action provenance: '+m)};
export function buildRequestOrigins(events,limit,derive){
 let turn=null,turnStartSeq=null,step=null,prev=-1;
 const origins=new Map(),cancelled=new Map();
 for(const e of events){
   if(!addr(e?.seq))continue;if(e.seq>limit)break;
   if(e.seq!==prev+1)fail('incomplete or unordered host event prefix');prev=e.seq;
   const d=e.data??{};
   switch(e.type){
     case 'turn/start':
       if(turn!==null||!addr(d.turn))fail('unproved turn start');
       // Replay hosts can repeat a numeric label after closing the prior turn.
       // Cancellation belongs to the unique start event, never the reused label.
       turn=d.turn;turnStartSeq=e.seq;break;
     case 'step/start':
       if(turn===null||step!==null||d.turn!==turn||!addr(d.step))fail('unproved step start');
       step=d.step;break;
     case 'step/end':
       if(turn===null||step===null||d.turn!==turn||d.step!==step)fail('unproved step end');
       step=null;break;
     case 'turn/end':
       if(turn===null||step!==null||d.turn!==turn)fail('unproved turn close');
       if(d.reason?.kind==='aborted'&&d.reason?.reason?.kind==='user')cancelled.set(turnStartSeq,e.seq);
       turn=null;turnStartSeq=null;break;
     case 'user/message': {
       const m=derive(e);
       if(m?.role==='user'&&m.source?.kind==='user'){
         // An authoritative open turn proves membership. Replay histories may
         // admit a user before step/start; absence of a step is not invented.
         if(turn===null)fail('user outside proved turn');
         if((d.turn!==undefined&&d.turn!==turn)||(d.step!==undefined&&d.step!==step))fail('reported origin conflicts with envelope');
         origins.set(e.seq,{turn,turnStartSeq,step});
       }break;
     }
   }
 }
 if(prev!==limit)fail('missing frozen terminal event');return{origins,cancelled}
}
export function prepareActionAuthorization({events,deriveEventMessage,boundary,controlRows}) {
 const facts=hostExecutionFacts(events,boundary),limit=facts.closingSeq??facts.end
 const {origins,cancelled}=buildRequestOrigins(events,limit,deriveEventMessage)
 if(!Array.isArray(controlRows))fail('invalid inputs')
 const sources=Object.freeze(controlRows.map(row=>{
   const origin=origins.get(row.seq)
   return origin?Object.freeze({seq:row.seq,turn:origin.turn,step:origin.step,cancellation:cancelled.get(origin.turnStartSeq)}):null
 }))
 const audit=next=>{
   if(!Array.isArray(next))fail('invalid inputs')
   const findings=next.map((x,index)=>{
     const req=ref(x?.req),authReq=ref(x?.authReq),row=sources[authReq-1],task=sources[req-1]
     if(!Number.isSafeInteger(req)||req<1||!task)return{index,req,status:'unverified-task'}
     if(!Number.isSafeInteger(authReq)||authReq<1||!row)return{index,req,authReq:authReq??null,status:'unverified-authorization-source'}
     const cancellation=row.cancellation
     return{index,req,authReq,sourceSeq:row.seq,turn:row.turn,status:cancellation!==undefined&&row.seq<cancellation?'cancelled-authorization-origin':'no-cancelled-authorization-proved',...(cancellation===undefined?{}:{cancellation})}
   })
   return{allow:findings.every(x=>x.status==='no-cancelled-authorization-proved'),findings}
 }
 return Object.freeze({facts:Object.freeze({...facts,rows:Object.freeze([...facts.rows])}),sources,audit})
}
export function auditActionAuthorization(input){return prepareActionAuthorization(input).audit(input.next).findings}
export function gateActionAuthorization(input){return prepareActionAuthorization(input).audit(input.next)}
