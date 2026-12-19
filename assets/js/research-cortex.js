/* ==========================================================================
   THE RESEARCH MAP IN 3D ("Silicon Gyri")
   The About page's research map as a brain of points seen from above, with
   circuit traces over its folds and bits streaming along them. The map's
   five areas are hubs on the cortex; its paper links are arcs between them.
   The brain floats gently, and a reader can drag it to turn it; it then
   settles back to the overhead view that the labels are laid out for.

   research-map.js loads this file when the map nears the screen and calls
   mountResearchCortex(); without WebGL the 2D drawing returns. The brain and
   its traces are a procedural model (no third-party geometry), drawn in one
   WebGL 1 canvas with a handful of draw calls. Nothing is drawn offscreen or
   in a background tab, at rest it draws at most 30 frames a second, and
   reduced motion starts it paused.
   ========================================================================== */
(function () {
  'use strict';

  // The map's areas, in the order the trace data numbers them (0-4; 7 marks
  // the neutral background board). Each hub sits on the human brain region
  // most often linked to that ability (HUBS, at the end; the map is a
  // metaphor): reasoning on the left dorsolateral prefrontal cortex,
  // creativity on the precuneus and posterior cingulate (midline),
  // social behavior on the right temporoparietal junction, interpretability
  // on the right frontal pole, and agentic systems on the left inferior
  // parietal lobule. RADII is how far each area's color spreads.
  var AREAS = ['reasoning', 'creativity', 'social', 'interpretability', 'agentic'];
  var RADII = [0.55, 0.5, 0.5, 0.48, 0.5];
  var CAMERA = { fov: 28, radius: 1.0, fit: 0.86, fitPhone: 0.9, target: [0, -0.02, -0.02] };
  var CHIP = [0, 0.6, -0.02];
  var PHONE = 520; // Below this canvas width the labels sit on their hubs.
  // Light from above, toward the reader's top left (screen left is +x, up +z).
  var LIGHT = norm([0.45, 0.78, 0.36]);
  // The float: rocking of about 4° sideways and 2.5° forward and back
  // (radians), and a rise and fall of about 2 CSS pixels.
  var FLOAT = { roll: 0.07, pitch: 0.045, bob: 2.2 };
  // A drag turns the brain up to about 65° sideways and 50° forward or back;
  // 3 s after it is let go, it springs back overhead.
  var TURN = { roll: 1.15, pitch: 0.9, gain: 0.0055, rest: 3, spring: 2.4 };
  var points = null;

  // ---------------------------------------------------------------- math
  function perspective(o, fovy, aspect, near, far) {
    var f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    for (var i = 0; i < 16; i++) o[i] = 0;
    o[0] = f / aspect; o[5] = f; o[10] = (far + near) * nf; o[11] = -1; o[14] = 2 * far * near * nf;
    return o;
  }
  function lookAt(o, e, c, up) {
    var zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2], l = Math.hypot(zx, zy, zz);
    zx /= l; zy /= l; zz /= l;
    var xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
    var yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    o[0] = xx; o[1] = yx; o[2] = zx; o[3] = 0;
    o[4] = xy; o[5] = yy; o[6] = zy; o[7] = 0;
    o[8] = xz; o[9] = yz; o[10] = zz; o[11] = 0;
    o[12] = -(xx * e[0] + xy * e[1] + xz * e[2]);
    o[13] = -(yx * e[0] + yy * e[1] + yz * e[2]);
    o[14] = -(zx * e[0] + zy * e[1] + zz * e[2]);
    o[15] = 1;
    return o;
  }
  function mul(o, a, b) {
    var t = new Float32Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
      t[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    o.set(t);
    return o;
  }
  function hexRGB(h) {
    var v = parseInt(h.replace('#', ''), 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
  }
  function smoothstep(a, b, x) { var t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
  function hash1(n) { var x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); }
  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function lerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function len(a) { return Math.hypot(a[0], a[1], a[2]); }
  function norm(a) { var l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function bezier(p0, p1, p2, p3, n) {
    var out = [];
    for (var i = 0; i <= n; i++) {
      var t = i / n, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
      out.push([a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1], a * p0[2] + b * p1[2] + c * p2[2] + d * p3[2]]);
    }
    return out;
  }

  // ---------------------------------------------------------------- data
  function bytes(b64) { var s = atob(b64), b = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
  function s8(x) { return (x << 24) >> 24; }
  function octDecode(u, v) {
    var x = u / 127, y = v / 127, z = 1 - Math.abs(x) - Math.abs(y), tx = x, ty = y;
    if (z < 0) { tx = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1); ty = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1); }
    return norm([tx, ty, z]);
  }

  // Points: position (11/10/11 bits), octahedral normal (2 bytes) and one
  // byte of sulcal depth and part, stored as separate runs.
  function decodePoints(d) {
    var b = bytes(d.pts), n = d.n, lo = d.lo, hi = d.hi;
    var pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), meta = new Float32Array(n * 4);
    var part = new Uint8Array(n), sulc = new Float32Array(n);
    var oN = n * 4, oV = n * 5, oS = n * 6;
    for (var i = 0; i < n; i++) {
      var p = (b[4 * i] | (b[4 * i + 1] << 8) | (b[4 * i + 2] << 16) | (b[4 * i + 3] << 24)) >>> 0;
      pos[3 * i] = (p & 2047) / 2047 * (hi[0] - lo[0]) + lo[0];
      pos[3 * i + 1] = ((p >>> 11) & 1023) / 1023 * (hi[1] - lo[1]) + lo[1];
      pos[3 * i + 2] = ((p >>> 21) & 2047) / 2047 * (hi[2] - lo[2]) + lo[2];
      var ox = s8(b[oN + i]) / 127, oy = s8(b[oV + i]) / 127;
      var oz = 1 - Math.abs(ox) - Math.abs(oy), tx = ox, ty = oy;
      if (oz < 0) { tx = (1 - Math.abs(oy)) * (ox >= 0 ? 1 : -1); ty = (1 - Math.abs(ox)) * (oy >= 0 ? 1 : -1); }
      var l = Math.hypot(tx, ty, oz) || 1;
      nor[3 * i] = tx / l; nor[3 * i + 1] = ty / l; nor[3 * i + 2] = oz / l;
      var sp = b[oS + i];
      part[i] = sp & 3;
      sulc[i] = (sp >> 2) / 63;
      meta[4 * i] = sulc[i];
      meta[4 * i + 1] = part[i];
      meta[4 * i + 2] = hash1(i * 1.618 + 0.5);
      meta[4 * i + 3] = 0;
    }
    return { n: n, pos: pos, nor: nor, meta: meta, part: part, sulc: sulc };
  }

  // Traces: a polyline per trace, with its region, kind (trace or bus) and pads.
  function decodeTraces(d) {
    var b = bytes(d.b), dv = new DataView(b.buffer), n = d.n, np = d.np, lo = d.lo, hi = d.hi, out = [];
    var off = 3 * n, offN = off + 6 * np, k = 0;
    for (var i = 0; i < n; i++) {
      var c = dv.getUint16(2 * i, true), meta = b[2 * n + i], pts = [], nrm = [];
      for (var j = 0; j < c; j++, k++) {
        var p = [];
        for (var a = 0; a < 3; a++) p.push(dv.getUint16(off + 2 * (3 * k + a), true) / 65535 * (hi[a] - lo[a]) + lo[a]);
        pts.push(p);
        nrm.push(octDecode(s8(b[offN + k]), s8(b[offN + np + k])));
      }
      out.push({ r: meta & 7, kind: (meta >> 3) & 1, pad: (meta >> 4) & 3, pts: pts, nrm: nrm });
    }
    return out;
  }

  // ---------------------------------------------------------------- shaders
  // Modes: 0 dot, 1 binary digit, 2 soft glass blob, 4 pad (ring and core).
  // Kinds: 0 surface, 1 packet running along a trace, 3 pad or hub.
  var POINT_VS = [
    'precision highp float;',
    'attribute vec3 aPos; attribute vec3 aNor; attribute vec4 aMeta; attribute vec4 aExtra;',
    'uniform mat4 uViewProj; uniform mat4 uView; uniform vec3 uEye; uniform vec3 uLight;',
    'uniform vec2 uViewport; uniform float uPx; uniform float uSize; uniform vec2 uClampPx; uniform float uTime;',
    'uniform vec3 uHub[5]; uniform float uHubR[5]; uniform vec3 uRegCol[5]; uniform float uRegAct[5]; uniform float uRegClock[5];',
    'uniform float uCalmClock; uniform vec3 uInk0; uniform vec3 uInk1; uniform vec3 uInk2;',
    'uniform float uDark; uniform float uAlpha; uniform float uBack; uniform float uTint; uniform float uFocus;',
    'uniform vec2 uFog; uniform vec4 uWave[3]; uniform float uKind; uniform vec4 uParam; uniform float uMidline;',
    'uniform float uSulcDim; uniform float uRim; uniform vec2 uShade; uniform vec4 uFlat; uniform vec2 uGlass; uniform vec4 uDayFx; uniform float uEdge;',
    'varying vec4 vColor; varying vec4 vGlyph; varying vec3 vFore;',
    'float hash(float n) { return fract(sin(n) * 43758.5453); }',
    'void main() {',
    '  vec4 clip = uViewProj * vec4(aPos, 1.0);',
    '  gl_Position = clip;',
    '  vec3 toEye = uEye - aPos; vec3 V = normalize(toEye);',
    '  float hasN = step(0.01, dot(aNor, aNor));',
    '  float facing = mix(1.0, dot(aNor, V), hasN);',
    '  float sulc = aMeta.x; float seed = aMeta.z;',
    '  float wmax = 0.0; float wsum = 0.0; float act = 0.0; float clock = uCalmClock; vec3 tint = vec3(0.0);',
    '  float jitter = (sulc - 0.4) * 0.07 + (hash(seed * 91.7) - 0.5) * 0.05;',
    '  for (int r = 0; r < 5; r++) {',
    '    float d = distance(aPos, uHub[r]) + jitter;',
    '    float w = 1.0 - smoothstep(uHubR[r] * 0.32, uHubR[r], d);',
    '    tint += uRegCol[r] * w; wsum += w; act = max(act, w * uRegAct[r]);',
    '    if (w > wmax) { wmax = w; clock = w > 0.5 ? uRegClock[r] : uCalmClock; }',
    '  }',
    '  if (uKind > 2.5) { act = max(act, aExtra.y); }',
    '  float fz = clamp(aPos.z * 0.5 + 0.5, 0.0, 1.0);',
    '  float side = smoothstep(-0.3, 0.3, -aPos.x);',
    '  vec3 ink = mix(uInk0, uInk1, fz);',
    '  ink = mix(ink, uInk2, side * (0.3 + 0.45 * (1.0 - fz)));',
    '  vec3 regc = wsum > 0.001 ? tint / wsum : ink;',
    '  float tw = clamp(wsum, 0.0, 1.0) * mix(uTint, 1.0, act);',
    '  vec3 col = mix(ink, regc, tw);',
    '  float lam = mix(1.0, uShade.x + uShade.y * max(dot(aNor, uLight), 0.0), hasN);',
    '  float vis = mix(uBack, 1.0, smoothstep(-0.02, 0.32, facing));',
    '  float rim = pow(1.0 - clamp(abs(facing), 0.0, 1.0), 2.0);',
    '  vis *= mix(1.0, 0.25 + 1.6 * rim, uRim);',
    '  float vdepth = -(uView * vec4(aPos, 1.0)).z;',
    '  float fog = 1.0 - 0.6 * smoothstep(uFog.x, uFog.y, vdepth);',
    '  float sd = 1.0 - uSulcDim * sulc;',
    '  float glow = 0.0;',
    '  for (int i = 0; i < 3; i++) {',
    '    float dd = distance(aPos, uWave[i].xyz) - uWave[i].w;',
    '    glow += exp(-dd * dd * 160.0) * step(0.0, uWave[i].w) * (1.0 - smoothstep(0.55, 1.35, uWave[i].w));',
    '  }',
    '  float on = 1.0;',
    '  if (uKind > 0.5 && uKind < 1.5) {',
    '    float speed = uParam.x * (1.0 + 2.2 * act) * aExtra.w;',
    '    float run = (aExtra.x - uTime * speed) / uParam.y + aExtra.z;',
    '    float ph = fract(run);',
    '    float duty = uParam.z + 0.25 * act;',
    '    on = smoothstep(0.0, 0.06, ph) * (1.0 - smoothstep(duty, duty + 0.06, ph));',
    '    glow += on * 0.35 * (1.0 - smoothstep(0.0, duty, ph));',
    '  }',
    '  float dim = mix(1.0, 0.74 + 0.26 * smoothstep(0.0, 0.5, act), uFocus);',
    // Open the fissure between the hemispheres.
    '  if (aMeta.y < 1.5 && uMidline > 0.0) { sd *= mix(1.0, smoothstep(0.025, 0.085, abs(aPos.x)), uMidline); }',
    '  float emph = clamp(glow + act * 0.55, 0.0, 1.0);',
    '  vec3 c = col * lam;',
    '  float a = uAlpha * vis * fog * sd * dim * on;',
    // Emphasis (an active area, a passing wave, a running bit) lifts toward
    // white at night; by day it saturates and deepens only a little.
    '  if (uDark > 0.5) { c = mix(c, mix(c, vec3(1.0), 0.6), emph); a *= 0.72 + 0.6 * emph; }',
    '  else {',
    '    float luma = dot(c, vec3(0.299, 0.587, 0.114));',
    '    c = mix(vec3(luma), c, 1.0 + uDayFx.x * emph) * (1.0 - uDayFx.y * emph);',
    '    a *= uDayFx.z + uDayFx.w * emph;',
    '  }',
    '  if (uKind > 2.5) { c = mix(c, uDark > 0.5 ? vec3(1.0) : c * 0.8, aExtra.x * 0.5); }',
    '  if (uFlat.a > 0.0) { c = uFlat.rgb; a = uAlpha * uFlat.a * vis; }',
    // Frosted glass: the surface colors, mostly white, as a soft body.
    '  if (uGlass.y > 0.0) { c = mix(col, vec3(1.0), uGlass.x); a = uAlpha * uGlass.y * vis; }',
    // The contour: only where the surface turns away, along the silhouette.
    '  if (uEdge > 0.0) { c = col; a = uAlpha * (1.0 - smoothstep(0.0, uEdge, abs(facing))) * fog; }',
    '  a = clamp(a, 0.0, 1.0);',
    '  float px = uSize * uPx / clip.w * (1.0 + 0.24 * act + 0.3 * glow) * (1.0 - 0.2 * sulc);',
    '  if (uKind > 2.5) px *= 1.0 + 0.7 * aExtra.y + 0.35 * aExtra.z;',
    '  px = clamp(px, uClampPx.x, uClampPx.y);',
    '  gl_PointSize = px;',
    '  if (a < 0.008) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }',
    '  vColor = vec4(c * a, a);',
    // Each digit flips between 0 and 1 on its own clock, faster in an active area.
    '  float rate = 0.55 + 0.9 * hash(seed * 3.7);',
    '  float ph2 = clock * rate + seed * 11.0;',
    '  float k = floor(ph2); float u = fract(ph2);',
    '  float dNew = step(0.5, hash(k + seed * 57.0));',
    '  float dOld = step(0.5, hash(k - 1.0 + seed * 57.0));',
    '  float tw2 = 0.16; float x = clamp(u / tw2, 0.0, 1.0);',
    '  float squash = mix(abs(1.0 - 2.0 * x), 1.0, step(tw2, u));',
    '  squash = mix(1.0, squash, abs(dNew - dOld));',
    '  float digit = mix(dOld, dNew, step(0.5, x));',
    '  if (uKind > 2.5) { digit = 0.0; squash = 1.0; }',
    '  vGlyph = vec4(digit, squash, 1.0 / px, uKind > 2.5 ? aExtra.z : 1.0);',
    // Digits lie flat on the surface: pass its on-screen slope to the fragment shader.
    '  vec4 c2 = uViewProj * vec4(aPos + aNor * 0.04, 1.0);',
    '  vec2 dir = (c2.xy / c2.w - clip.xy / clip.w) * uViewport;',
    '  float L = length(dir);',
    '  dir = L > 1e-5 ? dir / L : vec2(0.0, 1.0);',
    '  float fore = mix(1.0, clamp(abs(facing), 0.22, 1.0), 0.55 * hasN);',
    '  vFore = vec3(dir, fore);',
    '}'
  ].join('\n');

  var POINT_FS = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'uniform float uMode;',
    'varying vec4 vColor; varying vec4 vGlyph; varying vec3 vFore;',
    'float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }',
    'float sdRoundBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }',
    'float glyph(vec2 q, float aa) {',
    '  vec2 dir = vFore.xy;',
    '  q = q + dir * dot(q, dir) * (1.0 / vFore.z - 1.0);',
    '  q.y /= max(vGlyph.y, 0.06);',
    '  float stroke = 0.07 + aa * 0.32;',
    '  float d;',
    '  if (vGlyph.x < 0.5) { d = abs(sdRoundBox(q, vec2(0.175, 0.30), 0.165)) - stroke; }',
    '  else {',
    '    d = sdSeg(q, vec2(0.03, -0.30), vec2(0.03, 0.30));',
    '    d = min(d, sdSeg(q, vec2(0.03, 0.30), vec2(-0.12, 0.18)));',
    '    d = min(d, sdSeg(q, vec2(-0.11, -0.30), vec2(0.17, -0.30)));',
    '    d -= stroke;',
    '  }',
    '  return clamp(0.5 - d / (aa * 1.15), 0.0, 1.0);',
    '}',
    'void main() {',
    '  vec2 q = vec2(gl_PointCoord.x - 0.5, 0.5 - gl_PointCoord.y);',
    '  float aa = vGlyph.z; float a;',
    '  if (uMode < 0.5) { a = clamp((0.30 - length(q)) / aa + 0.5, 0.0, 1.0); }',
    '  else if (uMode < 1.5) { a = glyph(q, aa); }',
    '  else if (uMode < 2.5) { float r = length(q) * 2.0; a = exp(-r * r * 2.6) * (1.0 - smoothstep(0.8, 1.0, r)); }',
    '  else {',
    '    float r = length(q);',
    '    float ring = clamp(0.5 - (abs(r - 0.33) - 0.035 - aa * 0.3) / aa, 0.0, 1.0);',
    '    float core = clamp(0.5 - (r - 0.13) / aa, 0.0, 1.0);',
    '    float halo = exp(-r * r * 9.0) * 0.45 * vGlyph.w;',
    '    a = max(max(ring, core), halo);',
    '  }',
    '  if (a < 0.004) discard;',
    '  gl_FragColor = vColor * a;',
    '}'
  ].join('\n');

  // Screen-space anti-aliased line segments, expanded in the vertex shader.
  var LINE_VS = [
    'precision highp float;',
    'attribute vec3 aA; attribute vec3 aB; attribute vec3 aN; attribute vec4 aC; attribute vec4 aSty;',
    'uniform mat4 uViewProj; uniform vec2 uViewport; uniform float uScreen; uniform vec3 uEye; uniform float uDpr;',
    'uniform vec3 uRegCol[5]; uniform float uRegAct[5]; uniform vec3 uLineInk; uniform float uDark; uniform float uAlpha; uniform float uFocus;',
    'varying vec4 vCol; varying vec4 vL;',
    'vec3 rc(float i) { vec3 c = uLineInk; for (int k = 0; k < 5; k++) { if (abs(i - float(k)) < 0.5) c = uRegCol[k]; } return c; }',
    'float ra(float i) { float a = 0.0; for (int k = 0; k < 5; k++) { if (abs(i - float(k)) < 0.5) a = uRegAct[k]; } return a; }',
    'void main() {',
    '  vec4 ca; vec4 cb;',
    '  if (uScreen > 0.5) {',
    '    ca = vec4(aA.x / uViewport.x * 2.0 - 1.0, 1.0 - aA.y / uViewport.y * 2.0, 0.0, 1.0);',
    '    cb = vec4(aB.x / uViewport.x * 2.0 - 1.0, 1.0 - aB.y / uViewport.y * 2.0, 0.0, 1.0);',
    '  } else { ca = uViewProj * vec4(aA, 1.0); cb = uViewProj * vec4(aB, 1.0); }',
    '  vec2 sa = ca.xy / ca.w * 0.5 * uViewport; vec2 sb = cb.xy / cb.w * 0.5 * uViewport;',
    '  vec2 d = sb - sa; float len = length(d);',
    '  vec2 t = len > 1e-4 ? d / len : vec2(1.0, 0.0); vec2 nrm = vec2(-t.y, t.x);',
    '  float hw = aSty.z * 0.5 * uDpr;',
    '  float ext = hw + 1.0;',
    '  vec2 p = mix(sa, sb, aC.x) + t * (aC.x * 2.0 - 1.0) * uScreen * min(hw, len * 0.5) + nrm * aC.y * ext;',
    '  float z = mix(ca.z / ca.w, cb.z / cb.w, aC.x);',
    '  gl_Position = vec4(p / (0.5 * uViewport), z, 1.0);',
    '  float ri = floor(aSty.w / 8.0); float rj = aSty.w - ri * 8.0;',
    '  float tt = mix(aC.z, aC.w, aC.x);',
    '  vec3 col = mix(rc(ri), rc(rj), clamp(tt, 0.0, 1.0));',
    '  float act = max(ra(ri), ra(rj));',
    '  vec3 P = mix(aA, aB, aC.x);',
    '  float vis = 1.0;',
    '  if (uScreen < 0.5 && dot(aN, aN) > 0.01) { vis = smoothstep(-0.05, 0.3, dot(normalize(aN), normalize(uEye - P))); }',
    '  float dim = mix(1.0, 0.55 + 0.45 * act, uFocus);',
    '  vCol = vec4(col, uAlpha * vis * dim);',
    '  vL = vec4(aC.y * ext, hw, tt, act);',
    '}'
  ].join('\n');

  var LINE_FS = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'uniform float uTime; uniform float uDark; uniform vec4 uLineFx;',
    'varying vec4 vCol; varying vec4 vL;',
    'void main() {',
    '  float hw = max(vL.y, 0.5);',
    '  float a = clamp(hw + 0.5 - abs(vL.x), 0.0, 1.0) * min(vL.y * 2.0, 1.0);',
    '  float kind = uLineFx.x;',
    '  float t = vL.z;',
    '  float boost = 0.0;',
    // Kind 1: dashes (conceptual links). Kind 2: pulses running along the line.
    '  if (kind > 0.5 && kind < 1.5) { a *= step(0.42, fract(t * uLineFx.y - uTime * uLineFx.z)); }',
    '  if (kind > 1.5) {',
    '    float head = fract(uTime * uLineFx.z * (1.0 + vL.w) + uLineFx.w);',
    '    float dd = t - head; dd -= floor(dd + 0.5);',
    '    boost = exp(-dd * dd * uLineFx.y) * (0.6 + 0.8 * vL.w);',
    '  }',
    '  float base = 0.55 + 0.45 * vL.w;',
    '  float alpha = vCol.a * a * clamp(base + boost, 0.0, 1.4);',
    '  vec3 c = vCol.rgb;',
    '  if (uDark > 0.5) c = mix(c, vec3(1.0), clamp(boost * 0.6, 0.0, 0.8)); else c = mix(c, c * 0.8, clamp(boost * 0.5, 0.0, 0.6));',
    '  alpha = clamp(alpha, 0.0, 1.0);',
    '  if (alpha < 0.003) discard;',
    '  gl_FragColor = vec4(c * alpha, alpha);',
    '}'
  ].join('\n');

  // ---------------------------------------------------------------- GL helpers
  function compile(gl, type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error('shader: ' + gl.getShaderInfoLog(s));
    }
    return s;
  }
  function makeProgram(gl, vs, fs) {
    var p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    gl.getAttachedShaders(p).forEach(function (s) { gl.deleteShader(s); });
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('link: ' + gl.getProgramInfoLog(p));
    var prog = { p: p, a: {}, u: {} };
    var na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
    for (var i = 0; i < na; i++) { var ai = gl.getActiveAttrib(p, i); prog.a[ai.name] = gl.getAttribLocation(p, ai.name); }
    var nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (i = 0; i < nu; i++) {
      var ui = gl.getActiveUniform(p, i), name = ui.name.replace(/\[0\]$/, '');
      prog.u[name] = { loc: gl.getUniformLocation(p, ui.name), type: ui.type, size: ui.size };
    }
    return prog;
  }
  function setU(gl, prog, name, v) {
    var u = prog.u[name];
    if (!u) return;
    switch (u.type) {
      case gl.FLOAT: if (u.size > 1) gl.uniform1fv(u.loc, v); else gl.uniform1f(u.loc, v); break;
      case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
      case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
      case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, v); break;
      case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, v); break;
    }
  }
  function buffer(gl, data, usage) {
    var b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW);
    return b;
  }

  // Line geometry: 6 vertices per segment, 17 floats per vertex:
  // A(3) B(3) N(3) C(4: along, side, tA, tB) STY(4: seed, kind, width, regions).
  var LSTRIDE = 17;
  function LineBuilder() { this.v = []; }
  LineBuilder.prototype.seg = function (a, b, n, tA, tB, width, regA, regB, seed) {
    var corners = [[0, -1], [1, -1], [1, 1], [0, -1], [1, 1], [0, 1]];
    var reg = regA * 8 + regB, nn = n || [0, 0, 0];
    for (var i = 0; i < 6; i++) {
      var c = corners[i];
      this.v.push(a[0], a[1], a[2], b[0], b[1], b[2], nn[0], nn[1], nn[2], c[0], c[1], tA, tB, seed || 0, 0, width, reg);
    }
  };
  LineBuilder.prototype.polyline = function (pts, normals, width, regA, regB, seed, tParam) {
    var L = 0, cum = [0];
    for (var i = 1; i < pts.length; i++) { L += len(sub(pts[i], pts[i - 1])); cum.push(L); }
    for (i = 1; i < pts.length; i++) {
      var tA = tParam === 'length' ? cum[i - 1] : cum[i - 1] / (L || 1);
      var tB = tParam === 'length' ? cum[i] : cum[i] / (L || 1);
      this.seg(pts[i - 1], pts[i], normals ? normals[i] : null, tA, tB, width, regA, regB, seed);
    }
  };
  LineBuilder.prototype.array = function () { return new Float32Array(this.v); };

  // ---------------------------------------------------------------- palettes
  // ink0/ink1 run from the back of the brain to the front, ink2 tints the
  // right hemisphere; each area has its own color (AREAS order). The areas
  // take the site's pastel palette (periwinkle #a3c4f3, peach #fde4cf, pink
  // #ffcfd2, lavender #cfbaf0, aqua #8eecf5): at night a touch more saturated,
  // so the five stay apart; by day in deeper shades of the same hues, which
  // the white glass lightens back toward the pastels. Dots inside an area take
  // mostly its color (tint), since a warm pastel mixed half and half with the
  // lavender base turns muddy, and day shading stays gentle, since darkened
  // peach reads as brown.
  var THEMES = {
    light: {
      dark: 0, ink0: '#988fe2', ink1: '#5fc2e4', ink2: '#c19be2', lineInk: '#a09cde', shade: [0.8, 0.2],
      regions: ['#74a4ea', '#f39f76', '#ef86a0', '#a785ec', '#3cc3cf'],
      // Frosted glass, nearly white and tinted by each area, so the aura glows
      // around the brain.
      glass: { glass: [0.88, 0.22], tint: 0.85 },
      edge: { edge: 0.27, alpha: 0.5 },
      dots: { size: 0.0205, alpha: 1, tint: 0.85, shade: [0.9, 0.1], rim: 0.3 },
      dayFx: [0.12, 0.02, 1, 0.3]
    },
    dark: {
      dark: 1, ink0: '#b8b4f2', ink1: '#90dbf4', ink2: '#e2bdee', lineInk: '#8f8ad8', shade: [0.6, 0.4],
      regions: ['#98bbf6', '#ffcfa6', '#ffb8c6', '#c3a6f3', '#7ee2f0'],
      // Smoked glass, with a contour that glows.
      glass: { flat: [0.11, 0.115, 0.19, 0.25] },
      edge: { edge: 0.3, alpha: 0.26, additive: true },
      dots: { size: 0.0155, alpha: 0.64, tint: 0.5, shade: [0.35, 0.65] },
      dayFx: [0, 0, 1, 0]
    }
  };

  // ---------------------------------------------------------------- the brain
  function Brain(opts) {
    this.o = opts;
    this.canvas = opts.canvas;
    this.regions = opts.regions;
    this.labels = opts.labels;
    this.chip = opts.chip;
    this.theme = opts.theme;
    this.act = [0, 0, 0, 0, 0];
    this.clocks = [0, 0, 0, 0, 0];
    this.calm = 0;
    this.time = 0;
    this.focus = 0;
    this.activeKey = null;
    this.hoverKey = null;
    this.waves = [[0, 0, 0, -1], [0, 0, 0, -1], [0, 0, 0, -1]];
    this.waveNext = 1.2;
    // How far the reader has turned the brain: roll about its front-back axis,
    // pitch about its left-right axis, with the flick's speed for each.
    this.turn = { roll: 0, pitch: 0, vr: 0, vp: 0, on: false, release: -10, home: false };
    this.float = 0;
    this.visible = false;
    this.paused = false;
    this.quality = 1;
    this.frameTimes = [];
    this.view = new Float32Array(16); this.proj = new Float32Array(16); this.vp = new Float32Array(16);
    this.viewSteady = new Float32Array(16); this.vpSteady = new Float32Array(16);
    this.eye = [0, 0, 0];
    this.screenHubs = [];
    this.layout = { phone: false, anchors: {} };
    this.ready = false;
    this._raf = 0;
    this._loop = this._loop.bind(this);
  }

  Brain.prototype.init = function () {
    var gl = this.canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'default' });
    if (!gl) return false;
    this.gl = gl;
    this.maxPoint = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] || 64;
    this.pointProg = makeProgram(gl, POINT_VS, POINT_FS);
    this.lineProg = makeProgram(gl, LINE_VS, LINE_FS);
    var d = this.data = this.o.points;
    var inter = new Float32Array(d.n * 10);
    for (var i = 0; i < d.n; i++) {
      inter.set([d.pos[3 * i], d.pos[3 * i + 1], d.pos[3 * i + 2], d.nor[3 * i], d.nor[3 * i + 1], d.nor[3 * i + 2],
        d.meta[4 * i], d.meta[4 * i + 1], d.meta[4 * i + 2], d.meta[4 * i + 3]], i * 10);
    }
    this.baseBuf = buffer(gl, inter);
    this.layers = [];
    this._regionsCPU();
    buildSilicon(this);
    this._lineDyn = gl.createBuffer();
    this.ready = true;
    this.applyTheme(this.theme);
    return true;
  };

  // Each point's area, for picking (the shader's rule without its jitter).
  Brain.prototype._regionsCPU = function () {
    var d = this.data, R = this.regions, n = d.n;
    this.ptRegion = new Int8Array(n);
    for (var i = 0; i < n; i++) {
      var best = -1, bw = 0.35;
      for (var r = 0; r < R.length; r++) {
        var h = R[r].hub, dx = d.pos[3 * i] - h[0], dy = d.pos[3 * i + 1] - h[1], dz = d.pos[3 * i + 2] - h[2];
        var dist = Math.sqrt(dx * dx + dy * dy + dz * dz) + (d.sulc[i] - 0.4) * 0.07;
        var w = 1 - smoothstep(R[r].radius * 0.32, R[r].radius, dist);
        if (w > bw) { bw = w; best = r; }
      }
      this.ptRegion[i] = best;
    }
  };

  // A point layer: either the shared surface points (stride 10: pos3 nor3
  // meta4) or its own records (stride 14: plus extra4). Properties may be
  // functions of the brain, and `themed` names properties that come from the
  // palette (THEMES[...][themed]).
  Brain.prototype.addPoints = function (spec) {
    var gl = this.gl;
    if (spec.data) { spec.buffer = buffer(gl, spec.data); spec.stride = 14; spec.count = spec.data.length / 14; }
    else { spec.buffer = this.baseBuf; spec.stride = 10; }
    spec.type = 'points';
    this.layers.push(spec);
    return spec;
  };
  Brain.prototype.addLines = function (spec) {
    var arr = spec.builder.array();
    spec.buffer = buffer(this.gl, arr);
    spec.count = arr.length / LSTRIDE;
    spec.type = 'lines';
    this.layers.push(spec);
    return spec;
  };

  Brain.prototype.applyTheme = function (name) {
    this.theme = name;
    var t = THEMES[name] || THEMES.light;
    this.T = {
      dark: t.dark, ink0: hexRGB(t.ink0), ink1: hexRGB(t.ink1), ink2: hexRGB(t.ink2), lineInk: hexRGB(t.lineInk),
      shade: t.shade, glass: t.glass, edge: t.edge, dots: t.dots, dayFx: t.dayFx, reg: []
    };
    for (var i = 0; i < t.regions.length; i++) this.T.reg.push.apply(this.T.reg, hexRGB(t.regions[i]));
    this._kick();
  };

  Brain.prototype.setActive = function (key) {
    if (key === this.activeKey) return;
    this._touched = performance.now();
    this.activeKey = key;
    var i = AREAS.indexOf(key);
    if (i >= 0 && this.ready && !this.paused) this._wave(this.regions[i].hub);
    this._kick();
  };

  Brain.prototype._wave = function (c) {
    var slot = 0, best = -1;
    for (var i = 0; i < 3; i++) { if (this.waves[i][3] < 0) { slot = i; break; } if (this.waves[i][3] > best) { best = this.waves[i][3]; slot = i; } }
    this.waves[slot] = [c[0], c[1], c[2], 0.0];
  };

  // Canvas size and the label anchors, in CSS pixels; called on resize.
  Brain.prototype.measure = function () {
    var c = this.canvas, rect = c.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (this.layout.phone && rect.width >= PHONE) this.unpin();
    var dpr = Math.min(window.devicePixelRatio || 1, 2) * this.quality;
    var w = Math.max(1, Math.round(rect.width * dpr)), h = Math.max(1, Math.round(rect.height * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    this.dpr = dpr; this.cssW = rect.width; this.cssH = rect.height;
    this.layout.phone = rect.width < PHONE;
    var anchors = {}, labels = this.labels;
    AREAS.forEach(function (k) {
      var el = labels[k];
      if (this.layout.phone) el._w = 0;
      var dot = el.querySelector('.research-map__node-dot') || el;
      var r = dot.getBoundingClientRect();
      anchors[k] = [r.left + r.width / 2 - rect.left, r.top + r.height / 2 - rect.top];
      anchors[k].align = el.getAttribute('data-align') || 'center';
    }, this);
    this.layout.anchors = anchors;
    this._kick();
  };

  // Turning. A drag sets roll and pitch directly; after a flick the brain
  // keeps turning for a moment, and shortly after it is let go a critically
  // damped spring brings it back overhead (quickly for the reset button).
  Brain.prototype._turn = function (dt) {
    var tn = this.turn;
    if (tn.on || dt <= 0) return;
    var steps = Math.ceil(dt / 0.016), h = dt / steps;
    for (var i = 0; i < steps; i++) {
      if (tn.home || this.time - tn.release > TURN.rest) {
        var w = tn.home ? 7 : TURN.spring;
        tn.vr += (-w * w * tn.roll - 2 * w * tn.vr) * h;
        tn.vp += (-w * w * tn.pitch - 2 * w * tn.vp) * h;
      } else {
        var damp = Math.exp(-h * 3.2);
        tn.vr *= damp;
        tn.vp *= damp;
      }
      tn.roll += tn.vr * h;
      tn.pitch += tn.vp * h;
      if (Math.abs(tn.roll) > TURN.roll) { tn.roll = clamp(tn.roll, -TURN.roll, TURN.roll); tn.vr = 0; }
      if (Math.abs(tn.pitch) > TURN.pitch) { tn.pitch = clamp(tn.pitch, -TURN.pitch, TURN.pitch); tn.vp = 0; }
    }
    if (Math.abs(tn.roll) + Math.abs(tn.pitch) + Math.abs(tn.vr) + Math.abs(tn.vp) < 2e-4) {
      tn.roll = tn.pitch = tn.vr = tn.vp = 0;
      tn.home = false;
    }
  };

  // The view: from straight above, with the front of the brain at the top.
  // While nobody holds it, the brain floats: it rocks a few degrees about
  // both axes and rises and falls a couple of pixels, slowly enough to read
  // as depth rather than motion.
  Brain.prototype._camera = function (dt) {
    var V = CAMERA, tn = this.turn, t = this.time, TAU = 2 * Math.PI;
    this._turn(dt);
    this.float += ((tn.on ? 0 : 1) - this.float) * (1 - Math.exp(-dt * 0.9));
    var f = this.float;
    var roll = tn.roll + f * FLOAT.roll * (0.8 * Math.sin(TAU * t / 12.5) + 0.2 * Math.sin(TAU * t / 5.3 + 1.3));
    var pitch = tn.pitch + f * FLOAT.pitch * (0.8 * Math.sin(TAU * t / 9.4 + 0.8) + 0.2 * Math.sin(TAU * t / 4.1 + 2.1));
    var bob = f * FLOAT.bob * Math.sin(TAU * t / 6.6 + 0.4);
    var aspect = this.cssW / this.cssH;
    var fov = V.fov * Math.PI / 180;
    var fit = this.layout.phone ? V.fitPhone : V.fit;
    var dist = V.radius / Math.sin(fov / 2) / fit;
    if (aspect < 1) dist /= aspect;
    perspective(this.proj, fov, aspect, Math.max(0.1, dist - 3), dist + 3);
    var rot = orbit(roll, pitch, dist, this.view);
    this.eye = rot.eye;
    mul(this.vp, this.proj, this.view);
    // The rise and fall: everything shifts up or down in clip space.
    var ny = bob * 2 / this.cssH;
    for (var c = 0; c < 4; c++) this.vp[c * 4 + 1] += ny * this.vp[c * 4 + 3];
    // The chip turns with the brain but holds still while it floats, so its
    // type stays sharp and the brain drifts beneath it.
    orbit(tn.roll, tn.pitch, dist, this.viewSteady);
    mul(this.vpSteady, this.proj, this.viewSteady);
    this.dist = dist;
    // The light keeps its place relative to the reader, so the folds catch
    // it differently as the brain turns.
    this.light = rot(LIGHT);
    this.pxScale = 0.5 * this.canvas.height / Math.tan(fov / 2);
    this.unit = 0.5 * this.cssH / Math.tan(fov / 2) / dist;
  };

  // The eye turned about the front-back axis (roll), then about the
  // left-right axis (pitch): R = Rz(roll) Rx(pitch). Fills a view matrix and
  // returns R, with the eye as R.eye.
  function orbit(roll, pitch, dist, out) {
    var tgt = CAMERA.target, cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch);
    function rot(v) {
      var y = v[1] * cp - v[2] * sp, z = v[1] * sp + v[2] * cp;
      return [v[0] * cr - y * sr, v[0] * sr + y * cr, z];
    }
    var off = rot([0, dist, 0]);
    rot.eye = [tgt[0] + off[0], tgt[1] + off[1], tgt[2] + off[2]];
    lookAt(out, rot.eye, tgt, rot([0, 0, 1]));
    return rot;
  }

  Brain.prototype.project = function (p, steady) {
    var m = steady ? this.vpSteady : this.vp;
    var x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
    var y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
    var w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    return [(x / w * 0.5 + 0.5) * this.cssW, (0.5 - y / w * 0.5) * this.cssH, w];
  };

  Brain.prototype._update = function (dt) {
    var still = this.paused;
    if (!still) this.time += dt;
    var ai = AREAS.indexOf(this.activeKey), hi = AREAS.indexOf(this.hoverKey);
    var k = 1 - Math.exp(-dt * 5);
    for (var i = 0; i < 5; i++) {
      var target = i === ai ? 1 : (i === hi ? 0.55 : 0);
      this.act[i] = still ? target : this.act[i] + (target - this.act[i]) * k;
      this.clocks[i] += dt * (0.55 + 3.0 * this.act[i]);
    }
    this.calm += dt * 0.55;
    this.focus = still ? (ai >= 0 ? 1 : 0) : this.focus + ((ai >= 0 ? 1 : 0) - this.focus) * k;
    // Impulses: now and then a wave spreads from a hub, more often the active one.
    if (!still) {
      for (i = 0; i < 3; i++) if (this.waves[i][3] >= 0) { this.waves[i][3] += dt * 0.6; if (this.waves[i][3] > 1.4) this.waves[i][3] = -1; }
      this.waveNext -= dt;
      if (this.waveNext <= 0) {
        var pick = (ai >= 0 && Math.random() < 0.5) ? ai : Math.floor(Math.random() * 5);
        this._wave(this.regions[pick].hub);
        this.waveNext = 2.4 + Math.random() * 2.6;
      }
    }
    for (i = 0; i < this.layers.length; i++) if (this.layers[i].update) this.layers[i].update(this);
  };

  Brain.prototype._bindPoints = function (L) {
    var gl = this.gl, P = this.pointProg, s = L.stride * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, L.buffer);
    gl.enableVertexAttribArray(P.a.aPos); gl.vertexAttribPointer(P.a.aPos, 3, gl.FLOAT, false, s, 0);
    gl.enableVertexAttribArray(P.a.aNor); gl.vertexAttribPointer(P.a.aNor, 3, gl.FLOAT, false, s, 12);
    gl.enableVertexAttribArray(P.a.aMeta); gl.vertexAttribPointer(P.a.aMeta, 4, gl.FLOAT, false, s, 24);
    if (P.a.aExtra != null) {
      if (L.stride === 14) { gl.enableVertexAttribArray(P.a.aExtra); gl.vertexAttribPointer(P.a.aExtra, 4, gl.FLOAT, false, s, 40); }
      else { gl.disableVertexAttribArray(P.a.aExtra); gl.vertexAttrib4f(P.a.aExtra, 0, 0, 0, 1); }
    }
  };

  Brain.prototype._bindLines = function (buf) {
    var gl = this.gl, P = this.lineProg, s = LSTRIDE * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(P.a.aA); gl.vertexAttribPointer(P.a.aA, 3, gl.FLOAT, false, s, 0);
    gl.enableVertexAttribArray(P.a.aB); gl.vertexAttribPointer(P.a.aB, 3, gl.FLOAT, false, s, 12);
    if (P.a.aN != null) { gl.enableVertexAttribArray(P.a.aN); gl.vertexAttribPointer(P.a.aN, 3, gl.FLOAT, false, s, 24); }
    gl.enableVertexAttribArray(P.a.aC); gl.vertexAttribPointer(P.a.aC, 4, gl.FLOAT, false, s, 36);
    gl.enableVertexAttribArray(P.a.aSty); gl.vertexAttribPointer(P.a.aSty, 4, gl.FLOAT, false, s, 52);
  };

  Brain.prototype._commonPoint = function () {
    var gl = this.gl, P = this.pointProg, T = this.T;
    gl.useProgram(P.p);
    setU(gl, P, 'uViewProj', this.vp); setU(gl, P, 'uView', this.view); setU(gl, P, 'uEye', this.eye);
    setU(gl, P, 'uLight', this.light); setU(gl, P, 'uViewport', [this.canvas.width, this.canvas.height]);
    setU(gl, P, 'uPx', this.pxScale); setU(gl, P, 'uTime', this.time);
    var hubs = [], rad = [];
    this.regions.forEach(function (r) { hubs.push(r.hub[0], r.hub[1], r.hub[2]); rad.push(r.radius); });
    setU(gl, P, 'uHub', hubs); setU(gl, P, 'uHubR', rad); setU(gl, P, 'uRegCol', T.reg);
    setU(gl, P, 'uRegAct', this.act); setU(gl, P, 'uRegClock', this.clocks); setU(gl, P, 'uCalmClock', this.calm);
    setU(gl, P, 'uInk0', T.ink0); setU(gl, P, 'uInk1', T.ink1); setU(gl, P, 'uInk2', T.ink2); setU(gl, P, 'uDark', T.dark);
    setU(gl, P, 'uDayFx', T.dayFx);
    setU(gl, P, 'uFocus', this.focus);
    setU(gl, P, 'uFog', [this.dist - 0.6, this.dist + 1.1]);
    var w = []; this.waves.forEach(function (x) { w.push(x[0], x[1], x[2], x[3]); });
    setU(gl, P, 'uWave', w);
  };

  function value(v, b, fallback) { return typeof v === 'function' ? v(b) : (v == null ? fallback : v); }

  Brain.prototype._drawPoints = function (L) {
    var gl = this.gl, P = this.pointProg, dpr = this.dpr;
    if (L.themed) L = Object.assign({}, L, this.T[L.themed]);
    this._bindPoints(L);
    setU(gl, P, 'uMode', L.mode); setU(gl, P, 'uKind', L.kind || 0);
    setU(gl, P, 'uSize', L.size); setU(gl, P, 'uClampPx', [(L.minPx || 1.2) * dpr, Math.min(this.maxPoint, (L.maxPx || 40) * dpr)]);
    setU(gl, P, 'uAlpha', value(L.alpha, this, 1));
    setU(gl, P, 'uBack', L.back || 0); setU(gl, P, 'uTint', L.tint == null ? 0.45 : L.tint);
    setU(gl, P, 'uSulcDim', L.sulcDim == null ? 0.5 : L.sulcDim); setU(gl, P, 'uRim', L.rim || 0);
    setU(gl, P, 'uShade', L.shade || this.T.shade);
    setU(gl, P, 'uFlat', L.flat || [0, 0, 0, 0]);
    setU(gl, P, 'uGlass', L.glass || [0, 0]);
    setU(gl, P, 'uEdge', L.edge || 0);
    setU(gl, P, 'uParam', L.param || [0, 1, 0, 0]);
    setU(gl, P, 'uMidline', L.midline || 0);
    if (L.additive) gl.blendFunc(gl.ONE, gl.ONE); else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.POINTS, 0, Math.min(L.count, L.stride === 10 ? this.data.n : L.count));
  };

  Brain.prototype._drawLines = function (L, buf, count, screen) {
    var gl = this.gl, P = this.lineProg, T = this.T;
    gl.useProgram(P.p);
    setU(gl, P, 'uViewProj', this.vp); setU(gl, P, 'uViewport', [this.canvas.width, this.canvas.height]);
    setU(gl, P, 'uScreen', screen ? 1 : 0); setU(gl, P, 'uEye', this.eye); setU(gl, P, 'uDpr', this.dpr);
    setU(gl, P, 'uRegCol', T.reg); setU(gl, P, 'uRegAct', this.act); setU(gl, P, 'uLineInk', T.lineInk);
    setU(gl, P, 'uDark', T.dark); setU(gl, P, 'uTime', this.time); setU(gl, P, 'uFocus', L.focus == null ? this.focus : L.focus);
    setU(gl, P, 'uAlpha', value(L.alpha, this, 1));
    setU(gl, P, 'uLineFx', L.fx || [0, 1, 0, 0]);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this._bindLines(buf);
    gl.drawArrays(gl.TRIANGLES, 0, count);
  };

  // Callouts from each label's dot, past a short shoulder, to its hub.
  Brain.prototype._leaders = function () {
    var lb = new LineBuilder(), dpr = this.dpr, self = this;
    this.screenHubs = this.regions.map(function (r) { return self.project(r.hub); });
    if (this.layout.phone) return null;
    this.regions.forEach(function (r, i) {
      var a = self.layout.anchors[r.key];
      if (!a) return;
      var h = self.screenHubs[i];
      var sx = a[0], sy = a[1];
      var dir = a.align === 'end' ? 1 : (a.align === 'start' ? -1 : 0);
      var pts;
      if (dir !== 0) {
        pts = [[sx + dir * 5, sy], [sx + dir * 14, sy], [h[0], h[1]]];
      } else {
        var up = h[1] < sy ? -1 : 1;
        pts = [[sx, sy + up * 6], [sx, sy + up * 12], [h[0], h[1]]];
      }
      for (var k = 1; k < pts.length; k++) {
        lb.seg([pts[k - 1][0] * dpr, pts[k - 1][1] * dpr, 0], [pts[k][0] * dpr, pts[k][1] * dpr, 0], null, 0, 1, 0.9, i, i, 0);
      }
    });
    return lb.array();
  };

  // The chip over the fissure and, on phones, the labels on their hubs.
  Brain.prototype._placeOverlays = function () {
    var self = this;
    if (this.chip) {
      // The chip lies on the brain: map its box through the projection of a
      // small patch of the plane it rests on (screen right is -x, up is +z).
      var k = 0.05, c = this.project(CHIP, true);
      var px = this.project([CHIP[0] - k, CHIP[1], CHIP[2]], true), pz = this.project([CHIP[0], CHIP[1], CHIP[2] + k], true);
      var u = k * this.unit, m = [(px[0] - c[0]) / u, (px[1] - c[1]) / u, (c[0] - pz[0]) / u, (c[1] - pz[1]) / u];
      var place = 'translate(' + c[0].toFixed(2) + 'px,' + c[1].toFixed(2) + 'px) translate(-50%,-50%) matrix(' +
        m.map(function (v) { return v.toFixed(4); }).join(',') + ',0,0)';
      if (place !== this.chipPlace) this.chip.style.transform = this.chipPlace = place;
    }
    var phone = this.layout.phone;
    this.regions.forEach(function (r, i) {
      var el = self.labels[r.key];
      if (phone) {
        var h = self.screenHubs[i] || self.project(r.hub);
        if (!el.classList.contains('is-pinned')) { el.classList.add('is-pinned'); el._w = 0; }
        if (!el._w) { el._w = el.offsetWidth || 90; el._h = el.offsetHeight || 32; }
        // Keep each pinned label inside the drawing.
        var hx = clamp(h[0], el._w / 2 + 2, self.cssW - el._w / 2 - 2);
        var hy = clamp(h[1], el._h / 2, self.cssH - el._h / 2);
        el.style.transform = 'translate(' + hx.toFixed(1) + 'px,' + hy.toFixed(1) + 'px) translate(-50%,-50%)';
      } else if (el.classList.contains('is-pinned')) {
        el.style.transform = ''; el.classList.remove('is-pinned'); el._w = 0;
      }
    });
  };

  Brain.prototype.render = function () {
    if (!this.ready) return;
    var gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    var pointsReady = false;
    for (var i = 0; i < this.layers.length; i++) {
      var L = this.layers[i];
      if (L.type === 'points') {
        if (!pointsReady) { this._commonPoint(); pointsReady = true; } else gl.useProgram(this.pointProg.p);
        this._drawPoints(L);
      } else if (L.type === 'lines') {
        this._drawLines(L, L.buffer, L.count, false);
        pointsReady = false;
      } else if (L.type === 'leaders') {
        var arr = this._leaders();
        if (arr && arr.length) {
          gl.bindBuffer(gl.ARRAY_BUFFER, this._lineDyn);
          gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
          this._drawLines(L, this._lineDyn, arr.length / LSTRIDE, true);
        }
        pointsReady = false;
      }
    }
    this._placeOverlays();
    if (!this.drawn) {
      this.drawn = true;
      if (this.o.drawn) this.o.drawn();
    }
  };

  // A single pending frame serves animation and one-off updates alike. A
  // paused view can still be turned, resized, themed or focused.
  Brain.prototype._loop = function (now) {
    this._raf = 0;
    if (!this.ready || !this.visible || document.hidden || !this.cssW) return;
    var idle = now - (this._touched || 0) > 2500 && !this.turn.on;
    if (!this.paused && idle && this._last && now - this._last < 1000 / 30 - 3) {
      this._kick();
      return;
    }
    var dt = this.paused ? 0 : this._last ? Math.min(0.1, (now - this._last) / 1000) : 0.016;
    this._last = this.paused ? 0 : now;
    this._camera(dt);
    this._update(dt);
    this.render();
    if (!this.paused) {
      this._adapt(dt);
      this._kick();
    }
  };
  Brain.prototype._kick = function () {
    if (this.ready && this.visible && !document.hidden && !this._raf) {
      this._raf = requestAnimationFrame(this._loop);
    }
  };
  Brain.prototype.stop = function () {
    cancelAnimationFrame(this._raf);
    this._raf = this._last = 0;
  };
  Brain.prototype.unpin = function () {
    AREAS.forEach(function (key) {
      var el = this.labels[key];
      if (el.classList.contains('is-pinned')) {
        el.classList.remove('is-pinned');
        el.style.transform = '';
        el._w = 0;
      }
    }, this);
  };

  // Lower the resolution if frames come late for a while; never above DPR 2.
  Brain.prototype._adapt = function (dt) {
    var f = this.frameTimes, idle = performance.now() - (this._touched || 0) > 2500;
    var target = idle ? 1 / 30 : 1 / 60;
    f.push(dt / target);
    if (f.length < 90) return;
    var avg = f.reduce(function (a, b) { return a + b; }, 0) / f.length;
    f.length = 0;
    if (avg > 1.7 && this.quality > 0.55) { this.quality = Math.max(0.55, this.quality * 0.8); this.measure(); }
  };

  // The area under a point on the canvas: the nearest visible surface point
  // within a small radius, or null.
  Brain.prototype.pick = function (x, y) {
    var d = this.data, m = this.vp, best = -1, bd = 1e9, W = this.cssW, H = this.cssH, e = this.eye;
    var lim = Math.pow(Math.max(10, W / 40), 2);
    var n = Math.min(d.n, 9322);
    for (var i = 0; i < n; i++) {
      var px = d.pos[3 * i], py = d.pos[3 * i + 1], pz = d.pos[3 * i + 2];
      var fx = (e[0] - px) * d.nor[3 * i] + (e[1] - py) * d.nor[3 * i + 1] + (e[2] - pz) * d.nor[3 * i + 2];
      if (fx < 0) continue;
      var cw = m[3] * px + m[7] * py + m[11] * pz + m[15];
      var sx = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / cw * 0.5 + 0.5) * W;
      var sy = (0.5 - (m[1] * px + m[5] * py + m[9] * pz + m[13]) / cw * 0.5) * H;
      var dd = (sx - x) * (sx - x) + (sy - y) * (sy - y);
      if (dd < bd && this.ptRegion[i] >= 0) { bd = dd; best = i; }
    }
    if (best < 0 || bd > lim) return null;
    return AREAS[this.ptRegion[best]];
  };

  // ---------------------------------------------------------------- Silicon Gyri
  // 14-float point record: pos3 nor3 meta4 extra4.
  function rec(arr, p, n, seed, extra) {
    arr.push(p[0], p[1], p[2], n[0], n[1], n[2], 0, 0, seed, 0, extra[0], extra[1], extra[2], extra[3]);
  }

  // Resample a polyline every `step`; returns [{p, n, s}], s the arc length.
  function resample(pts, nrm, step) {
    var out = [], acc = 0, next = step * 0.5;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], l = len(sub(b, a));
      while (next <= acc + l) {
        var t = (next - acc) / (l || 1);
        out.push({ p: lerp(a, b, t), n: norm(lerp(nrm[i - 1], nrm[i], t)), s: next });
        next += step;
      }
      acc += l;
    }
    return out;
  }

  // The paper links: each arc bows up and toward the chip, as in the 2D map.
  function edgeArcs(b, lift) {
    var shared = new LineBuilder(), conceptual = new LineBuilder(), any = [0, 0];
    b.o.edges.forEach(function (e, k) {
      var i = AREAS.indexOf(e.from), j = AREAS.indexOf(e.to);
      if (i < 0 || j < 0) return;
      var A = b.regions[i], B = b.regions[j], pull = 0.34;
      var p1 = add(add(A.hub, scale(A.normal, lift)), scale(sub(CHIP, A.hub), pull));
      var p2 = add(add(B.hub, scale(B.normal, lift)), scale(sub(CHIP, B.hub), pull));
      var pts = bezier(A.hub, p1, p2, B.hub, 56);
      var isShared = e.kind === 'shared';
      (isShared ? shared : conceptual).polyline(pts, null, isShared ? 1.5 : 1.2, i, j, k * 0.37, isShared ? 'unit' : 'length');
      any[isShared ? 0 : 1]++;
    });
    if (any[0]) b.addLines({ builder: shared, fx: [2, 90, 0.16, 0.1], alpha: 0.85, focus: 0 });
    if (any[1]) b.addLines({ builder: conceptual, fx: [1, 26, 0.12, 0], alpha: 0.8, focus: 0 });
  }

  // Hubs: a ring with a core, like the hubs of the 2D board, that brighten
  // with their area.
  function hubPads(b) {
    var arr = [];
    b.regions.forEach(function (r, i) { rec(arr, add(r.hub, scale(r.normal, 0.02)), [0, 0, 0], 0.3 + i * 0.1, [0.6, 0, 1, 0]); });
    var data = new Float32Array(arr);
    var L = b.addPoints({ data: data, mode: 4, kind: 3, size: 0.08, minPx: 6, maxPx: 26, alpha: 1, tint: 1, sulcDim: 0 });
    L.update = function (br) {
      for (var i = 0; i < br.regions.length; i++) data[i * 14 + 11] = br.act[i];
      br.gl.bindBuffer(br.gl.ARRAY_BUFFER, L.buffer);
      br.gl.bufferSubData(br.gl.ARRAY_BUFFER, 0, data);
    };
  }

  function buildSilicon(b) {
    // A glass body under everything, like the 2D map's translucent silhouette.
    b.addPoints({ count: 2488, mode: 2, size: 0.2, alpha: 1, back: 1, sulcDim: 0, minPx: 4, maxPx: 120, themed: 'glass' });
    // Its contour, like the 2D map's iridescent rim.
    b.addPoints({ count: 7381, mode: 2, size: 0.036, back: 1, sulcDim: 0, minPx: 2, maxPx: 60, tint: 0.25, themed: 'edge' });
    // The cortex: one dot per surface point, fainter in the folds.
    b.addPoints({ count: 12147, mode: 0, back: 0, sulcDim: 0.8, minPx: 1.2, maxPx: 5, midline: 0.9, themed: 'dots' });
    // The board: area traces, a fainter neutral board, and the buses to the chip.
    var traces = decodeTraces(BRAIN_TRACES);
    var lines = new LineBuilder(), neutral = new LineBuilder(), buses = new LineBuilder(), pads = [], packets = [];
    traces.forEach(function (t, ti) {
      var bg = t.r > 4;
      var lb = t.kind ? buses : (bg ? neutral : lines);
      lb.polyline(t.pts, t.nrm, t.kind ? 1.6 : (bg ? 1.0 : 1.25), t.r, t.r, ti * 0.13, 'length');
      var seed = hash1(ti * 3.1);
      // Bits stream along every area trace and about a third of the others.
      if (!bg || hash1(ti * 1.9) < 0.35) {
        resample(t.pts, t.nrm, 0.031).forEach(function (q) {
          rec(packets, add(q.p, scale(q.n, 0.006)), q.n, hash1(ti * 7.7 + q.s * 31), [q.s, 0, seed, (bg ? 0.55 : 0.75) + 0.5 * hash1(ti)]);
        });
      }
      if (!t.kind && t.pad) {
        var e = t.pts[t.pts.length - 1], en = t.nrm[t.nrm.length - 1];
        rec(pads, add(e, scale(en, 0.004)), en, 0.5, [0, 0, t.pad === 1 ? 0.5 : 0, 0]);
        if (t.pad === 3) rec(pads, add(t.pts[0], scale(t.nrm[0], 0.004)), t.nrm[0], 0.5, [0, 0, 0.5, 0]);
      }
    });
    b.addLines({ builder: neutral, fx: [0, 1, 0, 0], alpha: function (br) { return br.T.dark ? 0.5 : 0.55; } });
    b.addLines({ builder: lines, fx: [0, 1, 0, 0], alpha: function (br) { return br.T.dark ? 0.8 : 0.85; } });
    b.addLines({ builder: buses, fx: [2, 60, 0.22, 0.3], alpha: 0.85 });
    b.addPoints({ data: new Float32Array(pads), mode: 4, kind: 3, size: 0.02, minPx: 3, maxPx: 10, alpha: 1, back: 0, tint: 1, sulcDim: 0 });
    b.addPoints({ data: new Float32Array(packets), mode: 1, kind: 1, size: 0.034, minPx: 3, maxPx: 22, alpha: 1, back: 0, tint: 1, sulcDim: 0, param: [0.16, 0.42, 0.26, 0] });
    edgeArcs(b, 0.3);
    hubPads(b);
    b.layers.push({ type: 'leaders', alpha: 0.9, focus: 0 });
  }

  // ---------------------------------------------------------------- the page
  // Mounts the brain in a research map; returns {show(key)} for research-map.js,
  // or null (the 2D drawing then stays). select(key, pin) previews an area, or
  // selects it when pin is true.
  window.mountResearchCortex = function (root, select) {
    var stage = root.querySelector('.cortex-stage');
    var canvas = stage && stage.querySelector('.cortex-canvas');
    var tools = root.querySelector('.cortex-tools');
    var details = root.querySelector('.research-map__details');
    if (!canvas || !tools || !details || !window.WebGLRenderingContext) return null;
    var labels = {};
    Array.prototype.forEach.call(root.querySelectorAll('[data-map-control]'), function (el) {
      labels[el.getAttribute('data-map-control')] = el;
    });
    if (AREAS.some(function (key) { return !labels[key]; })) return null;
    var edges;
    try { edges = JSON.parse(stage.getAttribute('data-links')); } catch (error) { return null; }

    var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    var fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    var theme = function () { return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; };
    if (!points) points = decodePoints(BRAIN_POINTS);
    var brain = new Brain({
      canvas: canvas, chip: stage.querySelector('.cortex-chip'), labels: labels, edges: edges, points: points, theme: theme(),
      regions: AREAS.map(function (key, i) { return { key: key, hub: HUBS[key].p, normal: HUBS[key].n, radius: RADII[i] }; }),
      // The canvas fades in once it holds a picture (see research-map.js).
      drawn: function () { root.classList.remove('is-cortex-pending'); }
    });
    brain.paused = reduce.matches;
    try {
      if (!brain.init()) return null;
    } catch (error) {
      console.warn('The 3D research map could not start', error);
      return null;
    }

    var pause = tools.querySelector('[data-cortex-motion]');
    var down = null, pickFrame = 0;

    function live() {
      root.classList.toggle('is-cortex-live', brain.visible && !brain.paused && !document.hidden);
    }
    function setPaused(paused) {
      brain.paused = paused;
      brain._last = 0;
      var label = paused ? 'Play animation' : 'Pause animation';
      pause.title = label;
      pause.setAttribute('aria-label', label);
      pause.classList.toggle('is-paused', paused);
      live();
      brain._kick();
    }
    function show3d(on) {
      root.classList.toggle('is-3d', on);
      tools.hidden = !on;
      if (!on) {
        root.classList.remove('is-cortex-pending');
        brain.unpin();
      }
    }
    function refresh() {
      brain.stop();
      live();
      if (brain.ready && brain.visible && !document.hidden) brain.measure();
    }
    function endTurn(event) {
      if (!down) return;
      var tn = brain.turn, last = down.trail[down.trail.length - 1], first = down.trail[0];
      // A flick: the turn's speed over the last few moves, if still moving.
      if (down.moved && event && event.type === 'pointerup' && event.timeStamp - last[0] < 60 && last[0] - first[0] > 8) {
        var span = (last[0] - first[0]) / 1000;
        tn.vr = clamp((last[1] - first[1]) / span, -5, 5);
        tn.vp = clamp((last[2] - first[2]) / span, -5, 5);
      }
      if (canvas.hasPointerCapture && canvas.hasPointerCapture(down.id)) canvas.releasePointerCapture(down.id);
      down = null;
      tn.on = false;
      tn.release = brain.time;
      canvas.style.cursor = event && event.pointerType === 'mouse' ? 'grab' : '';
    }

    show3d(true);
    setPaused(brain.paused);
    pause.addEventListener('click', function () { setPaused(!brain.paused); });
    reduce.addEventListener('change', function () { setPaused(reduce.matches); });
    tools.querySelector('[data-cortex-home]').addEventListener('click', function () {
      var tn = brain.turn;
      if (brain.paused) tn.roll = tn.pitch = tn.vr = tn.vp = 0;
      else tn.home = true;
      brain._kick();
    });

    canvas.addEventListener('webglcontextlost', function (event) {
      event.preventDefault();
      brain.ready = false;
      brain.stop();
      endTurn();
      show3d(false);
    });
    canvas.addEventListener('webglcontextrestored', function () {
      try {
        if (brain.init()) { show3d(true); refresh(); }
      } catch (error) { console.warn(error); }
    });
    new ResizeObserver(function () { if (brain.ready && brain.visible && !document.hidden) brain.measure(); }).observe(canvas);
    document.fonts.ready.then(function () { if (brain.ready && brain.visible) brain.measure(); });
    new IntersectionObserver(function (entries) {
      brain.visible = entries[entries.length - 1].isIntersecting;
      refresh();
    }).observe(canvas);
    document.addEventListener('visibilitychange', refresh);
    new MutationObserver(function () {
      if (theme() !== brain.theme) brain.applyTheme(theme());
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    // Hover previews an area, a click selects it, and a drag turns the brain.
    canvas.addEventListener('pointermove', function (event) {
      if (!brain.ready || !brain.cssW || !event.isPrimary) return;
      brain._touched = performance.now();
      var rect = canvas.getBoundingClientRect(), x = event.clientX - rect.left, y = event.clientY - rect.top;
      if (down) {
        // Dragging turns the brain under the pointer, as if rolling a ball.
        var dx = event.clientX - down.x, dy = event.clientY - down.y;
        if (Math.abs(dx) + Math.abs(dy) > 6) down.moved = true;
        if (!down.moved) return;
        canvas.style.cursor = 'grabbing';
        brain.turn.roll = clamp(down.roll - dx * TURN.gain, -TURN.roll, TURN.roll);
        brain.turn.pitch = clamp(down.pitch + dy * TURN.gain, -TURN.pitch, TURN.pitch);
        down.trail.push([event.timeStamp, brain.turn.roll, brain.turn.pitch]);
        while (down.trail.length > 2 && event.timeStamp - down.trail[0][0] > 90) down.trail.shift();
        brain._kick();
        return;
      }
      if (event.pointerType === 'touch' || !fine.matches || pickFrame) return;
      pickFrame = requestAnimationFrame(function () {
        pickFrame = 0;
        if (!brain.ready || down || !brain.visible || document.hidden) return;
        var key = brain.pick(x, y);
        canvas.style.cursor = key ? 'pointer' : 'grab';
        if (key !== brain.hoverKey) {
          brain.hoverKey = key;
          if (key && !details.contains(document.activeElement)) select(key, false);
        }
      });
    });
    canvas.addEventListener('pointerleave', function () {
      cancelAnimationFrame(pickFrame);
      pickFrame = 0;
      brain.hoverKey = null;
      canvas.style.cursor = '';
    });
    canvas.addEventListener('pointerdown', function (event) {
      if (!brain.ready || !event.isPrimary || event.button !== 0) return;
      var tn = brain.turn;
      down = { id: event.pointerId, x: event.clientX, y: event.clientY, roll: tn.roll, pitch: tn.pitch, moved: false,
        trail: [[event.timeStamp, tn.roll, tn.pitch]] };
      tn.on = true;
      tn.home = false;
      tn.vr = tn.vp = 0;
      if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointerup', function (event) {
      if (!down || event.pointerId !== down.id) return;
      var moved = down.moved;
      endTurn(event);
      if (moved || !brain.ready) return;
      var rect = canvas.getBoundingClientRect();
      var key = brain.pick(event.clientX - rect.left, event.clientY - rect.top);
      if (key) select(key, true);
    });
    canvas.addEventListener('pointercancel', endTurn);
    canvas.addEventListener('lostpointercapture', function () { endTurn(); });

    brain.setActive(root.getAttribute('data-map-active') || AREAS[0]);
    // It first appears slightly turned and settles into the overhead view;
    // on narrow maps, where the labels already wait on the hubs, it starts
    // overhead.
    if (!brain.paused && canvas.clientWidth >= PHONE) { brain.turn.roll = 0.17; brain.turn.pitch = -0.11; }
    refresh();
    return { show: function (key) { if (AREAS.indexOf(key) >= 0) brain.setActive(key); } };
  };

  // The procedural brain: surface points from coarse to fine, area hubs with
  // their normals, and the circuit traces (see the decoders above).
  var HUBS = {"reasoning":{"p":[0.496,0.489,0.532],"n":[0.2847,0.922,0.2625]},"creativity":{"p":[0.0,0.47,-0.58],"n":[0.0,0.98,-0.1991]},"social":{"p":[-0.698,0.343,-0.488],"n":[-0.3034,0.9423,-0.1416]},"interpretability":{"p":[-0.168,0.266,0.957],"n":[-0.0107,0.9815,0.191]},"agentic":{"p":[0.785,0.343,-0.198],"n":[0.3302,0.9222,-0.2011]}};
  var BRAIN_POINTS = {"n":12147,"lo":[-0.8500000238418579,-1.0199999809265137,-1.0199999809265137],"hi":[0.8500000238418579,0.6800000071525574,1.0199999809265137],"pts":"SJQViDLWcMpC7Jc9ReSyIWyl78IoqRCYHmTiRSlr6hPrKl+B++09UeUe7MI4N862bL4+agomK4GyS5nD/Bx/j2oDz1KFT+t/lfry7yKNrkZMY0lnWg/xXIwvW4vLgxptmBatS01RejSDo7C/PfEZxZ4j1QcTD5xb6mDxewdy3bZc+C+HuuWHNlERKq1921T80EiZqIOYlUC30ZnPPFQxlZ36DoG3zJ50I70W+ZxT2td6zxKAO7jYb9qtTyy0LDzOrVpvb5G8XEciHhzHWBHsXf2g6nPn+m/Mn7SrbiXcFqpA8hrZgE4ZJhVm+BjMnRLmETKeXo2xjrTL4TXfRPsulxguSpIBQmg4mPgbbLw40Tfwu2wUWY8vpKJRfqMphr6DFZatJ8byvpuNWLOUIYO9scBGOcCmT1eb1k1KUfBSLFVSQFBxe2HebKyP1HL/MI3AjC+6aYD0cu56BD6L8pzObo+sDzz4INQwhs/NWt5OGC1G4DR4ESuvR3dZ0CqJy0RUsaEqjNoRcxYGPqtqMkuZFiIyDGWz5Q2iAvKtr1l4TG2j6m6UQpi1aY58iGCWvM1J+ZgYv/zh8dVesPNfrqw4FmN9sg1+yVyt1OB7mKGAu11EnKkaa+KvvEsnG04aCI6DyIQvokDyvErAgpb8WKXOXYxUriWGwM2mSF8SO8niaE+yWXcedz6LQqaVmRmLt9aMqcjMtegdLU+Wkuc9sTlMIkZuDTykVDj3KeYQIB3+fpZ5ZmoqyH207UHOD62J3nxMjZPS33zwmEmobLUCueX+bce/OHFdziu+6YHPpSURzUXT9smPED8QjH/qxyVerhy1rJrcOXIxfn3lFMhHFnexoET8G6thQvgQz64dnSptRy6UyRfZjPwMGQwbuuK4ma0+OHsRGusUkd/1wvQG1vgwazgI+F2DPlQidM2eijx42YCRY7xUUCZ2GDxzkgqBUvYJ4ey62D/Zkr1NKo1OD3MeaI3Q24uInR6aEkSIPJjWEC4+hatVoNUrdsc2s8AvAftADldatIxONNNgEDeRE0JqUNRcMNBDBb1EcAdWq3YyEB+3iNBXKz9XO2+vsYwQHjjl0vWaJpr9jpEZHX5XgQXWCIkfK5G4l22RjaNdnzdHeUaXWLOj2B7csaVCTYrHJvGxQGwRVAtZPExiHXAgdy/RRgKh/Y5QaJVTQ+lXyE6iTmRXIK9XRoo+pSyiPn7OKi8w1M6bQkfCDqA7+mqDfuyJUSM+v3bedB6o5R+uhlLO1dxfhBF1YssbNSFpi7yObU+D3GdubqjMERDqpM+8BiF8qvWsDo4bzVL2MbdbftSK3VKR6HWgbefORkcvS7B9MHJM4csgXHfxyTdjvQyHfx8XTWbKq5+PPX95bgDYnSbSt+iTf7mSAwyvNd7webRwlZ5h0my3CDO7vEFGKFNwI/X0A6UrC3le7/qcfmmsMJdz3GvP/xRhLm8SrP1u7jl5RvsyGHNIHdb7y1A4K16PrHp6JfOlHqf5KM+y8LL9vOPBzbzJXp6Akj3cy1qIcoDSNNw2Eofckx0Pa3ALp9a4pyf5hBVea6//iK49ho/6V42tMNtpBxKYKELstn6Y75QqKC51EtGVw6OdzVfsNRYQRLZoOKxVHcPkLP9+M6B1irwwNbVEUdTMgPsbu2CzuO337hxoA+KZJIeAjF+Wgw4qkfezT3atWeqWGV1LhbaNweyJlhNWS4hFnhZZzhAa1epPehX1ZhkyJIq4sEJSOLmR1ynpIhTvcTAA5jxDRK/1NRENXcACvjMYeCQ9fpe2jjPwkrsuAz2PMD/LHViOcn5ftK6dV8u/lnFr+Jp7VkSz21Aqv3JEpLK1hnkUHO3d6B/3nTs0mMF+jVlTPM9c0QmbYkYy02FSLBaoiKqT9M5vmRDrzR9dtkp1aULUCW8YLIIOGZKwTYS4MUmhfZkvoXUlY03+pmPU41ur9SsWN2lXK97V9u5o/e117pJ+qOUQ2DORdy+Zp/I64IsQ+p6MFZ5RTPw05gZUKUp674ukTrN6JlnEe5v3zAgai5sXGQSxbzPPDS6xX29UooUSyRiJKwgooqEcP5/hyneHZPrjzlyeYg6GbbwdqV1iHReRgI4pk9U0MLd5VD94sBbKMufZ1zV93KWdt8wVu9Wgf7B7pM+vWEl2EhuAmtHhwt+4ZN2elsdy5Pu3bUZ+o7UP7Wc9Elwy6gq0+FLLfndVtDtdqbuPcNt0MwWAqFB9sz86e5QUWivls0ZmwuD1NA1JCo21TfQLNLMvq8dnd1evGy5DuSWroceBLFQpiM2TFQruKLkDFMopR9S4p9iqpuk2tCjZ4Fx90kKcy4c9zWXWCtjyeHyV/Di+ONi/c7JnRgVvm1v77oUedz10osM6PXjPO3XSNp6NONr+kK/f0lzHeDevrmgzQPJ2y2Gfwau/dHrMdexSjl/ibBnwOc06KwWqOBjpOLCHTxBwY3F9eBA02lzHlqb7wJK9uy7O3G5gMIOnN6bMPbPr0jvXk/8tqC/bLjiyLhYmL64S3T+FyhK0ny+Oi3+waB/PTFLC32yeq7cUjoj91PgdIxcHpU81mpWpnVkk+W+lUAM4+WmsekfO2r5zDoE9cLqiGRl+iE1VsSjOSSQV/3EzZl5euHKyDi5AVl2QKFpTV+QnLiMfOTmyg5GHlk/ybMCJm8xIxPBgb1mcuwFa+eG27i62mjLtlp9pOiq/Yl1FZ7tJUVFUvGsJXfofyBtUPZl7fIWWUQtFmnXrjkes+o5XlvrP3DyQJTcFHreVm/gjhudyRRkFD34lw3Hsay1NlHPb3WOymNg9WlwxNss92uAmfpTkVQDMoKJT+6qoNays7hEQwfRNj6IUE7AkiDpNaqzuL6ZnKHpjrAyMU47363LLUTPfaFhUSFQ6/lSDIp60aPAxWGOibapzZWhLNBiuZvC0FPpzjXw4eS4X0pKBscrmyLO6drx2ETn1+uCtoG+hvrPKFGQ3tUTbwXAjwTK/jS2IN4cmndzNTmhVlmzsj4ah4y9dBrJKGLLrlCQvx/MytdI57DOzDnErNdEVfv8ssr1DeUpFjDm599zem5RzsTFdnDrY/2sOH0Bt+PWhSu+tNyQYzdg/94RUuOuNTi96qTonkXN0m1DVmcsWDoqAC3aoxD1XwXjRlFD+614wtGh3VM0x5i+XCpsgR7A2dqH4I7CGcifEiXsziqS9mMc534J/Yzrja7RPcDwm6x2Aqx2rm4tZL1ybLBdVXFjpAfI+m2uGXD844pIPgYGV1aeb3HjmtVDT6Ql+USfdLBZmq/6Dyhnfdf216EVyf1ti85HKqf7xPmo4iz1Mbe6+jYi48WO/3/VRZ4L48H5+DDBuTFkhZbItWgh5UizE1VEZQXzTQ7OUahSR5Q0gXni6byJii3HcAYlFYF4wvbCkRzpaWLdRUGTRx0q8FNKN3zFTUpCzU4EHmZ5fvRvXjXswnJUND2ta4xMEwn/teXoYEox3SlEV/RZVwsWwEaQ/dcc8z9uyTZ2D9vcIbUlTnyMTEmkMPMWQ29tG5UV/i7U+aqhKgO6czKvakvHG+6O7SxMrtdpNS/BZfqzk9Q+/UepZHE681CR+FDEgeb0OMccf9H5CDj6uUFHuvXeKLnVBm927aRGLa6ce3mQTVpkkL90YGSfgrH+PJv524lAaSVt0KCNz5vcjnrB0O1qiXDtdz86rolyvr2qP+5JeMZjQmsayyvagvFtAUJWBQsivenzRzEtsXPfzSokedbHni5nU7LzI97vlStKZTjaOnzhMihKU+LQHM3muTh2o33t2ZhvD3p5GSrDSXiZPs4W/F0VfvC4wiaVW+JI4tamEM81gpsyz9XiAWIbghtxNN/DOinVG3pYwuZq2Izc0rqsYD6z5ob1JIxKfh2HbOSANEf59Yi9zplT58yhOGVLFI73XCm8sQVWwYnUF5XGsvh78rVhrFdDPApcdfFSAFI8lpI1KbBYQKVDKS4uKG6kbAus5HqkvV2XUqBe6O++TPSbW1uPP9b1dGPf8hf+gtSwxLuqmbH8PUAqL6lU4gazEFCKoKqDx0h9erfP4iUofgU7pELoL41zFFIE0xa9qfmn/llYwj6DLrwRXz6/ZueqZdwD3o2reUSNISVxDTJzcdCbKcB4l/7Boa9wvm0qSbpOmrWcsjPd4WYqam9DU6Dui5UBwnITPb4Qgfo41cT1tnQTt2eaLSbvBAFStcnbuKZxgrVkhoFS9TtgiWBNXtc19gtzQ2Yh7YlFEc0+5RUmei8e4fGevV05j9zgaPCLbVvwK+x6WJ24610OfvGq4Q5uzsUjXQ+p4a2Jqsm4veJ9WQIC5Sijmftq7rRacubDN1/G8DvLCNrhUW8TSahJRvvMYLAuYD1tAWVew9Q6ap5pNfDBAt2pbfvcbTRk5y9f39WoRf+1EF6IW7eJNbFz0XE4kXF56KaQTSD96PS+0831ZHJHJD6ba3lfI283SEaDl6RYYdlvR/H6qg3f6i4BL4rPuz3SW/MoCFwd72PBLOcPb18iUZy23iBtUcgIdvcrQ87Er1RDYUvJeaZn+ijbg7s8w8l1eZ6jOtdEhIg0dvgZrcrEZqS4hbq62U2Y32p4IUkE2MBRqX5A1SXN8KEUUv5yckIkwtJqLaHPJxw9ysNl1GBWGHDtqsgcy+6oy85csGA++R8yQEyq8zqpsHb5rOTYgHGL0ETun62dB55WyGU3WBn3KnMuR89LwlaUdSfWCDBUN34p6z0F8v7eg2UI/zc5msmndtouN7GxOYohIWvH1zPh0zlMcX22+LKfrufExmta8gLyR2+FsS9nx9uS/6JqmiSOHVywpHabjRNspzCtzuR10dJtVBX9rdpVOTFDjc/uer/OUH/Q1UTIuK0y401nNv/uQaFm7LUo9Y/DMy/hLu7JRKqJaOU42Ow1/lm2rXMRCElsqj809u2gL7FJ4hEZY43LHLAtHt8D8Rho7tzodxQ5/+6zMiJxzMhIMqoaANJzetdXnFro8QosA7q+BegtVQBRrFGaZz6xCPLqriqj4pqpWWjFrB5BBrmczjCIevb3oCRsr5mT8Qruvt3tFSK2irKCalFp2vVPX2q52hJi6hwIm6C3P2DIzWZGZLMZ4r0OVQrX64R4XKQFNHUuBorsuNsCsdUGaFhDBNtTLTC8QmyDFuzOTCfnUnUouI+5iPlrzNB+HVl9wkr5Bq2MPG0+MYle3ogbmbB7D5xNmSkFvMFSjPm+PZlUeULzxpLyC8NdauFl4kUMwUx8j9fueVhs79EY9XqrsWjMwZixVdR/OTjx2tNg4Gdyzki/URqonEGF+4pb4BXOzBWTPeVAKP9UvRv3OjTbreetUVLtUkdLdqd5FzLSmfe5hXS/chZCG6rVoVLC5hu3S7K5n+JV/3E5kez0oIkDmbEZP2i6HTYndVF5Me8+FGds6kcMuNOBgDFn9kZDMsMWrgRQHW0Ph4NquF7V8O9bkuuFQYj6uuBe0WDnFswmcVP6g63z4D6bVXa/I4ycxsVMxeBaG+d1+845mW1LemXl09AfTsXggp71rVLa9Fxa12DB0YOJZ4oUpU8vz+sdHReUenw/y8ReQeNarGszXeHpWyoNrJ5JjJA+ztKQvtltBTkkl5eXR3PgMWPnu2E24/ma4uLUHL3yXf3pyEDHXwcBj4Eb9UJk1Yh+RPRs5sTPKFR+ULv2OqNUH9oV1Ax6WOPsOXAAJdrl/7a57az9XrLQwEI/hHR98s8yOeKB5PmXTAn61i3d6hG6/0p49xb6AnXT+bH0pTDxiOBJ4aPosYmqv9Ko6RCt6haR7OR3IjYt40qlT0BtDX0fv/HqhvJIJtK045unCl/qjw3jlDe071sLkWR0YBr9toZ1Nqj8Bu778WhnwNJIIIC7zMN8XE/w5EdoKkOWsMeuGCG9PxZBrbsuYvIeTL7iL3LFPsY0dbojfOZjikIA7gtQJv5Po+HS9PdT21C1w+Hvy3XQSPWg4ZiPCjqinX3VKlGy57MuGkbullstd4ZtoIMvfN18wW75fQczwa2CeKUFb15inlgReqlUWT6MnmFaBusUcPpWaG9lVn/tWjnCSmhYKLVgNeYqedF6axYXAMGrV5E5BbigOX/qt0+g0OhHdRc6MwoACjJd34OuWnVNQskW0C1Rqli67FS/4MvT+3FWsoXTcgyXXDrCe76621T6h6sEKf7sx67bIuHi0vo2wJG/A84b7EN2XbQ0KVYNLPVvWvv1ugMyW+2cgzKjB+fEbjidOnkOgM3oWi44p14JvwAYXEy3SeJtLGG6LuGZaDZ9nKJmZiP163fwiG96YT0yHGH5OqrmtVfMVGy+hqEzJblw+bCTWoVQXiPeLrNbEzjdx7JUJYWqKFDzYjpQVqjcTG9vOZ6j965mxXRogrO1HQSHKK1IFNVIQxfeYeaDKbmZNd7yN2uCyqlWTK2yGLxagQGxygWVtPllB7b1OOi+7pJLTzR9Qe5AfoMMbjvCxfqOXvr6GgDa+XGVpnpNRrLIySyjWctXWEJNj9n5ysDese2ak1ho3r6qjtD+Wk0EAr216rzGEguVQGlA2KouMQr94Dfseilh8PKNpjvy96DZxqEhjey0S3g8m2e/shKywSodvkz21LYAtbpM6r4tvGl1DvU6QnpxqbXLWEJc6b/H20kL0Mk2BUHtlU41OJ/PearMaHp6eSB8XtIw/emDFiS0uTHyzKWusT12j8AtnucHKHqRSXldFaaqFItW9rWp++dOgVsvBAm+bT1PDVQeY0vHr9ngwgBsMeJO7hG4vUFmQniP8+GRdl6xZ0l3Pru0eTFmaIQqBBgb3F7IpHqqaQo6EKuBXcNSJbre4Zm1BIndbSby3uXOYCk+jjwm4H52Ydj9N6O5+k+nwJDIGj68RVhPkBe/TvdgaH5NUicpz6fSsUCZ+3bKCb9BVFTa6KiNEM13lLJ5twt81dxuy7yW/eqc01umKbXcWi2Tds1a6Xtu1+dAr+aGff06X1b+OgsWpbqlxx3Bja26JLaWXl1GbJ9JZMTe6Qy3jJybqEpEVX8n9o4Grb5GbyNBhT/9qiJS0jy5VPR91ugLbLRtPFr7W/bgXO2Neo6FoGlo8B9xhpAkpN0NMxEovrxmweO7U1zVstG3HrLQC3lq1+KlG2S16n05WLopLscdrNHtQmv1OoO8ZiT0uGy/PBS8ymJEzG2y4cVITwx5ze0AZXqfMvnotGohBI3NefS8Yt15i3A0fXJVnKUAGvUsatO4mUJL46qohSkbIwI4/tQc6gtfmDExVcg5vU3SFYODnjY2kSLKgcQl3JeVRfb1h1xmaY4peiZRIE0wDaXtEsIVsoVlZPEpcN1tpMc634B41vmLgLG0ZVBJeYgVvjkFss688XUtrX0PH9DVzNd3AqDHek9NYsDb8vNUCmwxKXKSm+caKAJKTbmu+jZph0L/L6jMKUzBQacU9FxHVZrk22q+2fJrRbbvWm3mBrQyMFdIFtQ0xTtUXAYZW6NMCXT8NmTCQZ4exe2ZdPNHQyAqx9nynOz7ymOSMYlDJdTXMggWF0BuHE8oWpi0S6vRcnbXKbtPHXnewgOeVColfldzI4B2dxKbGrMDXpH2ty7IoGjh2vqb1Jg81Lq8st5F3C4t2mRovUsBVj8eg2p/Ks7Ywa/vvJ2CdeO9fbxqjEm4yGFQ7zj8tIq2vb5SiTdLXro3qxK/HR4ndaRuyLVKe6b1S5vG42VLZbrasdnfMad6MUCNKz7e3a3FYUtTHUQEmfq7LNUxmuHhwghSxTrkc13I0F6nYMN52/ZZXnrPW9u6utg6BfJ/p/qpp1eiUNNbY24DDpFnmQIj0VFq3Nz45vh5lg/ysZ4QqHUv6wTswWaxnaCR/NbrDJV+GbPKSDETX+5uI7hxGTM20Cas/DWKqB3WFOrQOO4nZaZME601Lc0b+gFbXLbBLoQ3CKO7qenDCbyg1jHJv8bbPpXB1zoIbUg+gKo4qmbwUyU5MHqpHAGu9RhfCE+hcWTEnhy6sOdz7zi7WXN6VjcWaJm7j9AKNOl6hAubqGGHm28T1ag5VGC0oI+UDJWOofLYE6EGoMFV1OuaRdHxBRlWvumJ3OpL0phjAuqhOsvXda1CeCY02V2MOJ4k+kLX/+Ap+zjPW3of8utzvjR29oHgbdyM2/4oFIdxVRtUMUbieLbwr812rb/5SH9DyWeU9Cm6uU2A6gej52zpTkHiVHHXV+XIpWdBRKHNpNrHSJsHkGPS8Sb5rs+KMFowKP21GZIBH9RgvrGwseO9qKfTS2wTz9pKdzV24vGpUaPynOsdZjyvLQt+H7cSOmQJydRSyFU5LkABvpW2xSjDNkps2gXFKQBh3jzsJI7sodVjWRKxJVtgdGxzRrwvMFVOqd+4uq+58O19ORYLBvWB6tA43KP1a2IKPr55EXSgdkYWsjt5Gnoa5N3NzjGY2HzzQjJxA+l20T4X8Pp2P8HTaIggjgltPR0j4r4GNkNBSuwRvTJT5vnQ9XRolb8IOUC/5sb1zgPZMPIbT3lcUEtCh8NtipE3+VremlyXIMf2vJqZ4HyfjeSSbuoyPcXLaIMBl0w35Nh2NGjGwn3ebUefSMX+L5W1NV8hcaB8bjd6lw0YbvUey5zml4idFLbunP3BUEHhiVDLl5sW9SxTHUTcYKT54dElayCdFee7sKr5hFGoNt4LeiZKDV5SbMKwpUOYdkMv9Reg+wkYKe1pHUIqf+wxvRFZqsIrNihO6M/Om1NodrToB+b/1MVLekJVPpFVErBXDF5VsxelqS7dY0Jd0oJeKO7AYhM1fFmSpa61KBlxuRHrPmn2KyFepJco+ZFnZtCAy9Z6H3dE15n6E/YS5sv28xU48qXkKjkufj69qrlXSD1geH3l52SzCmgvpSZWW/pHYPV91Fjt9Um7wWZYWW08yOumur2CwrJI8yJSIr5gSp46eXK6s4R2c72lb0nMdDpeZuRkmzG6dor3t/EUhN8qRMtX4ElTa+t6d9cumn+Kelv7M+PRDW9rdzfeNZ8+CnUufET9+AssxD8HGUyXAXw1xba7QrJ01vNHimT5gTYAYVDBtPl3xuRTgcPINmdvosznLpnUrjdzoHLntNvPuoT1ZlHjYQmKzRy69bVHX1UaKnINa9w5qIX6EcWjWmRAjb7JhuHJfUaKYGXho+292+oyFrIPxk7uxHU0W/5Aykz3a5SNT3cBS6HJYsRQekPrwbE7wJhIsVQAaahO1/no47SdFnOgLtXMP1EDettCY2c9OdNokXNMIsqtpciNX+gahtiuw3UhN0VV8yV2aNvKf6FA9EorKofdAnYRXu0hMa8P71EU3PJa8PY2yMHMUA1j8uk3UqTfbtse2T4kd1PJE2jXtq6CUr5TV7HMqaTXKyu3LbYQTOPc+PlLYL5h0cFE7HD13U6hf29g8Ydys7oNlN3BvfyjZoaFtTime4JlKaDfySmv1NfvsdHkZ6WabtWikLE8wU/zJtQ84hXAQu2qOh9BcWUIuJnm+3axGKrUMmAfVVpTZHoeA5c2OXG7wo3/d/oKsl3SVHkBNhn1wM51gUDhNZhIupFedvUicelgWbDrdxOwJLBxO+DV8QT86S2YeksvBBY0aMtGwsOGzh05F4jvSHGb14USmOzaaFD5hiEpukMIYMV0sEzw0yr9PeJVvOZml5A+Ph08wjvtJv4BK6G5dQKi2iiTdD8H36rcLVY8wT2+X+27dsPGpuU5Vynb9aBk4Q/LwRG4NL+wSD309eDZWjJBXSqgRT64oAb6S6QU0ECaIF4Gg+CyuC/18yJ0V3rVaBe+i4CVOp+SVGy48s0/EbkNPn643r16fomxTeW0eki5wWHXcmJFxHdnZuWCudBm6UkpWy25cRx5xPVyChac6ZyA6j2nRHFDVahAkK0JdvFZntjlhGDBdukpffRiDKVMQon5xuuL48pjHs4Q/6qqZkPgvm7utHqcuJHU0ogbMVErH3HKA2NNCyufslxZpqpf0q4hEx++TeD/7rFDkwBa0H6puMqlPNpoOH3QtCxr/k7Ofl5G+fGpmybsDSb6OtMTZ1W0jR+XPKsPWvV5u5QwXpdAxO3/5/LPU97R5cYRzEGYnzG2333hejyN8TmoL2RZkLfkV+MWqqBzOC2X5LvGM7lvIKGLREKbkuTcXEIZJS9/M7mgncE6PHGdqq1vgtGN41zFC0B5+ePeQ9jKpMHaxIGCNeee0vqLyDetzojM6OMaK77aNzQ1vIJXITGi4UlKzgTLSqy0+aFIQ9mKpcPSje3o57IIucSjlzM1LzZKuKH7/rqbEEGugIq1tHU32npK8NFX9LibPLI4DkhaSLV9yvVNNGYw0PL/6Fo68VeQXK3A9frE74c094nWcN+8BEdLTyDg5bxaLJHyh6ro86jMNes2+oshzlkNkDdwyYwhPZZg4K5vjeHEzzxdPacE6Wh/p5ZjhwEjaq/R6lgSAm6+nmwQb1OxJvMlPTTf1e3UzCyPjTkGXTw2skmsAUqCpE9pcWHJx4r0X7DHw7ZjvqN11urPOOohu1tZZOM5YvAmNRaNnMnNWrY2FKEE7rzCneT4hR71s3mJubAFqCoiMmnfyY3ALiEsG3UJzJ/M/ZdUMfZU+uNDf3hAvd6ZJN8OLziMuiBdkoEwx5E3MExi8h5ls3w6TKABNqxNtSu0asyE9RdbGmMbks2l7rrc3bgIZ0YkeySqvIOv9tpUWvm2WpzNtzdKOSPUtzi2jZNT7XZN3CgwE6DNd5xKTfDl7NCLM9L9SGdgnDDKfjfAlWtr+1TTqgKO56JVrmPEr/1i0cwf2SDDxiaU/ZZ28WSFzxT9xFiRHJDuWxMnRI2b7qhSbEPJpfz8wR9Wlu86oF3NWF1GzKZxqNAcEzakVGCr+VHufeEZxZJIbqFnJQOLBOdzoHdohlV0uWtXcnVz3ClrqCq9Lv2fPNT7x2bLi1rxaJPJ2OblO9u2+OO1OhF+7nn2Y5w+TH76vuDs6b5g7PA0Y/pbXLZZD3MD+PnbDr30x4+yyrphK+jLscFA5izCuHVleCtT0tdwtIAwmqDWx3xRQpNB7lDiKq3owX8y9ePmbPMifmGoh4/5shLavL0tEO7TqKo+EOzFsUrxP+FeUKHyGmHa2y+bHbYE6d1hB6iFNJHtbnMoaqhkeI32PsTyCWiSpcvf5Y3v9pHsmD6qu0Op8CkvJF4cHbaSvLc+IcXiZT83C3qO2FZwyw8tQYpc6zorHnxZVmDcyeyCp8baFl/WMS8UU+sezSVB/oBFGjQxsXgzyXbFg8X1bP24034PxrjCQ9/Jk4vDYuQ5WTL2JL5iguCf3iYwF1Qh8CzHdoQbVJfXrSRiSG/YIAXUqVlhZ/am4JVYMk5p9UY2KTnveELCizr56QDkX8XmZQzcTxdxeio32+SpPW7rmMELa4J5uOCXCNj1RFa3TBAlXuqs9cTo7ANHTv7pmWjrFDJEWFfX6JdftSpJbFwt38kRdU++Izzx44UvEZG81pTqp68JJklzNM4j1WH7djnRIUNaTlHkMKT7N9gs3QslO/+I4FHN+3mJFYV5vT/JQGYO4cHcJ152Ck2UungO8J282yj6dhVqIHmYcvGStCd27v4MycT7Oesm6WRLYXflPpIWwGYTfigc+K57xG8uEfD0wvtzCJskULH04dE/DPe5SEKzMTkxOccQb7bP48lgwlY5X80ruTHswTRm1zzYXuLVtxzpSuD+PhzaqaRq2LPf3J8XZG3iIj408sBdXbWebXELi1O8lH7CE//DcajvT+RtcKE2oTzKeW3xsT0XYPZ6b0rRvNJcpyqlaN5WvYFdLm17j6lOsVpq/oZjVOm+Cjl1JwTbIks3sUY8q/4cSAz+QdnjrfIj2GcyCkl6QPKEbuvWCORhxV5uE7zFwqy+xcS2Dm/P4XfMJc8/n9mnC3xNfXRwuQhK9/muFmZUccM4aLqHsz7ZELQ+VpKIREiQpuMI/tvbdmwpcNJ/F2BPgwjIKv8XuoFPFzUkPVSxVxnAZr6AUMMETBxKxFdaPp4nw70WXAh0/brjyhi9JkDBd092vAy5fkHfglEOw7Y/DxBJR3nBgjlJ38PejkBRoKJqC5ysTS1T8YnNoIJWj8Mk4wk/CnTxQJIaIMIVAbLlWO5552Qp6+ttTvUsUclLVCDwzfpqA5auJ4HzdvxwOH31Hdy1W64x8zmdmU85UJWlRM1ziXe+AEYNo/1t7ccz5JhRyXMHk0Rw+WUj0lHRbO0DTL/VmXodTmbe4cHq1kHI4BbJ+eN/7VLCJyJBwpMxOVMD/rpNiYJR/cB8ss50Nn4/dtDYFI0OY8TcA9HR/EBanZHZdsqVLETuyY/xxYNb9nB/JLjdzlLovRzhNZ7tu+MsvalgU1B/1gBD0TnOJZqo8OTJrqIFxa2Ee+S2/Jir8OLLmlM9wUTLKFykrbVb89eyeXS+8QNhzWe04ky4Xx5S9wTHqk0ui7KNXKI6i4BjcULTR2s+pIRsvJSCOfSe++N9MtvkkoRPZKYu6rJsWavMTcFBtW48cmRrTQR98XtE6xEw5Kn297cxatOzegSuPzrBMTS5ViX8YU65iT5vt+g6qTiQZwNKIOT2FuVTYeWPPbIv6WRyj9h2hwnKS8h7mzEt/82c3VrtWB+qgsZy/qDpQWr6QJFQTPUcsma+rKeFdhG5geXGLMHONHX8ypbaMEvNw19JQkU7LLsaWMrvn8Ba9Ru9UPZqLVRWqezx/4MbPq3YbER1DzT6QqvbaNV15rUNpGYs5F+o9TgAujbV3DMlLoVacQXpRMyVwCm1+yBBUqou3WVVSeFiN4nB7qh//zqiTfJ24VGc5rOjS/nnLavvbfNg6YG08ShabWxQV1sm+ZcBgWKtrmsuFgMSQz5k3EmCH6C6c6UH9Qz5lnDZazt6HdfwEVLEJLb8Oyky7aseRkm8KdvhM8v54mW0QH4MUr2oKH/O5as8wd7PRMhqFAq5te97zHL6a9wzK8TYZoH0+Xhv2yR4NijjmPyl9nwIF35Xjkl5tSnxSZKgNjmirx9iPbVQU+pByyEtJNTHgbXC1m7NwfHmBaJeXSIVvMSRLzRlyV0xiVkivdHKqWif6cDylVe/RnYAzb2AZ57x/vuPbiIGQmnUed4+ggWzZ5anbUuh/mVxEhbIvMOSwbUOZC9geRTlcrBBOkc/zSH1lcZcTocG5+8Uwb9A9sEIWBsFk/puVu6VdTcS8ehXjUNW4l9d02QhdjbFXFZJvB1SnfkXz9OO5SUtYLd5TX4fWr3QsUDdQUffNgYjOqsQVflEeOSxao1S+ZtygO1q1E8JHRnTzvSgnGDm5SA5EguHrVTvc04w1RJfhuUP3WBDtb8xVfFp2GoR1k666yRaJ8LQ/veszkm5qj2u69BUDyEivqKlf9XBXGK+PO9aNOKojl9F3+qxmNluvPP4rixORJX+HoOvaX94xKh0ApacoKc23+JhkiCGiHagmAWYVF6jokGdJ1xFuKTecZvtdPMmsbYx612NXn82xz7m+gulToadtXpj+ML9ZfPCtZJXnMQ1RnYrPbaxQRdxVXge/6ophIs2miPEwxJd3E4BFJ42z4ogXtCqgF3b4FX1IuwR73BvjECAaOxrofXoWDyPVXnaoYo5e+qhMvOoCPDylQUxD/BYcVW13r0NwKQqK7ViLt3lVEuslO5gUi6ZdmZ/VqlSGmJGE77jutgtVzmRV2qcorWsyz66bW7vFO9jZtwMX6WXNkROnxb5+ZP9bjzX9eehBzDSn8hMpHNfRyq9QQ6kZp0peY16nqo6TslAZKXGcULLr9OeKq2hXW7JKVMtjGbbcEy1XIDQ0VAYDvDJ9SFuGCy6fcondEgyKDotqmg5efXZWrjuPR5RV57px5q6hHnH5UNpB06OU2PGl/VjRBnCjuovWgCRUmXAkyj6ikt2+nihGG8yOwOxj1sD0uTmOLCFUczkZemIrFNubFcrUTy9vnvC6jsnRrTXSCj+XMBRTyBqD0M92bxJB9VILE+ZGPZ9CDjjWuqGru0cssUPjcrrfJmjNcyhoVoYROnop14h1uFDuCmvpMp+MqdumUDov64DLBV6sr7+1VugLDHikHvkozeTpUmYneUvQE5Uvfb5ed0qykRglKT1XzIm+ody41zc3rChG6fq5IgZFnmcxJ1GQo8LtjjeizBiEFV9uJRxzq/MZd+gqde5vg6q9uZ/NrKevVUgh6/6bRjN0eEmIyVnMGJteptTVBy7loq6RKTosbwQ6dBeFn/lj/kzcNbDC9Pi1/m04qxjvSRkUdnk46dyqYb6sPaZh6ShBwixc3v5MwOXyyRQhj7yKFPxHLlf79xHj5UczSJocRHusm8t8o245bVj5ZvoxjrceJRLtzt0ZHWiVfmh9FWhFqOkJmcequinHHrgo1bd2h8YVyRtPmtsszhNbeFdU7HOG+R2ZkRH9t73a78cVz/qnuJt4PDVWVBfjw5WlWhueX7GDpU1/165NtUUfd8uRaDkB8dtI3c2T7Db375ZUiCymGpo+qMIHtnDcUQxfzawpGMLzbjRYYq+urRuTHz3smco4TMgof2CYRlvTmSWji+tSCYUuLIL3dkdVZREX5iM2iz9k2IY1ZxY2YNpVDzXxFicnRyxXfyy2/O7Q8DOVa3rdVITOXLXi9fqfrQujyFtZWKmam9SuZJ6kaKRJeIV1XEA8FNuAaSGLwGA2Eh+eKk6AQKW8wmb6Pn/XIHa1wIi8Y3NMAU10q28vc9HrNPCFT7Q8MdnGT5B2jqqhrFAJ7LBlH/actpBItaJ1ezC4RkWbMTxr/oW4ZUyxD2Ivrs3TkaDx1AdBTqc5ocPn1FxoydTTIho9RynyPpjOo9RIcj10CiFTGPYwLxGZDT5wxEqJGC6shv6NBK46LonLvZrTaj3CxzY9ZjvuCDAtHtjaOEbwqHaO2z0Dk3w+Xu2+mE4KW9QBh3e60TR9xGaNtgqs97aSrL7dcRhjFQdXgFSEr/EayHWDqGwinn1SsTAQiPNipzZLw723gRjseUVFDiK7IxFJ8+w63RV1hzYob01MlP+0RuFDOY3YlXLh3I0rrG91D6z04p6dKGS1P2uN2y8vgctkmCoQ0CrPs7JL4emOgN6qvccQHG4CdFBvdzKPhHWJvZxff/x459QcSKIocFwZVW5egD/PSaS39l+maFCTOL87oK38df2M3M9+5o2ebOloDbyabfsq9/gQpFhHWKPvld6BLoTOIYMkSxU39C427GR56SQl8NGLXZDVHxTYtDWbMRIb4vHZy3+0dn8ftZ5iyfAoPUnau5gMvpRQoxDaIu2dqOYNbBhPTytuzF5Rt+98K1XrhcgmPuDMbkLrNP30vM+ro6fafaMG9M+jN6yAtR4Wx0iqa6Wu+n2xmqssT8eTlFzrS6h1Siz4n5oaGuKaJgqN3f2qmwBfmbQrckyyXXTGUMio7bNOq84y9y1Orc3Mt/lcat6Uavpx5/+x2zVElJyLcZB1RC0nU68DG51BKp7+mY1nWYwu+86St3X+lnr+NRzrCexMIo8UtGKk0/Q/9YgYU0l5MXgzjRoBlZ5xY4gzgg3B9b34vltL1IGZ1UP2fmy4iTjX34w65c/2yrza61KAqMX635ovT1Z4iXjTmdtBWKVrJF6x75OPz6pui+E+F8gMnfHkMB7V2xE9GyrQRj2SQgG4zCCWj6Jt44c/otJ2CPMe63V6D5CXOEAZfWcXa6dr75BXZe3X8ZQXUHBOBpkkeR6XJGfVeiwzJxUz0jBTOQcW+9U2jxBwPRVTDVRAVIriQDIxckl+jroZbjpzmnrhzOtyNU2UziUkJ1GIAvJIIBqa+tYQv8zAd9SrUrqvr3xezJDBu7nLSaNNVfbLtvQmM9EZOC0Dr09n2NaViuZdp6pFmOqZd5icrpzw1ZBN9PYabzc1E1Kww1nDCV90uBJpQ/zTJi31XpsPAzb5/O69dXT93ETrXDX9i4FpMydDjkWMywNYwq1dvW9MB2CQH3egu1/zYQkOvcLlQVjdATwwXSx/fJms6GxWQZr+hFPyzWjw9Zoq1AiSmCM4jm8Dnzxh/kocyeZsLluOIlgRE5dVv7/7+5wt/C4vC6/vNJsyH3SSPl5gvFEZJIFEy3UzFVb6Ttn4KbP6Lyl1Te4jdRL+UWvB7b7LXE88AmcbsROZPZZYGO+FqfH22W6RV9T5tW6lLZwV3B5XLGAH5hw+bezPjFyVHl7QlN24+zgdYA49/4LTkRUVeGoeWYxAepihxEczFArpSBw5VSjkFnCQB0FwmQ3eSk9YkJJt/fAStYHomVe2CV5eOQM73PAN2BYLFx2YIZz5l8JIG6IYLkwcwTi4OqskzkK9iFI9/uzZGzoKLlWmQHyOenWcxPp1FhUqEM5qUcDsiZ5C7lehAJNFM3bNv6LxOzueIzCBJTVTCC4izk1CKTUjsynvo5/qvMl7lE+jfBCTmIXsylO6wzYlPepqiZSt7oR32SmhuUWeYmCudhrolE57NN3OLrja0/g8i1zB+nWqouMDWGprOv91QEAVYLmoK7gy18uyzmQeaNaqJydwoHifmr+Noj9HjbqN9/dMbMOyEGPgt49OfDtZBYF6smJCzovH6GtebG0ufVktDYHiXQt6kSPMWWIdXrWej9qI4jquISVLDiSMtm+oJk/1sfIxi3Zv2T1nlkua0F7PVqYt3FY1R3B4YRXL/VVewFSZhpX39PFJf4WXtS6XArf4Mqrdq5IJGgy7kbi2nraBFh/j4hzIeP8akYWGKq+iMNeuVSKQy03BXWTnJLLwE7LSFUD4zZ7Nd21sVpjyej77fWka4SzDwoUa2gDGsRghbDN5KMv+meYuHK0Phi6x/63KlNiQbVHJhSlQfpIw2psajneTmTghonlwq/AyXlYRepsstOHrWnIo9U4nQ+hJfBw+kG6LcwrL5ru2z7dVYcpn1GFcthjVP2JOLFdgMHtcpfUIVI3OSG5BcDAHQfm9AdH3wRWajy1im/5zHsVun9AIuqWZtw+JY04vr2EMvMBKQo6by8FdVVhrOPKL5Z1N/Y4auNzha2OxpzlnrW5YLV/CrSBTNE1aRjwOcGhcKHFSxVrb/mmLtk7KTUuZSVy/7MQW+QE3fKDkdT6gte65NRjz29UOYTGyetY50DCxMKoK2Y0+bR+tV76UOe1EJCg/kX4zJVKPnG63ij5dYRrPpWjFuuKIPn1S+rj0wFK6dw+Eeuc4Nq2b18UqSEpvtg1F3HnepyY/MzoGFf26vgAbmrViGfBRn1tlQSudVGlKT3XzsrT660FZI4hqHmc08tQQ7fwXDAUPSpjBqSgzT8Jrkv8FtuRLEG2XM9kcmxIflzFVk/zH+yxW+6y7B2pLRtrTRXk4xY7PLqAezHdcL8+7g3gON9ekXzRLIAG+jdoHFoEkQlfrOUeRO4cPDq3k9q+eVoIx4HB+jCors48r7YwuRvAe/nyzLi8yZBA5bYr7ZVWVWDJIFp7qrWhPLko29NbCCMGXMfDyTFA0ANdYol6qoWbnsT3ZC69aTP8zrE3shzO9Jy51Wcq09Un4T3ZnO2+M1kxYFHOoj1dMr7BnouynQHh+/nsDF7jAvjNOcOspEKMu7EgdDS0vTv4AvJvZT05++mYNTzEcbkbKM4g44uUQHwvr6E2d7Qysc4UQyJyibR4LzX2y3mW53WrJXniPra8pFZFLXplN3qgOJOFDUaRS1lftPa154tT4mq6dlCz5D5uTou2Z6hnNVXxtr2Psbf2xcuzIVoDg7KpWcjMMhQGqLU8/EzxpOmx8gOWNSycBr7Tdo9dMrK84gPvQuTiB1zGAvpdtn7Qr8X9sXxFRJXY2GKHZjD6AIlveaE41GlvKTWBU+LeGP3iug+WBc+JJM/w3kuvZMzAz2ykXBd9+BX5suDXDtwpZmfCZENxjYcuInJUxPMoVfrBwRwSX8IYFPh5h0Kob0nh9bYqPSJFA2MXtTb18WBBMV1uBW/9TnUdDOe7XZxd/x3TuKaH+GsEw0mcy3jtIPzTCENj4QdAiU4ZKtmulr4nWFPT2YnsbMXAHm3XSupAdj+sNamn1qRSDN++i4EhRd6peTE+X2o8jfcBxfJcSn4w7DRnyfUp+sH+hay2TD9pb/4L72oCqDG9XA64heLnecCnr1/n52GqF5i0wJ0Mx3n+4KotWgln2z/cW0aOj7++ANQUPeAG39CsCynXrgwaKMKjfTHiqir1IjrkxJOyZ3m3eXr1YdRt0+3q+D6Rm97esmmFLJBsBNCwpzrs7qjWQzCYdkCDaoxRoeGl5J5MN2ekhshnjm5DursPwKnTfTi65soMTwhMOd+en/M/ImgJtd3Fir52g0vnnakXaJseJcMKEWi1PlFoZGGotf3F/cFKQ5qiYNcTvU3RqH9yJx5w71tp+/KJNGp9uii36IRRFPUYeY3P2NZg2Y4fpvaAofEBblW3vMEXweX5aO96S7gHuL1JSnDUvA/PyvA/slHdRj7CKNm690FAvrVs0/YHOkLY2TgbJPYLMj5T1ivjw2Wg5tkOIGFqvTAlmmYD5pL3V1g0ceba/nGhOTkRAk3aTCq6Usit0JmyosHOciJlG4l9NiBVBty1c+nzIyqmel7Xpk92Bclw3W8HKtLC/jZjRKhf8Nu63GQMizU0Ij9o/xaHW3s8o/XT9zt1wwv037uYSL0/KMQqGRBY4H58SEMFMJhPbvkzvcYf/MmqKPZw0V4QccB7tdgiNN/leLIvHLtcda6eNat6b1srR7NwU/U7huYwfPkoaIK3KbmxD0THBMl24DsPx/EC0Unsy6HYqpPEhDjVJkM54VZNW+aUH8GWfYUoksg/6bzLazqOnn1WIz9bZvBzfVTO4Ewgqc4jxSilrnUj3eBGuqKXcOYGwNqi+DeuEsmXV7RTNnVCk73JtpGzZIp3N1PCs5PDe7axYGJ0kWfFDFtMY6cn+nnS/Wm6m7xeaoStuXVCIlnhm+HqA4b1MWWlZnEAlmi0j1HzoS8wt1vDHXDsuiGJzCj0OW8+67jxL3UQPthCe3mTe0Dumb66W2kSwGGuL3ks0oyaOtzWtLmK4/1OLS/bplLtk3ER89p1X0ejTtoeWPnLSGG23QqG9WJQ2tdRQyDNmfVnrPxeWfUsyO/5aNQl2ykxizFF3TS6SWWCaeg3aOB04af564jZKrtdhTq4qX514Zhe2Qq9GssZoubcj+9236JrgNa5sxrs2yp4SxCxWvqrfUg5mr0f2TBr6hzwcIV5zIoKOrOERGB48Hj9zUTevqL60byndSg0Z/gWsaXc4sEtLJsoiJB1/iwHHb5R+t22wur29SrB9WedEBNFmb38yhT2x+b63E3istMQMUVpwMG2DnyuoEjXsE3E1WRtRoFZs4JVSGDnhcSjyeP1/vhLeUxUWteW5QNGMYzgYmZg1DaGtOAy5HTX80oD0XHUxx7FoEs2+oWWKGBWmRltAzyBasPtKL7lBOr239zI+rGQDj39ymDBia9k9V53JCm9akl5l30g4uzRBF8XHmcp8KXOsFQGGlBfsVBQDVsRxrB+X1C8D7VDVkfgPUFYw1FG+bO1NCWs6Ji5t1QguujrdjnkdrL/tWeQkR/Oprl0VC040ukU43b5oIo/Tt1S23pazQl93koquKUi+DqgfclvTcQmaK7MmCoLHLtK2WM/alxsfcW4bCt9sjpQ4E9+I0zLQBrS/8/x9YI1WCng1U7HmM5gVcPnxbqfbIZopEyHKqkGWioHb/H55oTScOq90CnF2kg+SbwoIQ8GfWX4raZu1C6/cW9lmHWKpfM+nyqU6I4haPcHfwShAsE6ZyoNenLr3IOqkWFkcuJ/6vbciZ89ARhY/jsd5fUg9W3f7kUV473F+CqgahTxBR+f8drsrM9uYzPYMlWYPsqQh9RhvCpsrIswNHJByb5e8dBs3awKZ7jSjLzc/yTtATt2eewieDFdIcK9f2N/OiLLWiZhUz1en+7LW/HLPkEGm3SxgTFi0XuVhC2bQ0fMWx844M6QEHl0k/txF4tIVBSjJFMk6HXogdPgRiGpq+RnimV24WM4tQKk11vXrYPUx2HT49ooIel6Nc5jrjPF+elj0+DXAFB6r1ParXqFLm0F3VtvEsumRzb3xktvXQJCRVGSxKmBI0lsHY55ekyEep6e8OuIdg553m6OIH1lPdTq+ULOnpgpfkV5gTJnKSr+Dtv3vJrtXNGq0mFA6a6XdvZWbSU/oMi5IMNDUavCM8glgUDlT0zG60sEEDkgkyy5slq9srM8ta1Msi61NbN9ymr4rTh8NhKgjZGjwgNfcPpECmU+oXwKNqyqRUrdaUj6fW7M9nUS88VvyDf+GzmWbKnnGzMFkTq3CawZz0sAljUydOjjzJYdbU6pwNjpcWv6oscJen7PSnm7qcLtHSJV3DYXItkimfVzGu/QzBFMu3qm2FB1LkKOjT9to3Xn7TL3DxdQukoQWrFxT3stHdTYKfmDGMtYl4l1aZd7Rz04Kr4zBjxh2Nr5cPlmFzXn1KStPfQ5vtnLw8V/1ljfETRkxLU73G12wgwhF70hdk8HW1iXHFcsVP3sKanzFzZ82PUpWoWnyIw6X+q/FvFAibEVMVD7K/MG78Dc/bOocP/XgWbiNYfC4aTU1+46jm7ZsZMJXycgQcCf3T5DS17eClxaMwMmwUWwjhbrldaexc6xCPqexGTAnuD8MnXDq/oP6mt1KKXncSVOZ+70t6PdpAft+hXk1seNoS0xlOV4LvIbg06DDfUhGTL0y8F1n8UtwNNUHLElxnlZtpzdNWFmNTM9wfb6nM3yn1ItmtVEbOZPke8etiCqNiOBtUXhHV0HVXLogpnTISIDe+NJRKJNccciul6d51BipQPxnu72HO2/PFKaT0+cunIIthe5t1Q8Y9k0zzyRIJfg9+iafgu5JvNoOcsXk1wtyv1B8W8mvqGRoD2qgpe6Ly2EX4V4JGz6S5lUi11BYsGKPek6QkDt8erNLc5qxjy9A/FjYfRbsPlVX21KiFpChzU2qFn6X+mSf6OtwNVtLVYuutB67pxZ3kimXIfCMfDn2vg1AlZspeOk4a23UQPxe2KTHNcDIcTZa+xoqAHv3CLzUjom2cXXbWS6eWmNvcosu7hrTRQ63GC9CFxC3DotlXrkMxcoZNuPs0EqSTVZxIDO8mpPNhxRmJlJ+r1aoraVlSlISdg9ZUHrfT0urHyx39mrucWztXp033zpIw2n2Fgem/qK7HzV1PcKHLYldu9apfK48suXT7SQNshQHp/k3Vk7NM//OvYqhVr6CgMYV2DWRrEz2cFKtFaZXF1FCzGj+Qb+JyTe3XU3Gnn463g61LEVUBulmFit1Qc65926UwLIcVwc1Is+cz2DNSq+oelXbfq+xgAm31jDCPnULne6HdbyjUWpKG9kihnfkLpA4gNVHLpFr9lfS9wQvpsSLiRpL6DZ02YRdV3tgmoMK4vnfRrvOdmaPsErean5nYmF8sDikWmeY+JFzojcTkGV6zJ+fUJA/6WW45Y118+8mGHeElAjUPu8pfMQvbzCAvTlqnWB/Wah0UNFO7vBccdlRchiVrZYLY0ZTG8wlvlWJCZTXqEC1sC75Fy9bBNBOkmpqE0YfubCRD5hI1j1yFHHfUYha+Zo48RhXNta7zUmmhyyhLMiVg0w8VRJz5tIkJA9uuiGzOy/D4/HDik35FtO4CplCfxFlaUq8zw2iNhHz0ZfmICF8RrvE7n4nFt+RNIB3W7KPV5auCJU4Hz77Mj3R3V7iafbmqdTdrjdK9OqaNnyyUZ38zUrUVbWNYfPP0GSVApEWy3HiTMoTb5Ky7m941lK8hL1SBbZrtE259SHRRpK/6EVzFaPAW3JNqdnIHVvWBVE1eetff9uW00JT89roG1ZD72+geks9Z30jVAQVMXXGeTDTYpWhnU7I/5dkI2BNj7Ctza5A0K5oQH5OujxK/D7qIW2+Z8M8WA7mvVy5b3NbHefqsZDl+R05CHl2P5C1dIAYK5egreudX6eQcqaCD3mH2pjx2ZY1xOycrBVQWHN+/8T64kplXmNCMksVc9Vefocfeo2Cf1NTScNYFG5t7nhM/rPbqrZRLEYFr4hG108/Eq5cxkg49YzgyZ2u6LB8gRjOyCRYSC5jxPKYFQcqNOOUnvCvk5620n32EShvC5xKLEEZNJfVTWN7+Yp0pOtmYm2g8GaD7zpeCUWT+Pc99+p2/W2bh8ynLeWF29IdSG6HAiIYFh9hSnlOWs8wbakxx+9iS1aCLzJGPu5IKpKVnb9J4tbtR8COmL6Gfoh6FhzBemq55o/KVQcph/g80XgqqkL2rChENb6wh0Fqe6buHVt4km6HYJe4q3iV7IpNWk6osLc1lxhRHWgrEJiEOqEuu5Cfjl/o5f6W9a2uMxzSExDITw2bh/gZTkQjFQWIvRX513kbL1sx/pfwPkxTQW67xlIX+6CCFLs0sM9LjTLyVRIX2XUoiVL/fBNGSozmGBCNwsmaKkrfm2q/LZ9xwyzvnej7QV6qISu+PL1+ozrCHoycchzO/v62LJql6By6MBCd/UVfeLI2sDFidjrLwTXuq8gxP4d1wLma4Bm3FS8lPlMd5t5olXl+gqo3E4iicO2xnpR+cajQ8Gwmez6TYYA6aHkIC5Ao0Ld8GtQWb5BvTqQ8SQ46PomSwqXY16yTmLuQG+6Mv4qREyEM9tga4cFbzjqWeiy++7KyrfS9iLRMOuVN+HdR1VIuWmJCjV0rplMXRBKroKvxCmldlG1KpmkOuceftlnpXl1riAXPX55XL2Rimz6JjVn41v4YLrx3Chwy1QXy44YA2or8iP17b6m9UiGt/Uq+CR+Qj9Isc9XRqClxau9l9s62xHA5nokas9P6bShPU7S7+U5X9opHbAgyg8BEmRsLkkglkeX3Eg331bbXj5Ztg48uqqmn7Ix0OJmdmGOwcKqmfWq04m6oaP29TxYJfaJ+XW5wH9MzBFB7WuJfeq+2tan7wOcpf485Xqtjs8aPqt6q+e0tMO6UG5dyMHbGHm7BO3uuGR0fkmDnNjwt0Mx6KpzMFPhrLRhFNWhKglBNYLuRXmG3GPyD1KX8QUCMBmQ43XzKPG8ckk5jPVDeBWlKxb4rw2nAi6X1fOcv6jZbQrmxTb6HImyTCIo9u62NO9Qb946zE3t63q5Eswa3Yqc5mvIOMMNPOFxnsVbMnSjRVIqxOsUhtLiphIjuoK1n1ojFzC+6TVCXiWL+fE9dvV6G7ck44opFrRsfV/e1Y8N566OH1Ih4rNEdvkSOJOlBledEatTymm/yVY1oMVtVZrzCg5DLq/GWHFLaTQ+f+cVNso/wUqAUPY+3/kSIHkZbswX7VhEvACI3E//b6U3A1ct7VJ+XsUqOfLkv/7M3j2Utahs+tuCU1voxWYYKocMCjBTegS0pNogtnCWTee6MH61b6lgUvTRn/Hz+1lupEJr8yAqV2BKhL2+CiODTmIBwsmPe/dsxJuQylqik1vzSyyxOwjLzDL/FPbOGulw73wyPMjVN8/iZRW+NbNB3lFeltvk52NNvwj2/jZSpyq9hWZvBgLcvVOBvjX2sAXCze1SQW0Ti6VGtWTrM88Ieoti5cdAQScqRkRrpTzyo02sb1Y8mUoB2Zxm2MM7y28p7fAtqWLLlXbmOT8yoA3INu0dKb5NmYKuTCL82Nij+aENKQ0+lpVGvqbrFey7z7A0fag2NmeU5Gd+O/PT8sruwbBR7T78ZKc8zQ0ptWJ8/lJhpPvcfK14KTGzHipampzdpTuD0k/tJ8SEakusYw5zeoDW4bnKyRxB4T5prVG5f2EIbvOZMDmbU57GOk8z/QZHWjksuJGIIeYJt7T25FsvvyC+wtHSKfj5ntufskqWdkRN6g/o51+3MtZW3bHOHP9aQoygOs2NyzIjBeNS0ioudphjDHbtn37KiMTrqFqhh8h18Rf5V4hZ7uYrH2Ii44WtgwJ85eSR6/UptWxgVDoeuuPIVH2+Ys7xYx2U4Fv+k0RLt1hUx1YX9R19uvl4WMuxePmY+omGIb2+gFfAikqdad4xbQU2yN/p1xtOUOiIu7VNIhZAbMUuMU2N8sG9TnW9/XlCZlSpObMB8PG9gRphMoUOMxUxaHJMb+PL9tpGKrJZVR/qdqryONHLR/adMab6PghBQkDMT3mPkKQsbW/OdW9hpleKZLj2s5riPN6Lom3/an/aCu2WcNj5ZkyeORQxy8ZJ9sjoVf26Bq/UFzRa0xwBdNwhRkI9bbvR61EatvDpBCrAha2P8vqvF7mbh6tkbDwevOETd0Nvlzfw7KBZsS2z2kcZIzyxWE/e2vFrCKBxSI9xBXj/2ogrUq1EnM51ESz+LoQ+TRyr7iVbqsd3y6WTw9Em5GHtZlYdQY3Mbz0zb+JlE2AoPsHsSbJwA8au7/YPOPWe3Uj2NpYyTOZvuVSMYjYqjYPyJp+ZdnPX5zjNWqRjOjX+wf3BQy4M1URrBbCz6Kz7j3nKLKDCWkE5LPNXXdWa42cwlQAv80w0FHlxpFFy8G3iNgHTrrUS7oY6y/5V7yxmlzpIqwhsv3YgbnZVDylLlKRHNfWiTUKf/r1ykdzJ38Fmdsoo6rnHXNS4pbldVq/emLE/9an3BucfPbeVjdXFOL1FhrCcPWl8GfUefqbLNlGL2+kXce5/P4n25PL96qCO2KrKheu2S8YxeduigF754FbzUoRgZQ5jdkwpzsVXRbmDtZE/CDmpwdA49Ds9uPR1tTU2FQLqSIA29xCoQ933EkHtPyGEcPNPF/qOcu0wXA133+WK63ba7MVCkMGpLjxXDWRqLaFthj5ANrKJvVVvOGPi2qRVxHVbYuF3SbTfvBzW58RkGGtusZ5h7Z+3KVb7mPZHvAX+Xiw/7hgdnkDKe71WdUSZNQbUmkyUyFstwyk3PqIaHs0SDh5RDqwA6otTF9Q0gTTnpcA+7VjQmmdzwui8w+lwQ0hgyeiEqifbEHinswW+OeCNSsBJ1wbwuXKYHeZX4wX5j6rUa2Ffmr7fMZQ4w4M12EDD+E+LJ2nEPxMWQ1hRtWPclj5KxMXFRutXvDXIVc5f795Q8PsY5zru0qrf1tMvyLZCl/mraubLeUxi2l+1OOMTjEbTeH9363IcAMIrnaNOtkBwtTic6M+qEvy6bCvqefKwlLiS9T056lnTbzysKS1M9EhLeDjIvpDNiS60iDk66jiBXqzMz6xPLoU+gNB/arOZJbrN2p2twsylfeZ2PM2gQIpw9zAz/hbWPdU7zTl2blWoNbqjeUKlx11mVSJe0rrKI0WgRgs+9n3L6IFzR8iQyh9a04zpyDPjIOkbSC2lIYsIITbaRcCRyalPt9JZzKpGUcwyy19aWbGzWDBqfUy8a/7A3RtZ8v2hzutrYeAqhMaYQxOskf4t9yLNJIfoeg9bh2tKHPrAswbYqiLh7aCQ/Ovkbf4DylQG2Eda8tEwX3iW3FYflboCBn5uIY1f8c6NKP4TdkT5zMzPvYEXB3FMpFo+lw0AxWJB2GzeeV9eNXgPz723FFxCHXO4rGc/rYzuWcdOoT5liB9GUML8n91K1b7SCYx0vaXQi33D7Ipj3L3oUDnC+3pMPgy53Wx4Lvuv420xUMXow1wrx2Z6fFp78ClgQ8P2JGnKfK6+Lfwt6kxbcvQmHG0YAj0qcbciaZAXh0IS2stHh2gAaQDpcEYpaf/A9BnrIQ/za+83NYT6chcW9q5NIzKxL0emUsgQS7kz/LkNvnxaqtra1zVGCba5vK41NNfqLdGGyZz6FpW+d47a3Kpy/952SIbkjlUI9Q22TeRyCGNuKwLo72Olti23i0V1NwLPzQLtjEZrO4PqqGmSoQQfuOzg6ERCiNIpy6Y51nlro6mlVYcmaMlSbnamc21xoaL1nQJII1j3Gbzhh0nx+cel1nqvQWI61x9QIGyPnnGi0KLFj/qIuL1nn2ERYKBV9vtCWsR05UJQtyf2ILi/dcI+nMVfNNA9l+vT9ql9bLi2IYVxJNLH9bT4LMMmZaIyx6rRbNILUGBf8UZPlwuDtTWoLfbl3nqsp2WX9wJti8vD8NtgvctOPXDka3lG9CoxVdW4KQphLaxUq8r5ou9+3VMHDeEYpRxyeklGV2Y/OHotKlDXpdvs70TeCPqvRRjIpdqynWM0PT3j75JQCbWX0+a2u3aQ3dxGeePKdpXy3UWC7QsgenO9SfY1576zZZlO8E4RjRyIPkqjDyhQHFZd9hlU6dvWsv9JgjZUJUdZ3TmqraFqc4DJ7K3T5+76PAhUHtiVfe6sRX4o/qz6BPYivfgo2uR+LxDrYTskKveqCD6Qmrs0rR6gtZavf84c+1BG9Jursto2wG2iDgfAnN+y3UjXWzquzEpEVpy1+UxQnDMBI/smPrR0qU2pwjHLUm3liid9ySb2fbWTB8FF/8ZqqErZtjR8cZ9E0sgWbJpbmWcOcQ/EmxDqdTzs19gkudK9bO5MV+qK+cLrNe3I9KSf9ezCwVVy7/gqzMiAVhqNm7b9DZ2qV7VXoQiE4TX208SwrFJpqnCtGl921SxfGN3z2nmAHm5QmZmkhPEeOreFMceYRHq0jZrunOmxZtB9eYGyNeplT04GGTDVe2jQKu/ya159ic/QTDQ5K/wANVXl6vlxmY5j25oV0D8hti3KwB3psgUGsULcjdJ4xWUvAbiqR4HbA+XRtZW+9foWnLlhkWjvm45aT4TkOulWudRhADC1MImDui4PRsx28lP5uuDE51FeBtNB+rCkasx0tpGUwklOkkogb1oPyjmiKVvd3fr6EAiJqGlnGTjcOcrAgEjmatcET2ZZcE7HhHbG7QjxNeRxi9I1G7bKvxubV8xRmfnIiocugVwT/ea9Ck49EM89vnNaWHVxo7IxuVkBVkAnNPVQ4atEbit9aYQF+D6800vgXHhr541R1By5lTnXa7lEYGpbOSjL/dtK2e2M1+gmPvX8+RRDJP27KHhuNqBvEA2Zjbp+PodWLmMuxpe+0ahzoQNePVXrMle+5CwI8M+WrIkb61ruuP/JukB70dH4aJw5E3GMzVxBv+6JcZBYnvsp8PHEOvp+tUp+ASCsqU5toC3PDsPtchO0MaqKzdPKn8q5PU3yhRyGNGiLO5fnctP34FZ/t9vUeaxAi4VooHciwGauiu1ywrhzLYTpvNDtXVt6lkfwqW8qDOqFdu4sWrkcUkoRVzY+g3I+eEhZMXquBDUOuI3gx15uSmFqh7rm1Ixh8aAcSTwCG3pl7wDiKdYJNZi5U2X/BcBGGkkdrmJCzShWyw3nJn9mcQlbrNw2So1IS/mYvqhRzvoFuWqyEoNe0mhibXb68xQ2mK4wzOzSVSVSyhpgpEo3OJje2L7Mqe31PR9wWSp6QVq+1e+xzWdpY58rtsw1H++8jRE3eVge0REkGJKwTpQcvl1MZTFgYL4tomtq9rWEtmujtOj+Iygs04c0E2yeuTxNw1IbqdVseDy/N5HX9VlKtomnQOGEil3Bsf3gbbNG3VH15t05SGBdwOwJuC6o3/0+KcdqsF2PmSSj66dUSWCpuloIKj35rNzani/iUnpiwsH9AlFrCTeV9uegob6aDBmsoy5ZQpoJnslKre6RMjT5qOJIpUsyRUVYgJ2n2Jkfp26+vttyn3W7aPAQ+f4m4U/SH6kD0NXV7+t5WGDeNZKZbOjH7LUmnZ7ROJvy3vcQLqhYB5/yeZymrZY0+HLfZk7qIQcTIUabQUHeucxvHggpIR7b9O8w102kXYc09TDm/LbQcNxI0OfGQtX2gb5gUN3o93ZsVv4m4WaGNr9qM7nEqTvk1fbYlik1N67QPMTWl5yflE1abSayQf7Gnt4hRdY0cdXQlWmaMcurxuByHPAr4Eduz2akzVW+AdX+saLTE5ymFQLmHNJHTwSCzXqIfjBRdI8tumvxgfE+BdZzPv78OZrFYjFowKp5giG1eZI+n8HgrZM4/QqjUZ2DIWGewpecwfVizif6UroBdetDW3MWR4LDaLoeI/XfyjhzvSnL0DWEbzVT4maVaI14N6xJSgv6OSH2sFEsWfD5Qr3RBE9tOgeDJanKpbeoUSr1uc/M6nVAvABdmSxcLfBWpUDJYoHWZP8UT+pAhfmne5m+ooRucUfzqB0KIC65jr13+mlxIOXWIUNed1gNWV2P42E9CtFPpdte7cYukrjG+q1G43WPOQUEALWtWvS8ltHyvRRTi6qxdZfDWsacYk+XjF4jZUbcbkYkZ0Gu4WnJDCJdV3QZ5vPr4T6WFTRIOqyENMU33L4Szq7CjuR+2X8s6iRflFT5jqFI73ecp/3hsSn6sG10OasQ3tFuDF1lU6KtOJ7pzFhueCBBYSRRDSbxdi5J4lU+WBn5wIo+pnLwz70y9yy/3euzKUwfSnM5QZZIuYQMrdAUrN/pH4BoZ8eBImTkBohrUNzw6XgT7TBeDm9DPuYnNOfURjGZJRDOgSpU1+4lyTBWP4T2qvJk9W30lF/fNIXfdDIecjjXyqBwemuu0sEAypLJ+dSdnr9WgX0Nwsuw0f4K43ZvQt+YWyqXdlPRE/VszoNf5hMU3OXOPWW29uwW9xTIA7XIez0p+lUivnrI466OAXpnRisJ1+mYq33vdEZXdoympPBwjb60mR4+kGOxsVnGPGZ3dPnCVXXmcRjjobo64uLx2fwFbMeJQHH5Rr2uxMiN8P4lX10nbOm+ePaz0SsQ3OW8kFSlRKrXOUTk49VUlHNbNryN61LkoD6Ui75Gs7XDVu+MMWh28ynvOucE7ycvou3wj7DO2CATOR9UeT7ZYGBR8onGbMlz1mt9U8QxHnEXTC9+rs21+pr1Uftr+aMo9GeIFGTGUYA9apR0k6nvIXAsVNgxMUDBolWydDVHf/oQ+pzIXeT7uNjUtb5LnLZCN7lMsbKFccj3shq4vGI9eRjbdpUtdkGlHkpunih6kg8FyJETr3bPrgU+2+Pbck46U0RN+Sd6VNcNoGzTjXnYyy955DrKJTcuW2r1W3bgSi4CZSWYyblkGLQhKHXmNwRQ8KE+JXIhoX8jZkmcurFVoGjDD+qoOR3lXUUN6Me49djhZTGkl1Qg+HponW0YpM2vmeSd+MBenwIXPv5uN3pPltrCebMS8Vw4+/bmjZVrjWYB1ZBBrceJLPzU3dAj4SpyuzzJAcfjKFZLeYE5CtAs5cjopmcXeo4GwEk8aCtsqXlw4LqL22S36SBAzLCaSGQnqPL8ib01TrOX6296o0HyDrJrgRbMuPAqWuONiQPJ8vDOXOqk1y4mjdNnokJs8dUouWdhup+uFKGKwyJyaBzGFdm64eL8wXwG+/VR+rxZEogn/gRGZW6zHCFSuf8iQTy4677HDLzhoJpkuPU9H7GlhwO5UveOIHd+ODb03SvLjgXPOPSK1LplH9uxSHU3y8bU9cNE08f2Wvy85Z0QlHrSGn9BYTuSbYSgAmIBpwRy2cGA7foU3LaipU7umtJvRjKVSKxO5AA+vVwfZoOruO1Gh8RyvL2P8xPVyvnUAMZXCnhpOe6td/UYC7E4sFUc8gzkZzcNtejT3LNz0yGMT2ujMtPDZue3OnU/NEvVgkf2fZXAYnDyoNnzYJDDBmFrX9kEEl2UZhZ24DTW4DbJfjXWdra+vHZqrbWXeTriSiW1IO0Ic0LajKFI2dzyHYn2ejh3RLzHlHag5yApa6fBlcdJ/14+ankxxGWn8Ryo8eWqvvPz+fLCDm7diT1BqYAT0DMfJNuLndK+wVFMpbuWoK2gvWhMP4nBTuKwheifR2HiuV5qVC3GujyvW43XWa0ewUkCj/mu3PI0bmyQcw/0TbzFBXNUbfBmqPPtyjiXVE1hh0NsYc42P2luKYFt0qkQ+qCVHWkB5N1CUX1EYJV5e6nlXzEgegTreVBfL1AT+up5vjpnaLPXsuiUICXut0lJeV7hOzFk4WZ5yVhn+awPXOrVo/4+cPA6wpCbdHp9rM4lOgzeaU3YwuIxr9/p5I5FcV0U0ErHfEPYyNxo17Hu2Nh1fb7KPcoaTIQNBODGb6kyURZMvv9wqv4/mbq8yWJlyyHfcnZWPplYlNgyyPY6XVUj84rvRCaNdrh6Jsik90c8vTVMNHNce1sWeRShIzS1V6/sjzUvdZG+lV4ucyw9CLE/SWJg3pD5UJbPTkFTUZ1VqS2cstLOYkkKWBj1Jwr6UyHOEEcyvoG5GbJQ47EiKU+vfoJxqBFsuW8t8fbFbS5X82ti6SAPlkBcWHO0VrLw9t58PFYs4PGlJGK6NtTUWvpuAIJZBNDseqNnULnWQjm+tiuhVqhX9Hpl7FxCJeYEcTUb70B2wUSy+8olPKCrOSoe70eqo6DDRbiLgLXhh4vsvUlfwln7zej2WSQzBv7dOf9r77VjvaN1ytHzPazxmPU/Ygr5dbzqX8U3zvZa4KdYbGgYTGMHm18uc0+1G8D7vsxXRPKb1FLAq5i1fclrsFx5nuDOQ3Kmqj2NiyCFzdd1Gv8DTPJYd7l9Z6k2f+Yg5uyZhTUFE7rEc4ihXuPES1wb+hJYEG86VGF5w0lbJOBc/uMFpJGstP3r9Pku6Q1s49kk1XNM0ADhipoZ9U1dqy36Hiy9CEqxlZGu/0UiLjt5rHw6er0pZl8kfer2zVj401JSADGkz35taAXOHO/bEMwQ/IfEweQvQrXfL8uoyp7Qykfu2+ZvzJztYEs9vn5jXRnjaNw/XQj1DnBktTuae3Y6fPEpTuPgTpvO9uR8aUdo7gCBRRYaHbLAiER5wfOKpFscBHlLJN9dtPnIuMO1QvJd5nrAnl2TpT8JUXcExgPZZRbDTXAgGOeERzW50NqbvKIk674+XmPGPmgHW1GUJsb8q1m29tgfYfiAqnDVS0I9mWCkMxc32XE6VZe1xjTKdxQ2aioJg2DmCyBpcOi3xaaCwq7GqpDFds7kp8cWHoM9TekC3TY39mzGd6HpcDArLla3NMg4X23jvVfMKcU0HsWRSURcoSBjzbAXeHU5xF65SOcJIS80ZDVPpMklS05RHPeN7lq7RfXkazzPavEx/y2obHCdotPhxeewkj0YkZ9M1rmsQX8iQ7LpeuDRS7C7egG3it/LyZbTrFxdSoe6axzElqcpwq+XdTafHFpsDDo26CBkXMsS+9Mu1zrLIpbA4qTw/1DRrpU+Q0T7QmxVjUvJ3GVUdHpqNVnwij6o9YDl55/tNHOx8W9em4fLXZi5bMLuuXWRueVPIuDxz9UUW/3ujr7Ru6o2y3GnhGcsYy2xSczjUS2kADlatSVEkqRVvlHLZ8K7H1eqMSrxU8HEzHFHp4w45EPInMB1uihvHgpcJdT0fdsIQW02Wnj2qY2k5zU2/ekt3mxYMqs8MbWx+ss/WGvvexYwLVfk4Fi4whJqiYzoV99U+PVQ6EfTHMOY04k9Y+JHY6NxkceStaaG6DYLXBtXC/0HoPu4xHl7o7hk5SfI362DynEfHqlf6P/1OkXHguVPTvhEs9aaPoboR/p9+G3b3VkasQ5adnESIAZ5k/uw2BoetmuJW0GuR2/7UKcCcvbuxnFHpyIQ8zbWh/axAn3lKQ+gzVmQ07FgXz9g190Qc0mdnc51d6QmngaYcQrC2XEdeS5P1jkc2S5V81/bY7p1z0m81hCGHkjnKaHul55L6J3oPq4p8eJaklYtOL6Cz1xteLi0442fNhCjb+R6a8nb6hVhreWDD0MfLivDR0BZZw3UZKjORTa5seNtvNyIDiEXeetsy0Fxc0CTqchJY73axr1a8rOG1/MdfwNKDSf7x1MBNfmukAOxhYsjNWgZ3PFj2zDP3UNDSfc1J+89vh3t4cF46zlhXW31e6U6yAyEWKz5az7tI0zDSLp5JR6B1TJ1stB2IrqrvMPv2PXmmks14iOWa2Rp+m8jBNnnHmcIaKwDTpyX74NMtBPkYM5CxDjZklGlOghQJdHL386MwQHhsp68SWdfmKZUkkxvacGIulB3itBS2jp2Xk59zSPSx8MN0UNRE3dBKijTRKriisDKk4UL5FZElH4tlAWs1oY3OLoged81NMI95tH/PiuIAEZCtT3NlSB9MXtMIy4FsrVw8U9FRJiTgbZFykqxSDT/KpiHaFe3c0Qqkv2d4blxnDkcPAT6C+WCTvJvfOJq+bkttdksIZsuuc8NV2kt6dc8XQgUJ0Y1AkZXNzzL/eaoCFAk5IDZ/og79T1MAOVoOPW0ZxFVsYeBA7j7/EjEbYfBuYZGskCLByLyLt1lqkETDJzNocO+JF6m5NQmvMIPb7E/MxmmduSfX1LcG55CbyQk9voRdbU6YlPov9wJQKYrozqjwsdEbLxJsr429HDx+RqvAody3DHmpXLkJIZ1aZAjvkxVP/YJBwh6VrOU5HJrpfVaaypYNxJRejtDGDTz1WVIWVfxpUYh6XpTAHh599lPqFF7Tpynl3A6hwxl1FmNRanjQANIzXLGwoZlxyoZQT/GExAjaSz82PMXGJKhDPGoIJURCHrFpspojSgm+hnd29Bux/w2Vpf9TcMkgMKBFTUxVW89VsHK0G1oSaz6qKo3dR/Py/plSAvbwTFeVQPHkyVRdQ6oVn56cRLY6rU6rYl1MoE03EZIm1SEaLWoTm+siWq7VLLAzJJtvQmlRKTqT3p13t5ahS3PeiwgD/mS6El+UiCiMdcSGHoTomEp5QPAVVf9GbcBnP7Y8E1ueW1uRFiIQRTsvT55eYtGvt4ZEqp6gUn2vnYrxiY7O0sdESs6Z1oXa8RP0Flq6qj3sadYVWOmBeJRBbKM3+oYNkMTFVozBhLougxWSkNI8gk6YtSt8YEDpOrqE54ueNIZIND6Dz66CDuwsAWYPKn9pDDiWzrXUgA48PzpWeBxdKn6zI9tYFCvglYf71bUUrZFqeoEQe4JqOj25EbcWwBNqDBrLccseht+ags1ryxSzdNxA10FY2QK6zbPaPJYD8BCRf0XjDzK645pKebIz9serbBX2ce6rJN+3Pch63qh95XgTyV4NR4ObO0PovL6XvPs7hUH9780JTl2/OEesZv9s/U6g64cz1FgSqrjsXZhe5TAYpt1eg7K1q6r/bBntulr64LXI9jze8zVLs1H+poUrNxAahr6ny8n5JbM60B9TzyqaOOkUzKrtMNqhShISz0lsV8pZDElvNlCvq6czV0UQ1otaDt91F2UvvUWJvaLG80dwlfsbS4SMFPw1b6qMdK5yyl9LqCVAXvgiS0MXCNiw7z/uyls4SFAsnhadZz+GyHuIR0DPgjNNjlk++e2/6aYRrxKZ3JlsvJA2TQb/b4e48GRkr7SebHHPL/smTj29i2lL9Nr+fWRNjln9SjgUwHWsF93JnmruyAtc16XNs5NzvG+dUi0a846Qjjss6DgIyTKxmTIvaXO3Vaio4TMZW6FX0ZE82R6DwBWka7xsF5Vu+i6ZRPPyzKBvo91n7otkrSyCudh1s3gZ8SVehRxDsKl4Hzb5SYpFr8qp8YjyLhh1lQObq5DEvys4vCYpHWz1tdbrVz1z92bG/Ep9d6xwInE8q8ieu7lzS1MOnYwdVMpeEa4pADh5M0B0bVF71PxLc/vZ2fkupMJyXmH8Jhk1OEuvtCC2SD0z8kuzmIVsFisdyxJyZ7CQlnCUoNfavp8qCv9wsJ55MUPGSyFrXIZeO4MdrhdyHqyuX22VBWpdRpT6z7fa3S6jX30uLA73cJNBvR6L/y3bMDYryU6NDM4hRPAVbW8+76XIx7dasgk+mJ8UShYh+Qu+bf4V28f9Ryl3i0xry5yPOJFKb4ecRlcladUNlNl+jjZgDU57FDquLuSK/UcF55qrrMo3EFYOv4r7rlGlrz8Non0OvbAbJU4gl89zTLtub7LbLZ+Qoq1UCnhCO9Sxej3BpSB7ko+UPbUwOzrhTwGxnKiixyeQSFipYc5SHH+3z0ehqk11wIe5gvoe/Vlh4HltnNQ55dvf1n+K5Uxw7LUsGwMOSk4nAbuyxSH7LMQ5ipk9S9zQ/7o57XD8XHrUUrYEZQh2Sx4pnZiO+NhFguRMYY0oEEPKFpGq7HYwMP4AEakdDmu1xg3+WTWgjWjEYm92o8w5J6CTULsdDl1BckSbUffMvp8ST9Kz1xzyDKaWmM64iJQ4yl2rgXF9fpaVclnuIAkSK+ima8HxCd1A7e1cQHJs/GniBFnz1y92evwQ/FksyZCTreCqqz2q8BuBY3kr7fsHL3raeBmg4LSsvuLcycw8uzJjuk+JrA/4caAPUIy5Zw+RoZeagfnVDExMtNyUnKQ+dnjMpzI6qwcrX3tPV6yvtFkZSygiQrgshHdlkRhReE9jgm2vf68HGHgxkHdf9ZVYF17JnKsbarTniK+XoU5//IlrUNJPZvVNH88WM8VLwFhXovPbvQE/OLzAVLnwubIvvKPw757BRT+KU5Hdpsq0NPwqf9tO6SFVFhthLrzF5A6Xw28smW649VFbZk1KmJ0Om9X/jWtsobUecwXZ6xux1cch2Q+phGn8Phnpbq3QgR212NeubB2THo6IiBBfs0j7ltP47rHP3ctS6EbqfVyhOz50btorBmMx3Bq/Lzj4sh5qxTTeXv2cHVktcFdu4QLW+VzLketu9NtffiuMFoStkejIbpfKSCbMWVfVDYLyEDi/VcRaSuP3DYq2QAu0GJ+3MWIQNGNJYJNXhYJKVX4VrBTjQlMIvxktSb6+McBlOtnpFEZQydZvdmjRmHi3BawOI61nz5Rzz3uMYc/zqX0FmynRTjYnfM1T96HU+POxSVMZAskRM2MSfU0QozIJQq84szAo9XJfph5lGM5ZJydLz4az0m6PfPKuefPCyBmmMFpQnhkeYW90IFBt2JFOS+Ucv3HadQl5EfjUWeiLiktibGPrgghMcNy545qn1FIv8ZCkLF7RzBbOXoa1VjXG5WzMU4sOXqNgKncOrl+1U1RH2aRJYfxNTq9RO7sWDUqLpzlZvwcZfppOVs8IDVkZKkf5QX+l5zXtbQkdrfkazIyLHaNv6Uosx2B1NNjF3bpOYW+v6PjRrPK2MitHAq5kLWt65Yn5y0B00ox6ARbflMUQuTwLIzw2EC8dimdMfJ+Mct1G0a0+f0W1uuMiy5omhJQZJOlmKo1m0Xgm8zjtR0egtZIJd8uzagBbbsL6bR9Y5rrGg/Dym1i1Ewwy4Hh5I4q8y46Ja8JqEhDQQHSEYO3EfMuSuPZDF88zu4Z+zE8vpLlNuuweeKtZCqZXk71nv38zd1CPOqZ4qPegW2SwXeHRnptPis6jBN+Zt2MZEKHhbbMQWg0XDj5L728T9jPmroyvXaQ4b6gsz5Y4aR0uhjH+62HLyDB3/gx/fO8x2tq3MLxgt/jbddjRF99CSRnDakBMhoIaHmOI6Hp4gSARUq+/WFogt+6s8/k9VSR+kL61aI1U0PqX9gmZ7L9vyZ50Uzn6xjFoN3LbZfEZ50gzsmhv8pSM4MqKGUv73GvPcFOcKfTavZpOVASiHD86cFRY8Bn26Dy9ceJe17U6r7Gekqvk+zdj9rnSn+NiS1ctEMTXMp3FpX+yb7Qou1FHV3GUY1W8NUI4GFdJw/sxqvadeWv/TVeZV9mIAEvz8yrWa7ruFN3Gj+WZ6EKgdIyWpnHEP7/tuAuW+tjJeHmyWzWYDpafjGQV9brgFkIvMYVwDqXXkh2/jvkUG2hoMITjwcglpOotiO2ZSR8tYY8xhABWnCmgbm1voCuAY7cbX9Sc8RBybrElFMoruIB7GtRVv9iuIZbKniYv0zHeitw8zjXOo6QirY0lAut+kRXNYlHGnVdRci6Pe2mMxHagi6jFao4kX0GNwxUiLbN9Qd1Om9YNPpV1fDfmHn6KSmtPZlyAWmxJ+RcsHq+ZO1TGnbCN/QuOWQYLIS5dXlkm8GyD9MAdeUslqCMKc5srI9WY9CIPVDC86I5DWqSxTm4B9CXznJoikbFsLZNv2m3em3S5rLH8vskTbkbd6LyUaa0NmfMcSU8+j5e1l3r+WsfdVetXXZHjAEXzBYDdTnBJYjXxU25eg1O0e7oXu25EIlt+ibwiXUFNkX54cw5uvwx2vqrNDDEcvrwcSAHivma0r49fX09urmecOObX8hcOaBfcbno0EuAC2T1zYFrrlxIJlMOxvju8JO1KVuyBsdNmuDdOJcUvMLzgGUicT1WPjYrU+dnmTjRjkBB3hhcThMLO2MnZQrUG+oEeqdKWfEovUnjmhlsIRA3DlgVwhI4o4XEX5T9W0cjzgPyhgw9QbEM4FHkY1xtX5U0rlU5+uzGXgC9Mcr9aatKoVzx0PxtyFgN4DIeY2VoeKRK0iuvKU/MiuuYAxtDQpXUX9GaYMGp5yk1q20n/fxdf9bWWSjDVJFRZsZfgioKgXe1aLSpQzi5YmHGUz8uCioXVCBVlVANrZMpTg/1oTqjfy30rFDeKvmx8OmMNG9jUihT496lzFyTna7bOd1R6iKGvqV9JWSmxzjtBBUJZIO4w0J9IEDB+T8EZNRu86hNVr21MrSfVllR53LOOqhokpi1OVoPaEwnDIYt6Am6PMFISLqtfRC0aprpti8Zw0JQ0Q3T83PXHPfhkmyyLHzaKcyf7ZWR3rbIUIlHZ5qtvcod9Do8m32u9C48PnXsH+1o3jAghGnTsdRh9HDh9Ji8zXjO+bMAIvXqvNzByHgs8zYq+t86K1vgkABuY8/wZExZ8lX5elMpQ3i0hEroBn3XCYJaX1bb6napWb1x8Su60FyVtXmabzhckZSC2R7A+XLb69v2GSTWPtdsQHZH0EXCnhuIvst2esyd5aPiiYj3Nh3l3c0+yChw3OxeSoIn5+SjAiJBccfbdqX5bGCGEIf6jPFtczVcHfJNZlrPS3S9Nga2mbEwozK9xScgYkN79XU8lNhjig9aJl9Jddg7q5jxkREpLjCisclUVofjAGCsRFXLok0Zd6f1f1ggxc/cWjGCfQhHh2ZPmTLEgUWA+xekVyxl+rNERHMhNdzueMhIOJmsSP20KmpfpTBZOPH2HsVstvBODTyL720xbC2Z5o0hIkKVrhf/RW9BS+ouiOMhYc4uazn+e9VUKGGF9hsXmMLWCGxrmBBJLslPsHH7Sfw91sHV8QbYrM0lqeg4rnfly0rsOHaXf3OpVVmKOTK6EPmrZYHCYeIzPbImdDpQGWtzLzUf2iK+gFKi7Cfgexq7xs0nWfmi8FnEvAbmWL1CCeuGgBPvee6p+jPhoNb+yXUubBnfyLT09zRiYeDGJV+DyVEzv8HXzYG65YT4pOtxFv3jvHdkZoc+VkeQm/EmWL3iHSCCzeg2LTmOv9y2c4Pt0UQO3jb5h4BmMeEs+kQcCN+sijj5hFDWfh8+qvbBjDL2ubZnRJO0InJ+xoPU3lx1esp5k/D3lP86CtWlz3OfcixSrS41alffxXJClhz4RW/kW9oJQ0JPsdAfWP9V9hK0nKYu+3o58Z7uObvY8RAMhMKKSeNU9uXw6IwKffW1arxM+weq5G2+u6122J9p+mGg1rdtPrYvClzdiwC48Q6oaiCPWRdw0G32x3Hlp9NUR4n6enBFTHGdJ9dIbijzFOB7NSWCgjKm191eUijl+kUhR8iUrgNdnePPKWXUR8bOB7PDFOgBYWr9ftlG7WPk/K2NPj2ZEDiM/CRy3aL9MtC3GVd7PxzRpDrLepNysDmSvBj5hMvHOty5zDi5qIvodJk4z4VYbnmNRMJSRy519r9bfzXuc6NdDSvvunMabziqRF3pXfb62ITPLNgYYT1S8fCuczXYoTH7que+tFjMeWBkiv5CBrNDUrw8VTfpurUksAHVu7Z4swjmTxztQzd6TxF9ZdoMDWSfDOepJnvnusXb30kyZIp9wkRjyRMJG62Bq4m1dnr600jSzKlW/eJqoS9U9qZD07yiA51hJj3odvdF+9yd1ITgikeWcwwX50it9ZbssaQC1RmHzjnpVZ9CNQdjVX088XGgOuT2SArWqEgnth0Wq/TrXbmXIHS4Qd4iJoOufavS7yFfKrnPAWHxqjatcfIZ3zlqVcakskjs557LO+jyx39J1SHqZ489pjb9O2hPydGDZYk6r1ALCGZbbgsiyimiTHaGXulsxe/YUHFhaPliddHC7JbgNcS2vmkTHi5tne+sXHDeWGN2XPZ91SC5dtK4wmafttG6UlcI56zDqao1GOf6Tvy3y5wAKSDSebFX9RnH6w2BAsnRfRxuailA6joz40pEwzCsVWt87YiisNj7xGhLwry/wfVDQ1XeVdPILxM92ZlHw71+BlZ6mMzdsuV5knYWLWDWmV95Qv7/A8Z5ZLuqrvnjwfU1fFzx2o5MFwfcvdawBrUHgYpb8TKUObEYdP3hJA5IOsYk+aNo4kIOksPGTmjGayB+arFmPhtkozWHy2lGf+4R333mRyadVbhYyjGsvMp5XG//VujJhHnfA0rUE7YBcbnkgEUnXIdYUkbFKRP9s+uV5h3BE4KpqVoyN2OvQ0ey/HEKaJViAOFBcUkkZTsA2cHLH0Fs571xtg1KtnIDIL0nZ+XvLICX6HVut3qS8bZbzG7AtiIKRqnb8Ej+TfdXNcgG9vERy+hb1j7nKtbtqvln4lFAh7fMIULFCn4pBQu1Kt058sGwzVgnHj8yUwhiyp6vHTH27b/VdNWvW+kvy/L37GPCQguxLFqHMaEwmS9MFnS6+aZ/qCVVqSUqBw8TPxBvP7kM8NrAl0jYUJl8KfcHCATC/2j1QxqxBG8TIkJqjt7vzKBG5OkNDwFl7Qbbqd3Rl2uWTx4+WUYcWsy6EE9GNngouSoUPmafXdJGrIT+Fq+q+mVoVbYQ1XXT4lgzdSgun173AzL1Z9yWS2VhSC4lEvZzGn39YVgKZTFhOT3GK2DdvcnBTUCP0mLCLKd64I885ECXdUQg2QLhOhx4R1ynOxw6RFp5rTpPQkHTYcXs3Q2MvSkBwM3N9olQI0VPhRGAfa6xd00gcxE+XccwYy2+TmPKdVHW48hcWqUcq6z5wj3QsUVrYT2yeRckZaqAQcM6EDlaQiZbTwOsoeEU+iprnKs+0HYc4tqowtDubFB6NqdjwcFA6+O5Jg6pijQTuRaBRPm4oUO6AbqWvMAEDUweg2TxIetmxyuIOCqk9GG2fJtrMToQOWsjUAM1WinZ6wqM78Ind7G5sddPHMoVXkn57l5NBeYyPQNu03p3dt+5wXa/RYs1WWMlUPRLpnJc4hDPxFCa4Q3BveMR8cXnHjkppI5stICd7RrsiihOTOXs3wx/ZasGTepZyoDB6bfgZcd2SLU2wKjgTjVQqdlF6EuxBZHuZ4r38RUua3oBN+EylfujPWplnlZ23SVCwUEY+mcbMbjxryi2nQ/X4FXFVjnNe+LlmWdcwetyWSrGh7G+EYjUugBibXUyGVI0dBCKNIHOiTIGPE4xRym0+qsyiTFNGIu0aA8Yea14aUuGlQ7gh8BxeZK5l3lrNUX5vDIccZfWYNrhILZ9xFOc3t1IItI3Q6LA1LpmdZfgyN/wvUtIVOnU80H7gDF2ZkPE9eJ9yZ4xHTa+R2SmdG7dPmaGhLys3sm6mbb9wZoh7p10vv9lCdK92SqoA63dHoLdTMUQU3T4ULh44RBJgtjA8lUR4eF0Tao+pxa5PMayfNXSYwg1waaAum5yftEj+fU+q8IItHWqfFq3GrNrjtk92c6fg+27eO9lpAfYNKnS/2KB8u+p2xDvsVQ/8AmBu7RDg/tH9TEXaryymGQxUU60oTYEiHUFmvsqH/C115zdXrrN+G01mbR8Qgyq8Mo7lWaqCPot47zDol2XEJ/ZV/Bmrbq4XbY+Rqq5hSYxuKjszuui2W5fwUM/7WVsyXqM1rHt4gDodTzApHpAgv228+wGOLGtWvLf0TF29Hvdqhf95K3tcs+42UcqtVzt7rilieG6fkHhUPhdqaRwlHl9xQ/usGBNFKRhrJvccM8SUr1MIeXHaEzhUxr9Mm4F4jk+ZKo2HJM08ROWleiUEfWcsQ/RUZT46DKZkXOtTWrh6fdz+XFGsGRjZzEDzNVNgMHRD7LmHXbFOMlDRNiWUC7LXF1TpGi2ZUTEgAA6OBaWV+6UbIUgFR51qGcIa2j62DTUsiG5qhtwHPbvT8+sPfg25U4W6Kbtvs15gX9KfOdl4Ma5oHIbJh41pV5k10DGhe7HfVdDPxNcMiVoQTKRt609xNC9ddYSw15p/LxNDNCTTuB909Ve4oDyOe6G2IcBFORiXwFB6AhbIMUVVnqYDyswctkBWNw8He66wa7xp6piRf61Kn4eBf8t1QaK+iHD+yY2ywa+l7k10E2LiURZkiXxD10I/fi0mK2gaSvEfdvwPtiAWjFhc/xSi2l8Wf4qT5ls27i41MEdzsu5u62/eRm1DIimWxhv8VHbcgUtN80Dvr5LH0lPAHJsq4dqueRT0qEfiG1enHMWugMj9Ug+zAtPxbx7+pp6hXV3pUSqM9sBVMOv9m8ruhC4pPTqvqW5iqEoyQHVb8H23F6Rbe7DcqnkZn54KungubU3cWS8wMfU+hCxW1+HhyDxep/dZaYb380PCXct2kC1W+LDbGlNEou8lM7MvJz7L+SGCGI6sfnNuJykYzXbBlY1KRRq18/9LyDc63Mdury74zTNytu0izg6zXi7z14UM8d3wQUlJEbsulejB3L8CAj5Ql2K2B3eGaTHxsv6kJmo9uWscR1SlRL5jU4cam/TV6oQtv7E6Ux10+t0kziFeT7evV5PPK3Mv8VTaAtrhfdlrWo3Pkosl+TIod07vsUE09+wt1y1FaHvLU4MusKR/qfywifAWm2f/L097JzKDKIqLdAalXM1lF1auzq4vriX+Nhjvyn1UyQiVt3T01Pt9ShjzNBC5f4ohkC1SY0hJT1oLo1Nd/UVsmpMKUKrSDlelKVQ+nCxP/WIOaY/9bBiNBX98bWHrMWYudhpHRbQKjFnX2K/HknLCsLI1htT6MdyDtMIZ5tQXtgmZIR2lLo2f8HOjqNQef0n1vptsRiqyqLfzkQjCezkf1e6jxzYMUtEKv3aOPElbfl+PTZlV6xQ2W8gfhqArmqTKnmvGzakZSxqzDaaHi5JvGNigkMnbv10+dBm5dc8wUL68P1oUsZ3vnptDaM6rRI5XL5wgwiqm14l03VAc+1CBMawrDRV2BGpYTJUlHZ+OeHLuVHj8IVID+3P6c44qJhu5l8Ne+Xu8Py5W3khAVpBIpbnpIuOw2nt9jiiaTHs3ejT5HMBCOiO7emcuh3fSYotkDGwa6hgaI36bNn2iz3Cxg/ymJC+YNVnwdWZx9r6JT/2YGY7ZyiSvVh6RSTC1ZiQGvcBAop6ZVsEwMKmMiB6CXWx+CA7xHB2v06604PSyjx+OXpajvYevph1ug5cNpRH7KVXL9hG60P80ZN1O2MZe9l2sijDamxw33GFqd6xdvhyKa74MnpNftrEgsFO8bvMV8LmGe2gjimq72+M1LGxq5YyWo2e4mR0nMIhZpKFZH0b/eULtjR69zJYFt9qOmC8PnF7fHjym2dxKE3Qguncb/PdwknNvXvRwl8DvxnuxWq7twL/Tc9LYRNf40Dq/iqN+GSuH6amlmS6+k+WTjiE1ig6qa6aquW/Rb6aO+8RaaR+bgcYUkeL4+TndsU9Wl2fSr5bMF5dZBiZNVpt9bKpfb5GAXoBseL4Hr4QG7a+/CsKtuCKJWbwZK95hjMBxdybXFLAzGBZYRBYdRtPcPnbLbXIRIW7oOGWHS6PYuPF5jox1CDIxEJglXa4j/P6vMp3CHbu/y1cpR2oVEFdyrG3YWbnYdP4qc/RtCo+ou3gmhk2rVYn9rHnEPDj4sIpvslwvc5Zdn69A+uG06Lo+lc1sT7ZF2ES+mSrGN91T+NKAq5MQQv6xC1BULxlISUNaJZcBCimpFgqdrO0trMy9yB73sL2CmZvubD53O6LRKxWRNHANmcPUVvrvwvs0gmVMmQ2sKCCZ8g1zDWuR5x8+i3a3VY+jLDzyeCtv3I5eu/6Am87dVhM/1zhGnutg18u6gKRVba1vJxx4gezOZ8U9L5yr5Hf4UIo6IpQyOy42YK6XnqkS1RHp0KxZRW18sRpOSEv9LjGj301hmmNY7p7cz5hXRe1NEh3Qxe+eb67li5Z0D/96seode9YTMcuz7QrbKF38Qlth2fPNWbJaKnRtFvq2M6p6l1dPhoNMPZtxGtYMX1dXqaIsiRpJUx1KytYSJ2xmrFHj7BvWqoDamNdR8SO2wpHoVQo+URrdPbVQ2/vVyh1+ZmayLZwsg75ps8u8l6LRq0bBw1k/lE+Zj9UXNm6UUNCHHbw2Vxwe3UngvRIVDoeZsZ50q1MGIh1DElHRmWql3MtY02+Uwn9uk5YvuobqON18GNc7oWC8N/KIcYsoJK8SqYn2msP2edcUneKtkeRo2rFFkRLGo/drivruOLg1fQ4rIi7/jcbhMhhBAt9riPSHNyl97mU2udusuzkKIV5f+KgHex57M8hukYwEl/guSf2iQUcwbbtyNfkeNHSTRsHPqtW0uRoBVbT32X2IInu3EUabVcx2S3q8OGirzE+jAWshe3a8stCZ6Ud/mBCC3CiPPo3UXa2nx4+Qn01spAE6Hq+LrrEqV66vo8IEu9+WLZsov3ruaNqmvZkER7uo2EA8hSimPoCCiUw0ybksIj+B3Ef+ihX5L5WnMrY0K2pz0SmXJA2esjHc9rnsDrGQgrcwdTXc1iywGBI59oXbz23aeRt2M+lzXK7aK1+x68M90msXmuUOMQIfsYhY6Vo1P/Q50phozLRM8drBmdNQfK2xKkjk/V1T5HrxEctzklxra5xUGWUnOphJa8CymQ62jqEz1yv7bjSQXXQJOxychAdrzm323TzGt2oPc0uF+A/kilcJWVjQZV1OLr0gexcJyp1cOTkGsLulsHhAQ57y2T7jVvvhPc0g/Ywy9EZeLjkS9q40YtX+oGJDUhSjb/Jb8h2sYYvGdNXbIwwUfEXPuA6rPbSwW44+e3O8wRE33X3F99NiXlR7QJaKTJJP3/uXjXrOd+Oy+BS2L1doWx3PX9Qt8dR+wT1dk7b40EMXK3LW/D6OWt523KRKP3sNjohCl5DSS2BLNANVP7qWXrwqFZvkDk/WSh5kqVCanwLHEDGIcO+bRP5dn9/EXpSa8G6heDbQuWBiqU92ETXWsOA7eVJ9XlvBpayzY82uUe6EXbF6y01Ia+yvgczzZy0SbutnYHkebhb+jS8fvbUGjLZwKot8D6xP59qjnvSPNBVxOkCBxzmYwKCLZH50rUs/MBmDzubRvT0z/b7USO1NdWQEWF9p7E3LAznTT/2OnvDl/V69Yi5joz0T7JDPtpB+qocpnvj7ZZ7UHVqHkxEanOMHVGx3UT8GurLkLogWYMQAXHJWOV2cpMm12N/dTVLt4O80QY4xHruRaUSdKp6zDz7PpGtQeVoU4cxJShcYsz/1lveMWfMdlHtvbponjV4bsI19RaWSD0sSPcTdUtQIZzDzZtoG3aGLNW1tarH40KxhnUk66U+nld8PVjL9mi4a0m/CLk3XCoeLl/nEd49rzAXX8JCHjqdQ2amisRczWT5qVO4eJisbngmOPZ5jTRxdfa+wbev7RRf1aVW6L/iBq94Jkqtk77Ng5t57i5D6XUwFue566PlQkCYNwlq6Jza3Cp9xksP9diJ976t0SBeUgS+4RaWdjoh45AJTHiL/ihmrRzPeOJS6n34KdCOGXqSQ39lm0Tc3iHq48GwWh71wuIzXCRzHkDuWx7ZNv4cZcRN5fV+PqR590YzT9h89t/gcv/yWZYbZJH64d6a7J7d3hxj3oG0GmSP8wq6c1NOVNR4U+XdWphci0f3PwaxoMTp2nMgfyMVeg7lred1yW6+j3nMHa7MVP5LZ7+1uR8dZraeoSpg/lPaAQHDOfM4Q8IkMhpfnxn0ens69ueBnYZHDyLg1tsY/D42LlvImGze1vXMH9ahPiG5bfBMPahGvfXknd5qqGDUeX/W2GLyM73F9ON2OSQvqnVdtGv5fQtAUXxpmapYGNsxNGSoWEWpjVQTnxjjD1nvTdYJ/LKOe31VKOiCOm7P8KWIhMYu5Zmf7WFRsoFcEi457HDRXma5NrFLeixez4nuoJPJFS1GlF3SVfx0etdQjzRaZbJ276B2T5gA5sJ3QdC9BDv6IISGVmBC+Mo99IlEcVICTcuV13X5qHsH8qDhsKXrlQT+IYn1nPDDshzAXhvvNsPS0ArZNbmWNdY1gVmqvhlX/mU3LmTYcMulJmgqprb+XLi+1OketttpoM7WBNLvRFJ04F5PTfX+EajgUAdo9XI2fGJ8kh8625xSuSKAf+FNked56/p2LGglvqq8mir54a97ekJjtm9TajA5DNrWaJxe2yCsdqu2vNUFSwPXwfIvrzR2vk1BsZWq+qTwNm4/DtX2dwK4IcIspyaqBsq2LeI68XbAsnXw+esxJVwvzyxSmwPWwDdsLVakezFyrMRPavAJet0W7UvHVfX6Yn00U7+cLKDUh3PXCoR0fb3jSahMGn7MsqKY+isAujb6XkTcfBQ5rb5848JhaPLk/oPMV7n8QMkmOHJQJM95cu7IBH3TPa+hCLg381HA/elC1ZlTOXSfYP/otkxhWfCp6ZCZRIyNH63UNLREVXwWoR7I0WA4jPsqikRLMVCQMzzJDiM5lcmJMjsie/Z912PZPxF063Yls9gqfL3dPTCKx3pegMYD2NW4ym6rtlfHyHD8hbwtmXmgQfpmvGI0IcTyok11YEidJvn0luxT928hutLfPNZQFmo0lPJKLqqVmNdI5zjDHgWoOJrRu2jYrCr+TZDf0qgGBEyypTXXxiAj5pIB5HoYD+c610sGNMYYAdJ3vii4rc8P9rb6DoVtamV5yUSFrcAbGHn+JTZ5okI8QYB9WaDBcnPu1BcZsvVG+PLzIX696GfHOsLIgrkaR2GuyYye8jBALnD3v8LuolBUOjJHJDL+TMq6NAq2drrsA0Wkh8h6bWoptY5v5KUGIq+FSuGl32s5llA0LF6+sPXH0KmhH76aqZ49/QC6uvDoevlshtFmQhWu49AXxvXZOengTyo/0Xh76W9HYtKcojMS9h765zqyi7FraZrpLfWcib6FwUzkauDGff6LSXDyJb5hPM2EUyqIV7KDVszdEmL309hYfbFu2LnPKz/i3rXXX8W4z+kcpwsF7OitDHDhNqA+FmBkrZTcvW0rMgHpMOt4sJG0qLiOQ7hUfft2Odxm1/mgeXa5V9IVdSXW32nJDvf1KXiSz8PAevoMpgiyt4yAdgv82tjMRf/EwP9uuWN3Z2djgavLyde1drsXEMvWI75dQkqLaJw3czlkOOp+EZgUzDcIWC7hI7Vf1c5XOfw66rqrNX5V3pxDckfyqUeuMZj5kjCDybqzSeeStrVAhMA562Gfsj3yp7pXKFDMyDPKeLrn0WnAlhWgToMGlvMcg5novow5eXqGXunpdLrnVI/KKFo6eec7QMwRhohHQu2ivNa34YRXqGhEaOQi7GSLosZszCC0fjL79PbaHExUE74iXNFtaLqB1WG1YONH9YQKtfqRAcStqdN8bhn9MvYHIGBM+iB+3RFKQFHuky043Y4u9uK7euDDPCFA7DbWx6TjTToM5kVG9J8O+lrIrpWCCbAhbnqxOOYwuajRUmJmPS0x5vLcFTK/3CH1d2Je1gEAvUJQJkaqUAb13ClED7kYabVvXtV65w7vl9AsHyr6hcjm9q6RsLilAt5tUtNtuMHWbdvhKCTPBVQRQcNS5l+IbfxFrQhO9RHLQTWKExZ6OqZPOJn/h/VRw9eclCVdPpqlCtw43AtodPy7/dkMfq5zk1RTs2Ot00C3ttAdPDxY4YgzyHRiV8gucPpbTpTAzpqUANjqNsV6Kj+h5h6aXMno1YLR2GFecf3D4Wmd8vzBHb5p8OWCv62zIZpgw6uT1/PsGqpLzQPq0MTM8PHWt3UnYGJiz7DQeasqteOODn9lcYPwISNuiu9lcTJFYXRV/bus+sJjSUb1FQDpviaAF9w0WoQxSmccOY8K6MBmc+XUdvqGqn2nIOE16hvUbKXFdWYuDUxDgjHnsLg9UtQ4KH5fJhJ6lqf/MZH92fa/v/PEOoiqtkIcyL5Opwfor0IA6rmmoLGn5xe8nWeaMLqjM9Pzfp06Ff8d5YKooUj2fGh5TWe4Oq6Auyn0+3HMz9TKdxC529xdkaHVMVVHWysp8D630gY+6vZKuLThKi5WtWKtwR+zuMh/OutWFLjQf+IVcOUcDXDX2ZHj3a2KNYD1sA1+kBU9ixwh5sUAC2uKyxvm+thFLu/wWFCv0PBHaM0AUci/6TpUNR7bANIIbLD05faisIpkW1kI7L3yL1xOzTXspu8TaJTrqjjHLUu5JaU+XPnpYmmDaO/OHkwPRly9GvDw31n2xLYlcTdaiOPLmrHnmawqNUG/EWtrowPk6K5LoRUOWFhg9+ZfEbOIvI7wLiDw8Qpw7tl5qraA6kwxnINJ/M9HzKQ/7KRVEQ/YGUhj2aUXXsDyVj/mVe65ONc5Ej2mL+q2XP8DzaEuFb8BN6r1eNLaSGJACLXBekNiDAkpOMhd7voWOKLteklqOh1KynECViyBMQK7LSo4QsmZTWHRlosW19tOp/Urc0XcakUrudPOZmB70XE5gJHu7LJkJDCaJsJFCjYxKFYkrU/Wu9ro5qmlcPHSwDV6hnexkLTCXYYnAu25vGylcA3uHLtIJ3lwHFOl5Flnqh/CsDi+9sRw+VY2PhAwimOerdlu/GK4Oro4n8JA0EfYkuJObWV+oeJnuGV+S8Un/fZ3CORoLeh51KA3dx3tXEHKd6BSlt9+rkV33GlA8ZAhDWUc8bIVlzphy2XLJlzq6Hi93HJX0mRnfRz7NwfvJ7Fc+iO2fb4/TpO4xS2rgnlYoR8qcypWKJzW/SRQXoUcsdFMh2S3N23FRdn86j9HGssDRGxQ05WQpUgjlTkhO5hccXJRLFkl5+jeyGQ8zS5DMfZyqU/ikO1E2DuWenT/N50CC8NGObko8NcrY21FphIRPb14rbm6osVWy8Wpznby7y5Olbl5wi5kjz6/WebMumCaWXlLJ4AD9Z2qKcBthCWxTDdM3+i9VzkmN9p2eEhdwNPWpL6n1zc0lzbO1el/C1fY2IRGa1uJMFrvFFfA6JK1xpEvZLG2ZjrV2ZvMdlnlVGl9QsGDwaAqtItfvk+LNi7BI0G51h8AzTcxwKqW3MJSw1cI9vFoj3NFdUTUgJ/onOJS3jao28c4yY8T8dltSrHjjQn+FVQVaJOxyPnI2ol1NdhkegdUqWiY0cE1rs1H7ycgRLB+LYJuNpi+XYWYn22yxcc00srVTDBPyExSnPW6gpCEtO68Jn42Nlks4l4lJOYTH8XjK3f1MN3asSJh8zBaltX290E16IDcNX5M59p6VRQ5Psu32fJB3Ku8wpxvQSzi/bqpI8NRTdYf5Ups3MFmJRZzHc0vMXxerT6ZTYx1NkonsTi/LdQeXsdbXtQqX+z2h+McLVZsyulcVUcx2UDBzkrX4vx+tamrnUY9sbLxPKqT1bawaNwudjS+p2TxPNsOa9gWL0prgfTDwR2NBPVGWVU5M0DTYDfW9Wdzkg2lLqUp0+fRZ+OQWdRzQ+a05I4mFWRuXhYhLyCi9d8uc5zEvDrPeGhK+UWf49ZqgIBU7LXKVE6SL1+DEkBx8CBGPPEADj6E/MDRciILel6fe2CvOVS1PUieUPw/my7crr3g4DONVBrrefXZEujQMu3F7MDuxOj6QUxBdwZdOd7pROtDZ/LMDnugySYmqmeN4j01YVPrpFvk9P3XhuZjeXo8aoKoCiRjgyxZS9raKd9sc34hqiDmYxWAuQXPcZVR2169Ev0z9TqctuBS1ihzMg7g7f3GEG1Y+1oq5eq/aVHRl2R6V/S1c9b5xLcReDrcwATxDYz3Pp6qcEM0F7++ONFCYaQqe6qr8FP+SX+voYhcxm0Jj0BN/py1NT9fNqqM5wz59gvS38WY8iRs2Jf90QT9QkELl2t3w/DrgrNXLcNnmGrwGYk+ymXsJVaesZy/RFWhBcdB1Tg59GRoqX1myKDVoHxbHUrYqCNhzV05JKY7V7GYeQXG0v62tsQAsbnLDcm0cIGNPuwDiOOQl7Xy968A7SrJ7/HQxELdbLwLvoM2HNIAL/4psyQ+0e7a8+Bm/xl2aYvbvsgkL/4xlgDlqN5/PohjVHMs9wzMEXO6JRFLT/npp232Z5lgZuXo+FtnfYk+8akjyhW6EHZjhLc6qh/hXSB41PDXMxK6N9YGaKsN02ekxCQzEc+pMngmzro81PzFwCGFcUiGuHU9htA46X2IrnG076lKeEV93Dlm0LoG9DyUNx+qgHGJa3kZv1bGLqBuFoOOy7O3aHboO2x6cSFaKfed+mDGD42crgN5KP9cEeRmlA5FhY8Ib0TWTORk/2sc+9VHILHV496Mep7A0fqB5nnrSzGlxGe686gq/lbRQ70Y4qX1bX4mzJmu7PbJyJ7Ofc5MY8bhhEhvH31htrj93mGijGiisXU2nVGDVeXyT/MZWsFJbNsZeh9/qmeuHRrgjTNfUOA4J3W5TtT289Yg0M5xiCVPUY3J5WqAYZLnIG5c1+BRZc6vJGRYmsKREBVEXgTv6Nsm08gg1fn1VaUAzhXUIeIjYkf6kWJ7z2RlSDVB68j230EBbqHn63MhGB/c5DTMOSA0p1S2KQXnS20ixoLuYWaWtv89iMg24DK/ZPVBmt5VGQUwSNo71Xbh6/Z2oJ9424LuMWPYthxO1yRQfgKAKufEJQjbsvS6cs3+P0kP+fbXkWaJY7nEvtj+4UtDL0WA0uMY3DmWdnvnLYr/xlaA1z4XZgJOqbpo9UHNJrcBv+M2kn0xoRE7YEnhct65EqN0dqwPN+tlXCVw/16W+p5U+K2F9AAyrFiqNuRbNTFF4ibC8Hposud7klAK/B1d0k4WPwd0K2h/E2g6DmZVy6xqbzl7yCHm89dmtusfLdSkyOC56DAexhQFh3WI3m20fotDbXyz1vmsailgWIe/Vs1VWrUQ6+ampiALtbBm52q+18NGhANebSKjtuebIb3hkTxGwm4RWVdcEbpPmwuYvqDKviq5/EFCTNSiVimK1vMETJo603BjzMFLYL3M0UY695wg5N8+KHnAj4Wtcr2SUA530j4lFET6Dk2mqi7x0nmVU2zkd1dIb1etgvY5/Mn9zRDueXVckG7EWAh+Atmi0q5HpGi/LCNudZ2v65HhUOzdrWU1H8dHwzqUfOZJeFzmqB9I5Ibuv83FXylDbNyHQnZ942pCHuR1RyEXtWEuFnmasJ49nbsjRWp8Xt53Gztk4gBwQcZalrWZpq1P6Shofdt8c9wbq0V52nnOwtlO4zlgtoncRLjh2iTifDLvmTQsYE+SOOYxH+ZtONfDSvxowI9+QsZf3Sj1EQ1Pz+JQh9BoOSlPoozA4QNUzurD/eVLiJ5A3hCW/1LoWnnbmNTa43sJlsd1ijNvMG/0+byh5KnVY0FhSenAvkcQMKhV4P29TFwdzL/I5f4yT4Z5xpn0ual9/MXfYE5Ofx7+4Zz9hm7xq6PiboWmrYU0rWRaVHv5xY5YbNCrJnJ4Gt9CKc2hSid3zyhNVM7LvGPNZ6x7qGtQ1HzF+AHrsvBI5z6q9lShKnzf0axYSdxFdKxw6wbCKogAZbFr63VUR4O5bTTrfm1fe/rUtAD7/jKuQcF8UKz3DKAr/jZ/o7kxy766pP3LeYsmM3bQ+uDN3540pTdYDhUpByl5lKEXvL+S4MzbnqBMwX8UegVax+S+RoFqLR7IefMQFzqgnTxKvx2XVDOnEkNLDbfnkVbN+hn3teuCw0zCdsLuy445qsRNQqPaRPHVeYHy51yBrC5j4T0udV9S40XXGWLayBNJz5ea6seDdJF98yYA7WEi/rVEDbhYYn0haVqxd758Rtr2wC6n1wDhzL4uORV3CF42rVTja8+mj8s19zem9T+exUhZwOpDTM7y1qxJrhzi64zOttG0Lp7Jb2XlUDktnlGMwLKloMFUjlgwfSWe5rgXJFMOjkMuzYnRY3oETDkH3LdIYHHY247u/LXd0SI2pvDnqgQxptry5RzN7RmbpQuAduyhoe84p8MyOneALTzSwUDxl48FKlNOGy18n7zQxn5Dwg5qXq5t1lJ1m7GMMT5r6keTfIDGMdBj7ceqlihfLDBrmgcRoSETBLrPljGcsxe5yveDLznJOjNBtwCM1gttNU+q9BxB606jVMjS1nnyXtq1DS0wRt7LFvqNWL1JoNVzSw6Ewq65E6EyOAElQjpPIUEB9L5tgVu4OtkMcT3ErCy4hmD/OmejIfJdS6BSO5v00D8wByxyJ60JVo+7tunwj8JQglNNxw8AWOodYN6n0zq42TIruUniCbJ0tpOlL41u4kOQKmPhtliw6s9HPtijElDrAnJ1V0Ss13kC+TrfPx02Q5EZdlHA6jm8+p9tn4C3y4JC3VqDAUC+ruWs1Y+A5udueCzJEU3Q4JCkVcuc6Yw9rcRrU9jEENuOonFxGxs59YVuMlfS3y81I1B68RL1ZvbJBYjfr2zjVudFLzXEAhhvTWCwwR2q/qpJGGPB428B8iigpfoGnhD1RglUKFFKJOCjmGxeNd7HQqql9EMh7XVDMtsXelEOIDoDeDN6qAx9MVuumNClGrNUtyCeviTob0eJK5JA8b0YLYbVrc2IZlp1WTKjVjKmNjK4Yj9A4+FxtTR7EOIyMt8xgsJYQs2yEkC2bD5lcUkKua+N71HSqnNgSHu7KfbIPFZSR+g8saleLiBSPtrVV+LiUjh09RfsFk+AAXu6noSTJYOUWerygd9aRbUbMJ9WWEKKopNDZhZiSjcrdCp+uVS+4UyUW+930/EpcU9f60/PvXBqDTnO2F7p4R9g5gn5yO9dT9Nnd52ncOzL7rj4+pJNlJ89xn9oUbzpL2ytU0oO6ZFNar7L8aQxbs5+WlIAKT4Hd8xNR2OZbtFFomn5GuNV+TxSqFgLDG9gyNTX5MCZMHspoO5loki1NXsw4MxEGa6wYs25SPxQHTy8k1aBHS7w6TEvYE3eArKpl/1aua2nqr9lvLnNfPf931iFS1IDoeoW6sag2jjeTR8bEjjJtkkc73MHxHx6/9bxFxxKllFnpL+UReBg199U04aGMV2y2qkS4+PGUe7GKPGf4GGpPVNmjD0sa5TwNT07dYLGmBTPoSWr1Meng6cu6J1CWgzekmrlv/LkpgkDPln7DyB3DLpTCTy7wrETQrJlqfTw/w6I57sCJDrks2h1eJhQoK1vbkM1gSlEXaDG7Nmk1NglkrCRdp7rVBbvvWXxOoU+tOC+8msSC/mxpmHRLVnvx51OIlJKSg5YLu+KnQfS9voTXZxaGpovDXCRUd8nCAZYW5pa3xlbikwsyq4hMcbVUCag1iU+lNXzOFMxLeWtAq4wVvMRi3eL7zGHubMN3/pxIZicQmql8b2KhbHEe8ESJGBEs7hwepHdpnnObs8DxjqYW9xW/pD5zzCoKvrKP5go6ezJ64jN02laGRzlXtvuzGj6F5yrYmMqOn+Wta3tvdUZCoTjClOh0PRqvmkGyZxlldekrMWIHcVqPcHahBB0c1OGbtbYQ0XtF2ic3gm+LbjHeSj6r63AYvU5VO9f+wPCHMTAtcL3g1DainWc5btQbST913EHDSJA5n30RGrZkUCNzhU523PR63meFl/N0jKNXPGrKUvpAmkWXHB6ROLsT+xCZnYxaTHCnmUZbwlB+Etd+NIxw2DxeZdNhMcmzT5SORVHbP5C0KG6gIw0ZdvCtU8NVriwJKbGgNGGyvHr+CS3owXbnKA3ISOGAsDTSavnvBX1ebu/+Fy1ZbxlOaUK72zxuj6EzfIgkS3f4pRzPTz6i582fJLoJUHBW8iUQzrTn7itORh0Ud7KNgDFgHBCOiV9athDSu9eX+PyHJdimjrezz5SLyHZdVkPOikrV7R5ufpvY7XUkXMLcyJewPh0vZBiHu0y0ghvb5BAtumBgUoP51B56Kd/Sq/rWWkHm3Z1WC5UuhL4E/cU7RHuJYaXth8VCz6T4dM0cyAC6qN+z8GvC+Wg+dsvQ2eAtVO1iFNXoRPr2DodAy6WcClDFo+r+k5NRUSSvhvozOpk6v/V13bnjRNETcFHOObzGfVsH0p5u5S2V6YszHL5txZT6FRqYFAavLUKdx09t+QyNF4Zt9gksmoy1vYe1hqotuO2rxX6eR9AtopllbKfdYFFsML2dudgZHUJsmxzJ+YBQg2epeSqjN7Bebo3nK8g1bLNzveyazGO7cCDH1zZaWguDGjOvRHlfT0ehqfjW8QbtTRRdtvlXijonjGBsbc2A6pQwC+8638hbXTpO7U6UrmqHvTPZNJLfOJ36iulTGqBNhcyxHmPKRZjmFImLaAJ7zU2y2bQX/SGutO1AHFNwNP1doN7NvRJeS7OgiR1MWMAWVFRLvo5aOIyQ05WuMjANrBPxxrYqYjATX+X4+TylRLEVYSIcM4SO2zrQ4bvDra2spNy5U+A7plfZr+u22Z3d7HYKXa5ah6rZ6EtW9dt8J+ywrZOVDgOBjUJxR/ihVTbeoYQwEF0PbMdN5/JS852/S4Dr0hDUsJcvXD0TXpO3fq40tKTpULsoLbVwoz2oQBxUHvqwGrDNjN29dzDwhwb2+8iWqek8e6Rvn3HNtvg7LAhzieCtqfs2q2XpFnKzhmbedFotWR2gWFCQYGvqXB0uGd9cAgyJTVxiSPA1PcK33M8wb1wIJ1NwdpZnOj95Mj45JZobyG3wvWtrgMV71jZz8B/8KLEzSfxX1I8u0Ssi1UgZGIfVMdBQkID5SNGGIdzJGE9KkB5tkq+NbXwdpS9xjFZHIPRTmXbQL35oUFAI19cvED7emweHsaswp1UzkgDwVNMcX4NMfrHPM/RXNoGvzKcthvAiuQkpKg+bhz5lkXrG4S4cqbOXs4lhHKxQBFfbQ8nRXnNzRrHBK9UzBh1fcTrOSDCbhQ/7jf9oPZWjMg9sdlAYSWG840xbZ/SsgwVNn7NhuzXYuagtmn1eYsR32Xv5mUxM2o5UwUoSba5rWm6P+PPBRCnjHMLhwHyEpu69Z71htN3bfMc5QwO7KCy4TZavnxZdwasNHbnrK3c81fEVnYRPQllMUkY/2xIILt5IJ1WwdJZqZRAdDxJrUUD2UxctqPaIgqgZYOpRHMc5xPd/aNjrhLfqrjBG3Gt3iPAPjZM76Uyqen5g3j2eacC+s8r6Ld97OaJx3cW42UA3MR1V+aQITQs3rzZ8ODVCmyO1HBGF3UiS9/F0VTSHZFQg0INAQi6sMMVeebBt0NRZ+e2/c91NkWHS3MpZQBZUO7oOm6W7mTIu9vTenttpGeidzE5rT3I+ibXT82VWy0W/OBI2aBIb3nWwNE5lQVouN55a1Hn1PoePLo44areUQjFCL620+rHuT/XMFsPZlNyEsFWoC98UwKwQjGvtKPus4WeOiO7GvKCVkhw50unY1vTJeSe/mJg73NOTtMeVi5eMbUxvvsjNSv2T71qrpW6fBs06JCClihKDgDBFi162IkZSbR50+jHrjk+MrSX6mzFGkkoVcnj2Rw7mFeL5c6hBtDcMjqrr6VDhsC+lo+pNhUZaTmdbKdLHxzyoSJbgm46OAlzPvpQTBV1ND3wl+DaBWXouiUpFr4uzFzSBkrm9nQT3vF1j0O9aP1OII1TUrjVmT6tz07puh+epbqnYX1ZrdtFwJ972anRRX9GQ+kU2Eq8rMiK6F/ZP5DGUFxs3XKB89xhMEs+8ggVmnqC0x6yC9lH8wOekPqUG0tQWScAVlQuBVSp3Kr6eaT2tGYhidQfT9u+l0Gy+bMrN3Du/31WIfc49nGVtTZYyJEg8GbscQJFVXpefdAsWhTWtjNOHlWOkPhs4twvPcIteXEDLVc20M9LqnXeSHM4juhxF22rHOpj8Fvs0O/6Vb6vtH5qTB2VPx1I74+ktM9Ba6xKVfhUk4yU/k50A/INhdSkYu7x+cSAA7nIE1fszUwD1fw12LVCQ0089THBMm2UHkIZxj+6sqGnvpq6grLgun+xT+j7bs/saf4/VqbYVaMndYnbSvofC2LKoFWqdSEiumzwvzFhd60U7LB5GUtoLJf3Fw358pZxs2BDWfLxFzTCZrLzL08VXg3zC83LeXNE+LzJd6FiXc6n0HfRMj7l5vgvAsLTHPYWvGnooXXDVtj2eXSbx6Y+4Ehjz6v53xdxsWyxP0HJyUcVnJs339HYJObGvih/rlF2WiyT3Ck+ueFfwi34/05O3flk0rjQ+YOUwfKKQx+6iYrorFh1Z876m4LZBw26da/kRnM2nt9SXKN2cwcL4ea7KNU6ulVbrMt+o8jBfwZcm3yBXsjd99/YjG5zTf5F7PKdT8dLhOKy75dBxMmPm8s0B/Y54K/fTOniUML7alV2+o0kqjoFr+thghgojd94edKpTriKN0gsVOm265oWt0RFZ2PSQzFHeqTxuVNz+DQt4R7xMFuwNzq9cF9qhz8GJIXKUVxYTI56sZECvVQxCX4f9+JGuuDCbVgsmOBdqapssqwV+UNf+mMCIaFWeDDbsZrUntlgySi+mAEYZ389O27ogAw+Qo8SJcsj21Sh59MdkVYrvmlDZF88+Br+JfG36JLr+ur+yQl5m0peuZ49Zfn/lsDY1kPHrwh+iKomMjLxEZy/SkWTQC5QsgI6FX29zqHKxioXZbC4mIh00BPlWvZhZ97BLpylduUge1NY/yrxHsN+yb+6BqDuRuG+dY1WeZSgpnaA27y2xoIe0hXuCFvkd3BeuDP8WL6QiPUGp0dnMNo8QautEnboa8U63AiOvMCJGXqGhrj2ndBssb4nHNJ2sg9Cqul5dlMV220GxCNE5H/pOpa/yTm9tDQ2KcvUMUVqhC2KGAMuF/UlbK9pfjo5dVqzAoZ85h1oFPNVQYhjoEFnrYk+G7FLl5lK5rCCaTWXfb59Q//tfrEWcNLlL8bCWuCqQM1MOQhp7tfkAyvAhKjVx2twAcXoYRzSxrWqvn8Re+CvwXUgqS+9tSBCP/YhG5nPeelWOVlfKrazSeg5wW4DPWJAjAk01UbInxX0b0tiDN3eTMl6ka/FuMNvEOPXqXt1bSc8bfN6k3DsUpRDWLey0jfzuS8GKll5vUpF0JN8934hPIG9xShTyJTFivEHtLdjnm//zScMHrpIjXFiabjtOJKIH14ve4Pe7Jr+5Rd/atvxRDxCekMtsXPaduihg5umXLPeWtXSlOiiLnG+yAzWV+5Kwm2Ra5zmosP7rwb4s/NGpehAcE29Wu9skr0NBxC1JkGwy6EKkjFdcza5vs6+sj1UAL4qlQ2hC97tQYXAevllKojgWU6e1OHSpPark/o+hpGpdRZnkeBhfPjPVd5lrO+HM1QJXsy+otHhuTLMJPL/z4m6JuyJ/dL1p7jczq/DOqCG/e5grcYMbu+4w2Sa9aEbGWtGzGBxsNLatMYuncHvELrUo2T7+fYxEDj9Sw4c2GZcdd0/7WervxjXE6Um/go4v7589i96gzrJulXJCLWRQ5og1R3WPkgA6/b1/hqs/WLoPwCYZ8rbLPa5Nr/tSGIk6H3bJYNE1rSCymAuN/nRSZBCSHqQYa0LffHCEGtnvRRi4VF+7XVlc+RTS1OUXGESEjRw1+XnCy0HKiUtLbU7u2EpwsqF9WJx9Wenj/HIHc4U+XHkJSqyR5wyqRnAzWq7PFmPETq+0uGk1F2mNChPP3g268bWepIHoDGBcEhvXeWFwp1tvVT2wyTklhc9zmBXjGt4zJzFmKZ5YG9d51d7FBbPnblLeVoPhjUKy7tjLsp2aIhoqEuDejn1fkvGLXl7nMZorTbj3ZseSlx/gTXv3NlfEmihXSDKQln5VNUggQHe6qlCbGe0trEFFl0XX9bS/M422sl1Sc922DC1omHhc2/EXo+zoacZs+BaF3jbVUU88kPd0DmtHk7DVhDD4psTGTMBVL9axzICbn6cLk9dss7DDVqlsSvMOXWFlP3xxXYC0YWFoemWOm3yCfhlZJQVBzzctXDqyWer38MY8r7CAuLKTUsKMX9hA3HD6bVUSt87uMgU9X4UU/46wqehLt90YEZTAvzZShyRoQqpSjBQl4TbDMYN9VtFLzUuEbr6UKOz1ONmJD6OUZExkIhM9QmISrFMHH7e4fpwLWsLH1IIndDqb4du4hl/ePm1XD9I7SloV7ivI12y3U/O9yMmruGhmN9j2A+lHS+j4jE68FUckIa49SSsMFoGeW8MprbAZorGqubapPmSbl2xoPg/chbWSEwsoyrYPbbrrnOSjdWrCoh6m0YJHKiaZ3ZeAHRgR5ZZ6P7yUXp5OYmxy2rRXCoFJ/ov4FVTqU/hYVbBv7HiCl5Wf7mgxq5K18By2emc9wd+TXHKE3GwsvgzBnlrdwlzv0F+q6Ft8EPFYv91hdeWRnY2hRQ1eUZDiJ0HPswhGu260Jby9NQzlvy2HVSD1l/HaO9SISXHH9W3MWD0X1bC+kzrDkipvZRUnm6XEiuwUauDzUXQy/b+qyGyxwXPybFIH66Oe4RIjQvg1cFEST2w67o+qIEEeeymI93pllOBKj0GejiwhPovfmhzKtY0bLIJQTqgCO04iwjGpJWaQGVZwX7Sk767TvUhCyEOBG76TyLScyjKHvGhue3T8Z3LucSXBkbmNzQ5tFbERtM8+/K6e2PBkWzX+shvbXpRb6ioUfl1NdhrWcRkwv1KvANt5G5RdiB9vmPNjGmxWkJyg0qGI84dYWO5x0sEWcKEP3Zf54v6JmYevsGWO2Oxmoor9vj5DfUdeL6t/hdaeiJpw7a7ysaqe4FYNTObaixQ8d7tQNJmLYJW22z+HVW6bSI43GpY37IMgBlgYXxh1msjvmHWYGzs/ZpOuO0J2ExjXJitkVP4aLhwHbb8BAfO4G6TIRIJkGi3Q83fT3xPoKtB/7W64F7iROy/MWsdU/pAByX1/kDU+VE/QUm+63DDSaO7TGjFyvM0XMfAwtOV07aPjG4oAU80Zi+jsWAV+3bv14bPh54kdSIvRymq7c5pEIbL06Rli/D9XMHiUMAyINe1DyDv3VJUCVWe3pV0+qoCREy1MTh4vrlnlrnbGxC1LjPJMUbXw2D7hITCuase3olwNWy9EG2hCT72+g3FFbkoYc+5XfoD7ia4v2HTpqt2uL2A1iEURNiMstZrjygu1mCIu/3MxV628jqfNrYxQlj+v7xeXMd/YO1uPsXChx1eP5S3TEq41X3P3od6lu/c4YcOKvUgujhzFfIdOT33p3VnrfBgTdT248IkOvlmveTnRns7YJkQ7biSyCnIQxQ7LaSWyfqWFuXLL4FL73DsFH5kCJfsnnS1tXpgD0VcRrXYGsleXkzMP8JlzCh6qLxM5740miysYNTrn+KHIKFyvmaMMEX57EP85O5LCUg/AOvvd4HSIHWUMyGxdvWgaZHb8uo2ujE25gUxGlvexVTcLmBLbpvIoxyRvXdSwV7cS95CXbAqshp4X2ZcDJfod/OwemfLIE72mXI9nDj/uujAA1losZ+ux/RuoKw/U8Gq1GslRt3tRyqJmVNHUKrMKwjXOJrb761AvAcu7fffUROS47j10zF1xVkbY0yIVv5QSbAgohvHedrkru6kDHouY7mTz91avOarwbTAkWX+ba84K0CwT0ygaTqNqFD3WPLZN8pXz56xuiHper6yZ0R6EzNLy8oXyzqZ6EDtjcu1ZI1jqjKBomFeNaFfzPVXjjk/g1REZOf7VF4khEiRoHY8wEWymZac9P4qD3T6cikHT0k4Yz4yXT1qLt8IeogXnmbOKwJBnZxD0gXN/1Kch1V1NTBKduiv+/mvrzfYTz8wQ3naSU/EXA9DMIM/XM/NtERn0lapQHs9RM91YF7wu6py+05GW5MRhcxfY53WDHB8Tt3n4NJwFfbnnNLsJU9KVtvCJAq4gQ2aswX0LriFGULiEH4VnKpd1dPPV9E+89S7zKqi3FZpldmu/fNtIS3pWPl88Ql5Ve5DwSaspaTOuC1Y8EMf0LZh6np6A1ctUT784oz3LPagVc20d/kSvs9WDbj1/dxFTgblpMPsGnKuPj/WJzTO2z4c38IFLOd58mXE7O24e99lajzx2nNF8RRlsLRm1GlcILGD4gp/m3XSG8x2YmN0Oj7qu/aEXpi6nYs6cQZg8Nv0KOw9MJ38NSE18+kdHyXTOyti8j2y2Ha/Cbp6LL76x1nnheNI6cc41djLdRePeuDPb0vYFyRxNUG2FrZt4z1JBBpqb0nWIFJr/ULjAYVq+XXIdPlIG2125O2WHObzPuXa7j1dTlCUw0KBnkGXrBffsbdIud13950PNqC1HFvpeagreHph3r9B+fGzbzjib2y7EyLipT8guglpVvb78W8xUArQtSlNyFu99ragbFYVXCZrH14o/zbkejt/rqRtqVeztpBf6CUf0vmwxuNJUj1VDw0fMlpvAMWjsAXXil3CXrEI4dGeeY5cX4OoenNPSbpupz1VdRZK+qH2vi4gIo/stdhmwozRB2rgWoVYpx9BwWfhCiCDPaFIzRsZLvMAi35EGF5IuiOXMkGfqsu0ZO1zHTICvd0jbvWWG0NOVSfGbubF9lxPced26a22shE1+E9xJYtcO6Fn7LLQO/U2oN0yfJYrvKfEJm9OXyR6Arzd6cs6xlx7OVoqE1NXbLzb3+EPueRLgS7unPm78Wkv9NJ9/WRI5Gxw6KUzyfnk2vES6IGOXN66jgq4m/8jqmu19uzDG+o6snBPdYVHRyZ6O/o2/ejiZg5wFblhE4FSEymlKlliuzCZobewU9A2VFaJwLrGhGt3GnEezhSkCOR1Ikk6dU2VKVlt9XMWJSE1jhH9XT7nDdKaKBDT45CxPTXF7/opRxfzKbfUa3Lp5npVsoPlRgh2unYHJt9Zd3c14YXacwAc+uRz8OFTAHfwXY9/rtoWmR29h2POYUFzfVK7Aoi/ECl0uR1BBsDAt5DfPgxxek6+WfoU1eZbHR/cvh4DTDmQ41xtlyUbLwDD+Cm0sW49BQu2vwjlj75Klgk2IEGeSNjcnLVWRtzdKVNGaO6CunKqF2KutlRqOS335lR5O2XHDYim30C6dvDmTwO6r7IugRCW0zipiKJNS82bXK49Wuz1CSm4oeeSvkGh7euE4Qtw06yD9Ynol2ueDb/Jqkc7utpdSzn1B6p1Pd+p2DzVmNOLBhdfw8p1Knt1tdu7zyA29XheUoJonUniVgK9PhqIMi73MzoUaKuy4Hy27LKZv71d+tnCoqgraHL9QUIUTRl5ecbRMXCQNzkeomzx82DiPr9VUilRky/gUNNrS6mp4mW5122wYTikdU7d1euGOw9EtCG/qfz+amt+hdI1MC/9MUHvIeKK9mRbbdQZRJos+uiyT3o+lFDH8SJafb2evZWuC+/lQ1DIOf26BKOt/EQ8SpWai7y8l20wXMz4qqxpGjb4+u5f6XuFVIMXlyogOGXIvr2fTfTWWGznB+4c0dJn7wK/izop0lnfQ5LlPvi0t3UQEpn5oFEdKjizRG7XiWt1NqOp0BjWOuzPfwU0spd7qvabC3pz57h1/MR7NwJGf9EUAw96A8BjNvf/6OSU3/jxBRDM0A7iLKCGwtnHC+tFNKIu8Ff2XF3ieqRm120Y3cIE4Czb50g3voPsY76il2RYgajp+ZIsGzDCaj61bQCYa1hByi2tOWbgqA587U4Ii34S9NrclVXoIH6+KO9F18Ss5l9SYFYq2qnKnmBOlGNccmsASncddeM5WBJYMu2dSWeSzBrTNRXl8UUs9D6sLT7k2ptG+j4R1bizPvd6gdZ+ySoIvemMPXiqneX1V+s1fdnAUOfCbV4vPj9gPF31GBUtWRV/PpZybrjtFHBjFLKvPMwi1LzCU6j6PqCp/jpY5EChR2zDeQcZ6zIewuUtCin21RhMKbo5pDrd7GatvmhqtdOQuXnqsohDb2B/vdSIylA9Neh6cojXfjIW+mi97lC1lrt3vLKoCMd8LPv2z8zWenTg4FWnTiZ6eqzrW+zUzGPgp8vbslIksO24r3E2qBFkdj5c3RxQmNBhqjLkkDcO3Cg+LXUmuOUtJ13GXGD3GXpiqHv5/e/dQRMKVDF4r2itxoBVMqZDpNNqFZW6GD/vKEhvmGB0o8UmURfVvIvpKVQeRz5mLozpdT1i5lylqnY+h9/iSroWq8u+gz3VZRdWOX99Trh7iFn52Ek8cXwkRiqF0Mr6yZQGLcrb5/VPrsTXofAF01QXmdumPp/qGgoW0+J4SqEjVsLtNsrK7NP/SuzCEqg4wdibTy0NnbGLC51dXsBMa1x6FM/mx32yhjjZbNK/flUwgMfbBrFPqFcfjDjiornnJn0Usk5ddT5hPAi4jYIYayH6xDbyKtU6RTuexZRO5PFk7kDVVQWdqkHrDfZ0MBbQDQfmvpCMRsKK38FBWM7lyutgd7RwlrrnbdxbqPljJLzDScj5qYDdPQnAmeimv+pw+icZ8T7cnGYIH7fb4muLU+ZRzhVELq1T8fzdWjVccsWt0uE5RvINsTzyW3mDS9E8tt1SSCxY5MJdb77is5nANty9XeTy1El60bOC1Re88KCJZCBhPmknT10gL/lklSXTHBJPQIs3Ux0AUQlIWVK/5nJutXpzPknIMqX3NTFN4dnVgkg2lr9Pcn6T1+zC18SqyFhMcyiguK7pIhHF46A58ryHPKp3RfmxOtu8NY9AGDFY05rxILDZb0RyntzpeWjDHzSXpTVsJec1aKI5bdMFWzyETXmfQTpMmZpWQ2tEkb6F9nwusIfTWUOFZkc82Ns412Plelm49eRgeyK11dQk+aoHiLnwCoVGw3KGKG1yAC4sFBp1AzMCRpovL73r6KlrgVU2PoLqHeWk2A/gMsjiwmmUwkl6fSQ8xmPh7aQnz/piN849wjpota0MHDkYx4susQo4QvleF/DeYAqtVwBiUs/TEfV3THDX909ZQqJyL+jrJwfnSgLCSmL5adAjFTT3DC6Ix2FSmdx5ynt5m8fYdc2jgS52K/NkoebuPM3++kx/shU1QpM1R53vfko8embcvsbeulTaqeRyVAPpZZ+gYjIWF1xE5H1F3iIkeb9oQq7R4rYlT2TmLsxdb9AOHqJJmdQLLVTJLPVLw6fgg9sHQya0TOtFNBhEiVy8xTzAvC2xBwapxxNByOthKChMoFDW5qPWul8PAkGyP4++q1sbwlUpqm9LuFju3eKIIHB6hSn2LenYMzbFPKFnR/VhC5lTZwpmOr3Z+GNNOc+xROSGavsKw8DdSbs0+qnyZ7jK5kDF96PaXfXDzmdJMvECZEZ6WyHi8YCemb68KP9q2qqsRXP2G/FTXIct89bB4MzvF2PSC4pw97jXfjrXafbqZuhzMckeOTGK8Dm4yaY3CSQR2FmagGoIC75bC/lOBXbLIF0L+KF1oRNy6yK4Ic0KHUkyaBM58RrgokWZ/SRy+fmYKpJYKzRfqIByCr+EIOqorqRvvtrq5zMf3fwVxdMJbrgxBgWY8vZWGqqqx5r2egGmKK/vZbL1ESx5hHEdWNYdbNPtYJpcaau8QSV4yiCVOiv6RSW2Pj8NcLkC8ymclRvBWd/9Ymj7e0ncLymmQqdyFnbQxEt9tbnUT9+9YsJkpTZsyk/Wx6WvajGRjBTf2aPmsSawtvMimQRgfuEhRke6SJymmf9Je3czwGLSyiEz0HS8zgFZwKXvWnnC3Ec1QTrjYkjA7XowOc/1OgGn3IijXM6xXYZQnizBSlrToW4EE255smzQept+SbkayaJpSa7Fcs8Dxdh5LBOgqIFQrFHOmsL1+k7QDmOm8uofyXope1xajuDH7zf5F/mOj0qoSaMxOM00OSS01tdraX1hSWc0Y+bRrW71ZC18Pox/nG4HatJ6gYBzb0V1KnrDxhUy2pNJuaXSJajhGY76I8UBqqcdSmRal6fUaHxoOrigNzFVInt2yOAo/c0mOtBc2VjoqrhGPq67rZy0aQ4+3v7aSxnYfDq/TwGp8dTCac8ABUSSpd5p4wmNiXTO+GSapgLJFzGSMFUkJEybDYTopdsCyYdaHDY605wuXm4bNR/qc5zNbyi2izFG+Xi4haoeNPoxYdcJrmR8vUYyfIf6grQs1QuX3DX9HBLTEb8ldmuMVfq0urzFtH/MbMkO/MHK6Ty1mmIcTVVurr0BXSg1aW6L29Gi2UczobQ+mjF0qVMRlyCVPy/50PsMdsQjP/IucJBYEInpx28syUg1ecOuQZTD1UV/gy4e3oFyJXAJvZ3UuesptkDpiDKs+pIddHliLYFNJKqWuiegkeuY2yvrVPiD1dQe3SrKnDlbN2h2XElaUjW5iBOg9VZcYQrUKX5f4dno9f39XQ2GJmjAeCtAi0jEwwZODa1dMuscwxUGW4Ldn9IuFowtTL8LcySo2Xq12qwtcfMlvMI+dpzFZJtgj9RUcNmXmLqhfiO5erGDyOoAnjVkvQ8kYarANWMKHuF6o7JAh7YG9tQD/GTn/ylonJVv6JTw53ZlosNlk2I5bt52VfD7LRE5FEKkdhHajMCBAcHNucWdLpkQQTmSPBzBpL7g2XVybm9d1P7BJLHEbQRoWG9TZaP12XhlU0MQz9M1+YJtoBZP+p6gLduVgV3itJ6HtPpY6zZkwodu3IjMNUAB6etnSfO0d8TEy2p7YkGocrhPkrWDyP+izrHSkVf5k9pWoI09BOM7Dx7aJqS2/hhKiCCJlvswyj8jrc7TFbjArjRYJbIsY9JJAjGKtBbnn1ES9UTNJr61zeCuWPzewjHiA2ngJCgtz/QBXwKFIkTwu0r6f1t08PyfDfpzwDlS/2GrdRZkLdvS5A5FlFHL0FI/OlCOEbm+vhZJZGQkdsCPr9lxT3QUT4pRiblupmnjzsAwemybw7W0jLwqWLkc0MmHZyZHKqtrfXMdblTZkm6WG75NSNlHcRSihfV5VZU2DR4hMcibuKUq8aDCSJx+1usCdSlOxXip3jTGcPKB7kylGmdfLWFLupWkPG1RzdS2SjVq+V2iH8D9rp/eqadxPl6rjWTXDFbISqu4RxfhUvcCHC8hA63XLfrqCmBW4cT6k722dvwzVcghjVlAnnhVY8XkPD1Ba6ljslFP633IaDYKCbU6WYRSoNp9SfDYRC7gSgI87i5TiDJmU4ngXttWNVeEk2PiLcJORf5udZTN52C9qaTCljK72ziileiQdSlMRwr8tdHGpb6rxRou+0HnOtMBkFgTAM0hAgWdbhtodXUduEfbObZjtp3uGWzVGExgPAr8WMwMtXUiA5sk6i6EcQZq1DVoJI0lRq6+UTHiIsE0faC2MF+8SOBAev5JMEM9azvrXEK2tTlBjQ7om/s43wgMjlfqiD3ONp5y9uebnTYSogDA9l+caiXTHkHkiDZ+BXXa7xWvlcvLOYkc3ekYMwDTVHaukOBirgJMcVx292ec6F3g/W+eXr/UpP3svz/x8jKWrjO9Uuh88QJZhqMYKct76LUv+tPw7JYiOiT9fFDhmd9JNW0TSmsEuur0P545ADpF1xQyCyoxKwXCtoRU1CkJFD4YgAVyr7DC8XAeFGBCgVEglu6pdrjJg1V3HGLqihSialcAluh6FTWyMy7M7fRHHbrbk4f5nTQ4rdtmxmzE3kg2wPjxOQ+VjF3A2yz25x0axuXjpOsOYDVkVBVmvNJnYlKFcs32sJlX1BUxebys0hRQJR5quizD6rFiw/89viWKPrB1Q7YKXo3u5WnKroNZ8fDkNHv9vzFDvQJ+l+Ohnxv1VW4Bvhwl/S2PiXF3Ch19uobGucDAEZ6zBZHQlUBuV0RQtOTu40gW+YO/m3Yy4nHX9VDIuYgI26R6gPzqD6bEoQ/NkjlcdAlofV8sdtV3WMckVg0hMyZlrYtsJc+D8ob5gSaB4aGyf9j0jP9Geb/C4ZGjaToaE40lRPE0uXTS6nMSw8+5c+8B7q8c31Gdn2NOJheDWS4frhz2meb5i2+1eha09ra/epC5/0fW8xpawc0BPUbu/CXMREvxJNhKJBJIbsHD1smHX22yDw1xqWpmTxWz/OEdJCE+SABZMGlzTFP1ied6QFN1OL71KLRl8EFJif+v8WCmgLnBH+iuOzSEfjobtx0Hr2nrfnBWMkG9/EpliMihGQg2vmORl9+xfYKyJpffyYoRCNAhBEZ5t3YeOgHAnS3xzes5MiPsz+sc/jZ2XIt6viUHaKuRITrfPqlP3G4yVmugxbrDGsfPeFHEKrtAMjz5zJDtOvUmtPCNm62UsnBKlSkC1k3vVWSC+0X6Ul5WyDSPreRzUhk0/uThOtCpAeH5x3n2YmBYTJhv47X9p9hyzRJc2OMb0u9TWVnCSDvc4tT6Z2cbqID1/eMfxUA2PnJ+mqVrKidiqkwcq7GgMb3O7FoG8Toc4W3quWdIghDIcNN3ii1VfaFBjDI6egsw4VjSfI8ZQqP+0cjAsEF4HkrTk3Olup5NHuEocgWzDcWcPpDvC66dohHYPMHIaItRq/ln9nrYtgCe7Y3j8uBq8CFJwmP4qZ2xHOZ8Wexb8H/pZ4YjHtY/d4JlHWxG3y0tITqDAc/GDxgeXVbeLdl8RQ2tV9njNvsl3t1/AM6dmk2VPZwXvMKAx2Fh8PyrU8HGBXVDWEr5U2RCZt76YrFgb8V2Qo005FxL7MvOi95RJZ1JNqY5hb6/hIjrpQ4daSTdol1hxzU5eAKr4Go1dDibGmR5qM5WOJ2ySTH4/af2lirotTNnwbbWnJToeWntPYX9YcpOX6JatK26Qx1pxUiTOGWtoydTvyDXXMjogtvw8hn5XJLDlbSGncSwlMKnRKpCXknyfVfYKwI08RPQR/5SS0DBuol+0V4eAFpxpNnrQIULOKwimvqVtuv5muzmyz2v6fmqAYg6Kpae4lwG+vDsHbxGjtmFMUujVdQ+79G8lLsSzpav/q3nAp62ccfFdpTk7dftV3R5piky/kPW5a2Q8FxxNKdFV8yws1v6jUUhEsoPvuH5MnTTJJP0jtoLBqd/jBiREuNe/v9ExItfuQYjIW11LYgeiQt3l1Iyk8dcbU/yP2iVeJgqBQGzDRAvHzCeqcUHGJL6F44XGPe3MIMXWpVr0v8fPOZfe26dXMlCYwELrHCvWfPuCTTxAuwb5llzlUQpNDj7lL5qHV2TUoswuQrsoR+/uQKm0Lf/YReGROjWG2Zlj0qUzeUSuAZzrVbtI52cOvm6RayH73NlkX9KxTVg4QMKvaDsvHVLFLGlwybnTPsGMkUCPOzGbX0E37xT8cAjFQry/fcDd2PMBNWmLYSCy67KydkX+sxQ+Ab/8umWidN14sCZ3e1FJOQb+Mgn9AyYiNqylRuhsIJ9nWBVFRpjCvKBxM/nqra++OCQzq7T8OQ2ZDY4nPeO1iIiusXLifj1v2aW9jWjkOE6u3e/Zh0hUxBX9OZHYK0+pi4a9uOWD9ER+vEGHA4JcBrzh2Px8XcG6N5zkZ6pGw1zjLMHLMcCoTs14ROgwaWXvZinFGVbT2yvI967rXDTthbN3RHPlxmizySZNuH7HIof92EAmVSE/TGQpPl3cpVZHHggBRa3IqlTbMMG0IQ75cU9kLGlDKH9aTDRKWx0GBr9Nnsipp9jAgYXa52IXXMu11NH9ZrEm/czMIye2wsQ5XfVCd14BlyeVqEtEty+23tiia/ag9nbFm+MApUwLgSHXTOm5xf/QlluKAawApeJ7jnJq9lJjNUrk4kPXLTvY2m6PRHAaT5na1pET2SZ0n1Ti6+8hFG4uPFHa90+d2CE44bYnNhJK8e0vG8B21E3Dc59Z3ZJGqGLOFOCk4a17ni4EW6heZKiUK8EDVyf3YNozAebHKkRWAO89u9evV0UcAjoWzjpZ0602h+ltiMv73Ea+DoydiGXa0UnsmY1a3FdMcRTt7G88JrWZ665pyzSkM9UoPhu3P4HFVlWODmsMM7UFV0hNGGGkZU4teJvvRhfntqwh588tuTpStDsllHm5yYY40y4mSwq8/kV6q+z4AfLGzjuN14Mj1MljvBYWLV04kdBBfZg1KTI4l4pzBrfQa7JdwnpD477XTBApTAtGZUMjFmyyGKqPCd+u2azPFmRiwlHAVd65FrKPiPk2oNtSml/4Brdz5eOnlm0Oav8cJGNm775o2a3f3yUrbcPE1b2FhdDNJo8c0gc2gS8zLg4z60YmDdtsABN9CU5CAGSPVb0/XKwDdg68tGVxUDShyVeftM65oTqLmIjwcb9Rr6pI85nt0h7w5TlWOk9EpTd8zSCrJu4ePtSmWVG8dlLQmmhPUQTIB+u1bjnaG1dcC14ztdnJ5bC3qlbk4/0CfnXP1UAMQhiyJ6ZHFV/7DrwG/lSnhfZDRExUXAClVEou3Zukd4Tq+1gCRrayZzT62dEsT08kyLCyWlEXu4vc3zenQP4wAJ/ZoKANwdvbMv+Zo9ZqqNe9wOy605NruyN+1kVTMHML605207qO5+lHvmSnLeKvtTvL4EquK0MAaEriNPISaE+ZW6PkGlHB38KpKbED63eruy6vDg9R0U4ARWpqRLuhl7+eUaA0BttiXMAe0LQo2OXeDKiyJe/kLvShr1Iler5Yc8lOaakJSLwhQT1XUN8rna29KHKzv6avGAsvOFe23F7CjByt4zj4F6rtr4bNtaVH6/MUcuhOhw7NUWAwkbOXpM8wIwRCEPVrOIvsdMbcLdtbC2EuRhgeSlldcEYyzCDVTfDyx2NST6IUsm8NIYmPCX5fQEFgecJ2kJnUssvu2YlXI0j/kbuHSWNmOGa6ovEc56CHnB1Ha9rPR2jilnLZ2ptseUK9Ftybjzq8eeJwh32NLy3EKQDz9vb3scxOIOFD7dA7EhkIxhhdaVewkKtYQihJhQgkd1MGs0HUoDYaqPAgce8ZI+tSpDJYFLgBqN/7iVgeU9zMLG01rT89nF1CBA8KIPb/ngnCQMkqzgRQK9afT9Oyq3bIdyEp2OyozgjHAFVG1yieHinbWOgfuBzpAyM1ZuAiw1aiMceejPzltCJlNAm+6Y/W3OAE81IHvagspGK/p7nPk6sYbwwMBTQ2uS5iaZnmDDg5NbnEQ91IEpGrPeG0K3XnOkhZy2xDBSfypMcIOuDxBanrKHnLCyQkXvQdYxU0Gs/O53hJ6NHkz28u0e/G4Vz7ADmvJow1tcr/HhwuWyI5Jyz0E8B72KetvUjp372qOV8l1OezxQAKavXROngxZCfXmM2/AJZ3vDn1ih9BEnHeyQnBKbVWKtBuHCOg/MprhzsGvmhiUfhz9pgU9LKKGdYWJji2hsTKa2vUs66zrSU0kw2juus9sRHKPyqiOP3LHqw7zySeabiB7Nxdno+Qatuu9oWWb3lC/JUQPt7EK40yT0jPLx2qyOTFcnu/X1MUTsOIoDrTb4mz/gZa30UZL0b/75Sd8Xv4R8QQ1oZYJ3e1CRfUDXc40vyJ70aYcroNZRXGlGB8/2p6k2xR8zdLgcV0yH1KK0rZxpg9OLOaGbamIpF60aG4mvLiQ8qYAZCvFcW12Hv6ADOjrRYA2UfxzOnxrQ6wNLqcbAmN/2+3ktCZVTX7kmYi2NklnF1trMCsMaTC90ucslSjrG9E8yvnrTJ8qCmVK8qN3LFic6bZwD/zVYrvC0Z2SyUQUflK7omgC+Q4LikYY/HYt5C5oHrAdxh1kqDI31+q0cVctkb9KE/JxEDoWTA261FIbTxNIATgg8jLvhtRvkY9lm4eVMBRzluwWXZN0SuIuN/b7bjSYz+YoP4sRzp9S55V0KmVZNrkXmYuusUoK3kmeTBR7t1zXk7rR1w7vlcI3GQ6Yzetw2TLM8wuzakRd93xhoqvqF7qjivDnOk60QIuzNPcLS7MALUCV/MiqpSpAz/bL0UMsiZYN5zzYLSNT5w15zXF18cJsT46JiM6gVTDFdY8mSjQwDdZrbEiu1RpE8OeTdlcmfgaS1aczeT3krw8ZKbYvp3yBoYUKJWlu+PqJSkPqeXYNdd4g1q1BAFx+y8RIqlQyOY3w050URSdSG/n0UiXKdZQ+56QKCk4I7a9qEKpYhBdQa3qx0nJTdgEl4ZLV2HluMC3tji4RUuWqyfv8eWp1F/Pa8wo2aG588so7icsbqqLWEDb3aCmStp1XW2+RykuD1ZEWleYJ+bcSItGqXeqzw3USU4Amaha3/NMyD+v09S3euJCVsfNWkQfFZhDcq+aMFXvvfDa251b4P3Q3IKuYDsXkPDJPKdXKavp3yzrUrlD4i/Qa7Rdk7SxyudatndQL87iV6S4tx5ZyM2Q1lelKoKWTgCdhLCETS6YJUjmaW5ZZJPVaq/ZNNNLe9g9YRayR+D8ZyOIBqImtEFr3i4bk5paIKf3ptDjyVHSeWpQEPanJyfP4PbKRDZHdMwHQuKLQ+li6zHPEDOG3kqah8+PE10RK8p6xk7EcRYXfaoJFVORsFlCqG5jtqMDjxR7WS8yTrETnJG40/0Ljy3gNfZj2jF+QKKRy6r6LLskVqsWj78Y15QzSrL8Div+XoNTwio3oobhXKtL4DwW5jMXyQX8kSo5RlAXHbhbaWA2dyH82d0BRIhrOI9t+d60JM2u+jUqveg3TZzJglgB3UZwfIJVqrE934cvcQisR9DeKPqmAmRSKMvuuXw1huiLi2gTF6f6ruC312b9YGm3SSpuoe4tMqQmTSUBNk1pbUduOupz8rh3JaOspMYZDxschix2IN70cXZkERwIpJkUKWvy9ucBLNJJxs39c3DyMP7usqjC0ScHOJwWE/0KiUS+fyGmmg8EC3g6e/saqv7rOzNaKk06A0b4nQtDxTpic98sCO4p1Nehg2ktCztc5njYauVOmsulrr8buCH3/B51HGfDucNb5Ug9PTQotjQRqlotm0lPCDmZd7d9siJaV6SZI6IAcy4JtMoz7UvrxUNauMjHJStVKjtN15Cn2f0AOGYZ0BuhCE4/YBmWSDtHJ1dXvYhFJ+pPTn0tZBAwXTDglhAvPTiSO9mj2LjciO0u3+40wBqX5+fz36FCDi6qytWyJZJDjIRrn+THx13B8mKN5O+v3I94XDiHVwHShP5BM8UHLHEZXiUj2HrzwMspJyGsIGZIWkTBCwrFtJjlmQBsLC/bISHIHm+IylnE+/zKUMQ2io8ePz3XJg7/kLFfqmLbP42MMSK11Z0b9lqh8T/BFq0O3DEycG0g78iICJb1xRs3/ZBl2+lk+OffPGxKNahqMibm+O/uCCJJcAPBNyKecPvwc0sW2wm3taPyA/0z7HsRtvQfLVfIrFSiwCG2QjWX01nKJNwwh26GVUVvr3YAYz851VnjxTeGvYars1mcjgCIEnqUF/hSx4MDEb4b8i1K1Ng447lZcQsQxQ2jAarNC+ICMul+3SPPKhg4YtsJe9iVjmN57TR5TKZUNShdgqTzfj3o28A7ODlEnkK/DM9RhlG83L6CqCYwWyVk+zD4EOSq6hr8RmAypU81os4rztMgCYdjAUpB1wC0phnnu0w0/GvCdH3zeNs8G8lbo6pZ1c59pj3hz87YI0jZUEPOw/QDl/CVm39C3S/vqbnqxsMdnaLiytUYSwcm+cG1JA8Zu6Jd6WLEqKNAYt2obLP4xNIs013zY946iqw2JSoXSdg8vWvU2WkzEfLP/y6rwrvJPclOyKG2LE+sViolJVQ3ijHC2KTET798wE/xquVt205ajZjDnL2l8UzbUUhA9LXEQ8F+EFF+6D45t0bsyEmntVAwy+uqoLvqBSc6QDmXMaovPRb/btzI86wc6R8liI9FLRAvIzvPWZNT4rlVoNOiW5iiSSvbw+LCAMc8+zVgvQAG+i3M0+pZt8JfXXtq4n7cuILynHbf7jpEfbDRRycU/u4IqwleVnnrt6smM+X/rfZc6tczulXh62SaZDI0PuDCPTXi0f9aFM0VGRIERTO884FhY8Og2l2W5JmSVAlrB3iwx1ltYcXrYLdftYzxWjyT/4s90L/4aEss2sY5rqf64O/ONWfL16QGXSqa8hoQjkCgzvBZaBoLZr701sjZTbc4A9pAOx7vX/EJ2aRD2lCed7TglR1EidMJ1qQ050PeOVRHTYXL/rNJuC4By31pjMwEl2dVGs2pxOmqIipT0tpV6c0ALtSuS8r9zM6OTQ2pybceNGCP5h+NBkNWxAPZqnLG3zm07oa8HXIZVH5HvXA1wL4TDY6Tn6prlXe1z6mxQVAIZ1GbCG19ltFb1qiT1opERNzoxF0rbpgfCaoLWcBt+tYeS09mBQNrlTRt1xr7FFhbTzs2S9C8aCACRRblfVYtE7BbtKEIxc/7eslBm1Qv3aGxOMHVLEDOtrQwSj+n+UONnsoMRXijnqBHbh69rpComEdxUl/Hg/oilYFqJzVfyhg0D4rFt+ANjm2FwM+5E7cMArarhKqe1oEuuYV6eOfDWvhl69zrImi1mMlLsL+64skwQsJlG6qrusWBSjbiCK2pAOuX+jN4nK9dUGBVHczZm0SNk7hYVnAtS7xXxNNV7T633/OZoeZnyxhgM/zU3ikrxYtM3CPTHDQQcb0wXuqd91nse4pitK44v/E3F0Q8ZKaF+NrWsHgRu+4u/j0Uf0HtBpAp5fC1ldvcrFbPyRZVp8aHhm+xsNupzqtW26Y2z/OJDlaFOSgB5UG/4kMMzs4xPI3QyM7jVeIwTebxo0VOtZLrdGNwOXywKTgD4MOKl9864/ap9ACmdTMz/XOoZNgEps034iwLDx8wBL34dOFTGDEnEJz6XmrD4PGIyhLP4U/pxSoZJXGo1bq8a+gnwHbN/Lb+0lBplv3TUUZLuUBS5YqflAlYtiRb2eJDirk7owYApkXXhwyrwAua/yDldVyjpf+hB8ex5p3duzX7hAR7Mye6ez3zQi+6nrjtHwemZERRJzB5lKab5MZD32FqQza9zfoABag0UTpL6Hh61EazKwlIqKvkOnpYYVJ+HthEYWJ0UyjnNYxXIIVZKaXSC9sJr91cq2+gEFRi7NvjsPedQbhOtOp2K6esNOpGbUmf+RrKOKg0WtUpJSRyc7s1YAAyVyG8P6axOTHL+kXpAX2pL7jCJZjBHK2ZvyPRXXu8C8bLkg8nHQXOte+vh1xT7kIyVV4KNHxMYwDI1bsBDbtsOLQEnWvTrGEBYgH1NZWwWwSpAdw6NjWtq2yaVss5AShaDS7zc2lKZGIj/nht7Xj4UzlU4L2/wX+pt1Ll3iVAXEGqPAJCxEQB8RPDW1bJw0TkIeiy5dxhSzVe3eHQJlS6q1/xAzdd5TJI23wzdRAgGNPuMZ4aqpPz+6HUeKdvtntdKA2pUO6/Q9dkDQKNqfKvT6VQS/1IRJc2x0hVJ20CcyI+iHIoWBDwkR4O3bOWKVL8Rzo/LlAmpqMVzZpt5+G6C8T121VuZDEeV/HYalqn2Uiz9qTXJULA73QF0xsEsNUmBIZqQPbStFKtNj+W37isQkiwDv7RijWtlLjAnCxpD+RRWh/4OqMVYVE2xCLZJwJYfkF6KissDjztLhcbaWxhUrRNHX7WtOaF/uXhjFH29Rg/nHaXU7CorcPNHjDlCPFzR2gjbVBsNDlVD2lr7S9nIYb/qjUoG5/V511gwEdkEgQuHKSXuEWD3PjpyOwKesROLFnM6psAGaR8I3oGo54s8bqsmJXDa8k6szaJ6kARpGUKAWl1v08e0jo1kcCdViAeCg0cvFgQIGBEZsXYLWxK8HxF25Y4bKNvcQeSOMACEJW1lkklcz1eTzWZMp1ia0kbcVlnc400E6Q1bSpofvGIV7UzM2VEzDNeSTVnTgmtigIz5iP1irXhuHM34WdrONUxQAgXa8V6QCwDdMA9sG1Td87xsW+gEWJytgWh+uN1FnWPePG0i7pGxiVlluquBRBIrLgzt/twd/5Q7yRF3n5g45VXZbdG1DZNpyZ7mCZEZO/OpndaBsao9xKQEsgRWrhVAxwTg8cSsP3vRtb2zXYSt2UoWHJg7R1qJwC266Sx898VOwuFOcKiSZuCYihy6araMi8AYH2e8LiLOu1VoQNVWKLi/z88A3lu/nvWcNvTvtlEY5E4PINeG6DttkoZpmSD4p/ltfeXMrY2vX01Ke43F2CoOGn856hZr6E519LExj3dYRpoDcuXs7QKI0jgiWf8uoaQJ9hK18cRwOSM/wmz2e9HZ3bERF0FZw6g/KAiFWNK5c4fsm0ucUbThgrjWLocRezY1y7In2D55Go9uu4XCXstnZK3L1SiGdskh00cjcN+oWioSInMAKOPtmWHYfBiJ6bcMhexT8T3ND8+zfkwJSJRxgGjru5Dn2eLyuHm/wuoCRLaYvc/wpDRu3w3JKfYLGvfECaqV1MrXuzMxhQs0BmzoJ41xKHUwlEQaP4h8IkqBZw97jIv2M7q2Dj6tqpFtg6Tvrufn1hvdEre4vyDuid9P1fT3VonmNbIH7fYscsNIATNqD0novwSco1Ugdia1mdbWoNeFwZg2N1zk1rPDZKJHxccIADK/NeUdyZoDZIUYtmXAt/aFTkJlc5R6DoLvxWUOjngqPhAu6ATxDwhlqou80dNTJSj5zQM0gq4hT/yF84TEKDUAOY9pax31MVepbZbi56Zj/AqBwCdL0I1DUFA/6vVL6jpCVqU+B9/Fh9TpFEoYjfnvE0sh0yyvedKweJh6e2DtAjcTKzLvtDbT9ev+UKH/zUOdtY7wgOvl8eZMWMYti/EoyxH4lsF8X1LZ1cTEcNIUuuPMuE/NwY632KZj14743HoMQqCV+ejnvrGSjLC2BBGRO/4v51vyN/LpC/812a79ZAqx365IXIK9JPExj/jU6u+XFAV0lO2ksPuS7irRL0jP0e+UxSeUP3i0+ValGZj/l/+QEMKWNPOQX+/mVeSzURNbffbpxk3OIuUKBbB6qpWEQKxMj3Arn7tp9ZUQiXqhgbbT8m/UzV//Cw8LEWmqjTeMHCbXhIEC4sobuCJL8O6vtiPS0qaV+gsEzEAm5niLPHHRVbkylP5uWlZbrTGNFSax8XgvKUqwbLQYA/JQWr34mYo6/Y44cbbXfnkndWnB207xhunsz+dIdTUqS/ikheLrdkkvxbuxv3o2no+afIHTcIWzAiVVu9SQgTtJW2lu6ycpEkY2zvslyjpjgt8JKwfJjw6Wjf9M4I40RGGEPvcQeJQX68QOVh71ctLfkz7cpV3XL3dU5aiN5wV22ajwdx41aLvaeNF9jnBKQsYWbMCxtlXOMIjELx+5UATSEUmtz2NXLdXa8kk9b7pNuwvCDtoTIzVqP6ytPP0CtafId85dFgTTxRjXeDFASnZa+3Bt3qMtiWTVVXdzl6oz6M/peUrlmwtU8NEHOp14TRg1GSLlgUm2g5SGSNcW6ARsgLZfn5S7fdhNgjfIxc2Vf05rLtv56+3SkfBpbVyjFCo1CNpsBNSOEvPRfsAeuP+r9TXud3SZ3h0ZkC5636rVxiFuUr3ANGXpN2bY5csa9C0QZzCyx/xwvM4P0GlqELpqh0+5cf/eaic0KdGGIe7DdopfkJBKxijyfgmJWQb+2G7vGuPXOfJIySURGedQF77vdr/1hQJqerHVYslyXCMFrXyvvHeclbBt94hIIpR4lzNMLyqJBnFhQ8hFJq5v3LTcpSa532KwTezIXSyIDdEPaVfLOOSVdO8SacoweTabULUsV+F4pvAjEcC2Tk3MkRb6CNrOmAWdVRJSVNodipsqhyCkBXgx3Nm67c2Bp3SWbHZAAGsLFWgwZIpqrEotaSY6SP7Lfu6RqSS104nX0Sdn9UzUdd2Rlk/0dpMzo3OQsqvo6KShuanxEQ37BtT1LXWyrKsrGTKCHm+QFuQt959xJI0jfEGY4gn1ZU+6VhJBM37G7EJUh+2ck0BnI8Bg9nDXZGjz6aDTMd+NS5MPm5o02I3p71KLMPbG1aVvtYuAqGIXhq0dduxyy8xA32dupLLwDB37O3Koe80GTXYT6KUEtFWOijo9hDfuOl289fRXOjDQMoy+7WgUtpc41bQV0Be8k8A/VkYwEC7LbUhykC2VKVuMcOq2uI4LctC9WgAjsyq5pZFenVZAVKLxv/cZ2JqE6N7m/67jmROWsAcqKBa1zU4bP0AIBUzPQvO7p80E1PVC9OvYstFyCZh7pkS/L9AOt0Zfqt+lyMy/MmG/nestk5eFayPIknX0D9dVK4cjR88+XEvQY7uNqAhtW0UlKk158BBxxPsZS624p4ku+BGsUp0zUQnFMJa7U/yqUr1Beb9LsXjN6VwdCSnoeTx0MCpcyzTmirMWP5TZ0c6pDc0fAeyK8vKGDG2n7OCLr9ww5OVTw85+oVyKCBFOwKCvDlcNqldrjg4S8AzA7v8nsrDLr5rFpWFj8XWk36gVjfNGStW+Lw3BhzHNRmSF2ytH/B3OHdJKoasPRbUePaG+BJKZknPHzoavCllRw+PAr1N0WyT24qphzHhyMnPi/cXObzc6HLcMVOzL1NYBBHFmoO4tvZbfej4lFpkSGv0DO3y4TnYL+P3x7BZyKRxI5kAQKOlUanvb8CjEbYeJFJXTaIONd5I0ePV3VVbzkNJNlziYNCCwY6Kr/R5BTH81JWbpyhFNazbQvk+jVcSmbrBIhy4jPsACK14xlZjGgjqkulOSfXh7VdQedTky8ilXJqkpBI3S5JXUXnb3J7Yv21BKURDTKskY0WgWKrZw6tIMuzd0qCHijRETaW6RCUW8J5o2+PC6M/6EacWCq6F8Dy+qLChzg+f/i2vQ2+5A0l9zNJ1LEPjQKoUxWNHU7LrZibmuPo1Qde2ROul0D6nG7hc2KGGEf7Qrv831G4Y5AK5vdhJGDLgRq/uGKqQ/wGpAK6EW00Q1LkpCqBXbsuPn03XxM7hk39v93caN1r6ReltOCPLoAwF3Bw3/dbtJ2alB4wqDJRONE7cFAVUNzWPPtUoyh5BHyINahTwiJMZS5RktMleWpFatVjprl0no0T5rr+TssFGraOZMIFE0UGd6WKiOGQ/TbZh2ZYZHLUiQqt625rDu0v6LQCrkncsqfw+Mig9cJPaJ9Cd2t92fJxWduAkx4XJIHStt/RmVmbbINj+iBv46O+KjDE3G6gdNmWuSnvOOUfVLfSd2qEQq/wYQPfPXNnqD+7emUgGJ3bFZMFuAM5UHlb97x2C655dEim2tkFTTv5X/JVcrNPunLEYQ0CZqgn5HUz/pHZuwVmUOnSIPw7Gz/8IUtD8MUlvWV4oxE5GmUORAHddUrNWS24t5cORYq8lJ3nVX+PRGoTkyglB3S/7KEHg0yJbdIwk3YkrhB4/psG3RmqwUn0zYg1wc0Qg0DtGZ+9qNxAL9qakVy1ACUaw1B4+hZyFqrU36lPvBWcQLs8s8AunM/rTYwB9lqIt9y3hO/XnKSSD9z5dFV+8m/HbZuN1p/ytktZMCcX7ylZYzV9Gs3ewftI6a5IUvUTUwCpCoxfL1NBi8RrunfUiLnaoa7FQR8nVz2Cwus6Y2atgOBgGRBxyWOz2p0PPuRveS9y6b5w6Yaf1wIzfQcwRAvpcYb5sV1H3gVRiGOVA5SckOWjZEtmtaDGaUfSkb0kNDJcT2lvSr3oot9nLJRaIBa0OJEyt3iCKL8bkjN47nOVuDf683S15tQXGrOvwAlkH2s47NoKKCb/OQv2KpVm0o7DLMscjN0o8+yj1wGlynhIXvj+8uO1EKvaUNyc7AGFZ/09aDjWLALr+OTpopFg+TIpNFDwkRDPRIggpsmtDbcwW6GqmxsHKKPq5p+W4x9oP3hiaxDRheNBC69UnzfPVZC3AZtllVMfjJmTbs8w+i3nOn7bczLGcWesO1c7JTRSj0FaDmc2HpzazwrgIbCvpfylIO076YodppNzbPfpIDd83hyqvJdJCd+qwbKx/Lx+2LzJQM+E/rXFZYsS/3x1JW6pynG76fJFbLonIPFkv799rQ+u3wO89RmzN2khkTXOpszMCwExNz+Pfxsospqo/QTdhrXO2UDfxoBdcBDZUAbHXDwGxSclA7g1Mzhb3CvEYhaOTHGuV0dz5a7b/zn4tOzUm8VTlbRnuGyDHQ0sGorTfqkoFBwvixNQKenirDVrEASnpLwGDHot6JAya0uKPSKmuOTMOAHlGVXMlX9dWCr4i6hOmRC2VaLZV3CdFXEZX0H3Lb+/03nyiakpW1XUqTZBUtbLpx6YDItLTTvpAOzy1sFdGPKS+QDDKmhwu4dsTPKOT8XhJjiZM5LqNI8fBcurXxEMuV9tI5ylgwp97OvU+yjPGo+iwKVOGPc1yhb3jVEjc3zE3gm1uSa3+OOR8DmgrhT1Duv1zwQAvKeZgMMZPPgCtsuGwNDY9gzvg3FXAQyDg+ihypGOr6/7dW86GdLXrJ33PMPTIRMlu9Xuw3L2yc9CvQxcFTnz33gIxztyv/L1ZPKnR29RFN5y3GicedXV6pT1LxYW/j0CqS6tL13k4IR3l5d2gEilT7gDb7VDQW7/OazK9R5h9w2khbwXpVDVaZbW0wDqoOANaYLVBuhKJGHKq3EXo40WgGypoSD4AeCzOnvo7Pnw0l2ZQvNOWwT4xuY0acYlqP30CDiH269Gk5nfL0xLL4FqypUNkmmBEprcnovbvZ1nrukSbMLWZO7iCP9OcTaTtNoeWmQ5hurqziciTBrcDvMfGOfsxujGIbaT2G8rvCFCwTlbyYsbDNDXP31uiTzN48dWCfY5qQ2554elebpM28e4v9wK6K7V1Bqbp47sncGYO1czXAOHZaq1NRMHNSlAiRf1kjrfv3/q+tM2zAReBz3yq0loUPQRk1zmgmYesQWfAb4jXxd9YuzchRqcCRSwS4ziIU/uGfVgMnho4X3zT54c+XZvIUmmWkq7Ri5wHhZgBwef2IMv/TsIRvP814smChHPbpgW1znDVXcZqbNqEwLR7OsChi+tovQ6Dbq51WemxpnlyO3we0MTiWLGDZ+W1P9kcprfxpYS8E87d26fd0+QDvDTbhugYsmUW6kGNT6rGwwHUC9L9sTeJK1EAZMUqJTif5v9bShL0vUvws9nopa3kmRPcNzRX+DgOPxbfoyw+2haZHwMO1rwkWJVXFDvqp5Z1s1U5B5bImy14BJ96X1qSnyuoSABuWqXqifRp0dKLYjJgNrolwL7rUA7nwf9REKnkufFPTtJprwDzZvtM3evECnoovWDntHo4Qr+9XD738Khe5werAt/EQgDUSYVdBB0qGjW+K2m+PMROtdWtI1H0Wdq9NiZut0c29Siuq+ixhZvynkpWmuT4V+g32cIOM7VGorShEr1Zslh7m2/qJsjLpU5JtlpX2MoQ1LdQKIqfwnRdADIAV9sr/YnCmmnOk1E8by3Wut+apK1yePnUjilnarCtWkNdO7Nmro4jAQRPPdEhNZc+olN9Zw1XBJ0kNYwvWC+jMZQ5mqim8oWh1NFBfeFO6w5HK5u/4pMTY7HkywPk0BBzxeD4subh9sdb1pX3qQ5yxXrbWNJYRrbIqf+JSGrvIdFMEET29PG4MFp4Ex+b+QsdwnH03CDhaufmcBVGhvHQlgAojszcwItR7DFAOdy4fIeWLieKv6lWQD8Jce0x3oQ/cuUwQTNSbTT0c6JHmispz4w6OKvzScfQz+IcpTGo1Q7iZIp+3O443M0CN2idP/eg13IbwrJcBYdMPK83ZnYkrWsHZTSsYQHeYi53aifvsMk06yUMpBRdwcqzWU21J6ERaz3VeGV4MaiaSwHgdc/mu6s4b7gBX9VXB0Lx3ofIc9bt1mENwqFfWUrjqa2T1uTGCebvi6fIjD5tV6IE/PDfzv2L9ZhGiF/5PTG2DodN+T5tw4yKSI8Blf42CMIPD+30IRLBlkCSOSdRFuJRCpR8bBo0h1bBg1NNjkWI/3qzdtXtuQGVpZ4krBqqQV2pF+Jf0qkOAamiNTczLedWjji4oQs9n3e9/44BwWRj3/n8eWcu0nw6/YXXk4g+wNZYPDuwCeqkUxD/t7JJaLQg/ty6xUa7n/riISzZncHWz39ni0PKKTfcH0cmoWFFu1hgICg6rovH3c4braNTH8++clE/Smz2dArhzCJkiQb0a0wIjt4a//SFV++dNaqziOSiYpJ4wKvFLB6/qNUoTprzyBJCfsAqODpp+UMcaRhLDdDeiPz5/TOr3AoWpi7+Q0TagzJTcRUizb7hj9iOF6h4t3+7VhS3NMkqqLuLbq9qAxxnkeUkjnhOyAToM3XwUkz8b2z4SM6wiXQo2PG0F2vrFCkamTYHO/PtPqYxnuVeLLxIRq4vzHikhc6/iVYawCP3zkP7x7GS/1+Edb1IMMUu2RQZg/mLYkJPwxt7ZkSF66+sLdC7W+/0SeinQ9vzYiUw07qUcr2puJ7Rzo+IYtjhSs2UtkkFberRdn7J7bwZqPOHEUsmyF+1KBg6Jut+pWUqbGJ/bhQ7b0Qs6viToJj4KYMQLdoezITmZByhrXtRzVPGNQJEAv1cqcl7vap7/6hdIoSeqvJAodMhUctkOhSRAsvQUT2zXPMKNry6lSThDV2thvnY7BfpLeECRtKnOXPHOmoGJxFuzL16lPXEMuBXOLXlXImZtzT1glD2q3FHZ/cOWCNiNcaD/cqL6VIJXw9tlKoWpx2+tGVfHzmzpTPi7DZXQ1pARbM9pTTnfcC0SDDQY67NMQzbbzhU3VIuZdS4DK9LVc6GaSfhLDzwdz8pxyRSI3WNJbXA8bjJuFwEXAG9D6fz1CovLG/ONfGO1rt3NS5UT0xMJkTkqomVG0bTrv88HN/aiihFthvVmdALbjGy1TezbPn6mWHuCabYJLJJ5dgxbb8I2GUnZLsO0tsefuMs2zRhr2vfqfxRNZou5So9OjTnOhld2P45PAoc+l0972RWUgVJKq/RbAyN+tCriUXikFS2c0yZ7BXJDzO35xx5nVoDgm3nDbPR1knDGRgyWrE2G9Y/NRA420ASYqNLk5gUKx9tJVllw5JCSS5JL9narvJJoTgCOzVNsJ0so8CYxRaVTKtyVQBHxOZ59ZbHWvYxguNaOftvaTORfCV+rYglNioGiouHdS7PIdYTZ2eGRXvq59pwNMkhvtk+n3ooxFn6aMTR+EDz9bfX3/kEZnh1qdTkqBNPx/2kk8auIFeXs1NXzZRn27ImMZMvsb9wAvAm1GgSPqKZrQzi/0SBuVt0MDeehLeEMwMXEB+m4zf6LrLbZXEsQXXEZ0tjwHZGA28pRi3Z8MxUMk96PbSoHacbdeyFKyYosjTN1ehy11G6/CZ9euQTyhzxCpynLboMBssbqW8Dn4gAQxcySJpaczV+b/LyUvkjZyHsBTPaYiuO9ATLAADQqyR3b8c/HnHvz2i6WkQCxio+H6m1a/FoqJckV1LL47sjHIMVKAz4VkSlNAK+WoaMM/vL3DbV4UiqXA9FbyCc78ij4+iruVGzbSqLgnhfD/EzrNFF4V/hmWrSERhQCucPd1kwdrAGuY9uRM3yKkmtAr7+5GfVdl3QHSzkiLVcbswET043KvpXqD1DSiInoThIsi6smjQipCzlPfMWP7e4xiIoJMW1ybyo96R759TQ4uIHA2BmFUA/fR237PkQADnrot2tALRBU0xVVPH1McBnU8erwYNBBd9vHljS0MSOkg+IzPpxqN8NjRO7zkTnrEqXvuggEvKmTIcKP1POD8YXi9FLtFbb51L/VfggyJmnTlBbbdEAaK1iESuqelMVPSwcxcGix7+eKE24i38+dDHgCm/e4ynSEaYoEPNf51dvfnFawk2lFq/JwNjOnDSCbjrPCevZvxVbGlFDcEo2Kz++YUyOQN0+KH4PNRupZ7Ui5eJhyZy1kiVIM+Hwfq7AelTptlynyh3EYlVO5tIEjcrEL+cD/dJF5qzAQLXxXsHCBNBY2ntPscIymSk2uepW5PcE1OCMTGp0MV2ERNB7y/OZJ6zLOAGQneNE2QZcyTJBPFHcMEIn72wO6/uPZqPL46oNQqTipPfZXyESXpI95k9s5hwDHJm/9v76xzfIeYW6QSq2oBrQebh1ubrheT/W1HtBH4tAr9ZHL8QaV8MBXBO3vkVyMPexUc+uHvpuMuczTHizpfI0s9u7Oi69LoOJK/ZjBge8tTIxKWvaWFMp00j/EIraad6GChsiv8ZMv3IgiPaLwkTCowNTOkWRHYRgVtIf6srKMCMzdwIbK1n+IcO1vVNzAcQ+jbBx4teHyXO5k6vuwXMIcGAo6rNOuA4IZFlYDNX4s9YOL0TLtFEHvVAqMsM7HFbjIBGXPImzi2RhQwodD4Kr9PaqsDhWbjNWtWKqyugpdRA5wPS4tc8oNR4ZiJJx8JvAkgIPqCRMKH9onBzXAf8JWz7uldhO/aTxpqRP4Kba7LafyUw8ULhULOQnrzsQUStsRrA1Rdy9ruDAEUbuJgS7GVX8WvSV2h5V0P9XYjVhmRPsqh6qwBrc1BistonIZhZz2stKxruIGST/orV7Fkvr4QDuvZXV47e39/8I132+URoKPSf/ropE1K+ep59avTFKy+5oraf+R/K+dnbP5+RXMlVcftpXtl8UEC4wu0OYwZu4iIrQP0aQCxy3H/HduiNUQDbwSe8mcazC65rwkW8L6xSYgg9yV9TFqWZno2irOFSUk9+YNu3o5EqfW4hJhSNGiCjAyTiuCURVrWHC/sSz9+89uPUOQL0c2r8+g2hyAqk6Odm5yJArz4gZ5zcBJyg1jWjnqr1LPuMDs5AgffkUQJ1kuseOxUUfZyAbn1muN1SPG3R4zUdXNSkPyaPgFUhWG0y4LGHF80kcRVmKo/6zJaHEWEeUPQ8gK6YPaljh60cKWLE6x40UcpefdQmJ29x1SONJ5HqjYBU9HTzzBvzeyuNPUD4puMrOWgTjs1BrtypWrRcNflbnhsveEaG810C6aCPmkNAcIHwRO/5GpbfbaUl9QlRF45Q4Q8sVqDbArFr8ZlQxdGy1MzH+PVwn1O2sJFYAYMQtw3g1nR8SAcSL5EGsmBOfQ7Pr+qrNN4WsrnooxEDxfQoTndqvTLNE8AYRs2/fUDuVLI+oTDMKJ2dBrr8WizHY7qi+qKOWlKXLXBs51JElppw3V+BRJ6+qdS2Gylcn+6+zNQTFC5yNdk6/6HLOLU/Czx1YSL3ZBRUO2F+7t70pd3MLwUnawDKXra5LurDQRA95WxX3ZosExCvgDXnTAtLEHp6xSIUu83JNXEKlqiho1/fqaswy0hBPvxkJVThGXHhCm1FQ2OpA4usW5cMiaJNPTfokZZ08aMW6DPHYGiTypuqiF99GBmkanbAEFtQW5596HGDdQ6oq22/2g5fFJc9fVFgSYT/fqaSxQsZ1R2NwVGomcj4E6STyfUIPYbtby40+QmYh3cAUtKOjdqkSN6avQ9FEE+nhTqIgGFmIvkka2mX423YqVaaK/njdNNqsQQ4qo1i5EapNtDpqdeUPM5WPI5IkakC0/gxpQoMSfWnZqcJQGB3lPhttVItHPv05bCZdk9kV2SVT7dL84uV9/4IScNwZbThFarvZUFH3PN3in1SBD05f5OguS11mYjyu13RJCdqrWtre75LZGpK+LGYVwt1E6tjhL+1l3TBJbxxjfFbfQhjuOkXvHLRdjTlyWGBiWyd8V91cWa0n4uWGOLjY8PcvK7lOvUZrAfnmVCZ4Oc5l1xlDL06zGNsCotoWq8FNMEqTbplXYlZDXvpTznXMvaA+KUiF3mOqNnGmriAHVyE9LfWmWAopYTYFKil/2MLNYFaKbq06PpGRZqswah9U3+HEDt34TypIKLDfIeVUZ8R97FheAIJjJnfaOdaxqhxRxb3jYLnxu8QZIu43/N2kwbBIXRc+Rdogn6IKsolKVFZJMGpYJ3DhkW9X4DyZ2YYxMb/wHPd+901kNV5LWH657lNxwfdjjESmsydfMiMS9199zVt+KkT32Vg3nFZm3cavzUA8ohz11FTn7S+g01nLIbDp2X9h3xe81tt/MdbsXVwNklpacw1V96B7q67WR8SWDVc3XJw+fxHYRATwHeWrXMpy4LLO3dsGUIVPO2s/1UdSY3dHZmupMWP3eH5Rbb4tk29mWd/mIz5b37adKZZtCtTW1527wFc2rB0nqa+Juu2t7dWXqN7Npkptd5w2QCqkUFTVcByDZOBIQWBOwTpcd9M9M4uOylhGriER2Ea/56sKWdRHeaQZ590K0V6yVDViFtQv2RUwWxP/5TV8R1U34EHfaPeW4WeTKhY9ofSLWzQDVOlI/9CUHAUDp9vfXcsr8mrO40C25itaVccZqTuWSTMvaSuo9AIvHrN7Z3kSvwytcjxUWP5gKEdYOpp92s0RQSDb74W3ciw+8thIF/mkCqh1aKyRW1gMyZI5vuLNJW32S5MgR8Xbf+6dSwZllq8VNkPcEsMy1c4yQVql7GQoPEhrI7vmOVSwf3jAElLKRse9LIUc4EYx3QsEGDh2vfl+2djY+f1VTUPZ3d+EaW59XiIIhAhvWB1BHOcPUQQVZlVcEjbN3k5tWUECHn7t2qczLinsQj9eyILyVHMxdndqXZa591vcnljSqbRd2jhFOmudxwk/1jgZob5h2UdbatUHY6y+2w/OiPYOVjpdaoLQm04ze09kQcJKeGSMoyzXVo52G1BxHQCsbZH/A7/r5eKz6zIRCOtd4KpNzVxGr/Ff3gvmCXJFpEhrI+JnUhrRw/MbbgDi7jWiEC/+RE53LBEqmqlL3a9Go3Umuy8aKloT+xPfSkTZS9qOhhJoNebUQxXgU1pI2Z23KGTz6OntA9EAvVNSQUwRe1VzruL0rd4e8FpsKuq6PhlnpsJK9xUVdyfLXeXO4DyQ3kxemSxYyM9+thaz5tdMBCPu0H58QWiDQVx/Zl6pI9tj/1awL07Zq5p/QmBY7GaNzIpC1clRPONL1qk4d9hn9e1KJZnWvX6KbRnTY3C3EQRyPS2qr6+LgUkvCXOiTSOHUkn2olLZ3m6VOi1Ce/V0Q4uGmYoHMswSVEtgvWLe95SIUclwm515ZwNiIjBYyVE630GF7uzB2u9f6GWeueY8JE64TRFmiltlCve2Hakq8v3YWUZGWd0/EU8/A2JyZ9ONNdIhPrly0EfXVsWS/1x7FyrRk7Vx2Hr0qFOzmSqWypSF3UTqNKhTSA5JglOq8qlZ5Bk+qSYeh0jmKR6MUNprBVjhp5rESDSxTjzxbnYoPl2Fr3Aszmd3H05vyCR1jytijML4TYtFYjE2vqSsRDc93Nb+dRGsH2kfTm9QUSGIhOtqq0dYlfo7Mh8ifrTFEmxYLG9ROzIa6mUpI24I+B+5uEBEeXKtWz7s5974mIt0lYXzT9R1+/F2NvZYl/yfhXdqJzSF8EndKuEoXlqDpisLnWhJoQMq6cE/ZUpTMnzWfqwKZ8dnoZFBH52ct6iqe/5QO2RNMYjXnK65inEgrpYOMx6tt2Tb+lsyHUQpVl0Ld8BJ/G1cYhB4olsvxDd/eCpaKOfO5RFTLC5YI26gaDreUkFF1lRGgZvawTZ8LFTiTbrSkA9yO5X/xJdrJpnubDK/nW6+NjLYcr6182aG5U3l8EzE3TbILSHOmR3FNzcMk18kPeP34BT9jirb7V7WSZpoFXBr5gZ6J0NPPDRIa0FC6kgt4Xbx5QM1Hn5oZLjOxONpomcbKWFTWc1wKB6xRGnoDdh9HiriMZLVRdk+vjFCxwfuVmPPS1SqtNk7WBbXPrzqVlSdUkWqRjRZes82EdWrOmHdiEHBHNO35i0WYv7HcdISXRhbrlNz2FnukslKZF5m6LzxiuFF0NIYsu3cWEUM3mCYYcrB2T/GdeD0PCM/ejDPfFv1lJR/cVwzV3SDdd1DN62wacF0IeaMUWVGB366LEYlmQIM4+zVJBBKTwTU8dcQLyJKlqP8yWzYwu2Nu2YTwagkvHZxWBvoOePYbCrP92HVYZnfYfvIbCMSCEMuVZkhHkZYq27hA0nBT46HY0KZzCE60FdQ29vhcPUxv1A3vNRqQlL+xY0RRm/sdq7gIon3XvZyx17Kpz4/D/ZtYjxCiWApeU2kjfPpOmh/bDoW6v0w+qI0OhxtG5vfFNgQDqa+UIFf8SpRbTVDaBlcM1NQL09nniVL5zOReeOiXMDoN9dH7vQZQmHPfGZbsmNIMaxPj2s7tjvXYgu4qGA5xdawI9UUZN1m/g8/X6EcWiwdPCFCPnMVQK9w0+Dt2QDy09wRKEU71EM+IH5XyNPZ8z7lXENTXOLapSgSVWWxIUAf2qLZvr9/HXd+bdTd2sgJlIzrjq7TnUTQHi6OTjjQW0ioUuG47s8Bbjd82lfy51AoV99luRvx3zp/T+r2H79Sas9ktxFg7vn21YsxPvf9gdeZ4sb1xOg4TBZgQxt6W/Hi6HVzNamoTi6FJ9yZQEb43X9G496Uo7XWplktMBXt2NjTNfLZ1MdJWIdIPq/9eybFX1jV0NSmKE9AFkZPQINWcSvdodsfeH5hGQ0G3gQ2s9XXZ7JcxEoaWKkjZ2FNviQ938Dc9wPtiXWYJ2Iw1aECQBxbKL1SiadmGuhPK0SEW1j2VZ4eX83t2uN+AKndHniQVkZJx+S8iMQgCZvo/InUNK56bOVnD/PE8H9gQqaJ/5GZ0FKLQBneNq3RNcvupVEqHJDFx9oa1uVoepZaTzWv4WcpM8mkuN59bPW0M42WJ1bezqpRLBgXhbSYTq2BWRvN/c5n92ozepC3Y5fUk2I1+W9ZKC5icET//E9obREj4DptHtraeDIgD+8Z2f1qIoJsRagn2TJE3Fr2NapIU8i9U1unH2N+9A2iIjSYU8RSXp6HwrtKdgSMwf8mEbuxIIRdkGGqZU5r3Tm8amOZom5K/5983yxIQMND3XXtVUoGf7lS50PsYuSilGHIC9iIJVcheNac/DFsSV6fB3RQR9jc/GRP6VvVu9AuWDcsRh+qA7oDEbJ3P9yVZVftoui3wkL5RVHDkGO1nzhKXUpaN7fh0WReXT8dT3fMZ3TAFcxFSolN4nsoeoiiPAkEsrBo+VePoiuIuE1D5Ek3W3GF4x5rLAKkZ/Vrrhh6aXpfbaSqBa782+SsJleZN1SmEhqbx/+xTuP57QhZPgTBCSSKgiIxPf1wevpQk0Ef1il1MyDBPEQXNc2FLHo6DDI8G28qPqX2ObEV9fPymwa/7mJTC/+uTbA+HL4cKnlvUVkzLjFSpL6uZr8m7WiOpFoGHfmvFfVfcIsyQ0IPnuza8dCuJGzgUXb5vEn6Vun/4UMafzWSXDs+2w4rMJVk+/RnsXxgbxsGJ6lzdx3hJjb76ggbC7B2nntOTmqpfleoyLodU/nCuEJhCopBChlQ02Quf68vRSnioozPIWMTutvCCVWsCPjiuByOVEmNa/s5sAd78tvmW4IRLQXlpTRXSmKhNObESGE2fHNB5MVYWDwQR2nlOXY7YeHm+Ukp7LMWhVK0iRjQ2U4QLIf1SVIt3dnYrC1TtW90q/27WqUxKOrhckFu35QxC59RjvpNZFsyS11/H7dRQWZN9sd2ugIVJxdqIFDhIJejpHapjT98oEd09l6QFLabVUJdFT42T7cAX2A3frC6lOC/NdFXJsAl7+AISSvWRfo1hR9C+D23+EuVRhtO8b1JrkEcm9Rj16P19OijZWMyszQV9QCChkRLvkaVpcH9n3FAO1Sflx1yzH31MXQkrqNPyBCq0WjRGl4L4E7nI8KvkxREQhYnYhpja3BY9nv46i2L6hZUZf7bAXth7wcucQKoqb2gsprWV+q4A4wwF4mEr0E8aBzwTr18cTS6nlH++fQQwEX64elkjTxX4gUQRWBZl4k1VPYkLKEcvQO+0pBbXNU6Yn4ZQyIyGxZ/S2GZ2GvmjCNLWXv00kQ/bFVWvYcGFyTUNFvjleAvpVpI8UJSJft+lTkbUtp1EUVaPIOTJLDmn8Z/bUNimdM/rm1VcdXYfmteiVc29PO5MD/l+HKL6GvdfgCo70fHYd6veTKwUDYKPNYonF5bw91TjTtdnFoqCVL9NvgQlmtz7C45W/qsGF1lIy83SlVdqU5E197JHvxp4lGGRa9SN1hvPap+w/KpVGEffwhP4dsyIjvFeFPewLNMbiio29/vUVLaZVlXHJRZNbJWZahiDwOvbaGBtTfi3LY8Zks1HxvlTVd56iZ2ZlQJVZvt28pxXSjeaIanJzRwrMxwWQOmrxv+FCugcV3JIlygMV+rYG36RphuQK1rW71mZN9hL8dSRKP6JJYr+Ni56rB4Z1ZMivZP2GFnvAasOjhVOFY2olcG3eRo6dpYSUQ7h9sFRbN2r9i6RNA314g0C0jE9vs+LGWJSzEd3+VJYshwcOQeHUr0ekJTR1FHv0gvpkppKTxcsI8diulD2MPTZfEDQe8K2GO6OFxiBhzjqNSSHl62WjnF+Ff3YE81FuNMrCyd3Td4YioTQbYs/hi5svZalYwnWOMrZVajpDVztwb0WbpApCyPwsBJlDXy43pjXA43FV0X4zVeJqnRI0dXoPHBE9opunWz6JlPlMddf6gdePIrUVeGGPmHqlbsXiWEQRfPjW9BP2RJmxlM7JhUOC56/pAGjp124TpKIL5B3WYayjFT4TSKG1wPFv3uyYfPUfYoqRlvXdqk3we/Q9QCrFg01vfhU6t9uE7w+FbdkBUrzQ8/Kj3b2BGuKnPld7bpLVMVVqZkFwHQZlwFU/BhVePCf5OR8dVf2T/46FYalD/+2jdQMqb56Gfh4RxcN1EUal7f4FFBGeLvX5Au33MDTlZhXP7IfDIgidmLOwgW8qhNZRWpK8Fadi+m6Vg26Q8mklUXWZSC2RrqrFUPQk4wRlTitWJyil5BDQ86+jgORdc0RckoSm0AaD6UFSVzy448eJsxcD1/2+vYWEYrNZNYfphQa2gdTnRtO73gU248L7oJ79/PEiIODtlbMmiuWRgmjMCQxZBAPd51195fGCh54D4rYmRRyqLYA2jUSlb/0kObrBIGJx0WDjyKfkjTj2y5L2isXUkT0VdQcjjRZ3my+md1R+pYYELO5NWdZCfMWRk6GqiQeh/i4TwgLt/kMVZbG3PrJi2Wd+3xxKI02iwzMeKSiYWwUp7YCEjSL+1VmodI/za48gI9U1Ew9/Vn7Cc/pFZ/udLB1Dvmc8QtTMjAqdj0ZuLTuOGv1eUVyF4qHNzeJs29NH5z8hj0LpupnOYo3bgJ6Z5ZWS44Bkpp9uX2bh1gnxRTRpxaDrU1E9PyW1jhoNl/JP2gIVCyNHlaoK4/dW+Eee2rax8rG6qBFxugFtqu6lKpcd/TckJeQEpTVtMG21z/f2HVaHl4Fno5TH6KXLx+ytp8HNi2LpVi/3JsuIwI/PdBS6A+m+DYZdOzq9Q5fqIUOcUVYmQ9DfZUSz1m7WRLSYt6Rd3XtTPXeFdj+KdRbf3jzGQDCVlfPdMFcglNQJwylt5K4z5ZUtVJd2pt4CPa4Ho70D3tuC4VRSflARZiQLL4EozEgtlEOU5EPxqG21Yn1Yva2xp7Iq5mSu+Z+jng2ucmSzdOpmDgEhEhe0XXKBHtTmo8QfrlPeUwBHL+P2i+bONkUt4548ZS3Nuoe3fonb/Mypf0wqgCV8cGPGK1yWbVSAvTlISz5aRyShAwO3Zg00o1+1bu3a5nusJexSrctH9dREOW3k812ft0nNazL1DYMgbXVuWpwFNHcx+J0ZAkLwwlxayxRgheflntXbF2K6wiskJo2HvaVGQ4tzAeXkv+lWDgdWneIDlIRtHaQHdZRtk0aVgF+RA4TddSqX8G3nh/Q1csHFPaO2WZ6uaE7j7bYeaD5lPXcMaXIA7d0O1KVDCrTlpM9i58s4tTpTQsIjqjTWKBfeqU2Zk36seSiWMIfDAPe3RgJcvtLvuzzxerwdxaiQfWDtyzOapjnr4c2TizKoo0pGRDw6w/iCLc2x+Wk+kBMU0nGMljMPOL/eSJ7A90pYSxR/ixVFtVmu3u7xeJOFYi4Ti/Jp1vIIjZNtjHL0OltoTvOAysr+zCXmos7wZO9znDdWt928Jr4DmbR2gXZxGehM8JLdhQO0VvCMWoqcvQ7z8J0TTaVhCKxoNVXF+oKFAG8FZS8dFJeaJRJwQtLLCUe3mD+b2bXDtn9ms5m58C6yYwN+8JA+R+bsSURuk49G7MVzsrsERI/+B1QEwUcnMPxnEfZ0fh+IktonoOUXMeskqRfuoNqw1NERz07FkZnIL94CV4+7JOXQW9qpc1vF4HmVZTWaBeT2BgOlue3YSy4aw6pCboYnRVeGNXxZibsH7dnVYG/lZiWqERZmHXEDUBLHYcW8WCmsOiFg8pTAzBJkaTNGXYTIN1Tl5WiuAiahFKT9ixmDUHQsGS5UbMEUYZ2HaPSLwl9XI6ZC4VN5zX20L2uGsv299uIBo1KczEBLca+0H2y6pObjcyXUw2W/raeuDQwRysiOL7TmvXLXg0Ojv4Rj0FaHagpfd0ZAKdCvlsNzC9SfBalIXtz70JFts1cnOfSqVQkl5N3AF+P9izJG/HIprH/uCJOpVtuVsCsTSo/Uk3HLTTv4UJZrFtalF3WUFaqxqzWBY6OC7SF7htVPC4l5keW1DZRSTCEY7Zq7zUgSmETo+kt7A3Jl9HUw07PCZQpXc0IjVNTWMCLXB/LR/w2kGxPcVXBMCVScYjf9SUyleDOEpvaaqsYvE6vo3YWlVHnguc4buv4XXPR6wOPFx3VX0N3XjKIDQrRkhFR5WEfmdCW3k3eqFXXiJAs2vMMs8mOsVY90ks4krrqW6oDj1L6mNiObp1ediwJRvaYRk7d8vy4jR1K8ocTP0tllEluoNwUTLLJUczLJVQ+2hsX4Lhh5upFi5+amwYUGNRslZvElRAZvpTQTWPf9a8oZF6nhTiKZeuyn5vdNs5vkqKaFEke7Kp6uxDPtQT3NN+mYK3rL3P75vMxGp7sA/nCUJ84PFQi3I9cRe2004P6TzQlsrBFc4pRlbm61kRWaT/TqIuW7tJwXRMk6YBEzZt12jlx7DGpQBnD7LKieTiYxpTTuz2246NfwAiMwTjJOSgPNbAp8c5aBXiYS7h8Uro8zc86MVyNLW0NWFTo65kftA7HzZ0sh03Gxjb+li3IeVHA9ffvnVrClIo0j+EMmvhGnhKdT4HU2u+PBpQ201EUDuPY1yGYg1t5bwmZLLjZ14w718UxqqrThu9o5ZPRcQCZTAA2Haq6t4Y3S3rNTUqOaSU6dpYjUf2bC0xe41PX6vO3CIh15FNW0B/2dfVlMXifUr1bgDWS5XZnaxdrwkln+6v07Q+2ROlyzKrOAwPW5C/WDp8sKev5oJYvJonfQGkQzOsNzZ9oi+CMGXkVjVLV90+fUJGHJmYqEBrhJSvnYLE586kVBq6m156Y73oQ14a+FVCdGkX3N6RXjlMee6F9f7sskTwRWJb0FycRywtb2RfbSFLyZ2SIEkDnkzUHtQcN70zKObDtbkfnDr+ZURZffnrrSIqBFhPMmZaIDJ//bIJ4GVGRTByl3IyP5dHtDymAVWTdNVlFkH4T25WZKLa9+iywAexSAhhrU65WeeJ05Nfc8lY2bMu5ZA2ph+qbGLlacjGQqZ9Yj+YN155/ZXY4Rm4BWzfcVLbDxXVGqh4dYy7uUitHU7z10TLGiqoaPIM6usdIVhzpbrxaX9jDWxCFsb3cF0vbJgoeIdISdB3O/4aV44G/50pyNuFH6AtXHvVannjBwV841tysEpb5kJn1YgbuOgZ/k/cGQEYXdgFZdZcSWFqHhc9MMnZnsDPS9HZbLJzU2Taiw2jolY2vNdtTFRDKEv/wqpVkFbTRlWpD0AsM+0GT5mT0U6Kgpvd2BIWXhXjBWQ1dPgpWyhFrzh7P9d1hTjA4jOdOuBJLAZCYlF6GSN28TgXkq5au+ZnXlLd2sJcesLrnBoNXATMNszc7WvA2NgyvBUPfCor5U6u4zO1inyCEQ1qd8OlyYdsUuDpMkgRH7LQE9qb2W0JF0qH28R1pJHZ3jRx/pKpF1kcvVUwAr0lbxnYaUNXB1pkUE1yfJxPoeXZMHsT4oIZQ+Ga8FNc7KQYYOpA4SDLWUQ94CTTdb7tpltsJb4/YC1VMzLr515E2VY7TcSTXtheItKYwC2yPSzzjFXmAtjTIVwhO9VS0uqufyVhdLvf0PhVLum+FS0VYLhimetbvkmlILGkECzsP4Qf3EURldheHumLxGNIFth9ITJMtn9FkCQqR0L5P2nNQId8QMswpsF5SWP6MUgzD7r/ft/khs4cb14LQX1TOVe8eX0GL0xgOLRPuOQr/fq5iHJB9aNLuxeOWUgYvnhsENs7M/153HLRJ8frfjUJ9mP3G09jdCagCqvCtRroVp/J0tfGZSrzfdnsUEuoSmozLo2z9VRoq5CxmS1wD3blsGLwGSLdG0HjWzmDM3uFVjRZWN9SZHd5rR33MjcLWWmYKltFiTcgj78PAdlM2FgvRV9ZViwVx5AeBH0WiFE77PEinM5HPLDVYs2EMUkoZH8orLz9Ryi4vDcCPzNSNdw2v1QmUqRtx/j1129t5jk+7MF1+W2KHzNWPi6yvn2y01Ua2XhgXCwp5cFF+i5PShRhZV8sqWYuX1cO649M1Kh80YbzkFIkZmnTV2Zjf5sj9tfYWod2pfNqxR9T2fcDZ7MHPdnFHR1DvmotBu3vYtM7VXF630T6VELDpm0bSmXxO+zCamO92qv7JqNOHFvlO9Z3OYr39urnWatCMUVIHr9T1rJk9Vg/jJFEjQ2HR9g1TMq9ADTaCCHa1n3zEmNSv3Si4EUgV+5/Ky+US91G3qr8INITSTeZSRCzJwypTjg43FTL1aeZUGmjMw3fsD+nPGLdLJdR2Hk85Lo+LVVlQeZL/CnfBznfSDCY3lRFFMs1akgI+qZfv2Y1kXy8cXA2e3cd3dFN2GVthMeBLdzDhqmcSVbCnC7EqUw2tD8y/vTMzt1aS+oVWihT2dteXYOnIKsZYZqyW04dDmdQj+KuXMmSJqvaFc1wMuGZWpva1dmbHpx7eRMgWHlPi4su25f4+kqF/xPTpAjYpmYP2xHZALgtUshXTYdZID9f7Ch+ANhWeGL4dfK0LSUVWjbbZtC2L3R4aA0wMk5oVNhcell3Utx8Dc6+UCCSU9IpyAyVT6xCVO7t4KfL8WLKKTqekichYdWZeQBH5lINXCINXuqtfJaU2XOhKCcdO9GdMBrhouG/ZkoTXEoPdkYlWnBVsIptqXRRzal0c4syPFf/6ra4fU2ICwAzM1UfKD0fl3EZgrkLCMh0UkUtpfIybeDZcnXQIjO3uN++RMHazgc1fmltqDdbPOlG7HKwUIPl66JpYpm1v4z7/fuZDMOQKvv7YUNI6MAbv6kHSXGn0xtlmL3zhUt/n6SYT+9QWte3BdiDilzpctUFAaa59f03BcLJlAt8VsRlUy1TyYic93MGkcZSqKe8Tgyn++FRFRcY3VT9Y45pAfUCGM6+2X6jn9UjnG1LLEai/9owZPlzdZMWS26Y6F2QjE3MDmyR61eaqcb2GLqNYiBZEwm7EVYjSuZchP/owQ0uAyMVtnRweU2Y3SlxaqoSMBxmX84qPEBEupKZliX1Ou5fAtwf7xBGRE2t9V3CUqWHS5zUDkjza3t6znxJbEkGlP0qLL/jcjicGnE8s175Waon/6QJqvKrlmnZJDk6ouIYYGKpt7zTbAB+rkL9OIzup6hXFI83zuaS2BvYSu0Z4Bpkase9K5sv7jLD0D1Ju4cpk5uW3mNZad6qFA4t0ugJcFgc0sbgD3VIU5I+pFcCFSmkX/TBfBf6RytMNZVdpKc7R6GKckBHe0xaIBYVQPBAAWXbNvZcrlmrBzQwJiFHMftUI0ACwRJ+aLF/mMYjrdJhKEFUWeD3XmndlfEGXjI7LNpZTkozMDa9DGZnrVwpaU1EUXMOjh+GVdjYZegqdXfec9Badd9GFxkks+1WgQhbkNts6y+bHZVC43x9Pjl+f8U84PZkubaNbaPXpemZlG9IYzfmL90sP3ZM2P9cBaNCIH3BNYskiq9mQbT9cyo4wNQGJn34jEVQqIq7bVg4NrgknmVEpDkU7iHY+4IQxGmo3MWPPV+SOtXc70syJcy0qsRmDS2ZDCnP870MoVWOrhUeFVJhSGLWxiBcEB2P2gBRqnWHWNxMhrIsQEhB9JtXEMgVOB4BUZHwg21aFGJKaLhqI1MbBehTXAggxGehAxA93s6LcBi3vD7kG7gJR1USYQXTGi6R+fzlzT5BRTbg4TRB6N8ahWwp5d5SFtjePuenBi0nhvbsYmY/qWzKpnqmY6tmM+NunIxxjyXb7cUmtCJH09BSYQRqch0yQ180UbRxVyYySq8dGWAu49ecVHSR40Vhxo/9ApLnYPY1/KYCfJbFUjCjnU0fz0aNZHyzUcTzZpADsr+XsXSGGmpSnz/LInBo2o5bE22vR0cwrl0BNQxTEPvfcSBU7kjRFT8+UBxwXPBdnkRlS65YAUfsW8XhL3gsPhZJYi5iTfP8ErIvvDgGM20NOU146jiPazxxupdbZH7+5iUo8qbnGYicdlz9iErMWG4rBFqPZjZ8yUrZCE674SjPctztbXRZXKYDN0Q8La1ghVO9JKwmgkCP8CBfXVLuWR7uufr3cGpQcllSxCy6XlycVGjR3P9ePzCtv63XQfHVYhEhQOFN9kTefk0POLNkEX50YO4UChXZYqY1bGiOQ1Fqbtsk+yIzoa4OATAuE9n2GjQNfclnD5dAS3/EZijow1DAfiJx23nGO4li2jVCVqByI2pUvySk79JgIIKkTuQr7DZ0UYLAOlr2H6ynfpO0ZCvoY2E7Ee/ayyMU2sWt6/H/eDdkT1V+W2AWOMQSrFJCa/4eLF9Iw2MdgZxDyZ7RZYyiL5E8ptE3xbFOpMopX0VIP0fMFOs4/3IdQkmWczc0ja4mbe+5Dz/MmHbTpnJrpi4kRT5A9Atob396W2HI0EOzPjcYf2QkHpYI6p7GTI+ezQ/p5iTzytZBbSORmNmeaLbVf0g0peC8TuNCPkvTOoiEMRF8ttRYCADYfs8eV03dRke3TqUf1q3VXUU+pPGgYrprZH5fWmvQELzy2jJEreoVLE4fzbd/BHlbaF1ZSC6S0U+uxjdeOJxVqZHaGu955pj+yBLvwze0/GMv50zaeyvKBBtTO0zBQqHifhfSrwjwp6TrPv4eZew8m2tIZFdY2PmD3DhdlH743okDsmIYtSHUWcUmOVXAPWESrxZXvdFLMO9jzUspML9NLYdLTHh3sx+hv5a+BmIuguIPuMTXHO98nSFTTlESQueG53x1pk7dOVaC7WtZFwGS7DBxtXqgfXnh/qWsWlBbyO9mUYSdLuJAt15kpHmQ9WZaJHWxswLXGcIjasNZXkMSb7EFBFc1/kHdaUt02E89xM7ZWhvrjOKWcIR7Hx1ZIdY7JVdsQsE3pTTtcm1NqWAr7TzsXDUEWdwhJdbE8Tor0/fyZihBv9qwN19XZYL+Fj/B/YH9olOS78UVJjhD11BzT2Vg6tCbyTLTTy0WPvrhXb8s8zELMdM6RVScqptgrHZobEx/Xl5Lv10iSV2u3zXxOzm4djVmkm1i0wFU4yzXP39XsdlZCetiUiafrNp4sbv+vhLbCPfgAJs5Vo0xEpXAxm57x6kNGhYTk28maVMNFJfbSjLg+SLB2lRVw4cuFXnHcU8eTMUwXVH21GFvfTc7dA4AQ2ndTNf5ZEers6ExSrgvWtAeHapwNKJLQqInObEnEPoocqSo0I/Hzu2OyxpUF/bXDFFu1eUnldrfv116lWlCrJ07VsodDYSEHakPvmSO9/Qw2L0zVHOzLmu08Mq4G9I4TgFyMxgDu0X8PdD0SwanlQDGBEs9o/hj/ULdY2s2AvJr0eTf87ms6wBwOTtDV2IeJBg727EteVV3kysBuZ6QK1M5mEi9UqjaizRoB/AMOBy1sPpiLfprxe6crPcTcpFEzfaiNqutMrmjF3rlZ5olFFwfagkA8EMdJ7SMHPP2LybAiVDrRCAgWf6GUwV3evsCxOxfqe694G6guBLEukJdtgPt8jonbJfQtti28Ppv/o0Fp75iRmFtjIW6Xmj1WSJOLl7xsxxjonD98w1ICq3NoM1JLrzqNAJaSYaWjnXfVmP+1ivlDhn2E4StKGMZ01NQ6CfOUf5TA3g2EBMizbOc6HK/mIEwdCH68kZu00TjD98pU60PXM5uv26fKNQKrbJEQUc4SAKHC70348cVSwGyCZ0oihcpW+h6Y2YFx1FQFNpeMX4+hzrhFJl1y1O/uPHdi6rDO34uD0yBployLVvyWbNkdnMk2EVkExruLXJKIks5jd3YCN643c8ttBNWnassNpCbIBXU9nFDmyu2SFMfMs5eqkkMYYLIBUecf0s1RBwrQPSLS9Xm8aALbH5z+N25KlSV00J27UNhS/rglDq/xZW8K3J5LiD/Ska1jiVXcsHBJ5yMJ9CDamfSg4ywN8HOvfBDQp9P42K4Fi2drrNAXeInWWrHxbNjDDnoxjvj2lqzVhP83tx8eQv3LQ+Pae/YXSuTle+Ire6C76UFJF75G3krUs1ZZO1LDENG2rXUH13K3TYzQbQvLVBbPFwvgxXW+/XNPuhVKE22ZpC7eRX18rYzFRN7FmQ57KvO234uf4TfHm3H6HifPgCrNa4XCvPerSkfmMDyR9TYUiBZkV+rjj8Epq+xLPDibCdR7mKfM2Gr+8hndVJiTn7Za/yZXG9y/fNE/GUSvUxTkUoidtVaVX7gblKLdAZ3vKqsuXUvHiCyJmRLeTgAVWxLSMhaJmli0cFub6ASv5oUp3S+PaEMDWvbiDjWvj6Vc70yXjv0ZrxUajnyUxhRKcXTCvRVrOQoiQCv161QsGa+SGaRRYPmUC2jZVrWuNIvRmIPIVxjf0cCutiZNie57LTPpQZrTBFzGDBo8atrJQJc3ZR0rT4EPRht1LcOYV0h7QwE4n4xLVJEY2c+KeHXXW3HRuMLPpaxbxW9C0YYqaLIdT1LfxmwQyJQ3BwMkUSpsh34mhqmSSm1Ng80ij9TGW/hxOc4uXlM23dC2OT+eeUKFw9lQS+W7U+63TwaKD2LKeBBxFqvN1KxeH1s0zU/fmIqGn/HxBixX7TmZcRuZSxCT2BQbUyfSEXidxg7lDbG1jwcwRjY3n7DoULWCkMxJln8imfzszOXWgeBfsQz4kZLRo8uafNs0Nd/yxkZUNvZf4cWfqtAhNQpNS0GM8aJKx9fHupseROM0GYsP7CdDTD5PaaGjSc76ylNU8AX74gktUPhjXxH47ghunfnYiEWCQ8tbCMQQ+oOEWmrDwq+3j+/xfWqah6BtWW4ap6n0+tMgiGzeliVfkvvLhTy3Leg41X9VzNlMOMPfba7cE779mPDpNv93kZ8pV4dp7W8MMu2T+HDPVAtfdp3sS0t0LVEPUrsZAC8DGJjaEigo6f6e5LS9eHh12QKs1jAQ2SqbtOktHhtpKI1UN5W8vlrXquOeRS3uXrljdoJoxpDf9OhukNSDUB6slMndoMO21nWqJl8CrElZaxBPkG8+Vy2dficDO438UFOxHUaFUAK85MK5n9cQHo2/EVXOGM4S3e1sGgGTXF+vstG3z9ICCUbo9Q5S51JjsGKfaQK3XSw7eCoAhh9VeuhMvXbhVXD3vG8ZjTYZJ8O+G6KYlCqABimTYSMlicVllcp/Jo2ZRBBR4iXkmxy5W1kyF73XdZk6/loUXs4ppu63oTy+/RBBrD45ewl2v1s03M4hN3bwPoPxmZ8E8L/RToOEg9zilWxzEMaQCY5ZBw9MW9ZEVZPOD8sZgmOpVr3NkFLzxilS39wOQ7aK9kYPH5giiNAgS0NM5KsfUBVU2wmFxt9PhCPbSVN3+b45xHc3ODQEsdVa8pDYa18Jx1ACIbHA2u8uxtM1kDXLWJF0fFeam7XrA8YO0+5alvarF92o9N/WAh2mz+TM4w2H9K30Etz1yxYwW059WTFJs2/k0pjZxo3Lg8zNkXx+C3aEOeZLX44UnMpdM07xojZ27TcA03pSBIDHGvY1X0ukWi+QkpmgXJ6TDqtGzFrgfkZgt0vRdAmpKjqUCTDf05fQTxZQuhg+fd9SjGntTQ8QRL6xlY9VAWo2HOz0oRwqRssSbGn33OpM637uHhMkyVBhGFTtD83G9FA8XtugYPYVgAMFj39OTizZd47JLzwWT9Zk1v1epQONVbR5S3vZblUK21n9O+y/e5kuSz/L1sPwIo4UqCsSkEk9ULB1Gi8+TtFV1kTittJdDxG6lkpNlhr6XNaf3P8KTJp4a/a3/8ybzeugYP7fNGw4wbh5m95Natiqkj/7vg977NMTGNv36UiTQjsWTIriV050a5mMyU72EE0p12LZGP28Woiy29kqVp+cNwH7i8A9SI9GnqxiUkTIiBoLIXP6Ffjo8KIJWC5HQG/JX6uU+ixNtuQR4twLuOazxfY1Vy3pNjVIt1KS1T1a+gHss1n2cw72yh1VeGBPWTqPa0l2H8J6nTg2moZ4IhOCipmXptysd3ayLFL+VMwpl0Wa67cyazN/1BaylCm1J+aOIJDOlq92CglkMVBlmDYQuor6cAsUWgdGlVbTaELzde3RjN8cl5FwO4oHSAD6LNGG8HidessnXQqxIMhSfMSOrdTvglcaetMCZpM0k2HxGhtpkh83ml73b9BsE56robXmtCOtFexBF0+tti51n5hRgBHWE6OcNejOTn8JlGOaKt72xJTVCdhP2Pm1PdFrHdMOgo4QKliIYub4yej+3JC72Ynb2F09dnTmY3PZKeq0Ypg3R/PLiOzdV3HrJG0KMiV2ptXWiJVBqXRRyZg20QtYX7UoRFjEOk+Tg2odmZ1NFOQ2Eij8BwWSk4+falrRWHXN7iTwyGObltocyHQKVBMLKnhvkgNDTEbUy5G17A3XgsNkfkhPU5xhW/qOzBIohD8fKBF1G3Ab9L3USD1VD+u2tBeVEjRe9RQKdhbbLVO17QDXOOkzYISKg7sWlf1te53A+2GYKjlNEHIfs4csVex2kq0rW1aSpKhPBYgRto3ol96K+5WpTLbOmfaKFTO41rHYX2sQmwpMV5y1EvQYN2+2Q/s1WggcrJRDDHXTf68KmRTEb2D1n0hfBFyC1oT1XrYj0NyP9Th5fPLBrKZssEEP3WQc/YbUnH6GDVut2IOUgNU1zZvsOhtMJLHJ5Vm1+xd1m17NhNyA6pb2ob9Oqj1YSz/66cew5BZSM3EqOp6VTHfJSXVkElKKN/CNKhKcAubQLcng62Z/Tg+1lJZUvt0bn0BdirTZMER9yCvyhMo2qVbTKzU5ANhWfjYAUUR1QhVFbPU7k4rn32W+BE4gyUNYjUWJhAzQxwFt7vbaljScwNMd1Q7MnHUNxLxNxZYanq+JlqihS7XK0BI2iO6HNgMDuLWuL8Y5VZrFYtCcPbY7EtbvR3QQG84fhs8O+55hewH0p6Yomtjj2lHxNxad2hpSRInYWFj6HxYEXH6rkuEQcc0Rjlv5TlxAR14AwIkKQkNAb2oARQNoJ0DAQE4nVCABADF1IQs4ggE8ADACQARtVTpILFVtBVVyAAYAzVoAQFhgIB4FAG+FAACIRTtMgCwzM0Bgg4YXLEMiaUlOWV8fSWE0DADwAwBAFzBxBAEfAMCALyYdVXQhCzOpAEEsegIVQLYWWqYQgHNXFkiDl0JAQWGdQmF1AAFPR2xnAANzVbFDNQOdQ0EAQ4MAryw1EXEhASpmQBMCQAw0dgecAB5WsW2EZ2gJSm8TlVpAQDovRUBBQE9EQG1GNkgCQxtKQABORBgeLgAONSQFQwAAgEZAUHNAHx9AQFNFAEB6azAAS1MAwIJ2RgRLIBZAgAlAUAAIQMVBpgBJQkBBlroeAEMAAApnQQRnS3FRc18AQEBAHREQBEBAgkBAAAE2OC5nAhqiTFkCQCOAUQEEAAAAgFxAYnhsT0saUg8AUkomQB5AAKVQAAAASIArVZFAKygTXQAdQNmjAEZAAwtFAgBcQaZDKECmAAVtRJyAJwFKQkAcQRMAQABWYkBAQGQASW9BQEAlABZIwEAAbUDBFQBxAGuAUwQApgBEAEQmBXsAZl4TQQBKBEFZAG0pB14TAABsQTEAAUcAQlxIhUENUR5BQIBPTkBDQEAAZQAALVkaAAASBUpiABkAgFsNQRNAABJAAAAMjkBTKxOFZ0VhQVwAZUAMRwAZRkBAMABUAVMAAE0KjEADAAAAAAGDJEBsRgAmQVMAsFcAAABAClEAmgRACQpCWSVCawNAiFgTQEYAQUEJCQROJkDlV0tAF1IjQAAUR4IXAI9ABEASFgdAAIEFCIJJAQAASABAAYRAAjBfQIiGCAKMRZkIa0pGDElmHEAlRQoDQACKDQCJCU0AVkQNOU8MACBAHE5bQ0BBFQAZCXlxQTR2D6dABwxAQUAOVx0KFR1AAEFA8AlAAExHAAAAQE6BSAD4dwxNHW46QAESDQAAewADQMMJAMJAQACAaQSRNkE1SXFoSQFxUIANogBCABcAKx9BCXEFGEAHVS5DawCweAEANm9BYGYAx3hCcQBAQMENAh5CBQEARVE7ABkBRIRCQEBBAIBZBwBBCQJAAEBGAECBQIZBQABGW4BWSBwIQAAAAIc0DR5AB4FrQUSmY4lZWAIDIIBmAMBDCGuPAElAAEkaD1NfQA0AQ5xvBBpBAEqjA0BLYQARAAQAwABPAEF4QAFAUZQSAJ0IGgUBThMARoDBgEVABGEuJTliBSWIgB9AB0BAS0c4ZUA3J1kaAoEIOAUAXEcAGgBFXEUAgABHQSM2QINAAAJgRR0gERdFdU1BeUYAQEEFJ1ZPQBV5FFxOTERrQE1kkHcBA3kClQ8fQEIBQEAMbUBCaUCZA1M2GmQLuEknNwCAUwAAVmtAdkGdQGQxb1VYAMAAeARGQVAjOgNCWRBBSgYAQGtARYABAEDHQAuAwEN3QBgBRkJIQwQAhyIdAFofHyVJLUEAAAQaQBZKAABOQU5AgEQMRplAfUMORQFAISY3QCBvAEUBQCwEAYFAQUsmQEFWKAU0dwkFhh1FQwE0SAuCAEASbQANRzNvR1UAwpkAWVVAgQAhJkBNgaJISQRpANZcQEBIWogyAAVARSFvKEBLZ1FJXwNSTkAPEUReQAFCRQAADgwAQC8PIEADnnZEVESZVE4AgCEtQEF4dAE6AGiVA0BIVkAqQQAAAwxAQE0CEzQABEJGQAYnoU14QHpdQB+AAEQsEi5OdgBAlkBMUIEDDgMdRkBvAUBNNRxGgM9GXkB4HG5AIxkGS3BAABc4AEm1ABOArmSbD4oAUngAwUAwAi56OQY2aDBHaFCzLl8AwVZ1AQBA20AFADkHEW9BawsKgFhQQCEAQEIAri8AQkSDc0BVQF5AcnNAgEB3TkAALgYAKUBPc6kAwEFzNgAxFxloQBUAzFBWAB5QE11AYgNTMjRCB0BA6gAAyk1EAEBxQXBYgAC7ZUAhVRJXQkAlVIqAGQAEiqxSQS8DhkQ6gMFAgEFAdUxACZGAgHIDA0NuAW89t2ESZwUAKwEqQA0AAHAAgQDpG0AGQFuWhwAAYi5RDrkHo0MGLREdoQAVawC1QECvQEBGQwwiQneCARUZQCN+BioAWkADQXkjeQIAAGZAAQAyQItBRY6Ro1BAcUATFWcPAFhBgEaAWEDAQKktNgcoRJVPgDALClKBsEABARpAI0AvWjJAQV0lgkB4ASQxOgoBMnsBAEACZkBFQABOAHoAUwQAB1dzRUEACHofOTNAgHoCALdeYjMhABEzATYiAABASAAyUABGLVaABkdIQFUQAwGgYgABIgCAAUBDGXUDZXUEJ0AWQABAEADAAHNAB4wvQExAU6YgQABAgEk6TSRxZEBAAwEGAHMCFrMjY0OIANAjV0BFIQAAQXxAQgcAHEA7UkEcQ4UFqwkxEgACQDsAQE5xRkEAEEy6QDQoAEGAQACLLSwhAEcABKkGMEIAAENEQEIFZgCAQbcgAEBAD0DA9EOpQUCADABgaEZTAAdLXmtuqQIFmkAAdQBVZwIAAEFQGytcjCQ7cTICG0KLgHAqgEBISQBPskZdQ1YASgAFgAAAWAN5HwkDRSVCAQI4QzdTXARAwAACQAAOgEETAEF2AkBAAC8CAEBCSktUgIADRUBAZo2DAUDxZi0CJ3ZuBYlCBbtFAFABH0ROCA11QBpsAB57AqoBa0dDBh6FAWJCgQ1AYkAASkAAZUBOQABLZwWASQBAQBErM0AKhYhBGABIA0EiVXAEAkA5QGxtgAwgUAEwJUAWt2tAAABMAQBFSzFYQYIA1AIKTSlACUlHQUAvbowHhQBjAAE1QE4KQEEAAEJCeW0AMEFBUkB8dgEnQgAAAEUAt0KLAEIJAABBQMkCp0AfOUAAMQmATEBqNjJJs2FKDWZACEBZdK9LbwAAWzhrAAcXAXh4TAJsV6tAAC4DigQHC28BAAZxHgAAykB2lEQAXV9LHRlLAU8EYUOPF0BSRgAYFQgAQBpWAAAcgIMHgw4GQx5AQC2AKQFBU3JAfUuA+hBIegIELwB6SwUuAwABQXsCTEB6AAIHXAw4UQdCAEAAQMeBEAAcAE0dIEBAAABQNggABQAQAElPAx4GD0AGAwNAYEhsbgMwQAAiAABEGm2TLScAQA0hOjo5SHlPs0onZBYBTh5FYgiANEuBdzo0EVYBOkBAYAAHAKAALgQSRHMAAFhA4wACQBsPUURAQAwBWxMJcIckAGQqdVFCSJdSFDs2QoV1HQAAVQtNLzlpSxA7ABkuJkEMYTFAF0DGbChJAUBBR4BAVE4BAWUAdgDnVEEAI0JzAHpAeYArOQBZOF8aegAsEIt0E4KPRq63QCZsTndRAACLQkRnqQyzblgCLnRxBCZUcQI6IEAzOCCvQFIdHnU3VoAAAEOdDQkRHm1AUW1Dmg+lAEAjHADZkwDAQwAAQ1J7fHpfHCEAOkN3BUECYmUBAIAZgQBuBYADYQBVgXtoB2oAADoQBEAA7GRhQMFjpEAQbAsIGgWsLUBAAIBAQABRFUaAT10AAIA1PDVBYwFwAEUWgoAgWq9Apwi2GkCwARZAW2CBLAFASIAGAOoACS1ZD0EAAMlARoAEY0AAHXE5gJgQCGyBLgW1ml9ALU9yCQBATAcA0wFVIQBA71NACEA2WyEAAMEgjEkFFQD5Yi80awBAACSwS0AgCBIdUABVbAB6RQA4da1qc1gHey9AXlZ6diwtAORlB4AvAIQaU5JCQCtcZkAEVV8JFkAAbwDLNwBudwBAeUACQGhoVgJBN3tAkYCyQEBASC4EXEAtHUA0SIBMb6+AATpHQl14UhUOoQD5cBNZclwA8AqqRnYTJwBAE0AVc1AwQFukRkKyBalqLR1rAGQBRkAATEAAwMBAAF53SHZAMkGELUBABEBzZmN5c0BsAGt3WwEgLwsAAI1ApwBCkUhNgVFuJSQAbkBMQVhrAOkOQHIAXENOhIDAQMhAQGoAwEw3PBZ9ASlwAFsARASAQABZAONHJwCCGSxAQjQcACFBcEBJQFNAA0MAEyGthTlGEIQhHyAYEkJASgKGKKkAbwA7YkAwAzAAVggRfAAvAAFHCowBG0AlQEJOkjoAQAAVADVWQIAjRlpxNA9hMgAAQFxAwEBAgIRyYC0tLUBQGgMNQABEaEA4PQkOYEYRGgBdAABAMAApR0BDCFJZdQGAAAAqBAANMACEbABEQFpQgB5xeQgBMQAAdSBESmsfKQBAYQVyYIDAwPJMIQwtYV5sQAEASAUJSkCvQEAAAGJAAAGLQbxAOXdqACFyLh0xJCQAQUioL2Q6DVIaQMBrFkB5S0BGAFgiQFZWAJgMgE5zAOgHQFtdPIAoQEDRS69ACwguXBlGqUFA+wC+eRB1QLebeIB9dJ92QRdFF0DaaUA4XQE1OntA5gAcl1sSUAAsQAdFUSBeS4AAXx0qCQAhABZoQDUAwgGALmRrK0A1Qm56VgNTk1SAgAIAbXpALloAyYBmAUABDAZBNIxAAQmCADEnWxS6E1lcQkESq0YWJABAE0FbnjhTQEsAI0IAAB5uAUJBFRs1XAWLAE4ABUBTa0AcTV8NGwD0QB4AgCYARwxDCVUCmG4AAQDKAXQdAAAaAAEAVwASAwAjJ0AAXAtaAwFIdwAgbQBwdUBUV3BHjWoANECACAAAQDMjXjgsE1WAQDRqWkmAAAEAQAF4T1F4cUB3QUBCL0BA9gAMQCOBiE5MCEBAUEAAUh2+XERAbkVAEHEAAFoPjUAMFINKJgQCcgBkQEwBQAJAQEACQYAHMQBNSEquQiCJfEFATVd3bTUMgQdBq3Q3QAAID0ALJUAAeHZAWjZAADgTAAAABxMAKhEBu0BnQG9uEAGkOUAXBHhAVEVASUAPu1MABHdib0EAUjZsQEANDywAGklAQN8tgFMTWFZARx6CTkEAADtAQAUbaGtATzpAQB8nojBAOQYiU0QAQXBDAEBaBQs5QFtTABRAEAM0QFoAcSgFIVNmRBBkABQFQAoAAG0AhGIIJQAdVUECQ5ADAUAlAJgCR4GUQJOACVkHNys0F1NAYUFVXFwlRBIIFgIfaS9FQFRAwAFBa0iAQWwBdBNCQFyDRwBiBUqACEqAwkC5GHBWrCEHBhIBdwDbLkZxbABAXQAAYAQBAAAUAEDPSiuleVJ0CoUCRED7MkAEAEBPhEgyAAABkUCSAU9ypm0PAEBAOSFJNx9wBVwA7QlDgEBAnmcRh2dqAERA0xcsgAAAAGEIdkBAQABBAjUATUBABiAqU0RAAEJBCGFAoVSkeEFDgWJAQCwLRgAIYkBYUGYOQUMELQBHJQBA0wBAA25JbLAvTQABJmQqDmIAYAYYZkAGKiJUA0AmAAhAS0AAKgFAgEBQU1gwAJRGAHtAQAACZBhLAQAAAEBAAUAtQAAQbS5Ad2gAakCGPBVnQAZpYAAVK0RxGgthAAA8AAdCAFkAcgA0MkBPUUQdCAtSbgAiQI4AXUeoZHZMAE9yUFlAQB0eAKYRMhxQdnAjF2sAwABFQEBAkEEAATAAGYRJgG0GAEBtACJAKIlAAFEEVkAAYAAAOk1tRAZDHgBABwBqQFBEbQAAAGsDJEBUQMMCZQsBQIAAbmBIQAAAAEJtCGAASCQAAAABUloPDwMAZQBAHGA6TUEAABBAAAGWCWNcb0UBAwACeAAAA0EAGbYAbAIMIxeAIlupeEJAcUAlNUAAQgtBExU4AAVAQAABQUkAQEAAm4CrARQqQMFLUCCCQAyUTQIJHEFwBkCmAHUYKgNwIl5MN25BLKdDLFpAgQEFQgBBDkBuQABBgABAB6dAb2JhbUBtaJGBAgFAGVRGFHtoLAJBQ1C5IEANQFlrFkAAZgMjQkw3T6sAKhofgA50BEDAwFJAKwQ7T44PAEqAQgBZAAAPAV1OgHhAODKAWQBGgUDAQUoAsQBAAgJkRXcMbnlCNwAFAABEjABAbWIAUxoAQkUXUXtFQEgOdgtXQMBWOUBUpXZABVhAANRDACNAgAIRIg2BFBFMBwBAVwJxAFUKQEATQUAxOEAGUEBQsUpRQKs7SIAvQIAeSS4AQiQAAi48gGpFAwEOdwAIQQUEQAEIgEWAJFlAMZ0uQEArBqYtAEBzBwCAREEPQABGUHEADUAFSEAuQABAAmErPRige54QRwANAECUVzMuAAAqNkcuVgBAQHBgm0AAQEFUTVZCQERbAHpAQHUORSIQE0ANQUAXQGRDQEULQEBAC0AWQSkWHUAEAG0gZTgGijRZALNvQrcAAgpADbwNXgRAKXUAQEBAJWtVTwAAExlEJBiJgjcAeEFTQGRBeBEfQFsbCBl4ZZ8AJUCuTEBAQC82LSB4AWF3I3SbQlNtAF1ZQAwEAkADQAUmAV8agEBAQGhANjQJAEZEtiE5aAAFVElMQwuqA6pAQEEAABQCB0AdDAAApEAAAECALBAWgABiQksCjUAslXoZJSQAQHZpdrsjDRwfQUUmGy6AQQJ2AA6LloADVwFIAFdAAAVA00BAQEd6B0uYQDJA1V4FQgFzgGQUAwAOQBkMHmhANgCLGEVHAAAbYUAAQEBPnwgJQncAuZJAd0w4NUDoAEEAQDhGI0BDgCuJK3EkW0q2QHCChy8EAoA1XQS5AwEBQEFANAcHOwBCjEAAAGyABQ1oADi7QACAACdTvkcoJwACL0qAMWhA93wjQEDAGm4BQE8TAYtQC4xfAGVBgIDAQCRAgVZEAMBsBF1AL21BGUAgiCIDWz4Aw29AQFwAngQA6UBAzzqAc3FVah0ADjs2ZXISE1QBQJ4CBwwheSUAQDBAQI5BgFUuQQDwAEAAQNOUWwBrAUEAAFBET0B0MjtAAGByeXRAnoouABlpAglAfAKDX0DImioAMC9iQ3UzFxAiQIpFQ4FMH0AAwQABrnKAalZDDwBCAA5UtW4zQ4ABS3mAzXsAADFhQ7gmAAFAAgJTQSgdQHaWLgW3AEAFQBNBQPlFS7cAqHNUAACAeAcSXAMGawJGN4DxaS4PAAFCSoccgABzQABBQSwVDgwzQgFdu0AgU7ZACA4AQmtqgD4A3GhMQAFUYQZNGShLACkOQIUSMC9RQYM6DWY7QIAALXZ6AFxiS0xAQHYKQBhhKABBDDkBhTVA2GpRCAgAJxlxGWYiQEufQABMKAFVAHYFNABAgWkCCEkAQBJGLVkBQO6eiAFIUl9CnkDAV0JCAFAtBAAmQFYAhxIfj0BAAACAAMDAEGoYAH0AF1BugEADbkBHXEB4HQBSM0IIADYAYxMlREQAYjlSdABDg0AeAGpwCHJjLqNAZk5GHx8CAQ53NEAAp1oPgHJBQEIAQUBNQAABK2kaFIA1d3o5OAAADF24QAAKQApAQV8BHi5YMF9Ab29QAX4BAOd5QCiHMUBXRZsAUStJQhpA4QABAyoIA0EsRSS4QIBCgJAXAFkBQEBAAUCAGhkAAGgAL0AYAEB7QEKEdTlwGVItAXFrSgAAAABKB3RAVF02AAgcm0mvZKNDFYAmSwFqdwJZb1QcaCIBL0kVAECBZGu3eUEQFEFAAGB9JDUBLncxCQACbCUqQM08Y0IrNScYQ1eAQDJATFgpKoRsCGcDAABeAAFvQDshilNMAEEEQQIA5UVIYzE6bRxAgHocOABGB7szDQAxF0iyDlsAAEQsgRNhJQRAgEAGCVpASwAzAABoSxMAAHpAABUoBB0XKi0wAWAtAGYAw2QBA1dBtwCBgABABEDwMGFZEiAATgB7d4QAQFRsAkBUAm9IRAA4CwMXmUAAXXgeSXh5Rg2dABwAcQBIdg+AgYIATQBABG4QVEMPiwlAAFELSgAAyilCnBhpLQASQxFoaTMmuGUBQEwXQkNGXTZAAMBAX0AAQF0ga1ZEeEAmB0krkQSAVwAEOh4VTptYEawBUABwSEwAeEAHGmtAAB1EeGYAASwgrEl6AEAtdkZuDosDLw6AyUAAQEAROClBeQAqFwABCkWku24NQhFEawtAAAqDUzAUQEgCAHdA31YAYAMFHRgZShqAQyQuE0YcNq4OK0BAD0BEDqtoARQbBkVEQAQlFVoBSzQaQEMEsSBAgYFDAAAgIABzCnS7gAMnAGtrQAKAdUYBQCU0QYSAe6EnXECAwEVBCSNeNgIvAUIKBEBAByVAQk41QwmAYwtDWEABI2RAAC4AIidAmg6GR4BYSEAMACRRADQARK6BZpV5KwB5NQIAAKY7SgBfXBBMAUB4Y1WTOEZkQFZqHQAAHgBbBhJADnMSEI5RQABBRgDLAUZxdbhAOTMCD4AeAEAhcR9AQDdTCXqgAG8AjQAMbRKxdLkgCkAAH1EAgHBaAEBJADhFAABBB0YmOwJAcXBKAHQCcUAAAAQ4EwpAMYIAkYFoAAkjcID1ADJDPAt3hGhtboKkLUB6BrIATID7UR5GQEBMgCprAXVQWUCNQEBAdwAkAG83AIIAQUADQFonQFhAjq4AEQIAJ0AUHgAAwSVBQA5fQDU4RgJ1QEBBQUwab0AFAEMLcEBEeCkABDEAsAgCL3kyQUBCWURARoCtInWdKVYbcEAAZSwLSUUJgkANHEBbAQBAClFgAANAeDhAQEEnQQMAPBAAZw4dAAGAVgB2EFAIdkYrATBRgUlZQEAXQEABdAAXjJYdAFUAQUACgUBBVEpAQkAoOwAARwB0bwAKAKMcAME0QgAUAB+OaVslZnpPgFEaY28NW15PYGZpapuQCAGDAU4NAH4ICKgAQAwcakUzQEsZX0AAADlAEbFANUAAAgAAwGAATUBAXDUAQE8bRQAQQQV3cwB/RiNKaFcOQgQsGyM0MywBDnRTMGQbGwAADBVfGEACD0AcGQAANEBTDkBA7UACTQBAQAA2cFdwKUBBRAlEQUAFQEJ0IwAAAAGAJYAvBhAAQFZAOQBiQ1QqQAkAYXIGAACDLxMhQEB8AC0AQVJDgUMAOoAAQFwtegBHlkADBIAAdYVAN1JAQVo7TlQ5AAMAQGRmQAJUZlEBcUABAQBdnBU4XhFBAEAzQGUAAmsYgQmAKUI1Uy11QmotbB5BNysMkwlAQBgAL0AAQABAABlAQUilg1dAc3YsMkBAARVpAAA0AIBASggORDY6QBCAAAAAinlVVEEAzkB5QECAwGtSAAhrKkByGgFAHAFpbAtCYElDB0BBQCk+AEANdVsZQDQAdwMPAHRDSUDDAEBAQHJWAFEDAw8eMFYAwiWHCgBAgAU3QFBCANmAQB4GAAB0AkAFCEB0ag6eHVCyAkAoQEAHax4uQG5ZAAFtDQ5AS4AAAEQMgUBYTWVBDRtAA1MCAQhEcABAHAAKQEBAIIDAQYAiNkBAgEBAQAADRFVAEkBABlFAcoB7QAAECCIhQwFrAAAA/ixAAEAyAIAOa0JAEkNCOIABTAE5U1sAOoRlRgBAMgwDAgBAXUEKQJpAbwyRKkAXAEQAUIo6QERRAEAgQA5AAAtYDEABka5AgCcGcxUzMkCYMUBkAgQzAS4pKxEAQThAAEA5CUBgXQBFDQABRYBAAAFvKTSIQkADdAJWQAlcRVAoSwVbDkAASwkBTUYSMAo4BgBAJXJRdAwTQAE6AAAKhEBTrk4gABOyAEBRBgADRUBAEAAebFUZACRAwCkbdQZBK1ldNSYbgIAUQJAEfUBCXQIfdCQVKwIRQEBAQFC4QEEHAGtBT1dvRR1ebwBAQCY6QQKjBgFOgDYzAAAAwECaRQAcQYEOnx2AAG8A1EAbTiJECgDLqxM5QSABAEAHo2wzRiNbnUBDRUBTQHJuSQszQEAAQ6UAXAAoJK8AwBN0eAAqBGcmW0IUQk0AV3xARjmYqgeKXYKUeQwuR3gvdQBoTAAWACMARAA5QEAzRgAFQNl5QAYAQpFACAAPdkAmAEB8gEBtWgEAmUDAwMBAOQAjgThdVEDrRUA4AAZANkE1gAAEbgF2AABAr1tvdwCTBpUAGIBAooVZYQQASRAnSUCxcwKBAFURACpAEykTvAAWQNNIAIQCgB53QEBrEABKIgBYQDwAcgBPQkAfAEEAm0CBDUg7AABzBF4gbQECAHcDQXhAQPtEdUJQAFKLFUhbAYIPQGgAdQYaJlSAAIAraQADdnEcS0MKQEJAVwEAKgoAgCtCNYDEXgJEQEmAHAAAAYAiAMBlVG1EQIBCBHsTFkEAQENNhmw6NVxXAEBAVV0BAEYAJgCBBkEBAIyBAJhZgHpDAEMWQCtOAF8AQEJAeQBATwDSZIurETSAAEEeAHdCX0FKikAvEkKMdgVTANEFlQAZQh5VDqRDXAyjQNExewIBewJsQYZkAFw4AJBCdEAuSDp1QJxAQEBHLkBA+EVOM2OANENAdkDBTYBHIG9DsABSAQBAWCRABEAZQIAAQADZQEAAcQBwQEBkHmNBJyALNkAPTUBPqHU3ZgCARQEqGR8kQEkPq0BkO0VJBmxsZ0cGBqRdJpRBQIkAwlkGH2IPQIADKkZBY0EAeU9AAEFPQExCJAAEAABkI1tTMn+hQkEBTHgNANIvAkD5amIeT4ADTUJsNBYDE0A7bRIAA4EjRVUAZ19vV4gtCXgQQEAbT2WqWUAABgUZb3WAQAAvjHgXlnoAJEQ7aQBABHlFiVtFHYK1VYAmAUBUQzhxQkNABGl2MkaAhDUygMAMV2pEQUEbQADDQC2dZEQASQAnEo5ADjoAgRUADIFAQAB0AEAAAEAAUEEAUjmAc3tAdABTQVCAYTCXAUBAQABBGydvZ2ICQERIQAG0ADxAgGYaAFgzUGwAb4EtAEB2dkaJQIhHAKZVQEBrahJBAYgDUxAAwAAPeEAoeECAAUkAwEACNTkjPkAAXIEIXwAAcUkVAEE0TjknEl5ABQALdE0aQAtAQUAAXQu3KqNsAKFAQFJeH0IXY4kFKXgAbUDJOIAESGVAQABCe2FAQB4jZUtAQCZjBUEBAHZfQACtQAAAx0BARzBvMABgXUAMAHJAQkQTAFxcY0RzYSsUE1SNEgVLN0pAAOMAQMIDTIUkjYBAQYBRQDpAgWEzNwtAAMAAgJRAeEBvJHQFAQJnRyRxRSI0A0BAnFkygXoARktbe6wIKilUJ4AAazQOQFlA6YAgsEAAISx1UIBAQIBAd1EAQCxpDTRfRACAS0BHeEDCZkRAgEZXgJUkAHcbb1pCCRxAAwVAKUAMQwIAAlqMAFdAnUcAQyRAJQAAmCmBAMArLXNAQaBCUU9pAQAAeQAxegI0SgEnJoDjAGh3AWxAV0BCAAUAQQCmaCFEAQAAACFBGEUAUUB5DUOsBxABAGoIgIVAUEFKc0BEQHgPOUBVEAIkRXBiAMYlbGJASgxAAABkNipASG9AA20CF2pASklBgEDAAEAUNxQARkIdCwAFAnADbnsCawCAO1sMRQALAMDCjYEsQEEAVm8AR51mQEAYColFrjIKQTpANiRAgCSzdAAAcFFALUBNVEFKABM2A0UqQAZADHJFQEoeAGQyeG17gCpAU0A9EFc6QR8yAABAIxNJQABAQ0lACgAAEg9sgkFzUwQqQFNEAlYsHUA4oAoAgE5DQABHAOhNCjtLAHNAMABBAAwlKQBBZhQAWAMyHEdRHjJBiUAsg28ABKMXaQAkFqM0GEhjeEUEAnUBQC4VNQoCHgDCoyYAQBYBLgBAD4MAhBpCJABAAwDLoQDXHIAwSQFWQEAEAAABADwBYmUAQECEQGUADEAAYQAAQAJAHoMQXgAmUUANqEJ0oDQaAhkAaIAAAADyQBw0RWIPQExIAAAAF1RATQOfADEAnkDNKwhBAAQzXnE0AgYAAAAoiEAdaAE1dRE+OQASC402a0CAZRRBgSGqgEBMgIBARUBAd2kAMU0oQHpA+wEMNhoADjRDWUABT0ZVXCRnQAcAEitAX1SSAABqWECAGoBAEgA6MBM3AgYrHVhmZkBnMEEAMS4qXAB5OxdbgFEIRYEQQEABAMBYYk4CNUBAeEBBcEAaZ3pCBkBA1TAAgFQvUoZYV0RAQUAAwoSvEFFLgEAAgEAAQPmAADlACwAAAkNAd01ARiYdQEADgiEAAEEEDGNbBkBqKEEdBBBWEkGACYAmAHJAEEALAAADWkCfp2knAAKSgQNAABcAMQAvAAZdAAFAQyV2AAEkQAtIdwNtAIInDwA1r0dzAHZlMgAIWwQAAA5AoAYJKw9BQDhLQHFhQEBAQAENQG9FBmMABUNAZ3kfHh8tgAJ0eEEAQE4BPIAAAGJBUwoXTwAABR4gQDaBA0EwZEAAOgEEQEBmAEBAQEcBOF9BGgAALhcHemYmA0EOAgAAKFgfACoBAmwPC0VTCkAMOQAYWmhAAHh1YkAMAGEGAAAAEF2ThEBRJQAEAAIIAAAAAElIUERHQAAsAqtAQAMrQEMAQgAKACxBbSxPA4YALAFALQW1QAETFQVuUHFAXAoNKQBXIEMlgMMfbQcsWDUxH0BAbFVJAEoJCBQPRgAoMh0ZPAFnKHhuCmFZNApprQAAAgAcQawAeQBAMgCAQAAyfp9bb14ANAFVg0iAQIAuDEFHBkNatg0KAJtqrgC0QNhtCEBHL3VKQHhAQCQkAABAQMS1SQAAQYDyawBbAABvECyBBySAAFhAAFJhYDZUSkQ1FTcFc38AAFlHVUOAXjELAMFAQEIgDQNAhgApOWJacB5AQ1tHQQBAcjdAAGd3gkBESWF7AAljQHgjd0AXZHRAzmhCgEBhAEdOb0kAwABCGQBSKCZkY0yBEhUHQAAAQCgBgC9CqQCmYlQA2EcmFwBXCkNmBACARYCrA1hDgwhjDagntDpSPkAAl2EBBEdsALZZUydABDgHtRIJE0DAAEIAaRQAAA81rkBAwEAAQBOWTJhAwAD5BE9Ae3hhgoNqMQBHSxmfAGpGAJw2X3gAAUhZgGwAQAAAXpAAI28ABwWTdkYyWEBPcEDWuhpAFAFGQEDeeAFhAMGAHZogFoAAgQArQHZEOWO4fV9IuERAgEAAORcslVNATI5pF3s1VEAtAR1eU2NAQlBOYzigANuAA3VJBCAPCwpLF0BrAFUkXQBABG5BhUkbWUxAB20LQAE2AQBAg0NBFkAxAE0Za2QsEhk2OXZAAECAADBoH4AUDQNeZEEjHyMkTIJfAQFAGW4uVDNtN0BWHEBAAB5VYwDhCWwAeQBoqxcAWwBTJGGGTUDoAGFifEkAwGgAwG11iQMwQNhJUB0kb0GUajMwgCwDZwM0TgBzTUV2AERAbkBIjIgfRFmBVyFPekAHQCAFAMVQYjOTQFuqUSAA4i8eUQKAAip2gPNhckAAgABNgkA3ECdcKADkCo45QEtfAwwYgUAtBUBAwAAoQEQUQCYbDSJ0i4BTUYAALQAAXFldQQAApAABaQwAUkA1OgABMEFOAMJAQIAkboAAQACSMkCUQpYCPQADgCICXEEzIFp2C004gIBFJQBAIEBJQwBkClRmX2d4AHoABDkXgAJeQFhtQlGQOXC2QEZAxEFAATEAjm8sgNJKFqxAQTeGQRhyOUQRMEJRCARAQQAkJhYOOVFNUUF0QHhoIi0DAEAAAGJApkRaQTEAQ0AMiEAAcYAJXnZBQwp3mig4QABsQAVSgBs6K0IkAh8JNGd4XEBbKwSFQLCAREAAIVFAoFJknVQIAxshAUwAYWo7XUAVQFgA4kDZAQxdRG4AdiMMAANZWRIBdgGCQXZANXgCb4gpTzd1QABFQDczZ0AcI0BA0kA5XkAAERZbogABAGRBQXgGFWhgAEZARwAqrR4vajlvFmmAR0FFQAAGAMAlUSsBAEByQlZWQExYA3AAegtAW0lAm0AyQQRA3EBcZEBWQABdREEaakC2QMBlbQCAxFQAQwxAFVVggGQuLBYELy8AMRO3QVgAgGZHb6SAQAtABEUACAyxTxmUIzxAAAAbMUBAQEAABgAze4kLAIEuC0BAQhRAMEBAALZBVSoSEkQWVhZBbSNAPgBAVwNpAEFgRwB8EBWBRgDBQF4iQDQA901BRE0AMEFTKTQCHEBzATUAFwBLA08AORBCQVZABQBJh6cpE5BAewDAFbVA0kBBAEh0ACg7EkCLN10Sg0BDAQdubwMAAQMAixVlRGkAawBAEVlBE0CAcEFBAGQQBRhAcoeUQEBAEQMEXEgfK0GjGTMcGXoiOw9ABADwCRQAVwCAiRBZb4IGVkAnBw9NEEAASgGnQENBAboAQADAQEVGQXQEABVGaSItc4lYJEBAbkBEA08BgUBFQFQAlUUIhERAbUAAQC9AQAQ1bA6ABmYAAQEkMg4fnYB5RWyMQUCTgCkpdnKtbEEDLnYAAABhAEBAQwBKRmhRQEADQwBKSxlmQGoAQJkOQCcAAEBAcA9LWGgbBItyl0AAbQAAgMCcUUqBbwFuUABbAEBCQDJAQCdHgMGAAGcAk48TVgZyQHiAFzxRQF1pfQCAtUsATVQbAAA0dikESSFPXyBAwkZQHRBEJEA6AUJ6AFxBYgYDQ1CLQi4AAABAXDhPgUyKRZoAm2lAQFJCgEAALrUCYhy7bT2Hdo1BhHlQHF4xA0BTKoIAO0QIQG5AQH0AUUAAAEBBQAESIkAEgEBDGAESAEABgENFQ0BbLIAAC0JeQDQ4F0DAsgCCXF5BUglCQDtAUicDEBAACjBDKEEBNwA4J4ArQABvWTshKy4ALUAAQUEAB0xTDRcCdBVBc0AEsEJrGZBDQEC8G0AAAAd4AVofAICzQAAfaxMEtns1cx1zQQRfYgABQAFARkABSSFAA0QNaQdIRl45Sy9ARHgcbAU1ZU1tMUcVDQAQAEAA+I0AcUCUUAAAAGZVQAQwAEBLSEUvQHIZAEAbQm1AIRlA3lYBHIYEMQCUAXUGQACaQCsKQEFANUlDAEA0ewCAQEABAFsQc1iKADdBDlZKQyYIFkCATgBAQGcWPABAAYBBgEBQLnMAezMuDIZARxw8TQVCuA+GT1sAQAAVeQB2FkFLNIpiZkBAT0QoA1qaRql0MVYEAAAlQCkA6CcAA0MFRyQDQED6TDd3TxAFBBUmszRCb0JAAAaMCG1AQGEAQRhCjEQAeSZ4LDd5DjhmQIdrRQAoBwAAAkBAQIAoBR82aUBIC0xAQWoAgoZxTkOzdAFpYAMAVABAADE2D4BSmScCQEA2VmxOAMk+Z0cLgXFAWAB6AkQALYUAAQIuGJU3VlgKuRwAAGs6BldBbUBNR2tAdXEBgAwuMQBAUUBCYBlCFEApAQoAggRADjkmQEQAAykAACMDAV0oQGaANUJPUysAJgBfGEBCVh9JEmtAY2gXSTclNEBTDQapCzsKqDIlFQB3QFEjAItAWgIdbABAnCgAADRnFVmeABtDazcNLnEEAERrFHUAAUAAQAEAQMABQABA6xcAcgAxQAEoQLkAhoBPQA+BakFfgAQlQABgcrAsbYyqEgM4LUAAQDdEQClZN0kAAIBCdLlDQXMBOhwgNnQAEAgAZS8TOQSgj0AAGDpCKUCAlLhAABU6eUBFQCNKIaYAAREbDIlMAlxaAIAARE0tGgRA33cAjw8rC0B4dKQQCSdAD1c5AmlpGG9AFUBgbgIJCkBkuIAaNERTCgErFgg6H0QAAGYAVHMZDV9VQMCSQQ5AQAAQANKPCUSAAEDuGLRSeGQKA1WAAGxaAVMjLB8AW0GdAQARTytAAxVRAEAEGAAALABEAAEHijWcAABkAOdBgAVJQLGcJWlNByNuXhQfaQINAAIMQxdAIxcxLUJEE0F1QA0nQABAQBsAQXhAAABDHYUCVoBFMQ8AAFpAAEZDSQRASkKxawEAQkBKXUoDPQB2hTIAQCMZQHcMJxAxTEkiQABVAECAYGsYAFAtW0WBAEiAQQA7QEAnPlUAYgFAQEQAQFRaT0S2dlEiJmpASQZBQFUTQoJFEnp5Z3dABRgAZV0rAXa3AzUYAFhAAEEpQxUWgAABXwBBLRodQHV9CxFgACkBAEBpNFZiCEBqckBA3E8zQ0BmA4BEgEIAKkuRAQIWAEd7GwCAXwDIBGo4AIceQEBEUAAAAjJAE3E5DE4JgAULipgYCTsAJ5AlSFeYQHARQBMIQHEAAFAADiMBbwcTJ3ZaBkRAJ0oAQwBJADhqQyFJRXNpQQEhSGQANQNLHycBHIA8RgD2QO8fBEIAXhVCAA5EQngDXk4AL3opAQkAdyiGCEDxQUAIAgkADwAAYwBGAQMMQBFUAJYCqwANJwF5AQEGRAAAaEJkRICIGkF7QAAodABBgEstABEAQGFIAEVRQUlAFwh"};
  var BRAIN_TRACES = {"n":493,"np":6446,"lo":[-0.85,-1.02,-1.02],"hi":[0.85,0.68,1.02],"b":"GAAGABsACwAjAAcADQAMAAgADgAHAA4ABgANAAkABwAMAAwACQAGAAYACwAHAA4ADQAPAAkACQAJABAAEAALABAACgAjABMADQAZAAwAFgANAC8AGAAnAAwACgAKAAkABwAIAAsABQAOAA4ACQAIAAYABwAIAAgACwAFAA4ADQALAAcADQAFAAUADAAGABkAEQAKAAgAGAAUABAACgAMAAgADwANAAwADwAKAA4ADQAJAAoADwAPAA8ACwAIAAcAEQAJAA8AEAAOAAoADAANAAUACQAMAA4AEwAJABQAHwASAAgAFwAJABsAIQAjABQABwApAA4ACQAKAA0ADgAMAAwADQAOAAsACgAGAAUABwAKAAsADQAIAAkADgAFAAYADQAQAA4ACwAOAAcACwAGAA4ABgAHAAcACwAQABwACAAKABkACwALAA4AEgALAAsADQAKAA0ADQAOAA4ABQAMAA4ABgAFAAsACQAMAAsABwALAAkADAAPAAoACwAMAAkABwAOAAoABQAKAAoABgAPAAgAEwAFAAUABwAJABAADQAJAAwAEwAKAA0ABgAGAAsABQAMAAgACAAMAAwADgATAA4ACwAGAA0ABwAJAAwABwAFAA0ACQAFAAgABwAGABAAEQAKAAYABgASABMACAAGAAUABQAMAAUABQALABAAFgALAAwAEQAVAAYADgAIAAcAEAAHAAUAEgAKAAoABwAYABUABwAHAAsABQAIAAoACQATAAUAEAAKAAcACgAGABEACwAJAAgADAAQAAcABgAXAA8ABwAGAA0ACgAFAAkABgASAA4AEAAHABEABwAHAAYABgANAAYABgAJAAYAEwAPAAUAEAAYAAgACwASAAsACwAKAAkACQAMABUABgAQABIACAAFAAUADQAIAAkABwALABUAEwAPAA8ACgAZAAgAFwATAA4ABgAGAAYAEgAFAAcABwAGABgAEAALAAwADQAJABoAEwAHAAYACwAKABAABQAIAAwACQAIAAYACQAIABMAGAAQAAkACQAJAAcABQAFAAYABQAGAAoACAAGAAUACAAGAAUABwAJAAYACAAGAAYACQAFAAoABwALABEABgAOAAYABQAKAAgABgAFAAYABgAGAAYABgAJAAwAEgAHAAUACAAFAAcABgAGAA0ACgAHAAYADwANAAoABwAHAAcACQAGAAYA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amlnZmVlZWZmaGhraGhqYWFTU1NOT1BTWF1ha3N2cmxlYl9cWlZUUVBPT0tVYl8YJjI1QUVMTlBbY2tra2keIyU5OkhKTlBVVlteYFxbWVlZWlxULCspKjM4P0xRWVpdYWx7fHp3eVw2MDE6QEdPVlpgXWBgX11bW1taWVhWVlNQSkVCQE5MQUhHR0VMUWZzYFlpaWJbWFJaYmIfFRYzNjpISk5UW2RrbWprHRwiIzs8P0lMT1hbW11dXFpXV1ZZXhMZGh0tMTRNUlJUVllcdXpwaWlwSSolJzU3NTg7OD5CRkZKS0lCO0NCQUA/OTE8YGFjXWxsYFxobF9YVVVVQEhTZWYHERUlKjBFRkdITFdpc3RxchMVIiswNT0/QEVHSU9VXGFpam9ycG56ek0hLzc0SUhHR0pLVF5sen56d3Z7PykaIiIrLzM+QEA+O1tbVVlaYmBfX1tbYWJjYWtqZl9RUQQEODg3R0hKWCsyMDA8PD1BQUBFQDw5NTY3QUZJUVxuenJ2eXx3aVk0PDk9QUhMUlFJR0dKXFxaXVlbYF5jZ2xxd3ttY19fYGl0fHFoX1lTUU9MS2lNWFhaVy05Ozs7QEBDQ0VFRkZHR0dHSk1UXWx9c3B5fWlWMjQ5Oz5BR05UU1VST1BOT1BRUFNUVFNSUE1NTVBheHBoYmdtdX1rYVdTUE9OZxUiDiEmPEFBRURFRkhITE1PUVJeYGp2f25qbH81MTI8Q0pUXGVqcHR1eHp8d3l5eXZ0dHNva2dgWlRNRj9FUWl9bm1pcHh3aFpWUk9PS0tFP0VIVFRWWFpgaXx3bFFQU1RfYWNpdWdXUFpvdHF0d3l8d3JwcnFvbGxtbm5xcnR1dXZ0c25qaWRgXVlWVFNPTUxdbmZPTVZrcGhdX1gQTEpMR0dKS1BSU1ldZ3V1ckpMTlBcYGJpemdUUGJ+ZWZmaG1xdXd6e3t8fX59fH19fX5/f35+fn9+fX16d3RuZmNeWldUTUhXaWtWUVtsbGBZV1BPU1u6SktLTExQU1ZaYGJGSElLTVlbXmRre25jaXtUVlVaXWFla2xtamlsbGloaWRjX19dWlpganBzeHh6fH9+fnl0c2xjVk1JRkRDampWW21kWlVVVg=="};
}());
