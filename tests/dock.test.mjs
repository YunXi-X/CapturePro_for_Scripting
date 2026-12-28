import test from 'node:test'
import assert from 'node:assert/strict'
import { createCNN, createConvolution } from '../CapturePro/cnn.ts'
import { cnnWeights } from '../CapturePro/cnnWeights.ts'
import { dockWeights } from '../CapturePro/dockWeights.ts'
import { softMargin } from '../CapturePro/model.ts'
import { edgeShift, matchSequence } from '../CapturePro/matching.ts'
import { protectEdges, stripBars } from '../CapturePro/edges.ts'
import { bridgeOcclusion } from '../CapturePro/occlusion.ts'
import { inferDock, inferGlass } from '../CapturePro/glass.ts'
import { makeGlassScene } from './glass-scenes.mjs'
import { makeGlassSequence } from './glass-inference-fixture.mjs'

const model = () => ({convolve:createConvolution(dockWeights), deblur:createCNN(cnnWeights,softMargin)})
function finish(job) {
  let step=job.next()
  while (!step.done) step=job.next()
  return step.value
}

test('10,023 glass parameters match the independently computed NumPy test vector', () => {
  const reference = [
    -1.036569, -1.1125381, -1.2106886, -1.0763892, -1.1323891, -1.2226768,
    -0.92841053, -0.99489343, -1.1551379, -1.043431, -0.88960886, -0.505682,
    -1.0221788, -0.8226831, -0.4496556, -0.97687876, -0.8111229, -0.5210525,
    -0.7943915, -0.8126221, -0.93083763, -0.6228165, -0.67886066, -0.8175109,
    -0.55631244, -0.66262126, -0.8054973, -0.87946606, -0.9172834, -0.8243756,
    -0.8569947, -0.93786514, -0.86713594, -0.90212893, -0.93739855, -0.8223083,
  ]
  assert.equal(dockWeights.length,10023)
  assert.notDeepEqual(dockWeights,cnnWeights)
  const probe = Float32Array.from({length:576},(_,i)=> ((i*37+11)%256)/127.5-1)
  const result = createConvolution(dockWeights)(probe,8,8)
  reference.forEach((v,i)=>assert.ok(Math.abs(v-result[i])<2e-6,'output '+i))
})

for (const dark of [false,true]) test('card gutter and parking scene with automatic cuts, dark='+dark, t=>{
  const {keys,read,shifts,truth}=makeGlassScene({dark})
  const batch=matchSequence(keys)
  const {joins}=stripBars(keys,protectEdges(keys,batch.joins,read,edgeShift),batch.bounds)
  assert.deepEqual(joins.map(j=>j.gapShift??j.shift),shifts)
  const network=model()
  for (const i of [1,4]) {
    const band=bridgeOcclusion(keys,joins,i,read)
    const original=band.bytes.slice(), expected=truth(i)
    const prior=finish(inferGlass(band,keys,joins,i,read,network.deblur))
    const out=finish(inferDock(band,keys,joins,i,read,network))
    assert.ok(out.specialized && out.transmitted>0)
    assert.deepEqual(out.base,prior.base)
    assert.deepEqual(band.bytes,original)
    let changed=0, oldErr=0, newErr=0
    for (let n=0;n<band.mask.length;n++) {
      const p=4*n
      let modified=false
      assert.equal(out.bytes[p+3],255)
      for(let k=p;k<p+3;k++) {
        if (!band.mask[n]) assert.equal(out.bytes[k],original[k])
        else {
          newErr+=Math.abs(out.bytes[k]-expected[k])
          oldErr+=Math.abs(prior.bytes[k]-expected[k])
          modified ||= out.bytes[k]!==out.base[k]
        }
      }
      if(modified) changed++
    }
    const count=3*(band.mask.length-band.kept)
    t.diagnostic([band.rows,oldErr/count,newErr/count].join(' / '))
    assert.ok(changed>0)
    assert.equal(out.changed,changed)
    if (i===4) assert.ok(newErr<oldErr)
  }
})

test('consistent material retains the deblurring model, unobservable gaps remain marked',()=>{
  for (const transmission of [0,.29]) {
    const {keys,joins,read}=makeGlassSequence({transmission})
    const band=bridgeOcclusion(keys,joins,4,read)
    const deblur=createCNN(cnnWeights,softMargin)
    const convolve=()=>assert.fail('unexpected specialized inference')
    const out=finish(inferDock(band,keys,joins,4,read,{convolve,deblur}))
    if (!transmission) assert.equal(out,null)
    else assert.deepEqual(out.bytes,finish(inferGlass(band,keys,joins,4,read,deblur)).bytes)
  }
})

test('cancelling a partially computed RGB plane never changes the next prediction or source',()=>{
  const {keys,joins,read,frames}=makeGlassScene({width:401})
  const band=bridgeOcclusion(keys,joins,4,read)
  const original=frames.map(a=>a.slice())
  const m=model(), run=m.convolve
  let calls=0
  m.convolve=(...args)=>{calls++;return run(...args)}
  const job=inferDock(band,keys,joins,4,read,m)
  while (!calls) assert.equal(job.next().done,false)
  job.return(null)
  const a=finish(inferDock(band,keys,joins,4,read,m))
  const b=finish(inferDock(band,keys,joins,4,read,model()))
  assert.deepEqual(a.bytes,b.bytes)
  assert.deepEqual(frames,original)
})
