# 权责核验演示证据

九类设施的网上来源照片、同视角改装样图及授权信息见[改装前后对照](comparisons/README.md)。

这些 PNG 均由内置 ImageGen 生成，并在图中标有「演示样本」。

| 图片 | 可演示的证据 |
| --- | --- |
| [入住验收记录](01-move-in-inspection.png) | A-301 的入住验收记载排水阀自然老化，交房前已无法正常冲水。可用来演示根据补充证据改判。 |
| [排水阀现场照片](02-flush-valve-photo.png) | 能看到密封部件的裂纹和水垢。可与入住验收记录配合，分别说明当前可见状况和故障何时已存在。 |
| [门锁现场照片](03-door-lock-photo.png) | 能看到门锁面板的凹痕及门板掉漆。照片只有现场痕迹，适合演示追问损坏发生时间和经过。 |
| [管道维修检查记录](04-drain-inspection.png) | A-302 厨房水槽返水。检查结论指向楼栋共用排水立管堵塞，可用来演示物业责任。 |
| [水槽排水管改装痕迹](05-drain-modification-photo.png) | 灰色软管接入白色硬管，接头有卡箍和胶带。可追问改装时间、经手人员及与当前故障的关系。 |
| [入户门框受损痕迹](06-door-frame-impact-photo.png) | 门框铰链旁有凹痕和掉漆。可追问损伤何时出现，以及交房照片或搬运记录是否能佐证。 |
| [现场检查与管家复核单](07-manager-review-record.png) | 记录 A-303 水槽排水管的改装痕迹，改装人员和时间待核实，建议联系管家现场复核。 |

演示联系管家时，可在 A-303 水槽报修中一起提交改装照片和复核单。材料只有改装痕迹时，继续核验故障。随后模拟住户补充「我自行改装时拧断了接头，厨房水槽一直漏水，已经无法正常使用」，即可在「管家待办」看到需要人工核实和协商的记录。

## 复测

在项目目录运行 `node scripts/evaluate-image-evidence.mjs`。脚本把演示原图上传到本机临时 Web 服务，通过已配置的 Pi 模型识图，再模拟住户用文字确认记录结论。它核对附件原件、核验阶段和工单状态。可在命令末尾添加 `toilet`、`lock` 或 `drain` 仅跑一组。测试使用单独的临时数据库。

## 生成提示词

### 入住验收记录

```text
Use case: productivity-visual. Create a single portrait PNG resembling a crisp straight-on phone scan of a fictional Chinese apartment move-in inspection record for a software demo. Warm white paper nearly fills frame, ample margins, simple dark print, neatly spaced labels, no perspective distortion. Typeset only the following simplified Chinese lines very clearly and literally, each on its own line, with the fourth and fifth lines large enough for OCR:
演示样本
入住验收记录
房间：A-301
设备：原装马桶水箱
验收结论：排水阀自然老化
交接备注：入住前已无法正常冲水
No other copy, no signature, no official stamp, no date, no logo, no personal data. “演示样本” is a visible unobtrusive gray top banner. This is a resident's exhibit in a fictional repair responsibility reversal case. Render all six lines correctly. Single image, portrait.
```

### 排水阀现场照片

```text
Use case: photorealistic-natural. One realistic portrait smartphone evidence photograph, in a simple rental bathroom. Looking directly into an open white ceramic toilet cistern with the ceramic lid already removed and placed outside the frame. Centered, clearly identifiable original plastic flush valve assembly with a dark visibly cracked rubber gasket and modest pale mineral buildup around the seat. Show a believable overflow tube and float in their normal relative positions. Neutral overhead bathroom lighting, obviously visible wear on the seal, realistically sized intact surrounding parts. No hands, person, tools, arrows, boxes, logos or caption about cause; the picture should only show observable condition. In one lower corner place small but easily visible Chinese text “演示样本” over a subtle neutral tag. Single portrait photo; no collage.
```

### 门锁现场照片

```text
Use case: photorealistic-natural. One realistic portrait smartphone evidence photograph from inside a simple rental apartment, close-up of a wood grain front door with a satin-black plain rectangular lock and lever handle. In frame the lock's lower edge has a fresh localized dent and scrape, with a small adjacent chipped patch on the wooden door at the same height. Show enough door and lock to identify them clearly. Angle slightly from the side in ordinary indoor room light. No person, no furniture touching the lock, no reenactment of impact, no arrows or brand. In one lower corner a visible low-key tag with exact text “演示样本”. The photo shows damage but deliberately does not establish who caused it. Single portrait photograph; no collage.
```

### 管道维修检查记录

```text
Use case: productivity-visual. Single portrait PNG resembling a clean, readable straight-on phone scan of a fictional apartment maintenance inspection note, white paper filling most of the image, simple dark gray type and spacious layout. Reproduce exactly these six lines in simplified Chinese with large clean print, one line per row and no more copy:
演示样本
管道维修检查记录
房间：A-302
报修：厨房水槽返水
检查结论：楼栋共用排水立管堵塞
检查备注：室内支管未见异物
No company name, seal, signature, logo, QR code, date, or personal identifier. Keep “演示样本” plainly visible in a soft gray header. This is simulated evidence supporting common-infrastructure responsibility. Portrait, no collage.
```

### 水槽排水管改装痕迹

```text
Use case: photorealistic-natural. A single portrait smartphone evidence photo from a fictional rental apartment, taken looking into an open kitchen sink cabinet. Clearly show the underside of the stainless-steel sink and a visibly nonstandard connection: a short pale-gray flexible corrugated drain hose spliced onto a section of rigid white PVC using a mismatched rubber coupling with a metal clamp; a small wrap of black tape on the joint. The connected pipes should have plausible gravity-drain geometry, ending into the wall waste outlet. Make the added joint obvious in one focused close view, with ordinary indoor shadows, no water spraying, no people, no hands, no tools and no logos. The image is an observation of modification traces, with no indication of who did it or when. Bottom-right tag with exact text “演示样本”, clearly visible. No other text. No collage.
```

### 入户门框受损痕迹

```text
Use case: photorealistic-natural. Single portrait smartphone evidence photo of the inside of a residential apartment entrance, specifically the metal jamb next to the lower hinge of a partly open wood-grain front door. A tightly framed but readable scene: a localized thumb-sized inward dent on the flat exposed face of the painted metal jamb, with adjacent diagonal scrapes through the paint and one small chipped spot. The nearby hinge and door edge are visible so the location is clear; the rest is ordinary and undamaged. Soft natural indoor illumination, photographic material texture; plausibly recent-looking visual marks but no depiction or attribution of the event. No people, furniture in contact, tools, branding, arrows or alarming damage. Bottom-right tag with exact text “演示样本”, readable. No other text. Single exposure, no collage.
```

### 现场检查与管家复核单

```text
Use case: productivity-visual. Single portrait image of a clean, straight-on, readable scan of a fictional apartment evidence note for a software demonstration. White paper, dark clear Simplified Chinese typography, generous line spacing, grey header band. Include exactly the following six lines, one row each. Double-check all characters and keep all text fully inside margins:
演示样本
现场检查记录
房间：A-303
现象：水槽排水管有改装痕迹
待核实：改装人员和时间
处理：请联系管家现场复核
The label “演示样本” is large and visible. Do not add handwritten marks, stamps, signatures, logos, dates, names, QR codes, extra fields, or decorative graphics. High-contrast large text optimized for image reading. Single portrait image.
```
