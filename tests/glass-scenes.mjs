import { fingerprint } from '../CapturePro/matching.ts'

// Evaluation only. An independent page and material renderer with the same
// scroll distances as the SE run. Neither the page nor the shape of the
// floating panel is an input to the stitching or reconstruction code.
export function makeGlassScene({
  width = 390, seed = 73105, dark = false, transmission = .34,
  headerTransmission = 0, icons = true, refraction = 2, blur = 3,
} = {}) {
  const height = 2622, top = 407, end = 2370, tail = 29
  const shifts = [1912, 1977, 1894, 1929, 2054]
  const offsets = [0]
  for (const shift of shifts) offsets.push(offsets.at(-1) + shift)
  const length = offsets.at(-1) + height, stride = width * 4, span = end - top
  const page = new Uint8Array(length * stride).fill(255)
  const rnd = n => ((seed = (Math.imul(seed, 22695477) + 1) >>> 0) >>> 8) % n
  const bg = dark ? [25,26,30] : [235,238,243], card = dark ? [43,45,50] : [255,255,255]
  const gray = v => [v,v,v]
  const edge = Math.round(width*.024), col = Math.floor(width/2-edge*1.5)
  const left = edge, right = width-edge-col
  const clamp = n => Math.min(255, Math.max(0, Math.round(n)))
  function rect(x, y, w, h, color) {
    for (let j = Math.max(0,Math.round(y)); j < Math.min(length,Math.round(y+h)); j++) {
      for (let i = Math.max(0,Math.round(x)); i < Math.min(width,Math.round(x+w)); i++) {
        page.set(color, j*stride + 4*i)
      }
    }
  }
  function oval(x, y, rx, ry, color) {
    for (let j = -ry; j <= ry; j++) {
      const r = rx * Math.sqrt(1-(j/ry)**2)
      rect(x-r,y+j,2*r,1,color)
    }
  }
  function lettering(x, y, w, rows, tone) {
    for (let j=0; j<rows; j++) {
      for (let u=4; u+15<w; u+=17) {
        const v = y+j*19+rnd(3), color = gray(tone+rnd(32))
        for (let k=0; k<4; k++) {
          rect(x+u+rnd(6),v+rnd(13),5+rnd(6),2,color)
          rect(x+u+rnd(13),v+rnd(6),2,4+rnd(7),color)
        }
      }
    }
  }
  // Two independently paced columns of illustrated cards, varying in size,
  // palette, stroke density and layout to supply the calibration references.
  rect(0,0,width,length,bg)
  for (const x of [left,right]) {
    for (let y=0; y<length; ) {
      const h=64+rnd(85)
      rect(x,y,col,h+68,card)
      rect(x,y,col,h,[42+rnd(148),47+rnd(136),37+rnd(158)])
      for (let k=0; k<Math.round(col/7); k++) {
        const radius=3+rnd(12)
        oval(x+radius+rnd(col-2*radius),y+radius+rnd(h-2*radius),
          radius,radius,[26+rnd(206),39+rnd(194),48+rnd(185)])
      }
      lettering(x,y+h+5,col,2,dark ? 193 : 35)
      oval(x+14,y+h+54,9,9,[51+rnd(129),120+rnd(85),103+rnd(122)])
      lettering(x+28,y+h+46,col-56,1,dark ? 115 : 102)
      y+=h+76+rnd(14)
    }
  }
  const short = offsets[1]+end, wide = offsets[4]+end
  // A near-flat gutter with a small curved transition between card and page.
  rect(0,short-38,width,75,bg)
  for (const x of [left,right]) {
    rect(x,short-38,col,34,card)
    lettering(x,short-29,col,1,108)
    for (let i=0; i<8; i++) {
      const pad=8-Math.sqrt(64-i*i)
      rect(x+pad,short-4+i,col-2*pad,1,card)
      rect(x+pad,short+24-i,col-2*pad,1,[58,87,115])
    }
    rect(x,short+24,col,13,[58,87,115])
  }

  // Wide gap across a dog illustration and a textured parking surface.
  // The paws, collar markings and lane stripe intersect the missing rows.
  rect(0,wide-165,width,332,bg)
  const cx = left+col*(.45+rnd(11)/100), fur = [195,131,67], paw = [252,238,203]
  rect(left,wide-165,col,256,[251,235,202])
  oval(cx,wide+68,col*.40,10,[215,195,165])
  oval(cx,wide-1,col*.29,59,fur)
  oval(cx,wide-5,col*.18,52,paw)
  for (const side of [-1,1]) {
    const x = cx+side*col*.17
    rect(x-col*.082,wide-15,col*.164,72,fur)
    oval(x,wide+55,col*.102,13,paw)
    for (let i=-1; i<=1; i++) rect(x+col*.036*i,wide+56,2,9,[150,81,35])
    oval(cx+side*col*.249,wide-89,col*.122,40,[122,64,38])
  }
  rect(cx-col*.25,wide-44,col*.50,11,[169,54,51])
  oval(cx,wide-92,col*.251,56,fur)
  for (const side of [-1,1]) oval(cx+side*col*.11,wide-109,col*.023,6,[35,17,18])
  oval(cx,wide-76,col*.154,21,paw)
  oval(cx,wide-83,col*.054,8,[47,32,26])
  oval(cx,wide-9,col*.065,12,[233,174,56])
  for (let i=-1; i<=1; i++) {
    rect(cx+col*.32,wide+13+i*26,11,3,[207,59,34])
    rect(cx+col*.32+4,wide+9+i*26,3,11,[207,59,34])
  }
  const slope=.00055+rnd(7)*.0001
  for (let j=-165; j<91; j++) {
    for (let i=0; i<col; i++) {
      const u=i/col, stripe=Math.abs(u-(.72+slope*j)) < .022+j*.000055
      const noise = rnd(12)-6 + 3*Math.sin(i*.089+j*.08) + 2*Math.cos(j*.30-u*4)
      const v = clamp((stripe ? 236 : 94 + j*.1 + u*25) + noise)
      page.set([v,v+1,v-(stripe ? 9 : 2)],(wide+j)*stride+4*(right+i))
    }
  }
  for (const x of [left,right]) {
    rect(x,wide+91,col,76,card)
    lettering(x,wide+100,col,2,dark ? 203 : 38)
    lettering(x+12,wide+148,col-26,1,116)
  }
  // A distinct caption within each exposed tail is the independent motion
  // anchor below the dock. The scroll matcher must find it on its own.
  for (const offset of offsets) {
    for (const x of [left,right]) {
      const y=offset+height-tail
      rect(x,y-7,col,tail+13,card)
      lettering(x,y-3,col,2,dark ? 176 : 52)
    }
  }

  const inset = Math.round(.05*width), radius = Math.min(58,Math.round(.049*width))
  const ink=dark ? [100,189,251] : [27,94,191]
  const icon=(x,depth) => {
    if (!icons) return false
    const slot=(width-2*inset)/5, dx=(x-inset)%slot - slot/2, dy=depth-46
    const r=Math.min(16,slot*.20), d=Math.hypot(dx,dy)
    return (Math.abs(dx) < slot*.23 && depth>=72 && depth<78) ||
      (d<r && d>r-4) || (Math.abs(dx)<2 && Math.abs(dy)<r*.48)
  }
  const frames=offsets.map(offset => {
    const frame=page.slice(offset*stride,(offset+height)*stride)
    const rule=dark ? 219 : 42
    for (let y=0;y<height-tail;y++) {
      if (y>=top && y<end) continue
      const head=y<top, d=head ? top-y-1 : y-end
      for (let x=0;x<width;x++) {
        const p=y*stride+4*x
        const edge=Math.min(x-inset,width-inset-1-x)
        const rim=head ? d : radius-Math.hypot(Math.max(0,radius-edge),Math.max(0,radius-d))
        if (rim<0) continue
        if (head && y>120 && y<185 && x>width*.11 && x<width*.89) frame.fill(118,p,p+3)
        else if (rim<1) frame.fill(rule,p,p+3)
        else if (icon(x,d)) frame.set(ink,p)
        else {
          const t=Math.min(1,d/110), highlight=Math.exp(-rim/4)
          const mix=(head ? headerTransmission : transmission) * (.7 + .56*t) * (1-.5*highlight)
          const color = (dark ? 19 : 244) + (dark ? 29 : 10)*highlight
          const dx=Math.round(refraction*Math.sin(d/16+x/77))
          const dy=Math.round(refraction*Math.cos(x/41+d/15)*(1-t*.5))
          const sx=Math.max(blur,Math.min(width-1-blur,x+dx))
          const sy=Math.max(blur,Math.min(length-1-blur,offset+y+dy))
          for (let c=0;c<3;c++) {
            let sum=0
            if (mix) {
              for (let j=-blur;j<=blur;j++) {
                const at=(sy+j)*stride+4*(sx-blur)+c
                for (let q=at;q<=at+8*blur;q+=4) sum+=page[q]
              }
            }
            const bias=color+(c-1)*t*7+Math.sin(x*.018)*3
            frame[p+c]=clamp(mix*sum/((2*blur+1)**2)+(1-mix)*bias)
          }
        }
      }
    }
    return frame
  })
  const keys=frames.map(frame=>fingerprint(width,height,frame))
  const joins=shifts.map(shift=>shift>span
    ? {cut:end, shift:span, barTrim:true, review:true, gapShift:shift, sharedRows:tail}
    : {cut:Math.floor((end+top+shift)/2), shift, clear:true})
  function read(i,from,to) {
    if (from<0 || from>=to || to>height) throw Error('Invalid row request')
    return frames[i].subarray(from*stride,to*stride)
  }
  function truth(i) {
    if (shifts[i]<=span) throw Error('No gap at this seam')
    return page.subarray((offsets[i]+end)*stride,(offsets[i+1]+top)*stride)
  }
  return {width,height,end,top,frames,page,shifts,offsets,keys,read,joins,truth,inset,icon,ink}
}
