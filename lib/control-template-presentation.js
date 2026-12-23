const HEAD='Control events (verbatim; each #control @source-seq kind independent; template wording = prefix + middle + suffix; original user wording authoritative):'
const END='[/control events]',START='[template]',CLOSE='[/template]'
const quote=JSON.stringify,bytes=x=>Buffer.byteLength(x,'utf8'),fail=m=>{throw Error('wsc control template: '+m)}
const pos=n=>Number.isSafeInteger(n)&&n>0,addr=n=>Number.isSafeInteger(n)&&n>=0
const validKind=x=>x==='user'||x==='goal'
const validText=s=>typeof s==='string'&&Buffer.from(s,'utf8').toString('utf8')===s
const prefix=(a,b)=>{let i=0;while(i<Math.min(a.length,b.length)&&a[i]===b[i])i++;return a.slice(0,i)}
const suffix=(a,b,limit)=>{let i=0;while(i<Math.min(a.length,b.length,limit)&&a[a.length-1-i]===b[b.length-1-i])i++;return a.slice(a.length-i)}
function validate(e,last,seenSeqs){if(!pos(e.number)||e.number<=last||!addr(e.seq)||seenSeqs.has(e.seq)||!validKind(e.kind)||!validText(e.text)||!e.text.length)fail('invalid identity/text');seenSeqs.add(e.seq)}
const head=e=>'#'+e.number+' @'+e.seq+' '+e.kind+' '
const solo=e=>head(e)+'text='+quote(e.text)
function group(entries,chars,i){
 let p=chars[i],s=chars[i],min=p.length,end=i+1
 while(end<entries.length){
   const c=chars[end],newMin=Math.min(min,c.length),pp=prefix(p,c),ss=suffix(s,c,newMin-pp.length)
   if(pp.length+ss.length<16)break
   p=pp;s=ss;min=newMin;end++
 }
 return {p,s,end}
}
export function renderControlTemplate(entries){
 if(!Array.isArray(entries)||!entries.length)fail('no entries')
 const seen=new Set(),out=[HEAD],chars=[];let last=0,groups=0,grouped=0
 for(const e of entries){validate(e,last,seen);last=e.number;chars.push(Array.from(e.text))}
 for(let i=0;i<entries.length;){
   const {p,s,end}=group(entries,chars,i)
   if(end-i>=3){
     const rows=entries.slice(i,end),lines=[START,'prefix='+quote(p.join('')),'suffix='+quote(s.join('')),...rows.map((e,j)=>head(e)+'middle='+quote(chars[i+j].slice(p.length,chars[i+j].length-s.length).join(''))),CLOSE]
     if(bytes(lines.join('\n'))<bytes(rows.map(solo).join('\n'))){out.push(...lines);groups++;grouped+=rows.length;i=end;continue}
     // No profit: emit the whole tested run as literals; never rescan every suffix.
     out.push(...rows.map(solo));i=end;continue
   }
   out.push(solo(entries[i++]))
 }
 out.push(END);const text=out.join('\n')
 return {text,groups,grouped,bytes:bytes(text)}
}
const parseQuoted=s=>{try{const x=JSON.parse(s);if(!validText(x)||quote(x)!==s)fail('invalid string');return x}catch{fail('invalid string')}}
export function decodeControlTemplate(text){
 if(!validText(text))fail('invalid UTF8')
 const lines=text.split('\n');if(lines.shift()!==HEAD||lines.pop()!==END)fail('invalid envelope')
 const out=[],seen=new Set();let last=0,p=null,s=null,count=0
 for(let i=0;i<lines.length;i++){const line=lines[i]
   if(line===START){if(p!==null||!lines[i+1]?.startsWith('prefix=')||!lines[i+2]?.startsWith('suffix='))fail('invalid template start');p=parseQuoted(lines[++i].slice(7));s=parseQuoted(lines[++i].slice(7));if(!p&&!s)fail('empty template');count=0;continue}
   if(line===CLOSE){if(p===null||count<3)fail('invalid template close');p=null;s=null;continue}
   const m=/^#([1-9]\d*) @(0|[1-9]\d*) (user|goal) (text|middle)=(.+)$/.exec(line);if(!m||((p!==null)!==(m[4]==='middle')))fail('invalid record')
   const value=parseQuoted(m[5]),e={number:+m[1],seq:+m[2],kind:m[3],text:p===null?value:p+value+s};validate(e,last,seen);last=e.number;out.push(e);if(p!==null)count++
 }
 if(p!==null||!out.length)fail('unclosed/empty template');return out
}
