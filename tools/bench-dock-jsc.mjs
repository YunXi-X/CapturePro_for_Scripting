// Same code and synthetic frames on two engines. These times measure
// restoration of already located gaps, never photo I/O or whole-page export.
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import assert from 'node:assert/strict'

function compare() {
  const {keys, joins, read}=makeGlassScene({width:1206})
  const deblur=createCNN(cnnWeights,softMargin)
  const model={deblur,convolve:createConvolution(dockWeights)}
  const results=[]
  for (const i of [1,4]) {
    const band=bridgeOcclusion(keys,joins,i,read)
    const times=[[],[]], hashes=[[],[]]
    for (let iter=-2;iter<5;iter++) {
      for (const n of iter%2?[0,1]:[1,0]) {
        const start=now()
        const job=n===0 ? inferGlass(band,keys,joins,i,read,deblur) : inferDock(band,keys,joins,i,read,model)
        let r=job.next()
        while(!r.done) r=job.next()
        const elapsed=now()-start
        if(!r.value || (!!r.value.specialized)!==!!n) throw Error('Missing model call')
        if (iter<0) continue
        times[n].push(elapsed)
        let hash=2166136261
        for(const v of r.value.bytes) hash=Math.imul(hash^v,16777619)
        hashes[n].push(hash>>>0)
      }
    }
    for (const n of [0,1]) {
      if (new Set(hashes[n]).size!==1) throw Error('Changed output between runs')
      results.push({rows:band.rows,version:n?'1.11.1':'1.10.0',hash:hashes[n][0],
        ms:Number(times[n].sort((a,b)=>a-b)[2].toFixed(2))})
    }
  }
  return JSON.stringify(results)
}
const names=['matching','occlusion','glass','cnn','cnnWeights','dockWeights','model']
const files=names.map(n=>'CapturePro/'+n+'.ts').concat('tests/glass-scenes.mjs')
const code=stripTypeScriptTypes(files.map(p=>readFileSync(p,'utf8').replace(/^import .*$/gm,'')).join('\n'))
  .replace(/^export /gm,'')
const program='(function(){ "use strict";\n'+code+'\nreturn ('+compare+')()})()'
const temp=mkdtempSync(join(tmpdir(),'capturepro-dock-'))
try {
  const exe=join(temp,'test')
  execFileSync('clang',['-O2','-framework','JavaScriptCore','tools/jsc-bench.c','-o',exe])
  const n=JSON.parse(Function('now','return '+program)(performance.now.bind(performance)))
  const j=JSON.parse(execFileSync(exe,{input:program,encoding:'utf8'}))
  assert.deepEqual(n.map(v=>v.hash),j.map(v=>v.hash))
  console.log(cpus()[0].model,process.version,'2 warmups + 5 trials, median time including preparation and blending')
  console.table(n.map(({ms,...r},i)=>({...r,Node_ms:ms,JSC_ms:j[i].ms})))
} finally {
  rmSync(temp,{recursive:true,force:true})
}
