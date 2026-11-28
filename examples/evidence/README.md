# 权责核验演示证据

四张 PNG 均由内置 ImageGen 生成，并在图中标有「演示样本」。

| 图片 | 可演示的证据 |
| --- | --- |
| [入住验收记录](01-move-in-inspection.png) | A-301 的入住验收记载排水阀自然老化，交房前已无法正常冲水。可用来演示根据补充证据改判。 |
| [排水阀现场照片](02-flush-valve-photo.png) | 能看到密封部件的裂纹和水垢。可与入住验收记录配合，分别说明当前可见状况和故障何时已存在。 |
| [门锁现场照片](03-door-lock-photo.png) | 能看到门锁面板的凹痕及门板掉漆。照片只有现场痕迹，适合演示追问损坏发生时间和经过。 |
| [管道维修检查记录](04-drain-inspection.png) | A-302 厨房水槽返水。检查结论指向楼栋共用排水立管堵塞，可用来演示物业责任。 |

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
