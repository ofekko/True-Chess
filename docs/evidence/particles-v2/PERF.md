# Particles v2 — performance notes

## Bundle (vite build, main JS chunk, gzip -9)
| | raw | gzip |
|---|---|---|
| main 0a62f09 | 1,191,203 B | 326,132 B |
| this branch | 1,205,203 B | 330,865 B |
| delta | +14,000 B | **+4,733 B (~4.6 KB)** |

Plus one new static asset, `smoke-atlas-*.webp` (94.9 KB, 640x384, 5x3 cells of 128 px). It is not in the JS chunk; it is fetched the first time dust appears on the board or a large menu speck is drawn.

## CPU cost per frame at the pool cap (Node 24 on the dev box, `WorldParticleFx.frame`)
The pool was filled to its 1,536-particle cap (1,105 cards + 128 grit shards in LOD range, plus glints) and run for 600 frames at 1/60 s:
**0.19 ms per frame**. That covers the fixed 1/240 s simulation (4 substeps), building the card list, the radix back-to-front sort, the instance uploads and the grit matrices. Nothing is allocated per frame: all arrays are preallocated typed arrays and the sort uses fixed scratch buffers.

A real capture peaks at about 75–90 live particles (30–38 cards, 10–16 grit, 4–7 glints), so it uses about 6% of that cap.

## Render submission in headless Chromium (SwiftShader, 960x600, no post-processing on software GL)
Median CPU time of a render call, measured with a capture's dust on screen (88 alive: 74 cards, 14 grit, soft depth on) against the same view after it settles: **0.6 ms vs 0.2 ms, so +0.4 ms.** The extra includes the half-resolution soft-particle depth pre-pass (scene traversal plus a depth-only draw of the opaque scene).
**Caveat:** SwiftShader rasterises asynchronously on the CPU. These numbers are the cost of submitting draws, not GPU raster time, and they don't predict Galaxy S26 frame time. Fill-rate risk is limited by design:
- Card count: about 38 per capture.
- On-screen card size: at most 28% of the drawing-buffer height.
- One instanced draw for all cards and glints, one for the grit, one for the shaft.
- The depth pre-pass runs only while cards are visible and the effect isn't Off. It renders at half resolution with colour writes off.

## Draw calls added while dust is alive
- 1 for the cards and glints (instanced).
- 1 for the grit (InstancedMesh, near the camera only).
- 1 for the shaft (Full only, about 2 s per capture).
- The depth pre-pass, which repeats the opaque scene's draws without colour.

Adaptive density is unchanged: emission drops above 18 ms frames and recovers below 14.5 ms.
