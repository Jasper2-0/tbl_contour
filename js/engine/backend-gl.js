// backend-gl.js — draws contour's Direct3D 6 calls with the shared D3D7 shim (js/shared/minid3d7.js).
//
// What differs between DirectX 6 (what contour.exe calls) and the shim's DirectX 7, and what this
// does about it — modelled on what the ORACLE's Wine 8.0 ddraw does with the same calls, because
// the oracle's pictures are the reference:
//   RS TEXTUREADDRESS (3)      → stage-0 D3DTSS_ADDRESS (Wine: device3 SetRenderState maps it so).
//   RS TEXTUREMAG/MIN (17/18)  → stage-0 MAGFILTER/MINFILTER (D3DFILTER_LINEAR 2 → TFG/TFN_LINEAR 2).
//   RS WRAPU/WRAPV (5/6)       → IMPLEMENTED as Direct3D defines them (see _drawWrapped). The oracle's
//                                Wine does not ("Texture wrapping not yet supported") and draws Jace's
//                                scrolling textures with seams that jump row by row; the original on real
//                                hardware scrolls them smoothly (reported from the original, 2026-11-30).
//                                `wineWrap = true` (page ?wine) reproduces the oracle's rendering instead.
//   FVF 0x142 / 0x144 (TEX1)   → repacked to the shim's 0x242 / 0x244 (a second, unused UV pair).
//   SetViewport2               → SetViewport(x, y, w, h); its dvMinZ/dvMaxZ (−1..1 in contour) set the
//                                clip volume's z range: see SetTransform.
//   Clear2 with one full-screen rect → Clear (the shim ignores rects; contour's is the whole screen).
// Textures: an Image (engine/image.js) uploads its A8R8G8B8 bytes, re-uploaded when its version moves.
// EVIDENCE: contour.show [PROVEN]
import {
  MiniD3D7, D3DTSS_ADDRESS, D3DTSS_MAGFILTER, D3DTSS_MINFILTER,
} from '../shared/minid3d7.js';

const D6_TEXTUREADDRESS = 3, D6_WRAPU = 5, D6_WRAPV = 6, D6_MAG = 0x11, D6_MIN = 0x12;

