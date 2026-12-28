// Render a labelled reference comparison from synthetic pixels, with no
// user captures. Run with Node's --experimental-strip-types on macOS.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createCNN, createConvolution } from '../CapturePro/cnn.ts'
import { cnnWeights } from '../CapturePro/cnnWeights.ts'
import { dockWeights } from '../CapturePro/dockWeights.ts'
import { softMargin } from '../CapturePro/model.ts'
import { edgeShift, matchSequence } from '../CapturePro/matching.ts'
import { protectEdges, stripBars } from '../CapturePro/edges.ts'
import { bridgeOcclusion } from '../CapturePro/occlusion.ts'
import { inferDock, inferGlass } from '../CapturePro/glass.ts'
import { makeGlassScene } from '../tests/glass-scenes.mjs'

const net = {convolve:createConvolution(dockWeights), deblur:createCNN(cnnWeights,softMargin)}
function finish(job) {
  let step=job.next()
  while (!step.done) step=job.next()
  return step.value
}
function score(data,truth,mask) {
  let sum=0, num=0
  for (let n=0; n<mask.length; n++) {
    if (!mask[n]) continue
    for(let c=4*n;c<4*n+3;c++) sum+=Math.abs(data[c]-truth[c])
    num+=3
  }
  return sum/num
}

function panel(sample, i, band, prev, next) {
  const {width, read, truth, end, top} = sample
  const left=240, pad=26, bar=9, heading=104, above=116, below=28
  const w=left+width+pad, h=above+band.rows+below
  const views=[read(i,end,end+band.rows),prev.bytes,next.bytes,truth(i)]
  const names=['浮栏下的原始信号','旧版去模糊 CNN','新版浮栏 CNN','无遮挡底图']
  const height=heading+views.length*(h+bar)+47
  const img=Buffer.alloc(w*height*4,Buffer.from([18,28,43,255]))
  const filters=[]
  const label=(text,x,y,size,color='white')=>filters.push('drawtext=fontfile=/System/Library/Fonts/STHeiti Medium.ttc:text='+
    text+':x='+x+':y='+y+':fontsize='+size+':fontcolor='+color)
  label('半透明浮栏下的图像修复',27,22,35)
  label('合成场景  /  第 5、6 张之间  /  91 行遮挡',29,68,20,'0xabc0da')
  label('CapturePro   1.11.1',w-243,34,22,'0x72e3ca')
  for (const [k,view] of views.entries()) {
    const region = Buffer.concat([read(i,end-above,end),view,read(i+1,top,top+below)])
    const y=heading+k*(h+bar)
    for (let j=0;j<h;j++) region.copy(img,4*((y+j)*w+left),j*4*width,(j+1)*4*width)
    const color=k===2?'0x72e3ca':'0xb7cde4'
    label(names[k],28,y+75,22,k===2?color:'white')
    const note=k===1||k===2?'误差   '+score(view,truth(i),band.mask).toFixed(2):k===0?'上图底栏局部':'仅用于计算误差'
    label(note,28,y+111,18,color)
    filters.push('drawbox=x='+(left-9)+':y='+(y+above)+':w=5:h='+band.rows+':color='+color+':t=fill')
  }
  label('每幅左侧的竖线标出缺口高度。误差仅在无法直接取回的像素上计算，越低越好。',28,height-39,18,'0xabc0da')
  execFileSync('ffmpeg',['-v','error','-y','-f','rawvideo','-pix_fmt','rgba','-s',w+'x'+height,
    '-i','pipe:0','-vf',filters.join(','),'-frames:v','1','-update','1','dist/CapturePro-dock.png'],{input:img})
}

mkdirSync('dist', {recursive:true})
const report=[]
for (const cfg of [
  {width:1206}, {width:1206,dark:true}, {width:390}, {width:390,dark:true},
  ...Array.from({length:12},(_,n)=>({seed:80491+n,width:n%4<2?390:540,dark:n%2===1,
      transmission:[.21,.39,.52][n%3],blur:2+(n%4),refraction:[1,4,2][n%3]})),
]) {
  const sample=makeGlassScene(cfg)
  const {keys, read, shifts, truth, top, end}=sample
  const batch=matchSequence(keys)
  const {joins}=stripBars(keys,protectEdges(keys,batch.joins,read,edgeShift),batch.bounds)
  for (const i of [1,4]) {
    const j=joins[i]
    const result={...cfg, seam:i+1}
    const band=j && bridgeOcclusion(keys,joins,i,read)
    if (!band || j.gapShift!==shifts[i] || j.cut!==end || j.cut-j.shift!==top) {
      report.push({...result,status:'no matching interval'})
      continue
    }
    const prev=finish(inferGlass(band,keys,joins,i,read,net.deblur))
    const next=finish(inferDock(band,keys,joins,i,read,net))
    if (!prev || !next) {
      report.push({...result,status:'not inferred'})
      continue
    }
    const expected=truth(i)
    assert.equal(expected.length,next.bytes.length)
    for(let n=0;n<band.mask.length;n++) if (!band.mask[n]) {
      for(let c=4*n;c<4*n+4;c++) assert.equal(next.bytes[c],band.bytes[c])
    }
    const [base,before,after]=[next.base,prev.bytes,next.bytes].map(v=>score(v,expected,band.mask))
    report.push({...result,rows:band.rows,status:next.specialized?'dock':'deblur',base,before,after})
    if (cfg.width===1206 && !cfg.dark && i===4) panel(sample,i,band,prev,next)
  }
}
writeFileSync('dist/CapturePro-dock-metrics.json',JSON.stringify(report,null,2)+'\n')
console.table(report.map(o=>({...o,base:o.base?.toFixed(2),before:o.before?.toFixed(2),after:o.after?.toFixed(2)})))
for(const seam of [2,5]) {
  const more=report.filter(o=>o.seed && o.seam===seam && o.after!==undefined)
  const mean=k=>more.reduce((s,v)=>s+v[k],0)/more.length
  console.log('Extra holdout',seam,more.length,'of 12 measured',more.filter(o=>o.after<o.before).length,'improved',mean('before'),mean('after'))
}
