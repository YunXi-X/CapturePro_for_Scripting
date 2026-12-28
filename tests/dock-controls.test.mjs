import test from 'node:test'
import assert from 'node:assert/strict'
import { createCNN, createConvolution } from '../CapturePro/cnn.ts'
import { cnnWeights } from '../CapturePro/cnnWeights.ts'
import { dockWeights } from '../CapturePro/dockWeights.ts'
import { softMargin } from '../CapturePro/model.ts'
import { fingerprint } from '../CapturePro/matching.ts'
import { bridgeOcclusion } from '../CapturePro/occlusion.ts'
import { inferGlass, inferDock } from '../CapturePro/glass.ts'

function finish(job) {
  let step = job.next()
  while (!step.done) step = job.next()
  return step.value
}

// The first two scrolls reveal the page behind the translucent panel. On
// the third scroll only the opaque controls change state. The true page
// contains neither a blue button over the cream panel nor dark grey icons
// over the asphalt. Provide the true cuts to isolate reconstruction.
function changingControls(width) {
  const height = 1400, cut = 1260, top = 200, rows = 91
  const stride = 4*width
  const joins = [
    { shift:925, cut:1200, clear:true },
    { shift:940, cut:1200, clear:true },
    { shift:cut-top, cut, barTrim:true, review:true, gapShift:cut-top+rows },
  ]
  const frames = Array.from({length:4}, () => new Uint8Array(height*stride).fill(255))
  const truth = new Uint8Array(rows*stride).fill(255)
  for (const frame of frames) {
    for (let p=0; p<top*stride; p+=4) frame.fill(229,p,p+3)
  }
  for (let i=0; i<joins.length; i++) {
    const target = i===2, gray = i===0 ? 130 : 242
    for (let y=-10; y<rows; y++) for (let x=0; x<width; x++) {
      const u=x/width, p=(cut+y)*stride+4*x
      const rgb = target ? (u<.5 ? [236,216,198] : [102,103,100]) : [gray,gray,gray]
      if (!target) frames[i+1].set(rgb,p-joins[i].shift*stride)
      else if (y>=0) truth.set(rgb,y*stride+4*x)
      frames[i].set(rgb,p)
      if (y<0 || u<.05 || u>.95) continue
      if (u>.54 && u<.91 && y>=28 && y<66 && x%47<38) {
        frames[i].fill(target ? 65 : 102,p,p+3)
      } else if ((u-.17)**2+((y-58.5)/Math.min(width,780))**2 < .041**2) {
        frames[i].set(target ? [10,95,245] : [44,56,75],p)
      } else {
        const t = .3*(.62+.75*y/rows)
        for (let c=0; c<3; c++) frames[i][p+c] = Math.round(rgb[c]*t+246*(1-t))
      }
    }
  }
  const keys = frames.map(frame => fingerprint(width,height,frame))
  const read = (i,a,b) => frames[i].subarray(a*stride,b*stride)
  return { keys, joins, read, truth }
}

// Score the interiors independently so that a narrow saturated artefact
// cannot disappear in the average over the whole image or the light side.
function measure(bytes, truth, width) {
  let error=0, count=0, blue=0, red=0, black=0
  for (let p=0; p<bytes.length; p+=4) {
    const u = (p/4%width)/width
    if (u<.08 || u>.92 || Math.abs(u-.5)<.06) continue
    const r=bytes[p], g=bytes[p+1], b=bytes[p+2]
    if (u<.5) {
      if (b-r>30) blue++
      if (r-b>85) red++
    } else if ((r+g+b)/3<60) black++
    for (let c=p; c<p+3; c++) error += Math.abs(bytes[c]-truth[c])
    count++
  }
  return { mae:error/(3*count), blue, red, black }
}

test('changing opaque dock controls do not paint a coloured spot or black band across the page', t => {
  const model = {convolve:createConvolution(dockWeights), deblur:createCNN(cnnWeights,softMargin)}
  for (const width of [390,1206]) {
    const {keys,joins,read,truth} = changingControls(width)
    const band = bridgeOcclusion(keys,joins,2,read)
    const prior = finish(inferGlass(band,keys,joins,2,read,model.deblur))
    const result = finish(inferDock(band,keys,joins,2,read,model))
    assert.ok(result?.specialized && result.transmitted>0)
    const old = measure(prior.bytes,truth,width), current = measure(result.bytes,truth,width)
    t.diagnostic(JSON.stringify({width,old,current,limited:result.limited}))
    assert.equal(current.blue,0, 'blue button leaked into cream panel')
    assert.equal(current.red,0, 'strong red fringe appeared in cream panel')
    assert.equal(current.black,0, 'dark control shapes appeared in grey panel')
    assert.ok(result.limited>0 && result.limited<=band.mask.length-band.kept)
    assert.ok(current.mae<old.mae+4, 'flat backgrounds deteriorated despite reliable interpolation')
  }
})
