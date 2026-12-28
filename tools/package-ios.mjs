// Run with node --experimental-strip-types tools/package-ios.mjs from the repo root.
// The iPhone bundle includes both the packaged project and a pasteable version.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { makeChromeFeed } from '../tests/chrome-fixture.mjs'
import { makePair } from '../tests/distortion-fixture.mjs'
import { makeEdgePair } from '../tests/edge-fixture.mjs'
import { makeFeed } from '../tests/feed-fixture.mjs'
import { makeNarrowPair } from '../tests/narrow-fixture.mjs'
import { makeGlassScene } from '../tests/glass-scenes.mjs'
import { makeGlassSequence } from '../tests/glass-inference-fixture.mjs'
import { protectEdges, stripBars } from '../CapturePro/edges.ts'
import { edgeShift, fingerprint, matchSequence, planSlices } from '../CapturePro/matching.ts'
import { encodePNG } from '../CapturePro/png.ts'

execFileSync('sh', ['package.sh'], { stdio: 'inherit' })
const { version } = JSON.parse(readFileSync('CapturePro/script.json', 'utf8'))
const project = 'CapturePro_for_Scripting'
const zip = resolve('dist', project + '-' + version + '-iPhone.zip')
const dir = mkdtempSync(join(tmpdir(), 'capturepro-ios-'))
try {
  copyFileSync('dist/CapturePro.scripting', join(dir, 'CapturePro.scripting'))
  copyFileSync('dist/CapturePro.tsx', join(dir, 'index.tsx.txt'))
  // Always render synthetic inputs. Never read screenshots or older archives.
  const modelNames = ['strong', 'blur', 'wave']
  const edgeNames = ['split', 'glass', 'gap', 'narrow', 'narrow-gap']
  for (const mode of [...modelNames, ...edgeNames]) {
    mkdirSync(join(dir, mode))
    const pair = modelNames.includes(mode) ? makePair(mode) : mode.startsWith('narrow')
      ? makeNarrowPair({ overlap: mode === 'narrow' ? 8 : -8 })
      : makeEdgePair(mode)
    const frames = pair.frames ?? [pair.a, pair.b]
    frames.forEach((frame, i) => {
      writeFileSync(join(dir, mode, (i+1) + '.png'), encodePNG(pair.width, pair.height, frame))
    })
  }
  const { width, height, frames, shifts, top, end } = makeFeed({
    width: 540, height: 1080, dark: true, columns: 3, seed: 340,
    topRatio: .183, bottomRatio: .113, overlaps: [.25, .065, .18, .05, .20],
  })
  const keys = frames.map(frame => fingerprint(width, height, frame))
  const { joins, bounds } = matchSequence(keys)
  assert.ok(joins.every((j, i) => j?.clear && j.shift === shifts[i] && j.cut >= top + j.shift && j.cut <= end))
  const read = (i, start, stop) => frames[i].subarray(start * width * 4, stop * width * 4)
  const bars = stripBars(keys, protectEdges(keys, joins, read, edgeShift), bounds)
  const rows = planSlices(height, bars.joins, bars).reduce((n, s) => n + s.end - s.start, 0)
  assert.equal(rows, height + shifts.reduce((sum, shift) => sum + shift, 0), 'preserve first header and last footer')
  mkdirSync(join(dir, 'feed'))
  frames.forEach((frame, i) => {
    writeFileSync(join(dir, 'feed', (i+1) + '.png'), encodePNG(width, height, frame))
  })
  const chrome = makeChromeFeed()
  mkdirSync(join(dir, 'chrome'))
  chrome.frames.forEach((frame, i) => {
    writeFileSync(join(dir, 'chrome', (i+1) + '.png'), encodePNG(chrome.width, chrome.height, frame))
  })
  const sample = makeGlassSequence()
  mkdirSync(join(dir, 'cnn-glass'))
  sample.frames.forEach((frame, i) => {
    writeFileSync(join(dir, 'cnn-glass', (i+1)+'.png'), encodePNG(sample.width, sample.height, frame))
  })
  const dock = makeGlassScene()
  mkdirSync(join(dir, 'dock'))
  dock.frames.forEach((frame, i) => {
    writeFileSync(join(dir, 'dock', (i+1)+'.png'), encodePNG(dock.width, dock.height, frame))
  })
  writeFileSync(join(dir, 'README.txt'), `${project} ${version} · iPhone 测试包

测试图片均由代码生成。请每次选择同一目录下的一组图片，按编号从小到大排列。
在「文件」中解压，用 Scripting 3.2.2 导入 CapturePro.scripting。若修改过旧版脚本，请先备份。
若打不开脚本包，可新建 CaptureProTest 项目，用 index.tsx.txt 的全部内容替换 index.tsx。

先用 split 测试保存

1. 把 split 中的两张 PNG 存到「照片」。运行脚本，依次选 1、2。保留默认开关，预览应为 360 × 1184。
2. 点右上角「保存」。脚本先写入本机 PNG，再请求加入相册。首次出现授权提示时，请允许 Scripting 添加照片。
3. 看到「保存成功」后，记下文件名，点「打开已保存的长图」核对。点「完成」退出，再检查以下两处。

• 文件 → 浏览 → 我的 iPhone → Scripting → CapturePro。查找文件名以 CapturePro- 开头的 PNG。
• 照片 → 精选集 → 最近保存。

若没有脚本照片权限，可在「无法从照片选取」提示中点「从文件选取」，直接选择解压后的同组 PNG。保存前可点「调整顺序」核对。
若提示「文件已保存，未确认加入相册」，先查「最近保存」，以免重复添加。若没有，点「打开已保存的长图」，轻点画面，再点右下角「分享」→「保存图像」。也可检查照片权限和设备剩余空间后点「重试相册」。只要预览未改且文件仍在，就会复用该文件。
相册缩略图可能只显示长图中间的一小部分，打开信息页可核对时间和像素尺寸。
若提示「未能保存长图」，按报错提示处理后在原预览再点「保存」。
若点保存后直接退出，请先按保存时间找本机 PNG，再查「最近保存」。

测试固定栏和接缝

点「检查去栏效果」，确认首张顶栏和末张底栏各出现一次，中间没有重复栏。

• chrome 选 1 至 6。首屏标题应完整，末屏底部图标应保留。只有第 3、4 张之间有完整重叠，另外四处会提示「待检查」。带省略号保存为 360 × 3400。
• feed 选 1 至 6。这组深色三列信息流有连续重叠，滚动后出现固定标签。预期为 ${width} × ${rows}，显示「直接拼接原图 5 处」。这组不需要模型。

用 chrome 对比两个开关。两项默认都开启，互不影响，已对齐和手动调整的切口保持不变。

• 只关闭「保留首张顶栏和末张底栏」，预期 360 × 3268。首尾固定栏被裁掉，中间仍去除重复栏。
• 重新开启「保留首张顶栏和末张底栏」，再关闭「去除待检查处的固定栏」，预期 360 × 4088。此时能看到四处待检查接缝两侧的原图边缘。第二个开关只在有待检查接缝时显示。

测试边缘保护

以下每组按 1、2 选两张，保留默认开关。

• narrow 在浮栏上方仅有 8 行清晰重叠。预期 390 × 1472，显示「自动对齐」，无需手调。
• narrow-gap 在浮栏下方也能找到相同文字，但浮栏上方缺 8 行。应显示「已对齐·有遮挡」，省略号在原间隔内，保存为 390 × 1488。
• split 和 glass 分别模拟不透明和半透明浮栏。绿色 A 只在上图可见，蓝色 B 只在下图可见。预期 360 × 1184，显示「分列拼接原图 1 处」，A 和 B 在同一行。
• gap 中间区域在两张原图都被挡住。预期有一处「待检查」，两张图的原始边缘各自保留，带省略号保存时为 360 × 1380。不要把重复区域当作真实的滚动距离。
• 点接缝编号可手调。拖动裁剪量后打开「查看将裁掉的原图区域」，确认没有遗漏再应用。

小模型和波形校正

要试新浮栏 CNN，单独按顺序选择 dock 中的六张合成图。保持默认开关，打开「小模型修复（实验）」和「使用 CNN（10,023 参数）」。点「检查去栏效果」，对照第 2、3 张和第 5、6 张。每组依次列出常规结果、去色与插值、浮栏 CNN 的图像。对照小狗下方和停车地面。另选 cnn-glass 目录下的六张图可以测试透光稳定时自动使用原有去模糊 CNN。预计保存为 390 × 12388。导出时只用每组最后一张。完全遮挡的细节可能失真。

1. strong 模拟较重模糊。选 1、2，保持「局部修复」开启，再开「小模型修复（实验）」测试 MLP。打开「使用 CNN（10,023 参数）」后预期显示「CNN 去模糊 1 处」和推理耗时。
2. blur 模拟较轻模糊，可对比 MLP 和 CNN 的笔画边缘。
3. wave 在实验模式下预期显示「校正波形扭曲 1 处」。几何校正不依赖 CNN。

测试其他 App 时请选择同尺寸、同一页面、按同一方向滚动的原始截图，尽量保留三分之一清晰正文重叠。若某处显示「已对齐·有遮挡」或「待检查」，可点接缝编号补一张。MLP、去模糊 CNN 和浮栏 CNN 的权重均已内置，所有处理均在本机完成。
`)
  // A fresh archive avoids retaining samples from previous builds.
  writeFileSync(zip, execFileSync('zip', ['-Xqr', '-', 'CapturePro.scripting', 'index.tsx.txt',
    'README.txt', ...edgeNames, 'feed', 'chrome', ...modelNames, 'cnn-glass', 'dock'], { cwd: dir, maxBuffer: 32_000_000 }))
  execFileSync('unzip', ['-tq', zip], { stdio: 'inherit' })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
