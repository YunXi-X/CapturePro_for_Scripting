import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { createPNGStream } from '../CapturePro/png.ts'
import { writeOutput, addToPhotos } from '../CapturePro/output.ts'

function host(t) {
  const root = fs.mkdtempSync(join(tmpdir(),'capture-output-'))
  let closed = false
  globalThis.FileManager = { documentsDirectory: root, temporaryDirectory: root,
    exists: fs.existsSync, createDirectory: (path, recursive) => fs.mkdirSync(path,{recursive}),
    remove: fs.unlinkSync, stat: fs.statSync, rename(from,to) {
      assert.ok(closed)
      fs.renameSync(from,to)
    } }
  globalThis.FileEntity = { openNewForWriting(path) {
    closed = false
    const fd = fs.openSync(path,'wx')
    return {write: bytes => fs.writeSync(fd,bytes), close(){fs.closeSync(fd);closed = true}}
  }}
  globalThis.Data = {fromUint8Array: bytes=>bytes}
  globalThis.Photos = { authorizationStatus: ()=>'authorized', savePhoto: async () => true }
  t.after(()=>{
    fs.rmSync(root,{recursive:true,force:true})
    for(const key of ['FileManager','FileEntity','Data','Photos'])delete globalThis[key]
  })
  return root
}

function part(width, height, scale, color) {
  function image(n) {
    return {width:width/scale,height:n/scale,croppedTo({y,height:h}) {
      assert.ok(y>=0 && y+h<=n/scale)
      return image(Math.round(h*scale))
    },getPixelData() {
      assert.ok(n*width <= 128000)
      return {width,height:n,data:{toUint8Array:()=>Buffer.alloc(width*n*4,Buffer.from(color))}}
    }}
  }
  return {height,image:image(height)}
}

test('long PNG is streamed to disk, including the marker, before any Photos call', async t=>{
  host(t)
  const width=1206
  const a=part(width,3200,3,[1,2,3,255]), b=part(width,3500,2,[4,7,9,255])
  a.gap = {height:60,diameter:12,dark:true}
  const file=await writeOutput([a,b],width,6760,()=>{},createPNGStream)
  const png=fs.readFileSync(file.path)
  assert.equal(png.length,file.size)
  assert.equal(png.readUInt32BE(16),width)
  assert.equal(png.readUInt32BE(20),6760)
  const blocks=[]
  for(let i=8;i<png.length;){
    const length=png.readUInt32BE(i)
    if(png.toString('ascii',i+4,i+8)==='IDAT')blocks.push(png.subarray(i+8,i+8+length))
    i+=length+12
  }
  const raw=inflateSync(Buffer.concat(blocks))
  const stride=4*width+1
  assert.equal(raw.length,stride*6760)
  assert.equal(raw.readUInt32BE(stride*3199+1),0x010203ff)
  assert.equal(raw.readUInt32BE(stride*3230+1+4*603),0x888888ff)
  assert.equal(raw.readUInt32BE(stride*3260+1),0x040709ff)
  assert.equal(raw.readUInt32BE(raw.length-4),0x040709ff)
  Photos.savePhoto = async (path,options)=>{
    assert.equal(path,file.path)
    assert.equal(options.fileName,file.name)
    assert.equal(options.shouldMoveFile,false)
    assert.ok(fs.existsSync(path))
    return true
  }
  await addToPhotos(file)
  Photos.authorizationStatus = ()=>'denied'
  await assert.rejects(addToPhotos(file),/权限/)
  Photos.authorizationStatus = ()=>'notDetermined'
  Photos.savePhoto = async ()=>false
  await assert.rejects(addToPhotos(file),/未确认/)
  Photos.savePhoto = async ()=>{throw Error('cancelled')}
  await assert.rejects(addToPhotos(file),/cancelled/)
  assert.deepEqual(fs.readFileSync(file.path),png)
})

test('short writes and invalid crops never publish a broken PNG', async t=>{
  const root=host(t)
  const output=()=>writeOutput([part(200,200,2,[0,1,2,255])],200,200,()=>{},createPNGStream)
  FileManager.stat=()=>({size:0})
  await assert.rejects(output(),/不完整/)
  await assert.rejects(writeOutput([part(10,20,2,[1])],12,20,()=>{},createPNGStream),/分段/)
  assert.deepEqual(fs.readdirSync(root),['CapturePro'])
  assert.deepEqual(fs.readdirSync(join(root,'CapturePro')),[])
})

test('running out of space closes the partial file and leaves a clean retry', async t=>{
  const root=host(t)
  const save=()=>writeOutput([part(200,200,1,[5,7,9,255])],200,200,()=>{},createPNGStream)
  const open=FileEntity.openNewForWriting
  let closed=false
  FileEntity.openNewForWriting=path=>{
    const file=open(path)
    let writes=0
    return {
      write(data){
        if(++writes===2) throw new Error('disk full')
        file.write(data)
      },
      close(){file.close();closed=true}
    }
  }
  await assert.rejects(save(),/disk full/)
  assert.ok(closed)
  assert.deepEqual(fs.readdirSync(root),['CapturePro'])
  assert.deepEqual(fs.readdirSync(join(root,'CapturePro')),[])
  FileEntity.openNewForWriting=open
  const file=await save()
  assert.equal(fs.statSync(file.path).size,file.size)
})
