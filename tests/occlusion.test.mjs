import assert from 'node:assert/strict'
import test from 'node:test'
import { makeGapOffsetPair } from './gap-offset-fixture.mjs'
import { edgeShift, fingerprint, matchSequence } from '../CapturePro/matching.ts'
import { protectEdges, stripBars } from '../CapturePro/edges.ts'
import { bridgeOcclusion } from '../CapturePro/occlusion.ts'

function plan({frames, width, height}) {
  const keys = frames.map(frame => fingerprint(width, height, frame))
  const read = (i,y,end) => {
    assert.ok(i >= 0 && i < frames.length && y >= 0 && y < end && end <= height)
    return frames[i].subarray(y*width*4, end*width*4)
  }
  const batch = matchSequence(keys)
  const verified = protectEdges(keys, batch.joins, read, edgeShift)
  const { joins } = stripBars(keys, verified, batch.bounds)
  return { keys, read, joins, verified }
}

const large = { width:1206, height:2622, header:407/2622, footer:252/2622, tail:61, exact:29 }
for (const params of [{...large,gap:14},{...large,gap:91},{gap:1},{gap:17,dark:true}]) {
  test('restore exposed RGBA and retain exact page length with '+params.gap+' covered rows', () => {
    const sample = makeGapOffsetPair(params)
    const { width, height, gap, shift, top, end, page, inset } = sample
    const { keys, read, joins, verified } = plan(sample)
    assert.equal(bridgeOcclusion(keys,verified,0,read),null)
    assert.equal(bridgeOcclusion(keys,[{...joins[0],manual:true}],0,read),null)
    for (const repair of [true,false]) {
      const band = bridgeOcclusion(keys,joins,0,read,repair)
      const { bytes, rows, kept } = band
      assert.equal(rows, gap)
      assert.equal(kept, 2*inset*gap)
      const out = Buffer.concat([read(0,0,end),bytes,read(1,top,height)])
      assert.equal(out.length, (height+shift)*width*4)
      const stride = width*4
      assert.ok(out.subarray(0,end*stride).equals(read(0,0,end)))
      assert.ok(out.subarray((end+gap)*stride).equals(read(1,top,height)))
      for (let y=0;y<gap;y++) {
        for (const x of [0,width-inset]) {
          const p = (end+y)*stride + 4*x
          assert.ok(out.subarray(p,p+4*inset).equals(page.subarray(p,p+4*inset)))
        }
        for (let x=inset;x<width-inset;x++) assert.equal(bytes[(width*y+x)*4+3],255)
      }
      const shade = params.dark ? 174 : 108
      assert.ok(bytes.some((_,i) => i%4===0 && bytes[i]===shade && bytes[i+1]===shade && bytes[i+2]===shade))
    }
  })
}

test('two clear neighbours identify different exposed columns on each side of the same gap', () => {
  const width=160, height=400, rows=12, edge=350, top=56
  const frames=Array.from({length:4},(_,k)=>new Uint8Array(width*height*4).fill(30+k*15))
  const keys=frames.map(frame=>fingerprint(width,height,frame))
  const stride=width*4, read=(i,y,e)=>frames[i].subarray(y*stride,e*stride)
  const joins=[{clear:true,shift:180,cut:285},{barTrim:true,review:true,shift:edge-top,gapShift:edge-top+rows,cut:edge},{clear:true,shift:199,cut:280}]
  // Deliberately make a different fixed control at each edge. The moving
  // strips in the neighbours are the only evidence for the visible shape.
  for(const k of [0,2]) {
    const d=joins[k].shift
    for(let y=0;y<rows;y++)for(let x=0;x<width;x++) {
      if(x<43) {
        const p=(edge+y)*stride+4*x
        frames[k+1].set(frames[k].subarray(p,p+4),p-d*stride)
      }
      if(x>=100) {
        const p=(top-rows+y)*stride+4*x
        frames[k].set(frames[k+1].subarray(p,p+4),p+d*stride)
      }
    }
  }
  const band=bridgeOcclusion(keys,joins,1,read)
  assert.equal(band.kept, (42+59)*rows)
  for (let y=0;y<rows;y++) {
    assert.equal(band.bytes[y*stride],45)
    assert.equal(band.bytes[y*stride+stride-1],60)
    assert.equal(band.bytes[y*stride+80*4+3],255)
  }
})

test('no inference when offset is missing, out of range or too expensive', () => {
  const never=()=>assert.fail('invalid intervals must not read image data')
  for (const gapShift of [undefined, 170, 226, 280, 272.5]) {
    const j={review:true,barTrim:true,cut:260,shift:226,gapShift}
    assert.equal(bridgeOcclusion([{height:300,width:400}],[j],0,never),null)
  }
  assert.equal(bridgeOcclusion([{height:4800,width:2600}],
    [{review:true,barTrim:true,cut:4200,shift:3700,gapShift:3950}],0,never), null)
})
