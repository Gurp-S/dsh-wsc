const HEAD='State row cap: omitted ',PRIOR='Previous handoff state. Current applicability unverified. '
const pos=n=>Number.isSafeInteger(n)&&n>0
const getId=row=>Number(/^req#([1-9]\d*);/.exec(row)?.[1])
function compactIds(ids){
 const sorted=[...ids].sort((a,b)=>a-b),parts=[]
 if(sorted.some((n,i)=>!pos(n)||(i>0&&n===sorted[i-1])))throw Error('invalid omitted request identity')
 for(let i=0;i<sorted.length;i++){let j=i;while(j+1<sorted.length&&sorted[j+1]===sorted[j]+1)j++;const literal=sorted.slice(i,j+1).map(n=>'req#'+n).join(', '),range='req#'+sorted[i]+'..req#'+sorted[j];parts.push(j>i&&range.length<literal.length?range:literal);i=j}
 return parts.join(', ')
}
export function formatStateCapOmission(done,open){
 const groups=[['done',done],['open',open]].filter(([,rows])=>rows.length>0),parts=groups.map(([kind,rows])=>rows.length+' earlier '+kind+': '+compactIds(rows.map(getId)))
 const text=HEAD+parts.join('; ')
 if(groups.length&&!parseStateCapOmission(text))throw Error('omitted request identity roundtrip failed')
 return text
}
export function parseStateCapOmission(row){
 if(typeof row!=='string')return null
 if(row.startsWith(PRIOR))row=row.slice(PRIOR.length)
 if(!row.startsWith(HEAD))return null
 const sections=row.slice(HEAD.length).split('; ');if(!sections.length||sections.length>2)return null
 const out={},all=[]
 for(const section of sections){const m=/^([1-9]\d*) earlier (done|open): (.+)$/.exec(section);if(!m||out[m[2]]||!pos(+m[1]))return null;let prev=0,total=0;const intervals=[]
 for(const p of m[3].split(', ')){const q=/^req#([1-9]\d*)(?:\.\.req#([1-9]\d*))?$/.exec(p);if(!q)return null;const a=+q[1],b=q[2]===undefined?a:+q[2];if(!pos(a)||!pos(b)||a<=prev||a>b)return null;total+=b-a+1;if(!Number.isSafeInteger(total)||total>+m[1])return null;prev=b;intervals.push([a,b]);all.push([a,b])}
 if(total!==+m[1])return null;out[m[2]]={count:total,intervals}}
 all.sort((a,b)=>a[0]-b[0]);for(let i=1;i<all.length;i++)if(all[i][0]<=all[i-1][1])return null
 return out
}
export function retainStateCapRows(rows,limit){
 const exact=rows.map((row,i)=>parseStateCapOmission(row)?i:-1).filter(i=>i!==-1);if(exact.length>limit)return null
 const required=new Set(exact),kept=new Set(rows.slice(0,limit).map((_,i)=>i))
 for(const i of exact){if(kept.has(i))continue;const last=[...kept].reverse().find(v=>!required.has(v));if(last===undefined)return null;kept.delete(last);kept.add(i)}
 return rows.filter((_,i)=>kept.has(i))
}
