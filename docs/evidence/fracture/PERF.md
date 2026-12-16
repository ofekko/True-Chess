# Marble capture fracture — perf note

**Approach:** 3D Voronoi fracture with [@dgreenheck/three-pinata](https://github.com/dgreenheck/three-pinata) 2.0.1 (MIT). It produces capped cut faces as material group 1. The fracture runs in a **Web Worker**. It is requested when the capture move starts and is consumed at the impact frame. Voronoi seeds are placed inside the piece, about half of them near the attacker's contact point.

## Fracture time per piece (actual `marble_pieces.glb` meshes)

The source is the welded template: 1,200–2,960 triangles. Each source is watertight after welding (0 open edges, 0 non-manifold edges).

Node 24, 30 seeds per piece, 8–13 requested cells:

| piece | chunks (min–max) | median ms | p90 ms | max ms |
|---|---|---|---|---|
| pawn | 8–14 | 26 | 75 | 113 |
| rook | 8–16 | 27 | 41 | 43 |
| knight | 8–14 | 28 | 39 | 44 |
| bishop | 8–14 | 27 | 38 | 40 |
| queen | 8–15 | 36 | 51 | 78 |
| king* | 8–15 | 37 | 53 | 71 |

\* Kings are never captured. The king is listed only for completeness.

In the browser, measured inside the worker during real captures (headless Chromium, SwiftShader box, 20 captures): **12.9–66.8 ms** per fracture.

- pawn: 12.9 / 17.2 / 24.8 ms
- rook: 23.9 / 41.7 / 65.6 ms
- knight: 17.5 / 28.0 / 39.8 ms
- bishop: 15.5 / 31.4 / 50.9 ms
- queen: 14.4 / 24.5 / 26.6 ms
- first capture (cold JIT): 66.8 ms

These times often exceed the ~30 ms main-thread budget, so the fracture runs in a worker. It has a full move (≥0.5 s non-cinematic, ~1.6 s cinematic) to finish before the impact. In all 20 evidence captures it finished in time, with 0 fallbacks.

## Main-thread cost at impact

- Building the chunk meshes at impact (`trigger`): **0.3–3.6 ms**, typically 0.4–0.6 ms.
- Physics plus mesh sync with 8 chunks live: about **+0.025 ms per 1/240 s-stepped frame** (0.057 vs 0.032 ms per stepBy sub-step, including the amortised render).
- Chunks cast shadows. They are covered by the existing "shadow map needs update while debris is live" rule.

## Bundle

`vite build`, main `fdde1c6` compared with this branch:

| asset | main | branch | delta |
|---|---|---|---|
| index JS | 1,141,699 B (gzip 314.17 kB) | 1,157,400 B (gzip 319.51 kB) | **+15,701 B (+5.3 kB gzip)** |
| fractureWorker JS (new, separate chunk) | — | 306,074 B (70.4 kB gzip) | +306 kB |

- three-pinata is tree-shaken out of the main bundle; it ships only in the worker chunk.
- The worker chunk carries its own copy of the three.js math and geometry core that pinata uses. That copy accounts for most of its size.
- The worker is created at engine start-up as a parallel, non-blocking request. Lazy creation would make the first capture fall back to shards.

## Fragment count and memory

- Each capture produces 8–20 chunks. The request is 8–13 cells, and non-convex cells can split into islands.
- Hard caps:
  - 20 chunks per capture (`MAX_CHUNKS_PER_CAPTURE`); the largest chunks are kept.
  - 40 live chunks (`MAX_ACTIVE_CHUNKS`); the oldest chunks are retired first.
- Peak live chunks during the evidence run: 23.
- Every chunk owns its own geometry, which is disposed when the chunk finishes, is evicted, or is cleared by undo or restore. The outer material is the shared marble material. The two interior materials are created once and never re-created. No textures are created.
- The unit test runs 12 back-to-back captures and checks: live chunks ≤ 40; created minus disposed equals live; and 0 left after settling.

## Animated skin

The Animated skin is not fractured and keeps the old shard effect. Measured on the skin's own GLBs:

- The skinned meshes have 49k–84k triangles across 4 materials (marble, gold trim, steel, glow) and no UVs.
- Fracture time is 394–956 ms per piece in Node.
- The separate shells yield 38–78 islands, far beyond 8–20.
- The trim and steel materials would be lost on a single outer material.
