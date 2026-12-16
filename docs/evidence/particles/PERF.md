# Particle engine — perf note

Measured on the CI box (headless Chromium + SwiftShader for stills; Node 24 for the CPU bench). No real GPU or phone was available.

## Particle counts
| Layer | Capacity (hard cap) | Observed peak in the evidence run |
|---|---|---|
| World (THREE.Points, 1 draw call) | 1536 | 139 (rook slide + knight hop + capture back-to-back) |
| UI (2D overlay canvas) | 384 | 95 |

Per effect, full quality, before adaptive density (spawned counts from `report.json` / one event):
| Effect | Preset | Particles |
|---|---|---|
| Drag trail (one ~1 s rook slide) | `dragDust` 46/s x speed factor | ~60-70 per move |
| Landing puff (knight touchdown) | `dropPuff` | 22-30 (x0.6-1.2 by impact speed) |
| Arrival puff (sliding pieces) | `dropPuff` x0.55 | 12-17 |
| Settle snap | `snapBurst` | 9-13 |
| Capture | `captureDust` + `captureGlint` | 44-60 dust + 4-7 glints |
| Select | `selectConverge` | 12-16 |
| Hover | `hoverMote` | ~2.6/s while hovering |
| Long press | `holdGather` / `holdRelease` | up to 22/s, then 10-14 |
| UI tap / toggle | `tap` / `toggleLock` | 6-9 / 8-11 |
| Panel open/close, checkmate banner | `panelConverge` / `panelDissolve` | 30 per transition |

Subtle = 0.4x counts, Off = 0. Adaptive density multiplies on top (0.2-1.0, from the EMA of real frame time: backs off above 18 ms, recovers below 14.5 ms).

## Frame cost
- CPU, world core (Node bench: 4 fixed 1/240 s steps + size/opacity curve sampling per 60 fps frame):
  150 live = 19 us, 400 live = 48 us, 1536 live (cap) = 180 us per frame.
- GPU: one point-sprite draw of the live range only (attribute upload limited to the live range with `addUpdateRange`), no depth writes. The draw is hidden (`visible = false`) and the integrator skips work when nothing is alive.
- UI layer: its rAF loop only runs while particles are alive or a button is hovered; it clears once and stops when idle (`looping: false` after the D scene settled). Fill styles are cached; no per-particle allocations.
- Not measured: real-GPU / mobile frame times (SwiftShader timings are not representative).

## Bundle delta vs 04420cd
| Asset | main 04420cd | feat/particles | Delta |
|---|---|---|---|
| index-*.js raw | 1,160,684 B | 1,191,203 B | +30,519 B |
| index-*.js gzip -9 | 315,904 B | 326,132 B | +10,228 B (vite report: 320.70 -> 331.11 kB) |
| fracture worker | 306,074 B | unchanged | 0 |
| CSS | 17.56 kB | unchanged | 0 |
No new dependencies.
