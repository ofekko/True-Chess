# Realistic Lighting + Motion Blur: evidence

Captured with headless Chromium (playwright-core, SwiftShader, 960x600) by /workspace/true-chess-lighting/evidence.mjs on the shared box.

**How the GPU path was captured on a box without a GPU.** SwiftShader is detected as software WebGL, and software WebGL always uses the core path. So these stills use the test-only URL `?forcegpu=1&nobake=1`, which only works in automated runs (webdriver / `?autotest=1`):
- `forcegpu=1` takes the hardware render path anyway.
- `nobake=1` skips the one-time cathedral reflection-probe bake. On SwiftShader that bake comes out as NaNs and blacks out every env-lit material, **on main too** (checked). The stills therefore use the base PMREM environment where real GPUs use the baked probe.

Every still is checked against real GPU behaviour only in the sense that the same code path ran. GPU timing was not measured, because there is no GPU on the box.

| Still | What it shows |
|---|---|
| lighting-off-board.png / lighting-on-board.png | Same camera with Realistic Lighting Off vs On (default view). |
| lighting-off-closeup.png / lighting-on-closeup.png | Same camera, a low close-up across the white pieces. With it On: soft area-light highlights on the marble tops, board reflections, the captured bounce instead of flat fill, and AO at the piece bases. |
| blur-off-knight-leap.png | Knight g1-f3, 23 frames into the leap (1/60 s steps), motion blur Off. |
| blur-on-0.35-knight-leap.png | The same frame with motion blur On at the default subtle strength (0.35). |
| blur-on-1-knight-leap.png | The same frame at maximum strength (1.0). Stationary pieces stay sharp. |
| blur-on-0.35-camera-orbit.png | A fast one-frame camera move (about 5 cm) at the default strength, with the AI's reply piece in flight. |
| settings-graphics-panel.png | The new Graphics section of the Settings panel: Realistic lighting, Motion blur and Blur strength. |

## Runtime checks (from the scripts' JSON reports)

**Console errors:** 0 in every run. The only warnings were SwiftShader's "GPU stall due to ReadPixels" from screenshots, which are filtered out.

**Still scene with motion blur On:** 5 still frames gave blur frames +0, `lastFramePrepass=false`, `lastFrameBlur=false`. Neither the prepass nor the blur passes ran.

**During the knight leap:** both the prepass and the blur ran on every frame. Read back from the prepass, the knight's motion vectors peak at about 9-11 px per frame at full resolution.

**Turning both features off from the Settings panel released everything:**
- `prepassAllocated=false`, `aoAllocated=false`, `motionBlurPassAllocated=false`
- rect lights: 0
- hemisphere fill back to 0.40; environment intensity back to 0.46
- Blur strength slider disabled; settings persisted as `false`

**Turning both back on:** everything was re-allocated, the bounce was recaptured, and a strength of 0.6 persisted.
