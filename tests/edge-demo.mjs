// Compare two generated pairs without loading any device screenshots.
import { mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { makeEdgePair } from './edge-fixture.mjs'
import { fingerprint, edgeShift, matchSequence, planSlices, gapMarker } from '../CapturePro/matching.ts'
import { protectEdges } from '../CapturePro/edges.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { registerStretch } from '../CapturePro/stretch.ts'
import { repairRegistration, repairBands } from '../CapturePro/repair.ts'

const W = 1592, H = 890
const canvas = Buffer.alloc(W * H * 4, Buffer.from([246,248,250,255]))
const ink = '0x152737', muted = '0x465B6F', teal = '0x006E67', rust = '0xAA4722'
const draw = []
function label(x,y,size,text,color=ink) {
  draw.push('drawtext=fontfile=/System/Library/Fonts/STHeiti Medium.ttc:expansion=none:x='+x+
    ':y='+y+':fontsize='+size+':fontcolor='+color+':text='+text)
}
function rect(x,y,w,h,color) {
  draw.push('drawbox=x='+x+':y='+y+':w='+w+':h='+h+':color='+color+':t=fill')
}
function place(bytes, width, start, n, x, y) {
  const stride = width * 4
  assert.ok(start >= 0 && (start + n)*stride <= bytes.length)
  for (let r = 0; r < n; r++) {
    const p = (start + r)*stride
    canvas.set(bytes.subarray(p, p + stride), 4*(W*(y+r)+x))
  }
}
label(32,28,43,'浮栏裁剪时，哪些内容会丢失？')
label(1335,40,24,'CapturePro',teal)
rect(32,100,1528,2,'0xD7E0E5')

function render(pair, protect) {
  const {width,height,frames}=pair
  const keys=frames.map(p=>fingerprint(width,height,p))
  const {bounds,joins:base,reversed}=matchSequence(keys,repairRegistration(registerOverlap,registerStretch))
  assert.ok(!reversed)
  const read=(i,start,end)=>frames[i].subarray(start*width*4,end*width*4)
  const joins=protect?protectEdges(keys,base,read,edgeShift):base
  const slices=planSlices(height,joins)
  const {bands}=repairBands(keys,bounds,slices,joins,read)
  const pieces=[]
  for (const {index,start,end} of slices) {
    let pos=start
    for (const band of bands[index]) {
      pieces.push(read(index,pos,band.start),band.bytes)
      pos=band.end
    }
    pieces.push(read(index,pos,end))
    if (joins[index]?.review) {
      const {height:h,diameter:d,dark}=gapMarker(keys[index],end)
      const dots=Buffer.alloc(h*width*4,Buffer.from(dark?[0,0,0,255]:[255,255,255,255]))
      for(let row=0;row<h;row++)for(let x=0;x<width;x++)for(const i of [-1,0,1]){
        if(Math.hypot(row+.5-h/2,x+.5-width/2-2*d*i)<=d/2)dots.writeUInt32BE(0x888888ff,4*(row*width+x))
      }
      pieces.push(dots)
    }
  }
  return {pixels:Buffer.concat(pieces), join:joins[0]}
}

for(const [i,mode] of ['glass','gap'].entries()) {
  const pair=makeEdgePair(mode), {a,b,clean,width,height,overlap,shift}=pair
  const initial=render(pair,false), result=render(pair,true)
  const row=width*4
  assert.ok(initial.join.review && initial.join.cut <= shift + pair.markers.onlyA.z &&
    initial.join.cut - initial.join.shift >= pair.markers.onlyB.z + pair.markers.onlyB.height)
  const y=124+i*386
  label(32,y,29,i?'02    两块浮栏挡住同一片区域':'01    两块半透明浮栏分别挡住左右两侧',teal)
  const titles=['上图底部','下图顶部','按固定栏整行裁切',i?'保留边缘并标记缺口':'按列取原图像素']
  titles.forEach((title,j)=>label(32+389*j,y+53,24,title,j===3?teal:j===2?rust:ink))
  place(a,width,shift,overlap,32,y+98)
  place(b,width,0,overlap,421,y+98)
  place(initial.pixels,width,initial.join.cut-78,176,810,y+98)
  // Show the full height of both labels even when the gap has a marker.
  if (!i) {
    const edge=result.pixels.subarray(shift*row,height*row)
    assert.ok(edge.equals(clean.subarray(shift*row,height*row)))
    place(edge,width,0,overlap,1199,y+98)
  } else {
    assert.ok(result.join.review && result.pixels.subarray(0,height*row).equals(a)
      && result.pixels.subarray(-height*row).equals(b))
    place(result.pixels,width,height-116,252,1199,y+91)
  }
  label(32,y+301,23,i?'两张图都没有记录中间的 X。保留 A 和 B，分隔处仍需核对。':'只有上图保留绿色 A，只有下图保留蓝色 B。分列拼接后，重叠区的 63360 个像素与无浮栏底图完全相同。',muted)
  if (!i) rect(32,y+355,1528,2,'0xD7E0E5')
}
label(32,848,21,'两组均为合成用例。第二组保留了缺口两侧的画面，省略号表示内容缺失。',muted)
mkdirSync('dist', {recursive:true})
execFileSync('ffmpeg',['-v','error','-y','-f','rawvideo','-pix_fmt','rgba','-s',W+'x'+H,'-i','pipe:0',
  '-vf', draw.join(','),'-frames:v','1','-update','1','dist/CapturePro-edges.png'],{input:canvas})
