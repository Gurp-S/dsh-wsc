// Pure lexical source presentation. These are spans, not extracted semantic facts.
// Keep all source text; the Writer chooses which (if any) value is a work fact.
const DELIMITED=/\[[^\[\]\r\n]{1,512}\]|"(?:\\.|[^"\\\r\n]){1,512}"|'(?:\\.|[^'\\\r\n]){1,512}'|`[^`\r\n]{1,512}`|“[^”\r\n]{1,512}”|「[^」\r\n]{1,512}」|『[^』\r\n]{1,512}』/g
export function annotateSourceSlots(event,slots,{limit=128}={}) {
  const blocks=event.blocks.map((block,blockIndex)=>{
    if(typeof block.text!=='string'||slots.size>=limit)return block
    const original=block.text,exactValues=[]
    for(const m of original.matchAll(DELIMITED)){
      if(slots.size>=limit)break
      const value=m[0].slice(1,-1),start=m.index+1,end=m.index+m[0].length-1
      if(!value.length||Buffer.byteLength(value)>512)continue
      const id=slots.size+1
      exactValues.push([id,value])
      slots.set(id,{seq:event.seq,blockIndex,start,end,value})
    }
    return exactValues.length?{...block,exactValues}:block
  })
  return {...event,blocks}
}
