# Fracture v2: perf and bundle note

Follow-up to PR #5 (main `112ba44`). The fracture itself is unchanged: three-pinata 3D Voronoi in a Web Worker, started at capture-move start and consumed at impact. See `../fracture/PERF.md` for the v1 timings.

## Bundle (production `vite build`, sizes in bytes)

| chunk | main 112ba44 raw | branch raw | delta raw | main gzip -9 | branch gzip -9 | delta gzip |
|---|---|---|---|---|---|---|
| main JS (`index-*.js`) | 1,157,401 | 1,160,684 | **+3,283** | 314,718 | 315,904 | **+1,186** |
| worker (`fractureWorker-*.js`) | 306,074 | 306,074 | 0 | 70,071 | 70,071 | 0 |

The interior marble is shader code only (`onBeforeCompile`), so there is no texture download. The facing fix and the throw tuning add only a few lines.

## Runtime
- Worker fracture time in the v2 evidence captures: max 59.6 ms (off the main thread).
- Main-thread spawn at impact: max 2.4 ms.
- Fallbacks: 0 in the evidence run. The per-capture and live-chunk caps are unchanged from v1.
- The interior shader runs 5 octaves of value noise twice, plus a couple of sines, per cut-face fragment. That is a small fragment cost, and only while chunks are alive (at most 3.4 s per capture). It was not profiled on a GPU.
