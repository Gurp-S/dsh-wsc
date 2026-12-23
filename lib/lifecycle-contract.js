// Request lifecycle and an action currently authorized to serve it are orthogonal.
// Only the model assesses meaning/current authorization; this module validates shape and identity.
export class LifecycleContractError extends Error {
  constructor(reason) { super(`wsc lifecycle contract: ${reason}; compaction declined`); this.code = 'WSC_LIFECYCLE_CONTRACT' }
}
const fail = reason => { throw new LifecycleContractError(reason) }
const reqNumber = value => typeof value === 'string' && /^u[1-9]\d*$/.test(value) ? Number(value.slice(1)) : value
const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
export function lifecycleRequestIds(ids) {
  if (!Array.isArray(ids) && !(ids instanceof Set)) fail('human request identity set missing')
  const out = [...ids]
  if (out.some(x=>!Number.isSafeInteger(x)||x<1) || new Set(out).size!==out.length) fail('invalid human request identity set')
  return out.sort((a,b)=>a-b)
}
export function validateLifecycle(parsed, {requestIds,controlCount,maxRows=6,doneArchive}={}) {
  const ids=lifecycleRequestIds(requestIds), allowed=new Set(ids)
  if (!Number.isSafeInteger(controlCount)||controlCount<0||ids.some(x=>x>controlCount)) fail('human identity exceeds control space')
  if (!parsed||typeof parsed!=='object'||Array.isArray(parsed)) fail('state object required')
  const status=new Map(), archivedDone=[]
  if(doneArchive!==undefined) {
    if(!Number.isSafeInteger(maxRows)||maxRows<1||maxRows>24||
       !(doneArchive.sourceByReq instanceof Map)||!Number.isSafeInteger(doneArchive.numberedCount)||doneArchive.numberedCount<0||
       !Array.isArray(parsed.doneArchived)||!Array.isArray(parsed.done))fail('invalid done archive contract')
    if(parsed.done.length>maxRows||(parsed.doneArchived.length>0&&parsed.done.length!==maxRows))fail('done archive cap/partition')
    for(const row of parsed.doneArchived) {
      if(!Array.isArray(row)||row.length!==2)fail('invalid archived done row')
      const [req,check]=row
      if(!Number.isSafeInteger(req)||!allowed.has(req)||status.has(req)||req===ids.at(-1))fail('invalid archived done identity')
      if(!Number.isSafeInteger(check)||check<0||check>doneArchive.numberedCount)fail('archived done check out of range')
      const sourceSeq=doneArchive.sourceByReq.get(req)
      if(!Number.isSafeInteger(sourceSeq)||sourceSeq<0)fail('archived done source unavailable')
      status.set(req,'archivedDone');archivedDone.push({req,check,sourceSeq})
    }
  }
  for(const slot of ['done','open','omitted']) {
    if(!Array.isArray(parsed[slot]))fail(`missing ${slot} array`)
    for(const row of parsed[slot]) {
      const req=reqNumber(row?.req)
      if(!allowed.has(req))fail(`invalid lifecycle req in ${slot}`)
      if(status.has(req))fail('duplicate lifecycle req')
      if(!clean(row[slot==='omitted'?'why':'fact']))fail(`empty ${slot} row`)
      if(slot==='done' && (!Number.isSafeInteger(row.check)||row.check<0||(doneArchive!==undefined&&row.check>doneArchive.numberedCount)))fail('invalid done check shape')
      status.set(req,slot)
    }
  }
  if(status.size!==allowed.size)fail('human lifecycle coverage incomplete')
  if(!Array.isArray(parsed.next)||parsed.next.length>Math.min(3,maxRows))fail('next action array/cap')
  const declaration=parsed.nextState
  if(parsed.next.length ? declaration!==undefined&&declaration!=='' : declaration!=='none'&&declaration!=='unknown')fail('next and nextState disagree')
  const actions=[], seen=new Set()
  for(const row of parsed.next) {
    const req=reqNumber(row?.req)
    if(!allowed.has(req)||!status.has(req))fail('next action lacks covered human req')
    if(doneArchive!==undefined&&(status.get(req)==='archivedDone'||status.get(reqNumber(row.authReq))==='archivedDone'))fail('archived done identity supports active next')
    let text=clean(row.text)
    // Old writers sometimes include the display suffix. Verify it instead of
    // trusting it; render exactly one canonical suffix from validated req.
    const marks=[...text.matchAll(/\(承 u([1-9]\d*)\)/g)]
    if(marks.length){if(marks.length!==1||marks[0].index+marks[0][0].length!==text.length||Number(marks[0][1])!==req)fail('next action req suffix conflict');text=text.slice(0,marks[0].index).trim()}
    if(!text||text.length>160)fail('invalid next action text length')
    const key=JSON.stringify([req,text]);if(seen.has(key))fail('duplicate next action');seen.add(key)
    const rendered=`${text} (承 u${req})`
    if(rendered.length>200)fail('next action provenance exceeds state row cap')
    actions.push({req,text:rendered})
  }
  return {actions,nextState:actions.length?'':declaration,requestIds:ids,...(doneArchive===undefined?{}:{archivedDone})}
}
