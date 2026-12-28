# CapturePro_for_Scripting 开发说明

[使用和安装](../README.md) · [脚本配置](../CapturePro/script.json) · [自动化检查](../.github/workflows/check.yml)

## 构建和测试

在仓库根目录运行。使用 Node.js 22.23.1、POSIX shell、`zip` 和 `unzip`，无需安装 npm 依赖。

```sh
node --experimental-strip-types --test tests/*.test.mjs
node --experimental-strip-types tests/layouts.mjs --check
sh package.sh
```

[打包脚本](../package.sh) 生成可导入的 `dist/CapturePro.scripting` 和用于手动粘贴的 `dist/CapturePro.tsx`。修改源码后重新打包。仓库只跟踪前者，版本号来自 `CapturePro/script.json`。

要在手机上复测，执行以下命令。它会重新打包，并从代码生成 12 组共 40 张 PNG，无需已有的截图或样例压缩包。

```sh
node --experimental-strip-types tools/package-ios.mjs
```

解压 `dist/CapturePro_for_Scripting-<版本号>-iPhone.zip`，用 Scripting 导入其中的 `CapturePro.scripting`。每次只选一个目录，按编号升序选择。包内的 `README.txt` 列出了操作和预期结果。

| 测试组 | 核对内容 |
| --- | --- |
| `split`、`glass`、`gap` | 左右互补时应保留同一行的 A 和 B。两边都缺失时应提示检查。 |
| `narrow`、`narrow-gap` | 分辨仅有 8 行重叠和缺少 8 行正文的情况。 |
| `feed`、`chrome` | 连续六图的顺序、滚动距离、首尾栏和中间重复栏。 |
| `blur`、`strong`、`wave` | 不同强度的模糊和波形扭曲。 |
| `cnn-glass`、`dock` | 打开小模型和 CNN，核对第 2、3 张及第 5、6 张间的遮挡。 |

首次真机测试可选 `split`。默认设置应得到 360 × 1184 的长图。保存后分别在「文件」和「照片」检查能否打开同一张 PNG。

## 处理流程

1. [页面和选图](../CapturePro/capture.tsx) 读取原图并检查尺寸。[匹配](../CapturePro/matching.ts) 估计滚动距离，[边缘检查](../CapturePro/edges.ts) 优先保留原图中可见的内容，再计算固定栏的裁剪范围。
2. [局部配准](../CapturePro/registration.ts)、[拉伸估计](../CapturePro/stretch.ts) 和 [波形校正](../CapturePro/dewarp.ts) 处理接缝附近的变形。[局部修复](../CapturePro/repair.ts) 将需要替换的区域单独保存。
3. [遮挡判断](../CapturePro/occlusion.ts) 标记无法取得清晰原图的区域。开启 CNN 后，[浮栏修复](../CapturePro/glass.ts) 根据同组画面的透光情况和边缘纹理选择模型。缺少可靠依据时保留检查提示。
4. [导出](../CapturePro/output.ts) 使用预览中的裁剪片段和修复结果，[分段编码 PNG](../CapturePro/png.ts)，写完本机文件后再请求加入相册。

## 模型和训练

推理在本机用 TypeScript 执行。训练在电脑上完成，样本由程序合成，包括笔画、色块、模糊、反光和折射等。两种 CNN 各有 10,023 个参数，分别使用独立权重。

| 模型 | 用途 | 训练程序 | 内置权重 |
| --- | --- | --- | --- |
| MLP，225 个参数 | 预测局部亮度修正量 | [train.ts](../tools/train.ts) | [weights.ts](../CapturePro/weights.ts) |
| 去模糊 CNN | 改善模糊笔画的边缘 | [train-cnn.py](../tools/train-cnn.py) | [cnnWeights.ts](../CapturePro/cnnWeights.ts) |
| 浮栏 CNN | 估计浮栏遮挡处的颜色 | [train-dock.py](../tools/train-dock.py) | [dockWeights.ts](../CapturePro/dockWeights.ts) |

仅重新训练 CNN 需要 Python 3 和 NumPy。下面的命令把候选权重写入 `dist/`，方便和现有权重对比。若决定采用，替换对应源码后重新测试和打包。

```sh
mkdir -p dist
node --experimental-strip-types tools/train.ts > dist/weights.ts
VECLIB_MAXIMUM_THREADS=1 python3 tools/train-cnn.py > dist/cnnWeights.ts
VECLIB_MAXIMUM_THREADS=1 python3 tools/train-dock.py > dist/dockWeights.ts
```

### 一次真机记录

在 iPhone SE、Scripting 3.2.2 和 CapturePro 1.11.1 上，用 6 张 1206 × 2622 截图得到 1206 × 12388 的 PNG。3 处接缝直接使用原图，另 2 处自动选用浮栏 CNN。14 行和 91 行遮挡的卷积耗时分别为 436 ms 和 1,619 ms，不含预处理、融合和导出。宽缝仍可见拖影，遮挡文字无法核实。测试包采用合成画面，未附带这组个人截图。

## 可选的本地验证

- 有 FFmpeg 时，运行 `node --experimental-strip-types tests/preview.mjs --repair output.png a.png b.png`，输出文件需为新文件。换成 `--model` 或 `--cnn` 可比较模型。环境变量 `CAPTURE_TRIM_OUTER=1` 裁去首尾栏，`CAPTURE_KEEP_BARS=1` 保留待检查处的原图边缘。
- `node --experimental-strip-types tests/model-demo.mjs` 使用 FFmpeg 比较合成图的接缝误差，并生成 `dist/CapturePro-samples.zip`。
- 在 macOS 上安装支持 `drawtext` 的 FFmpeg 和黑体字体后，可用 `node --experimental-strip-types` 分别运行 [edge-demo.mjs](../tests/edge-demo.mjs)、[cnn-demo.mjs](../tests/cnn-demo.mjs) 和 [bench-dock.mjs](../tools/bench-dock.mjs) 生成对照图。首页插图来自 `dist/CapturePro-edges.png`。
- 安装 Xcode 命令行工具后，可用 `node --experimental-strip-types` 分别运行 [bench-cnn.mjs](../tools/bench-cnn.mjs) 和 [bench-dock-jsc.mjs](../tools/bench-dock-jsc.mjs)，对比 Node.js 和 JavaScriptCore 的输出与耗时。
