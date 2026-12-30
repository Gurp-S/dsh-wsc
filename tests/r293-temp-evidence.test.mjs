import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {setWorkspaceRoot,isOutsideWorkspace,isEnvironmentalPath} from '../lib/values.js'
import {historyIndex} from '../lib/evidence-index.js'
import {errorPinOf} from '../lib/error-pin.js'

const envelope = (f,b) => '<path>'+f+'</path>\n<type>file</type>\n<content>\n'+b
function rows(name,args,text,isError=false){return [
 {seq:1,message:{role:'assistant',content:[{type:'tool-call',id:'c',name,arguments:args}]}},
 {seq:2,message:{role:'user',content:[{type:'tool-result',toolCallId:'c',isError,content:[{type:'text',text}]}]}}
]}
function fixture(fn) {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wsc-r293-'))
 const root=path.join(dir,'AppData','Local','Temp','my project')
 fs.mkdirSync(path.join(root,'src'),{recursive:true})
 try{setWorkspaceRoot(root);fn(root,dir)}finally{setWorkspaceRoot(process.cwd());fs.rmSync(dir,{recursive:true,force:true})}
}
test('R293: read, output and flagged error survive a workspace beneath Temp',()=>fixture(root=>{
 const f=path.join(root,'src','report.js'),txt=envelope(f,'1: normal content')
 fs.writeFileSync(f,'fixture')
 assert.equal(isOutsideWorkspace(f),false)
 assert.deepEqual(historyIndex(rows('read',{path:f},txt)).map(x=>[x.seq,x.kind,x.label]),[[2,'read','read src/report.js']])
 assert.equal(historyIndex(rows('pwsh',{command:'node src/report.js'},envelope(f,'1: no output'))).find(x=>x.kind==='output')?.label,'result no output')
 assert.match(errorPinOf(rows('read',{path:f},envelope(f,'Error: failed'),true)),/Error: failed/)
 assert.equal(isOutsideWorkspace(path.join(root,'src','removed.js')),false)
}))
test('R293: the Temp exemption does not include siblings, nested temp, spill, transcripts or link escapes',()=>fixture((root,dir)=>{
 const out=path.join(dir,'other');fs.mkdirSync(out)
 const link=path.join(root,'link');fs.symlinkSync(out,link,process.platform==='win32'?'junction':'dir')
 for(const f of [root+'-other'+path.sep+'src.js',root+path.sep+'..'+path.sep+'other',path.join(root,'nested','AppData','Local','Temp','log.txt'),path.join(root,'dsh-spill-fixture','r.txt'),path.join(root,'out','round-37.jsonl'),path.join(link,'missing.js')]){
   assert.equal(isOutsideWorkspace(f),true,f)
   assert.deepEqual(historyIndex(rows('read',{path:f},envelope(f,'ok'))),[])
 }
 const f=path.join(root,'src','a.js')
 assert.equal(isEnvironmentalPath(envelope(f,path.join(root+'-other','leak'))),true)
}))