export class GLBackend {
  /** opts.remaster = {scale}: the ?remaster page. The framebuffer is `scale` times 640x480 (the shim
   *  keeps the logical 640x480 coordinates: setRenderScale), in full colour RGBA8 with 24-bit depth
   *  instead of the original's 16-bit mode. Without it this backend is exactly the verified one. */
  constructor(canvas, opts = {}) {
    const rm = opts.remaster;
    if (rm) { canvas.width = Math.round(640 * rm.scale); canvas.height = Math.round(480 * rm.scale); }
    this.d = new MiniD3D7(canvas, { preserveDrawingBuffer: true });
    // THE 16-BIT DISPLAY MODE. contour.exe sets 640x480x16 (ddraw4 SetDisplayMode); under the oracle
    // that is a 16-bit Xvfb visual, so Mesa renders into an RGB565 colour buffer with a 16-bit depth
    // buffer. Overlapping geometry resolves by depth at THAT precision (near 0.2, far 4000): with a
    // 24-bit buffer, bloem's shards came out in a different front-to-back order (frames-vs-oracle,
    // frames 826-876), and blending rounds at 5/6 bits per step. So the shim draws into a framebuffer
    // of exactly those formats (it never binds one itself), blitted to the canvas at Flip.
    const gl = this.gl = this.d.gl;
    this.fbo = gl.createFramebuffer();
    const color = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorage(gl.RENDERBUFFER, rm ? gl.RGBA8 : gl.RGB565, canvas.width, canvas.height);
    const depth = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, rm ? gl.DEPTH_COMPONENT24 : gl.DEPTH_COMPONENT16, canvas.width, canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('backend-gl: RGB565 + DEPTH16 framebuffer incomplete');
    gl.disable(gl.DITHER);   // llvmpipe does not dither; neither does the port
    this.w = canvas.width; this.h = canvas.height;
    if (rm) this.d.setRenderScale(rm.scale);
    this.scratch = new Map();       // repacked vertex buffers by size
    this.textures = new Map();      // GL textures by content hash
    // D3D's documented stage defaults (D3D7 SDK "Texture Stage States"): what a Device3 starts with.
    const d = this.d;
    d.SetTextureStageState(0, 1, 4); d.SetTextureStageState(0, 2, 2); d.SetTextureStageState(0, 3, 1);
    d.SetTextureStageState(0, 4, 2); d.SetTextureStageState(0, 5, 2); d.SetTextureStageState(0, 6, 1);
    d.SetTextureStageState(1, 1, 1); d.SetTextureStageState(1, 4, 1);
  }
  /** FLIP AND CLEAR: contour's frame ends Flip → Clear2 (0x4179e0), clearing the BACK buffer for the
   *  next frame while the front buffer shows this one. A WebGL canvas has one drawing buffer, so a clear
   *  issued after the Flip would wipe the frame before it is composited (the page and every readback
   *  were black). The clear is held until the next BeginScene, which is when D3D's back buffer would
   *  next be drawn into: what reaches the screen is unchanged, and the recorded calls are untouched. */
  BeginScene() {
    if (this.pendingClear) { const c = this.pendingClear; this.pendingClear = null; this.d.Clear(0, null, c.flags, c.color, c.z, c.stencil); }
    this.d.BeginScene();
  }
  EndScene() { this.d.EndScene(); }
  Flip() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    this.d.Flip?.(); this.flipped = true;
  }
  SetRenderState(s, v) {
    if (s === D6_TEXTUREADDRESS) { this.d.SetTextureStageState(0, D3DTSS_ADDRESS, v); return; }
    if (s === D6_MAG) { this.d.SetTextureStageState(0, D3DTSS_MAGFILTER, v); return; }
    if (s === D6_MIN) { this.d.SetTextureStageState(0, D3DTSS_MINFILTER, v); return; }
    if (s === D6_WRAPU) { this.wrapU = !!v; return; }
    if (s === D6_WRAPV) { this.wrapV = !!v; return; }
    this.d.SetRenderState(s, v);
  }
  SetTextureStageState(st, t, v) { this.d.SetTextureStageState(st, t, v); }
  /** D3D6 VIEWPORT2's dvMinZ/dvMaxZ are the CLIP VOLUME's z range. contour passes −1..1, so geometry
   *  is clipped at z = −w (not 0): the light blades in front of the near plane at the start survive in
   *  the oracle (frames-vs-oracle frame 26) and were cut off by the shim's [0, w] clip. With such a
   *  viewport the projection's z column becomes (z + w)/2, which the shim's 2z − w then maps to z:
   *  clip-space z ∈ [−w, w] passes, depth order is unchanged (monotonic). The matrix is re-applied
   *  whenever the viewport's z range or the projection changes. */
  SetTransform(t, m) {
    if (t === 3) { this.proj = Float32Array.from(m); this._applyProj(); return; }
    this.d.SetTransform(t, m);
  }
  _applyProj() {
    if (!this.proj) return;
    if (!this.zFromMinus1) { this.d.SetTransform(3, this.proj); return; }
    const m = Float32Array.from(this.proj);
    for (let r = 0; r < 4; r++) m[r * 4 + 2] = (this.proj[r * 4 + 2] + this.proj[r * 4 + 3]) / 2;
    this.d.SetTransform(3, m);
  }
  /** Textures are cached by CONTENT (the image's hash, as the oracle names textures): identical
   *  images share one GL texture, and replays (the inspect adapter) re-upload nothing. Bounded: the
   *  Letters effect makes new textures as it writes; the oldest are dropped. */
  SetTexture(stage, img) {
    if (!img) { this.d.SetTexture(stage, null); return; }
    if (img.id) return this._setIdTexture(stage, img);
    const key = img.hash;
    let t = this.textures.get(key);
    if (!t) {
      const n = img.width * img.height, rgba = new Uint8Array(n * 4), b = img.bgra;
      for (let i = 0; i < n; i++) { rgba[i * 4] = b[i * 4 + 2]; rgba[i * 4 + 1] = b[i * 4 + 1]; rgba[i * 4 + 2] = b[i * 4]; rgba[i * 4 + 3] = b[i * 4 + 3]; }
      t = this.d.createTexture(rgba, img.width, img.height);
      this.textures.set(key, t);
      if (this.textures.size > 96) { const [k0, t0] = this.textures.entries().next().value; this.textures.delete(k0); this.d.destroyTexture(t0); }
    } else { this.textures.delete(key); this.textures.set(key, t); }   // most recently used last
    this.d.SetTexture(stage, t);
  }
  /** REMASTER ONLY: an image with a fixed identity (engine/image.js `id`: the 4x textures, credit3's 4x
   *  card) keeps ONE GL texture, re-uploaded in place when its version moves — a content-keyed cache
   *  would make (and later drop) a new multi-megabyte texture on every frame a dynamic image changes. */
  /** Upload the remaster's textures now (page load), not on the frame that first uses them. */
  preloadTextures(images) { for (const img of images) this._idTex(img); this.d._invalidateTexBinding(); }
  _setIdTexture(stage, img) {
    const card = this.gpuCards?.get(img);
    if (card) { this.d.SetTexture(stage, card.out); return; }   // credit3's card, smeared on the GPU (smearCard)
    this.d.SetTexture(stage, this._idTex(img));
  }
  _idTex(img) {
    this.idTextures ??= new Map();
    // a dynamic image (credit3's card, re-written every frame) alternates between two GL textures, so
    // an upload never waits for the GPU to finish the previous frame's draw from the same texture
    const slot = img.dirtyRows ? img.version & 1 : 0, key = img.id + '/' + slot;
    let t = this.idTextures.get(key);
    if (!t || t.version !== img.version) {
      // img.dirtyRows = [y0, y1) (set by the writer): only those rows changed since the last upload
      // the other slot is two versions old: only a full upload is safe there
      const W = img.width, b = img.bgra, rows = t && img.dirtyRows && t.version === img.version - 2 ? img.dirtyRows : [0, img.height];
      const n = W * (rows[1] - rows[0]), base = rows[0] * W * 4;
      let rgba = this.idScratch;
      if (!rgba || rgba.length < n * 4) rgba = this.idScratch = new Uint8Array(n * 4);
      const out = rgba.subarray(0, n * 4);
      for (let o = 0; o < n * 4; o += 4) { out[o] = b[base + o + 2]; out[o + 1] = b[base + o + 1]; out[o + 2] = b[base + o]; out[o + 3] = b[base + o + 3]; }
      if (!t) { t = this.d.createTexture(out, W, img.height); this.idTextures.set(key, t); }
      else {
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.tex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, rows[0], W, rows[1] - rows[0], gl.RGBA, gl.UNSIGNED_BYTE, out);
        gl.bindTexture(gl.TEXTURE_2D, null); this.d._invalidateTexBinding();
      }
      t.version = img.version;
    }
    return t;
  }

  /** REMASTER ONLY: credit3's smear (effects/bally.js blitRemaster) on the GPU. The card image `card`
   *  (W x H) keeps its state in a float texture; per call: the rect (sx, sy, w, h) of `sheet` is pasted
   *  at (x0, y0), then every row in [y0, y0 + h) is smeared — acc += (pixel − acc)·a left to right,
   *  then right to left, each from acc = 0 — and the result converted to the RGBA8 texture the card's
   *  quad samples. The recurrence y_i = r·y_{i−1} + a·b_i (r = 1 − a) is a linear scan, evaluated in
   *  log2(W) passes per direction (Hillis–Steele): v'_i = v_i + r^min(i+1, o)·v_{i−o}. Exactly the
   *  CPU recurrence, in float instead of rounding to bytes each step. Returns false when float render
   *  targets are unavailable (the caller smears on the CPU). */
  smearCard(card, sheet, sx, sy, w, h, x0, y0, a) {
    const gl = this.gl, d = this.d;
    if (this.smearOff) return false;
    if (!this.smear) {
      if (!gl.getExtension('EXT_color_buffer_float')) { this.smearOff = true; return false; }
      const sh = (t, src) => { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error('smear: ' + gl.getShaderInfoLog(x)); return x; };
      const vs = `#version 300 es
in vec2 aP; void main() { gl_Position = vec4(aP, 0.0, 1.0); }`;
      const mk = (fs) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(p, 0, 'aP'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('smear: ' + gl.getProgramInfoLog(p)); return p; };
      const paste = mk(`#version 300 es
precision highp float; uniform highp sampler2D uSheet; uniform ivec2 uOff; out vec4 o;
void main() { o = texelFetch(uSheet, ivec2(gl_FragCoord.xy) + uOff, 0) * 255.0; }`);
      const scan = mk(`#version 300 es
precision highp float; uniform highp sampler2D uSrc; uniform int uO, uDir, uW; uniform float uR, uS; out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy); int i = p.x;
  vec4 v = texelFetch(uSrc, p, 0);
  int j = i - uDir * uO;                                   // the element o back along the scan
  int cover = uDir > 0 ? min(i + 1, uO) : min(uW - i, uO);  // how many elements v_i already sums
  vec4 add = (j >= 0 && j < uW) ? texelFetch(uSrc, ivec2(j, p.y), 0) * pow(uR, float(cover)) : vec4(0.0);
  o = uS * (v + add);
}`);
      const out = mk(`#version 300 es
precision highp float; uniform highp sampler2D uSrc; out vec4 o;
void main() { o = clamp(texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0) / 255.0, 0.0, 1.0); }`);
      const vao = gl.createVertexArray(), vbo = gl.createBuffer();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      const U = (p, n) => gl.getUniformLocation(p, n);
      // a NEAREST sampler for unit 0: the shim keeps filtering in sampler objects and leaves each
      // texture's own MIN_FILTER at the mipmapped default, so sampled bare (no levels) a texture is
      // incomplete and texelFetch reads zeros
      const smp = gl.createSampler();
      gl.samplerParameteri(smp, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.samplerParameteri(smp, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      this.smear = { paste, scan, out, vao, smp, fb: gl.createFramebuffer(),
        u: { pSheet: U(paste, 'uSheet'), pOff: U(paste, 'uOff'), sSrc: U(scan, 'uSrc'), sO: U(scan, 'uO'), sDir: U(scan, 'uDir'), sW: U(scan, 'uW'), sR: U(scan, 'uR'), sS: U(scan, 'uS'), oSrc: U(out, 'uSrc') } };
      this.gpuCards = new WeakMap();
    }
    const G = this.smear, W = card.width, H = card.height;
    // GL state this borrows (restored at the end)
    const prev = { fb: gl.getParameter(gl.FRAMEBUFFER_BINDING), vp: gl.getParameter(gl.VIEWPORT), blend: gl.isEnabled(gl.BLEND), depth: gl.isEnabled(gl.DEPTH_TEST), cull: gl.isEnabled(gl.CULL_FACE), scissor: gl.isEnabled(gl.SCISSOR_TEST), mask: gl.getParameter(gl.DEPTH_WRITEMASK) };
    let st = this.gpuCards.get(card);
    if (!st) {
      const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, W, H); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); return t; };
      st = { t: [tex(), tex()], cur: 0, out: d.createTexture(null, W, H) };
      // start from the card's CPU state (zeros, or what un-drawn replay steps accumulated): BGRA bytes -> RGBA floats 0..255
      const f = new Float32Array(W * H * 4), b = card.bgra;
      for (let i = 0; i < W * H * 4; i += 4) { f[i] = b[i + 2]; f[i + 1] = b[i + 1]; f[i + 2] = b[i]; f[i + 3] = b[i + 3]; }
      gl.bindTexture(gl.TEXTURE_2D, st.t[0]); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.FLOAT, f);
      gl.bindTexture(gl.TEXTURE_2D, null); d._invalidateTexBinding();
      this.gpuCards.set(card, st);
    }
    const sheetTex = this._idTex(sheet).tex;
    gl.bindFramebuffer(gl.FRAMEBUFFER, G.fb); gl.bindVertexArray(G.vao);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST); gl.depthMask(false);
    gl.activeTexture(gl.TEXTURE0); gl.bindSampler(0, G.smp);
    const target = (t) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    // 1. paste the rect into the current state, in place
    target(st.t[st.cur]); gl.viewport(x0, y0, w, h);
    gl.useProgram(G.paste); gl.bindTexture(gl.TEXTURE_2D, sheetTex); gl.uniform1i(G.u.pSheet, 0); gl.uniform2i(G.u.pOff, sx - x0, sy - y0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // 2. the scans over the card's rows, ping-ponging the two float textures
    gl.useProgram(G.scan); gl.uniform1i(G.u.sSrc, 0); gl.uniform1i(G.u.sW, W); gl.uniform1f(G.u.sR, 1 - a);
    gl.viewport(0, y0, W, h);
    for (const dir of [1, -1]) {
      let first = true;
      for (let o = 1; o < W; o *= 2) {
        const src = st.t[st.cur], dst = st.t[1 - st.cur];
        target(dst); gl.bindTexture(gl.TEXTURE_2D, src);
        gl.uniform1i(G.u.sO, o); gl.uniform1i(G.u.sDir, dir); gl.uniform1f(G.u.sS, first ? a : 1);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        st.cur = 1 - st.cur; first = false;
      }
    }
    // 3. the state, as the RGBA8 texture the card's quad samples
    target(st.out.tex); gl.viewport(0, y0, W, h);
    gl.useProgram(G.out); gl.bindTexture(gl.TEXTURE_2D, st.t[st.cur]); gl.uniform1i(G.u.oSrc, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // hand GL back
    target(null); gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prev.fb); gl.viewport(prev.vp[0], prev.vp[1], prev.vp[2], prev.vp[3]);
    (prev.blend ? gl.enable : gl.disable).call(gl, gl.BLEND); (prev.depth ? gl.enable : gl.disable).call(gl, gl.DEPTH_TEST);
    (prev.cull ? gl.enable : gl.disable).call(gl, gl.CULL_FACE); (prev.scissor ? gl.enable : gl.disable).call(gl, gl.SCISSOR_TEST); gl.depthMask(prev.mask);
    gl.useProgram(d.prog); gl.bindVertexArray(d.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, d.vbo); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, d.ibo);
    d._boundFVF = -1; d._matDirty = true; d._activeUnit = 0; d._boundTexGL[0] = null; d._boundSamplerGL[0] = null;
    return true;
  }
  /** 24/28-byte TEX1 vertices → the shim's 32/36-byte TEX2 layout. */
  _repack(fvf, buf, n) {
    const src = new Uint32Array(buf instanceof ArrayBuffer ? buf : buf.buffer, buf.byteOffset ?? 0);
    const rhw = (fvf & 0xe) === 0x4; const sw = rhw ? 7 : 6, dw = sw + 2;
    let out = this.scratch.get(n * dw);
    if (!out) { out = new Uint32Array(n * dw); this.scratch.set(n * dw, out); }
    for (let i = 0; i < n; i++) { for (let k = 0; k < sw; k++) out[i * dw + k] = src[i * sw + k]; out[i * dw + sw] = 0; out[i * dw + sw + 1] = 0; }
    return { fvf: rhw ? 0x244 : 0x242, verts: out };
  }
  DrawPrimitive(pt, fvf, buf, n, flags) {
    if (this._wraps(pt, fvf)) return this._drawWrapped(fvf, buf, null, n, flags);
    const r = this._repack(fvf, buf, n); this.d.DrawPrimitive(pt, r.fvf, r.verts, n, flags);
  }
  _wraps(pt, fvf) { return (this.wrapU || this.wrapV) && !this.wineWrap && pt === 4 && (fvf & 0xe) === 0x2; }
  /** D3DRENDERSTATE_WRAPU/WRAPV (D3D6 SDK): "the shortest distance between texture coordinates" — within
   *  each triangle, coordinates interpolate the short way round the 0/1 seam (0.9 → 0.1 passes through
   *  1.0, not back through 0.5). Emulated per triangle: de-index, then shift corners by whole units until
   *  each lies within 0.5 of the first; the sampler's WRAP addressing (contour sets TEXTUREADDRESS WRAP
   *  on these layers) makes the shift invisible except along the seam. */
  _drawWrapped(fvf, buf, idx, ni, flags) {
    const src = new Uint32Array(buf instanceof ArrayBuffer ? buf : buf.buffer, buf.byteOffset ?? 0);
    const sw = 6, dw = 8;
    let out = this.wrapScratch;
    if (!out || out.length < ni * dw) out = this.wrapScratch = new Uint32Array(ni * dw);
    const of = new Float32Array(out.buffer, 0, ni * dw);
    for (let k = 0; k < ni; k++) { const v = idx ? idx[k] : k; for (let c = 0; c < sw; c++) out[k * dw + c] = src[v * sw + c]; out[k * dw + 6] = 0; out[k * dw + 7] = 0; }
    const shift = (a, q) => { while (of[q] - of[a] > 0.5) of[q] -= 1; while (of[a] - of[q] > 0.5) of[q] += 1; };
    for (let t = 0; t + 2 < ni; t += 3) {
      for (let c = 4; c <= 5; c++) {
        if (!(c === 4 ? this.wrapU : this.wrapV)) continue;
        const a = t * dw + c;
        shift(a, a + dw); shift(a, a + 2 * dw);
      }
    }
    this.d.DrawPrimitive(4, 0x242, out.subarray(0, ni * dw), ni, flags);
  }
  /** REMASTER ONLY (engine/uvmap.js): the next indexed draw textures its object with `params`, a
   *  projection evaluated per pixel in object space, instead of the vertices' UVs. */
  mapNext(params) { this.mapping = params; }
  DrawIndexedPrimitive(pt, fvf, buf, nv, idx, ni, flags) {
    if (this.mapping) { const m = this.mapping; this.mapping = null; if (pt === 4 && fvf === 0x142) return this._drawMapped(m, buf, nv, idx, ni); }
    if (this._wraps(pt, fvf)) return this._drawWrapped(fvf, buf, idx, ni, flags);
    const r = this._repack(fvf, buf, nv); this.d.DrawIndexedPrimitive(pt, r.fvf, r.verts, nv, idx, ni, flags);
  }
  /** The mapping program: the shim's vertex transform (uWVP, then D3D z [0,w] → GL [-w,w]) and its
   *  stage 0 (texture × diffuse, the stage state these two scenes draw with), with the texture
   *  coordinate made per pixel from the object-space position. Depth, blend, cull and viewport are the
   *  GL state the original's calls already set through the shim. */
  _mapProgram() {
    if (this.mapProg) return this.mapProg;
    const gl = this.gl;
    const sh = (t, src) => { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error('mapping shader: ' + gl.getShaderInfoLog(x)); return x; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, `#version 300 es
in vec3 aPos; in vec4 aDiffuseBGRA;
uniform mat4 uWVP;
out vec3 vP; out vec4 vD;
void main() { vP = aPos; vD = aDiffuseBGRA.zyxw; vec4 q = uWVP * vec4(aPos, 1.0); q.z = 2.0 * q.z - q.w; gl_Position = q; }`));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;
in vec3 vP; in vec4 vD;
uniform sampler2D uTex0; uniform int uMode, uAx; uniform float uFlip, uDmax; uniform vec3 uC, uApex, uLo, uHi; uniform vec2 uH, uRep, uOff, uFlipUV;
out vec4 o;
const float PI = 3.14159265;
float comp(vec3 v, int i) { return i == 0 ? v.x : i == 1 ? v.y : v.z; }
void main() {
  vec2 uv;
  if (uMode == 5) {   // cube: the face from the surface's own orientation, its two other coordinates over the box
    vec3 n = abs(cross(dFdx(vP), dFdy(vP)));
    int d = n.x >= n.y && n.x >= n.z ? 0 : n.y >= n.z ? 1 : 2; int s1 = (d + 1) % 3, s2 = (d + 2) % 3;
    uv = vec2((comp(vP, s1) - comp(uLo, s1)) / max(comp(uHi, s1) - comp(uLo, s1), 1e-6), (comp(vP, s2) - comp(uLo, s2)) / max(comp(uHi, s2) - comp(uLo, s2), 1e-6));
  } else {
    vec3 q = vP - uC; float h = comp(q, uAx) * uFlip, b1 = comp(q, (uAx + 1) % 3), b2 = comp(q, (uAx + 2) % 3);
    float ang = atan(b2, b1) / (2.0 * PI) + 0.5, v;
    if (uMode == 1) v = acos(clamp(h / max(length(q), 1e-6), -1.0, 1.0)) / PI;
    else if (uMode == 2) v = (h - uH.x) / max(uH.y - uH.x, 1e-6);
    else v = length(vP - uApex) / uDmax;
    uv = vec2(ang, v);
  }
  uv = mix(uv, 1.0 - uv, uFlipUV) * uRep + uOff;
  // gradients from a seam-free twin of u so the mip level does not jump at the seam
  vec2 u2 = vec2(fract(uv.x + 0.5 * uRep.x), uv.y);
  vec2 ax = dFdx(uv), ay = dFdy(uv), bx = dFdx(u2), by = dFdy(u2);
  vec2 gx = abs(ax.x) < abs(bx.x) ? ax : bx, gy = abs(ay.x) < abs(by.x) ? ay : by;
  o = textureGrad(uTex0, uv, gx, gy) * vD;
}`));
    gl.bindAttribLocation(p, 0, 'aPos'); gl.bindAttribLocation(p, 1, 'aDiffuseBGRA');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('mapping program: ' + gl.getProgramInfoLog(p));
    const U = {}; for (const n of ['uWVP', 'uTex0', 'uMode', 'uAx', 'uFlip', 'uDmax', 'uC', 'uApex', 'uLo', 'uHi', 'uH', 'uRep', 'uOff', 'uFlipUV']) U[n] = gl.getUniformLocation(p, n);
    const vao = gl.createVertexArray(), vbo = gl.createBuffer(), ibo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 24, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bindVertexArray(null);
    return (this.mapProg = { p, U, vao, vbo, ibo });
  }
  /** REMASTER ONLY (effects/zoomer.js): one textured quad in the 640x480 screen space of a full-
   *  screen layer, outside the D3D path: mipmapped trilinear sampling of `img`, premultiplied alpha
   *  `alpha` (0..1), and an optional radial feather (smoothstep(feather, 1, r) on the plate's own uv,
   *  r = 1 at the edge midpoints; feather >= 1.5: none). corners: 4 x {x, y, u, v}, in strip order
   *  (top-left, top-right, bottom-left, bottom-right). Depth is neither tested nor written. */
  /** fx (optional): a per-pixel transition over the quad's own 0..1 coordinates, at progress p —
   *  {mode: 1, p, soft}: luminance dissolve (bright texels first): alpha = smoothstep around a
   *  threshold that sweeps from 1 + soft down to −soft; {mode: 2, p, soft, cx, cy}: radial reveal, a
   *  soft circle from (cx, cy) growing past the farthest corner (distances in the quad's 4:3 units). */
  remasterQuad(img, corners, alpha, feather = 2, fx = null) {
    if (!img || alpha <= 0.002) return;
    const gl = this.gl, d = this.d;
    if (!this.rq) {
      const sh = (t, src) => { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error('remasterQuad: ' + gl.getShaderInfoLog(x)); return x; };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 aPos; in vec2 aUV; in vec2 aLocal;
out vec2 vUV; out vec2 vL;
void main() { vUV = aUV; vL = aLocal; gl_Position = vec4(aPos.x / 320.0 - 1.0, 1.0 - aPos.y / 240.0, 0.0, 1.0); }`));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;
in vec2 vUV; in vec2 vL; uniform sampler2D uTex; uniform float uAlpha, uFeather;
uniform int uMode; uniform float uP, uSoft; uniform vec2 uC;
out vec4 o;
void main() {
  float r = length((vL - 0.5) * 2.0);
  float a = uAlpha * (uFeather > 1.5 ? 1.0 : 1.0 - smoothstep(uFeather, 1.0, r));
  vec3 c = texture(uTex, vUV).rgb;
  if (uMode == 1) {
    float thr = 1.0 + uSoft - uP * (1.0 + 2.0 * uSoft);
    a *= smoothstep(thr - uSoft, thr + uSoft, dot(c, vec3(0.299, 0.587, 0.114)));
  } else if (uMode == 2) {
    vec2 k = vec2(4.0 / 3.0, 1.0);
    float rmax = max(max(length((vec2(0.0, 0.0) - uC) * k), length((vec2(1.0, 0.0) - uC) * k)),
                     max(length((vec2(0.0, 1.0) - uC) * k), length((vec2(1.0, 1.0) - uC) * k)));
    float d = length((vL - uC) * k) / rmax, R = uP * (1.0 + 2.0 * uSoft) - uSoft;
    a *= 1.0 - smoothstep(R - uSoft, R + uSoft, d);
  }
  o = vec4(c * a, a);
}`));
      gl.bindAttribLocation(p, 0, 'aPos'); gl.bindAttribLocation(p, 1, 'aUV'); gl.bindAttribLocation(p, 2, 'aLocal');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('remasterQuad: ' + gl.getProgramInfoLog(p));
      const vao = gl.createVertexArray(), vbo = gl.createBuffer();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 8);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 24, 16);
      gl.bindVertexArray(null);
      this.rq = { p, vao, vbo, uTex: gl.getUniformLocation(p, 'uTex'), uAlpha: gl.getUniformLocation(p, 'uAlpha'), uFeather: gl.getUniformLocation(p, 'uFeather'),
        uMode: gl.getUniformLocation(p, 'uMode'), uP: gl.getUniformLocation(p, 'uP'), uSoft: gl.getUniformLocation(p, 'uSoft'), uC: gl.getUniformLocation(p, 'uC'), tex: new Map(), aniso: gl.getExtension('EXT_texture_filter_anisotropic') };
    }
    const R = this.rq;
    let t = R.tex.get(img.hash);
    if (!t) {
      const n = img.width * img.height, rgba = new Uint8Array(n * 4), b = img.bgra;
      for (let i = 0; i < n; i++) { rgba[i * 4] = b[i * 4 + 2]; rgba[i * 4 + 1] = b[i * 4 + 1]; rgba[i * 4 + 2] = b[i * 4]; rgba[i * 4 + 3] = 255; }
      t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, img.width, img.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      gl.generateMipmap(gl.TEXTURE_2D);
      R.tex.set(img.hash, t);
    }
    if (!R.sampler) {
      R.sampler = gl.createSampler();
      gl.samplerParameteri(R.sampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.samplerParameteri(R.sampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.samplerParameteri(R.sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.samplerParameteri(R.sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (R.aniso) gl.samplerParameterf(R.sampler, R.aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(R.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    }
    const L = [[0, 0], [1, 0], [0, 1], [1, 1]];
    const data = new Float32Array(24);
    corners.forEach((c, i) => data.set([c.x, c.y, c.u, c.v, L[i][0], L[i][1]], i * 6));
    // GL state the shim caches: saved here and put back after the draw
    const st = { blend: gl.isEnabled(gl.BLEND), depth: gl.isEnabled(gl.DEPTH_TEST), cull: gl.isEnabled(gl.CULL_FACE), mask: gl.getParameter(gl.DEPTH_WRITEMASK),
      src: gl.getParameter(gl.BLEND_SRC_RGB), dst: gl.getParameter(gl.BLEND_DST_RGB), srcA: gl.getParameter(gl.BLEND_SRC_ALPHA), dstA: gl.getParameter(gl.BLEND_DST_ALPHA), eq: gl.getParameter(gl.BLEND_EQUATION_RGB) };
    gl.useProgram(R.p); gl.bindVertexArray(R.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, R.vbo); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.bindSampler(0, R.sampler);
    gl.uniform1i(R.uTex, 0); gl.uniform1f(R.uAlpha, alpha); gl.uniform1f(R.uFeather, feather);
    gl.uniform1i(R.uMode, fx?.mode ?? 0); gl.uniform1f(R.uP, fx?.p ?? 1); gl.uniform1f(R.uSoft, Math.max(1e-3, fx?.soft ?? 0.15)); gl.uniform2f(R.uC, fx?.cx ?? 0.5, fx?.cy ?? 0.5);
    gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.CULL_FACE);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    (st.blend ? gl.enable : gl.disable).call(gl, gl.BLEND); (st.depth ? gl.enable : gl.disable).call(gl, gl.DEPTH_TEST); (st.cull ? gl.enable : gl.disable).call(gl, gl.CULL_FACE);
    gl.depthMask(st.mask); gl.blendEquation(st.eq); gl.blendFuncSeparate(st.src, st.dst, st.srcA, st.dstA);
    gl.useProgram(d.prog); gl.bindVertexArray(d.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, d.vbo); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, d.ibo);
    d._boundFVF = -1; d._matDirty = true; d._activeUnit = 0; d._boundTexGL[0] = null; d._boundSamplerGL[0] = null;
  }
  _drawMapped(m, buf, nv, idx, ni) {
    const gl = this.gl, d = this.d, P = this._mapProgram();
    // the shim's WORLD·VIEW·PROJECTION, as its own draw would upload it
    d._transformedNow = false; d._matDirty = true; d._syncMatrices();
    const wvp = d._wvp.m;
    gl.useProgram(P.p); gl.bindVertexArray(P.vao);
    const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf, 0, nv * 24) : new Uint8Array(buf.buffer, buf.byteOffset, nv * 24);
    let indexType = gl.UNSIGNED_SHORT;
    if (m.mesh) {
      // the up-rezzed mesh (engine/subdivide.js): its own positions and 32-bit indices, uploaded once;
      // the diffuse is the draw's (every vertex of these draws carries the same colour), given as a
      // constant attribute — a fade changes it every frame, and per-vertex it meant re-uploading the mesh
      const M = m.mesh, colour = new Uint32Array(bytes.buffer, bytes.byteOffset, 4)[3];
      if (!M.gl) {
        M.gl = { vbo: gl.createBuffer(), ibo: gl.createBuffer() };
        gl.bindBuffer(gl.ARRAY_BUFFER, M.gl.vbo); gl.bufferData(gl.ARRAY_BUFFER, M.pos, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, M.gl.ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, M.idx, gl.STATIC_DRAW);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, M.gl.vbo);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
      gl.disableVertexAttribArray(1);   // D3DCOLOR bytes B, G, R, A, as the attribute would read them
      gl.vertexAttrib4f(1, (colour & 0xff) / 255, ((colour >>> 8) & 0xff) / 255, ((colour >>> 16) & 0xff) / 255, (colour >>> 24) / 255);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, M.gl.ibo);
      ni = M.idx.length; indexType = gl.UNSIGNED_INT;
    } else {
      gl.bindBuffer(gl.ARRAY_BUFFER, P.vbo); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 24, 12);
      gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STREAM_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, P.ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx.subarray(0, ni), gl.STREAM_DRAW);
    }
    const U = P.U;
    gl.uniformMatrix4fv(U.uWVP, false, wvp); gl.uniform1i(U.uTex0, 0);
    gl.uniform1i(U.uMode, m.mode); gl.uniform1i(U.uAx, m.axis); gl.uniform1f(U.uFlip, m.flip); gl.uniform1f(U.uDmax, m.dmax);
    gl.uniform3fv(U.uC, m.ctr); gl.uniform3fv(U.uApex, m.apex); gl.uniform3fv(U.uLo, m.lo); gl.uniform3fv(U.uHi, m.hi);
    gl.uniform2fv(U.uH, m.hRange); gl.uniform2fv(U.uRep, m.rep); gl.uniform2fv(U.uOff, m.off); gl.uniform2fv(U.uFlipUV, m.flipUV);
    // stage 0's texture and sampler, as the shim would bind them; repeat addressing for the tiling
    const h = d.textures[0]; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, h ? h.tex : d.whiteTexture.tex);
    if (!this.mapSampler) {
      this.mapSampler = gl.createSampler();
      gl.samplerParameteri(this.mapSampler, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.samplerParameteri(this.mapSampler, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.samplerParameteri(this.mapSampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.samplerParameteri(this.mapSampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
    gl.bindSampler(0, this.mapSampler);
    gl.drawElements(gl.TRIANGLES, ni, indexType, 0);
    // hand GL back to the shim: its program and VAO, and its binding caches invalidated
    gl.useProgram(d.prog); gl.bindVertexArray(d.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, d.vbo); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, d.ibo);
    d._boundFVF = -1; d._matDirty = true; d._activeUnit = 0; d._boundTexGL[0] = null; d._boundSamplerGL[0] = null;
  }
  SetViewport2(vp) {
    this.d.SetViewport(vp.x, vp.y, vp.w, vp.h, 0, 1);
    const z = vp.minZ === -1 && vp.maxZ === 1 && this.sabotage !== 'zclip';   // ?sabotage=zclip: the gate's check
    if (z !== this.zFromMinus1) { this.zFromMinus1 = z; this._applyProj(); }
    if (vp.minZ !== -1 && vp.minZ !== 0 || vp.maxZ !== 1) throw new Error(`backend-gl: viewport z range ${vp.minZ}..${vp.maxZ} not handled`);
  }
  Clear2(rects, flags, color, z, stencil) {
    if (this.flipped) { this.flipped = false; this.pendingClear = { flags, color, z, stencil }; return; }
    this.d.Clear(0, null, flags, color, z, stencil);
  }
}
