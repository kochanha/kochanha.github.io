// Light Shouldn't Distort Geometry: project page logic (theme, reveal, 3D viewers, charts, gallery).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const COL = { gt: 0x111111, gtDark: 0xf2f2f2, native: 0xcc6677, ours: 0x44aa99 };
const isLight = () => document.documentElement.getAttribute('data-theme') === 'light';

/* ---------------- theme ---------------- */
const toggle = document.getElementById('theme-toggle');
function syncToggleIcon() { toggle.innerHTML = isLight() ? '<i class="fas fa-moon"></i>' : '<i class="fas fa-sun"></i>'; }
syncToggleIcon();
const themeListeners = [];
toggle.addEventListener('click', () => {
  const next = isLight() ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('lsdg-theme', next); } catch (e) { /* storage unavailable */ }
  syncToggleIcon(); themeListeners.forEach((f) => f());
});

/* ---------------- reveal on scroll ---------------- */
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.12 });
document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

/* ---------------- shared loaders ---------------- */
// Quantised point blocks written by pack_points.py: positions are uint16 over [lo, hi], byte-shuffled per axis, colours planar.
const getBuf = (url) => fetch(url).then((r) => r.arrayBuffer());
const idle = (f) => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 3000 }) : setTimeout(f, 800));
function decPos(buf, off, n, lo, hi) {
  const u = new Uint8Array(buf, off, 6 * n), p = new Float32Array(3 * n);
  for (let a = 0; a < 3; a++) {
    const s = (hi[a] - lo[a]) / 65535, l = lo[a], h0 = a * n, l0 = 3 * n + a * n;
    for (let i = 0; i < n; i++) p[3 * i + a] = l + ((u[h0 + i] << 8) | u[l0 + i]) * s;
  }
  return p;
}
function decRgb(buf, off, n) {
  const u = new Uint8Array(buf, off, 3 * n), c = new Uint8Array(3 * n);
  for (let i = 0; i < n; i++) { c[3 * i] = u[i]; c[3 * i + 1] = u[n + i]; c[3 * i + 2] = u[2 * n + i]; }
  return c;
}
// Stored colours are sRGB. three.js treats vertex colours as linear and re-encodes to sRGB on output, which washes them out,
// so decode to linear first: the screen then shows the stored colours unchanged, as in the paper figures.
const SRGB2LIN = (() => { const t = new Float32Array(256); for (let i = 0; i < 256; i++) { const c = i / 255; t[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); } return t; })();
function linColors(rgb) { const o = new Float32Array(rgb.length); for (let i = 0; i < rgb.length; i++) o[i] = SRGB2LIN[rgb[i]]; return o; }
// fixed on-screen dot size (pixels), independent of depth, like the paper renderer
function pointsPx(geo, px) {
  return new THREE.Points(geo, new THREE.PointsMaterial({ size: px * Math.min(2, window.devicePixelRatio), vertexColors: true, sizeAttenuation: false }));
}
function pointsFrom(geo, size) {
  const mat = new THREE.PointsMaterial({ size, vertexColors: true, sizeAttenuation: true });
  return new THREE.Points(geo, mat);
}
// Camera frustum from an OpenCV camera-to-world 4x4 (x right, y down, z forward).
function frustum(c2w, color, s = 0.13, aspect = 1.5) {
  const m = new THREE.Matrix4().set(...c2w.flat());
  const hw = 0.5 * s * aspect, hh = 0.5 * s, d = s * 1.1;
  const p = [[0, 0, 0], [-hw, -hh, d], [hw, -hh, d], [hw, hh, d], [-hw, hh, d]].map((v) => new THREE.Vector3(...v).applyMatrix4(m));
  const idx = [0, 1, 0, 2, 0, 3, 0, 4, 1, 2, 2, 3, 3, 4, 4, 1];
  const g = new THREE.BufferGeometry().setFromPoints(idx.map((i) => p[i]));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, linewidth: 2 }));
}

/* ---------------- hero: two photos in different light, native -> ours geometry (Fig. 1 pair, VGGT-Omega) ---------------- */
async function heroMorph() {
  const canvas = document.getElementById('hero-morph');
  if (!canvas) return;
  const [meta, buf] = await Promise.all([
    fetch('./static/models/hero_morph.json').then((r) => r.json()),
    getBuf('./static/models/hero_morph.q'),
  ]);
  const n = meta.n, q = meta.q;
  const a0 = decPos(buf, q.a0.off, n, q.a0.lo, q.a0.hi), a1 = decPos(buf, q.a1.off, n, q.a1.lo, q.a1.hi);
  const rgb = decRgb(buf, q.rgb, n), vid = new Uint8Array(buf, q.vid, n);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(a1, 3));
  geo.setAttribute('a0', new THREE.BufferAttribute(a0, 3));
  geo.setAttribute('a1', new THREE.BufferAttribute(a1, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3, true));
  geo.setAttribute('vid', new THREE.BufferAttribute(new Float32Array(vid), 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { t: { value: 0 }, px: { value: Math.min(2, window.devicePixelRatio) } },
    vertexShader: `attribute vec3 a0; attribute vec3 a1; attribute float vid; uniform float t; uniform float px; varying vec3 vc;
      void main() { vc = color; vec3 p = mix(a0, a1, t); vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv; gl_PointSize = px * 3.2 * (3.0 / -mv.z); }`,
    fragmentShader: `varying vec3 vc; void main() { vec2 d = gl_PointCoord - 0.5; if (dot(d, d) > 0.25) discard; gl_FragColor = vec4(vc * 1.15, 0.95); }`,
    vertexColors: true, transparent: true, depthWrite: true,
  });
  const scene = new THREE.Scene(); scene.add(new THREE.Points(geo, mat));
  // the two cameras: frustum lines morph with the points (photo 1 dusk = orange, photo 2 midday = blue)
  const camCol = [0xff9a4c, 0x7fc4ff];
  const fr = [0, 1].map((i) => { const f = frustum(meta.cams.native[i], camCol[i], 0.22); f.material.transparent = true; scene.add(f); return f; });
  const corners = (c2w, s = 0.22, aspect = 1.5) => { const m = new THREE.Matrix4().set(...c2w.flat()); const hw = 0.5 * s * aspect, hh = 0.5 * s, d = s * 1.1;
    const p = [[0, 0, 0], [-hw, -hh, d], [hw, -hh, d], [hw, hh, d], [-hw, hh, d]].map((v) => new THREE.Vector3(...v).applyMatrix4(m));
    return [0, 1, 0, 2, 0, 3, 0, 4, 1, 2, 2, 3, 3, 4, 4, 1].map((k) => p[k]); };
  const C0 = [0, 1].map((i) => corners(meta.cams.native[i])), C1 = [0, 1].map((i) => corners(meta.cams.ours[i]));
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  const cam = new THREE.PerspectiveCamera(34, 1, 0.01, 100); cam.up.set(0, 0, 1);
  const tg = new THREE.Vector3(0, -0.6, -0.15);
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setSize(w, h, false); cam.aspect = w / h;
    cam.setViewOffset(w, h, w * 0.05, -h * 0.06, w, h);   // scene sits behind the title block
    cam.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize); resize();
  const tabs = document.querySelectorAll('#hero-state .st');
  const r0 = meta.metrics.native.rot, r1 = meta.metrics.ours.rot;
  document.getElementById('st-native').textContent = `${r0.toFixed(0)}°`; document.getElementById('st-ours').textContent = `${r1.toFixed(1)}°`;
  const TXT = { native: `Two palaces: the two cameras land ${r0.toFixed(0)}° apart from the truth`, ours: `One palace: the cameras are within ${r1.toFixed(1)}° of the truth` };
  // timeline (s): hold native, morph in, hold ours, morph back
  const H0 = 3.0, M1 = 1.8, H1 = 4.0, M2 = 1.2, T = H0 + M1 + H1 + M2;
  const ease = (x) => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  let shown = '';
  const t0 = performance.now(); let visible = true;
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; }).observe(canvas);
  function frame(now) {
    requestAnimationFrame(frame);
    if (!visible) return;
    const s = reduceMotion ? H0 + M1 + 0.1 : ((now - t0) / 1000) % T;
    let k = 0;
    if (s < H0) k = 0; else if (s < H0 + M1) k = ease((s - H0) / M1); else if (s < H0 + M1 + H1) k = 1; else k = 1 - ease((s - H0 - M1 - H1) / M2);
    mat.uniforms.t.value = k;
    [0, 1].forEach((i) => { const pos = fr[i].geometry.attributes.position; C0[i].forEach((p, j) => { pos.setXYZ(j, p.x + (C1[i][j].x - p.x) * k, p.y + (C1[i][j].y - p.y) * k, p.z + (C1[i][j].z - p.z) * k); }); pos.needsUpdate = true; });
    const mode = k > 0.5 ? 'ours' : 'native';
    if (mode !== shown) { shown = mode; tabs.forEach((x) => x.classList.toggle('is-on', x.classList.contains(mode))); }
    const az = THREE.MathUtils.degToRad(-58 + (reduceMotion ? 0 : 14 * Math.sin((now - t0) / 9000))), el = THREE.MathUtils.degToRad(13), r = 4.9;
    cam.position.set(tg.x + r * Math.cos(el) * Math.cos(az), tg.y + r * Math.cos(el) * Math.sin(az), tg.z + r * Math.sin(el)); cam.lookAt(tg);
    renderer.render(scene, cam);
  }
  requestAnimationFrame(frame);
}

/* ---------------- Jama Masjid, Delhi: seven photographers, seven lights (MegaScenes, Wikimedia Commons) ---------------- */
const SKY = [
  { name: '6 Mar 2011 · 05:42 · before dawn, lamps on', c: '#ffcf70' },
  { name: '1 Apr 2018 · 10:58 · hazy morning', c: '#e6dccb' },
  { name: '9 Aug 2005 · 13:41 · hard midday sun', c: '#fff1c9' },
  { name: '29 Nov 2008 · 16:51 · low winter sun', c: '#d9c2a6' },
  { name: '24 Apr 2018 · 17:08 · sunset, backlit', c: '#ff8a3d' },
  { name: '21 Jun 2017 · 20:00 · blue hour, floodlit', c: '#8c7bff' },
  { name: '21 Jun 2019 · 20:01 · night, floodlit', c: '#ffb347' },
].map((l, i) => ({ ...l, src: `./static/images/light/jm_${i}.jpg` }));
SKY.forEach((l) => { const im = new Image(); im.src = l.src; });

async function relightPad() {
  const map = document.getElementById('relight-map');
  if (!map) return;
  const lay = await (await fetch('./static/images/light/jm_layout.json')).json();
  const stage = document.querySelector('.relight-stage');
  const first = stage.querySelector('img');
  const imgs = SKY.map((l, i) => {
    const im = i === 0 ? first : document.createElement('img');
    im.src = l.src; im.alt = `Jama Masjid, ${l.name}`; im.className = 'relight-img' + (i === 0 ? ' is-on' : '');
    if (i) stage.insertBefore(im, stage.querySelector('.relight-label'));
    return im;
  });
  // top-down map from the MegaScenes COLMAP model: grey = reconstructed mosque points, dots = every registered photo
  const NS = 'http://www.w3.org/2000/svg';
  const el = (t, a) => { const n = document.createElementNS(NS, t); Object.entries(a).forEach(([k, v]) => n.setAttribute(k, v)); return n; };
  lay.pts.forEach(([u, v]) => map.appendChild(el('circle', { cx: u, cy: v, r: 0.32, class: 'map-pt' })));
  lay.all.forEach(([u, v]) => map.appendChild(el('circle', { cx: u, cy: v, r: 0.5, class: 'map-dot' })));
  // pins of nearby photographers are nudged apart, a thin leader keeps the true position
  const pos = lay.views.map((v) => [v.u, v.v]);
  for (let it = 0; it < 80; it++) for (let a = 0; a < pos.length; a++) for (let b = a + 1; b < pos.length; b++) {
    const dx = pos[b][0] - pos[a][0], dy = pos[b][1] - pos[a][1], d = Math.hypot(dx, dy) || 0.01, m = 5.4;
    if (d < m) { const f = (m - d) / 2 / d; pos[a][0] -= dx * f; pos[a][1] -= dy * f; pos[b][0] += dx * f; pos[b][1] += dy * f; }
  }
  const cams = lay.views.map((v, i) => {
    const g = el('g', { class: 'map-cam' + (i === 0 ? ' is-on' : '') }); g.style.setProperty('--lc', SKY[i].c);
    const n = Math.hypot(v.du, v.dv), ux = v.du / n, uy = v.dv / n, L = 14, w = 0.38;
    const rot = (a) => [v.u + L * (ux * Math.cos(a) - uy * Math.sin(a)), v.v + L * (ux * Math.sin(a) + uy * Math.cos(a))];
    const p1 = rot(w), p2 = rot(-w);
    g.appendChild(el('path', { d: `M${v.u},${v.v} L${p1[0]},${p1[1]} L${p2[0]},${p2[1]} Z`, class: 'map-cone' }));
    const [pu, pv] = pos[i];
    g.appendChild(el('line', { x1: v.u, y1: v.v, x2: pu, y2: pv, class: 'map-lead' }));
    g.appendChild(el('circle', { cx: v.u, cy: v.v, r: 0.7, class: 'map-true' }));
    g.appendChild(el('circle', { cx: pu, cy: pv, r: 2.4, class: 'map-pin' }));
    const t = el('text', { x: pu, y: pv + 0.9, class: 'map-num' }); t.textContent = i + 1; g.appendChild(t);
    map.appendChild(g); return g;
  });
  const label = document.getElementById('relight-name');
  const tbox = document.getElementById('relight-thumbs');
  const thumbs = SKY.map((l, i) => {
    const t = document.createElement('button'); t.className = 'thumb' + (i === 0 ? ' is-on' : ''); t.style.setProperty('--lc', l.c);
    t.innerHTML = `<img src="${l.src}" alt="${l.name}" loading="lazy"><span>${i + 1}</span>`; t.title = l.name; tbox.appendChild(t); return t;
  });
  let user = false, k = 0;
  function show(i) {
    imgs.forEach((im, j) => im.classList.toggle('is-on', j === i)); cams.forEach((c, j) => c.classList.toggle('is-on', j === i));
    thumbs.forEach((t, j) => t.classList.toggle('is-on', j === i));
    label.textContent = `camera ${i + 1} · ${SKY[i].name}`; document.getElementById('relight').style.setProperty('--lamp', SKY[i].c);
  }
  show(0);
  [...cams, ...thumbs].forEach((b, n) => { const i = n % SKY.length; b.addEventListener('mouseenter', () => { user = true; show(i); }); b.addEventListener('click', () => { user = true; show(i); }); });
  if (!reduceMotion) setInterval(() => { if (!user) { k = (k + 1) % SKY.length; show(k); } }, 2600);
}

/* ---------------- LightCity: same eight cameras, UNIFORM vs MIXED ---------------- */
function lightcityStrip() {
  const strip = document.getElementById('lc-strip');
  if (!strip) return;
  const lc = document.getElementById('lc');
  for (let i = 0; i < 8; i++) {
    const c = document.createElement('div'); c.className = 'lc-cell'; c.style.setProperty('--i', i);
    c.innerHTML = `<img class="same" src="./static/images/light/lc_same_${i}.jpg" alt="view ${i + 1}, uniform light" loading="lazy"><img class="multi" src="./static/images/light/lc_multi_${i}.jpg" alt="view ${i + 1}, its own light" loading="lazy"><span>view ${i + 1}</span>`;
    strip.appendChild(c);
  }
  const btns = lc.querySelectorAll('.seg-btn');
  let user = false, multi = false;
  const set = (m) => { multi = m; lc.classList.toggle('is-multi', m); btns.forEach((b) => b.classList.toggle('is-active', (b.dataset.c === 'multi') === m)); };
  btns.forEach((b) => b.addEventListener('click', () => { user = true; set(b.dataset.c === 'multi'); }));
  if (!reduceMotion) setInterval(() => { if (!user) set(!multi); }, 3000);
}

/* ---------------- camera rigs: thick frustum, photo on the image plane, up tick, error link ---------------- */
function rows3(T) { return [0, 1, 2].map((i) => T[i]); }
function camRig(T, o) {
  // T: OpenCV camera-to-world (x right, y down, z forward), 3x4 or 4x4 rows.
  const R = rows3(T), c = new THREE.Vector3(R[0][3], R[1][3], R[2][3]);
  const w = (x, y, z) => new THREE.Vector3(...[0, 1, 2].map((i) => R[i][3] + R[i][0] * x + R[i][1] * y + R[i][2] * z));
  const s = o.size, hw = 0.5 * s * (o.aspect || 1.5), hh = 0.5 * s, d = s;
  const k = [w(-hw, -hh, d), w(hw, -hh, d), w(hw, hh, d), w(-hw, hh, d)];
  const up = w(0, -hh * 1.55, d);
  const seg = [c, k[0], c, k[1], c, k[2], c, k[3], k[0], k[1], k[1], k[2], k[2], k[3], k[3], k[0], k[0], up, up, k[1]];
  const grp = new THREE.Group();
  const lg = new LineSegmentsGeometry().setPositions(seg.flatMap((v) => [v.x, v.y, v.z]));
  const lm = new LineMaterial({ color: o.color, linewidth: o.width || 2.6 }); o.mats.push(lm);
  grp.add(new LineSegments2(lg, lm));
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(k.flatMap((v) => [v.x, v.y, v.z]), 3));
  pg.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
  pg.setIndex([0, 1, 2, 0, 2, 3]);
  const pm = o.tex ? new THREE.MeshBasicMaterial({ map: o.tex, transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthWrite: false })
    : new THREE.MeshBasicMaterial({ color: o.color, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false });
  grp.add(new THREE.Mesh(pg, pm));
  const dot = new THREE.Mesh(new THREE.SphereGeometry(s * 0.09, 12, 8), new THREE.MeshBasicMaterial({ color: o.color }));
  dot.position.copy(c); grp.add(dot);
  grp.userData = { center: c, line: lm, fill: o.tex ? null : pm, dot: dot.material };
  return grp;
}
function errLinks(pred, gt, color, mats) {
  const pos = [];
  pred.forEach((p, i) => { const a = p.userData.center, b = gt[i].userData.center; pos.push(a.x, a.y, a.z, b.x, b.y, b.z); });
  const g = new LineSegmentsGeometry().setPositions(pos);
  const m = new LineMaterial({ color, linewidth: 1.6, dashed: true, dashSize: 0.035, gapSize: 0.03, transparent: true, opacity: 0.85 }); mats.push(m);
  const l = new LineSegments2(g, m); l.computeLineDistances(); return l;
}
function recolorRig(r, hex) { r.userData.line.color.setHex(hex); r.userData.dot.color.setHex(hex); if (r.userData.fill) r.userData.fill.color.setHex(hex); }
const texLoader = new THREE.TextureLoader();
const loadTex = (url) => new Promise((res) => texLoader.load(url, (t) => { t.colorSpace = THREE.SRGBColorSpace; res(t); }, undefined, () => res(null)));
const gtHex = () => (isLight() ? COL.gt : COL.gtDark);

/* Two canvases (native | ours) driven by one camera. */
function pairViewer(root) {
  const views = ['native', 'ours'].map((arm) => {
    const el = root.querySelector(`.viewer.${arm}`), canvas = el.querySelector('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    return { arm, el, canvas, renderer, scene: new THREE.Scene(), mats: [], gt: [] };
  });
  const cam = new THREE.PerspectiveCamera(38, 1, 0.01, 200); cam.up.set(0, 0, 1);
  const controls = views.map((v) => {
    const c = new OrbitControls(cam, v.canvas);
    c.enableDamping = true; c.dampingFactor = 0.08; c.rotateSpeed = 0.7; c.minDistance = 0.3; c.maxDistance = 14;
    c.autoRotate = !reduceMotion; c.autoRotateSpeed = 0.6; return c;
  });
  controls.forEach((c) => c.addEventListener('change', () => controls.forEach((o) => { if (o !== c) o.target.copy(c.target); })));
  const api = { views, cam, controls, home: null };
  api.setHome = (eye, tg) => { api.home = () => { cam.position.copy(eye); controls.forEach((c) => { c.target.copy(tg); c.update(); }); }; api.home(); };
  api.spin = (on) => controls.forEach((c) => (c.autoRotate = on));
  api.clear = () => views.forEach((v) => {
    v.scene.traverse((x) => { if (x.geometry) x.geometry.dispose(); if (x.material) x.material.dispose(); });
    v.scene.clear(); v.mats.length = 0; v.gt = [];
  });
  function resize() {
    views.forEach((v) => {
      const w = v.canvas.clientWidth, h = v.canvas.clientHeight; v.renderer.setSize(w, h, false); cam.aspect = w / h;
      v.mats.forEach((m) => m.resolution.set(w, h));
    });
    cam.updateProjectionMatrix();
  }
  api.resize = resize;
  window.addEventListener('resize', resize);
  themeListeners.push(() => views.forEach((v) => v.gt.forEach((r) => recolorRig(r, gtHex()))));
  let visible = true;
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; }).observe(root);
  (function loop() {
    if (visible) { controls.forEach((c) => c.update()); views.forEach((v) => v.renderer.render(v.scene, cam)); }
    requestAnimationFrame(loop);
  })();
  return api;
}
// an oblique view from behind and above the reference cameras, so cameras sit in front of the scene
function viewBehindCams(gtCams, target, dist = 4.6, elev = 0.56, turn = 0.5) {
  const P = new THREE.Vector3(); gtCams.forEach((T) => P.add(new THREE.Vector3(T[0][3], T[1][3], T[2][3]))); P.divideScalar(gtCams.length);
  const dir = P.clone().sub(target); dir.z = 0; if (dir.lengthSq() < 1e-6) dir.set(0, -1, 0); dir.normalize();
  dir.applyAxisAngle(new THREE.Vector3(0, 0, 1), turn);
  return target.clone().addScaledVector(dir, dist * Math.cos(elev)).add(new THREE.Vector3(0, 0, dist * Math.sin(elev)));
}
function wireButtons(pv, resetId, spinId) {
  const spinBtn = document.getElementById(spinId);
  const label = (on) => (spinBtn.innerHTML = on ? '<i class="fas fa-pause"></i> Auto-rotate' : '<i class="fas fa-play"></i> Auto-rotate');
  spinBtn.addEventListener('click', () => { const on = !pv.controls[0].autoRotate; pv.spin(on); label(on); });
  label(!reduceMotion);
  pv.views.forEach((v) => v.canvas.addEventListener('pointerdown', () => { pv.spin(false); label(false); }));
  document.getElementById(resetId).addEventListener('click', () => pv.home && pv.home());
}

/* ---------------- interactive teaser (two synced viewers) ---------------- */
async function teaser() {
  const root = document.getElementById('teaser-viewer');
  if (!root) return;
  const pv = pairViewer(root);
  wireButtons(pv, 'teaser-reset', 'teaser-spin');
  pv.setHome(new THREE.Vector3(3.54, -3.48, 1.57), new THREE.Vector3(0, -1.0, 0));
  const [meta, tex, bufs] = await Promise.all([
    fetch('./static/models/teaser_cams.json').then((r) => r.json()),
    Promise.all([0, 1].map((i) => loadTex(`./static/images/teaser_input_${i}.jpg`))),
    Promise.all(pv.views.map((v) => getBuf(`./static/models/teaser_${v.arm}.q`))),
  ]);
  pv.views.forEach((v, k) => {
    const P = meta.pts[v.arm], buf = bufs[k], geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(decPos(buf, 0, P.n, P.lo, P.hi), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(linColors(decRgb(buf, 6 * P.n, P.n)), 3));
    v.scene.add(pointsFrom(geo, 0.011));
    v.gt = meta.cams.gt.map((T) => camRig(T, { color: gtHex(), size: 0.24, mats: v.mats, width: 1.8 }));
    const pr = meta.cams[v.arm].map((T, i) => camRig(T, { color: COL[v.arm], size: 0.24, mats: v.mats, tex: tex[i], width: 2.4 }));
    [...v.gt, ...pr].forEach((r) => v.scene.add(r));
    v.scene.add(errLinks(pr, v.gt, COL[v.arm], v.mats));
    const m = meta.metrics[v.arm];
    v.el.querySelector('.viewer-metric').innerHTML = `rot. err <b>${m.rot.toFixed(1)}&deg;</b> &middot; trans. err <b>${m.trans.toFixed(1)}&deg;</b>`;
  });
  const tg = new THREE.Vector3(0, -0.9, 0.1);
  pv.setHome(viewBehindCams(meta.cams.gt, tg, 4.3, 0.42, 0.6), tg);
  pv.resize();
  document.getElementById('teaser-loading').classList.add('done');
}

/* ---------------- quantitative chart (main Tab. 1) ---------------- */
const RESULTS = {   // main paper Tab. 1 (pose) and Tab. 3 (depth, point map): [native UNIFORM, native MIXED, adapted MIXED]
  lightcity: {
    auc30: { VGGT: [54.1, 21.4, 78.9], DA3: [87.2, 39.1, 82.6], 'VGGT-Ω': [85.2, 63.2, 85.0], 'π³': [65.5, 40.9, 81.0] },
    ate: { VGGT: [108.3, 214.5, 62.5], DA3: [27.2, 154.7, 57.0], 'VGGT-Ω': [31.2, 96.7, 45.4], 'π³': [77.7, 143.0, 54.9] },
    absrel: { VGGT: [0.102, 0.119, 0.055], DA3: [0.034, 0.057, 0.038], 'VGGT-Ω': [0.052, 0.056, 0.045], 'π³': [0.072, 0.073, 0.046] },
    overall: { VGGT: [8.32, 10.93, 4.53], DA3: [3.80, 9.35, 3.58], 'VGGT-Ω': [4.36, 6.68, 3.90], 'π³': [5.90, 8.52, 4.24] },
  },
  sk3d: {
    auc30: { VGGT: [94.8, 79.0, 98.1], DA3: [97.3, 60.8, 97.5], 'VGGT-Ω': [96.1, 73.7, 97.9], 'π³': [93.9, 55.0, 97.2] },
    ate: { VGGT: [0.35, 2.31, 0.25], DA3: [0.27, 4.67, 0.46], 'VGGT-Ω': [0.26, 3.78, 0.26], 'π³': [0.42, 5.61, 0.30] },
    absrel: { VGGT: [0.0085, 0.0113, 0.0051], DA3: [0.0092, 0.0183, 0.0050], 'VGGT-Ω': [0.0082, 0.0141, 0.0063], 'π³': [0.0096, 0.0170, 0.0054] },
    overall: { VGGT: [1.70, 2.90, 1.50], DA3: [1.85, 5.98, 1.51], 'VGGT-Ω': [1.85, 4.51, 1.67], 'π³': [1.85, 4.44, 1.63] },
  },
};
const METRIC = {
  auc30: { higher: true, label: 'AUC@30', digits: { lightcity: 1, sk3d: 1 },
    note: { lightcity: 'Camera pose AUC@30 (×100), higher is better.', sk3d: 'Camera pose AUC@30 (×100), higher is better.' } },
  ate: { higher: false, label: 'ATE', digits: { lightcity: 1, sk3d: 2 },
    note: { lightcity: 'Camera pose ATE in LightCity GT units ×100, lower is better.', sk3d: 'Camera pose ATE in SK3D GT units ×100, lower is better.' } },
  absrel: { higher: false, label: 'AbsRel', digits: { lightcity: 3, sk3d: 4 },
    note: { lightcity: 'Depth AbsRel after per-group scale alignment, lower is better. Depth is never supervised on LightCity.', sk3d: 'Depth AbsRel after per-group scale alignment, lower is better.' } },
  overall: { higher: false, label: 'Overall', digits: { lightcity: 2, sk3d: 2 },
    note: { lightcity: 'Point map Overall, the mean of accuracy and completeness, in LightCity GT units ×100, lower is better. Point maps are never supervised.', sk3d: 'Point map Overall, the mean of accuracy and completeness, in mm, lower is better. Point maps are never supervised.' } },
};
// main paper Tab. 2: cross-dataset generalization, [native UNIFORM, native MIXED, adapted MIXED]
const CROSS_RESULTS = {
  wildcity: {
    auc30: { VGGT: [71.3, 62.6, 86.5], DA3: [95.1, 87.6, 93.8], 'VGGT-Ω': [86.0, 80.6, 94.3], 'π³': [96.2, 91.0, 93.1] },
    overall: { VGGT: [0.57, 0.64, 0.31], DA3: [0.16, 0.24, 0.16], 'VGGT-Ω': [0.36, 0.41, 0.20], 'π³': [0.15, 0.21, 0.17] },
  },
  aachen: {
    auc30: { VGGT: [86.2, 85.2, 86.4], DA3: [89.3, 83.0, 84.4], 'VGGT-Ω': [87.2, 67.0, 73.8], 'π³': [86.6, 84.9, 86.0] },
    overall: { VGGT: [1.34, 1.28, 1.13], DA3: [1.21, 1.30, 1.28], 'VGGT-Ω': [0.89, 0.98, 0.97], 'π³': [1.00, 0.97, 0.99] },
  },
  co3d: {
    auc30: { VGGT: [95.3, 45.8, 56.7], DA3: [95.1, 51.6, 67.9], 'VGGT-Ω': [95.4, 29.4, 48.1], 'π³': [96.2, 47.8, 55.1] },
    overall: { VGGT: [1.63, 4.62, 3.58], DA3: [1.62, 3.97, 2.94], 'VGGT-Ω': [1.84, 5.10, 3.44], 'π³': [1.01, 3.53, 2.78] },
  },
  eth3d: {
    auc30: { VGGT: [78.7, 33.3, 45.7], DA3: [79.0, 31.3, 53.9], 'VGGT-Ω': [92.7, 44.5, 59.9], 'π³': [82.0, 32.0, 44.7] },
    overall: { VGGT: [0.333, 1.075, 0.808], DA3: [0.199, 1.119, 0.717], 'VGGT-Ω': [0.053, 0.681, 0.571], 'π³': [0.087, 0.635, 0.509] },
  },
  re10k: {
    auc30: { VGGT: [74.2, 51.3, 55.8], DA3: [88.3, 59.6, 76.3], 'VGGT-Ω': [88.1, 60.7, 67.5], 'π³': [87.3, 55.3, 62.2] },
    overall: { VGGT: [1.92, 2.36, 2.28], DA3: [1.17, 1.83, 1.50], 'VGGT-Ω': [1.35, 2.11, 1.94], 'π³': [1.17, 1.69, 1.63] },
  },
};
const CROSS_UNIT = { wildcity: ['in metres', 2], aachen: ['×100 of the median scene depth', 2], co3d: ['×100 of the median scene depth', 2], eth3d: ['in metres', 3], re10k: ['×100 of the median scene depth', 2] };
const CROSS_METRIC = {
  auc30: { higher: true, label: 'AUC@30', digits: () => 1, note: () => 'Camera pose AUC@30 (×100), higher is better. UNIFORM is the same input without the illumination change.' },
  overall: { higher: false, label: 'Overall', digits: (ds) => CROSS_UNIT[ds][1],
    note: (ds) => `Point map Overall, the mean of accuracy and completeness, ${CROSS_UNIT[ds][0]}, lower is better.` },
};
function chart(rootId, data, metrics, ds, metric) {
  const root = document.getElementById(rootId);
  if (!root) return;
  const box = root.querySelector('.quant-chart'), note = root.querySelector('.quant-note');
  function draw() {
    const d = data[ds][metric], M = metrics[metric], dig = typeof M.digits === 'function' ? M.digits(ds) : M.digits[ds];
    const max = metric === 'auc30' ? 100 : Math.max(...Object.values(d).flat()) * 1.08;
    box.innerHTML = '';
    Object.entries(d).forEach(([name, [same, multi, ours]]) => {
      const g = document.createElement('div'); g.className = 'qgroup';
      const fmt = (x) => x.toFixed(dig);
      g.innerHTML = `<div class="qbars">
          <div class="qbar same" data-h="${same / max}"><span>${fmt(same)}</span></div>
          <div class="qbar multi" data-h="${multi / max}"><span>${fmt(multi)}</span></div>
          <div class="qbar ours" data-h="${ours / max}"><span>${fmt(ours)}</span></div>
        </div><div class="qname">${name}</div>`;
      const gl = document.createElement('div'); gl.className = 'qgain';
      const better = M.higher ? ours >= multi : ours <= multi;
      if (M.higher) gl.textContent = `${ours >= multi ? '+' : '−'}${Math.abs(ours - multi).toFixed(1)} vs. native MIXED`;
      else gl.textContent = `${better ? '−' : '+'}${Math.abs(100 * (multi - ours) / multi).toFixed(0)}% ${M.label} vs. native MIXED`;
      if (!better) gl.classList.add('worse');
      g.appendChild(gl); box.appendChild(g);
    });
    requestAnimationFrame(() => box.querySelectorAll('.qbar').forEach((b) => (b.style.height = `${Math.max(2, 100 * b.dataset.h)}%`)));
    note.textContent = typeof M.note === 'function' ? M.note(ds) : M.note[ds];
  }
  root.querySelectorAll('.qtab').forEach((b) => b.addEventListener('click', () => {
    root.querySelectorAll('.qtab').forEach((x) => x.classList.toggle('is-active', x === b)); ds = b.dataset.ds; draw();
  }));
  root.querySelectorAll('.qm').forEach((b) => b.addEventListener('click', () => {
    root.querySelectorAll('.qm').forEach((x) => x.classList.toggle('is-active', x === b)); metric = b.dataset.m; draw();
  }));
  const ob = new IntersectionObserver((es) => { if (es[0].isIntersecting) { draw(); ob.disconnect(); } }, { threshold: 0.3 });
  ob.observe(box);
}

/* ---------------- cross-dataset gallery: interactive point maps ---------------- */
const MODEL_NAME = { vggt: 'VGGT', da3: 'DA3', omega: 'VGGT-Ω', pi3: 'π³' };
const CROSS_NOTE = {
  aachen: 'Aachen Day-Night. Real photographs of one street, three by day and one at night.',
  eth3d: 'ETH3D facade. Four views, each relit to a different light.',
  co3d: 'CO3Dv2 bench. Four views of one object, each relit to a different light.',
  re10k: 'RealEstate10K. Four frames of an indoor walk, each relit to a different light.',
  wildcity: 'WildCity Scene49. Four views of one city block under different light.',
};
// one framing radius per scene (the fit of the default backbone), shared by every backbone tab so all of them show the scene at the same scale
const CROSS_RAD = { aachen: 1.86, eth3d: 2.62, co3d: 3.36, re10k: 3.09, wildcity: 2.69 };
const CROSS_PAN = { aachen: 0.17, eth3d: 0.15, co3d: 0.18, wildcity: 0.12 };
function crossGallery() {
  const root = document.getElementById('cross-viewer');
  if (!root) return;
  const pv = pairViewer(root);
  wireButtons(pv, 'cross-reset', 'cross-spin');
  const cache = {}, loading = document.getElementById('cross-loading');
  const modelBox = document.getElementById('cross-models'), inBox = document.getElementById('cross-inputs');
  let cur = { key: null, model: null }, token = 0;
  // scene metadata + input textures per scene, point clouds per (scene, model) so a click loads only what it shows
  const get = (key) => cache[key] || (cache[key] = (async () => {
    const meta = await (await fetch(`./static/models/cross/${key}.json`)).json();
    const tex = await Promise.all(meta.inputs.map((im) => loadTex(`./static/images/cross/${im.file}`)));
    return { meta, tex };
  })());
  const getPts = (key, model) => cache[key + '/' + model] || (cache[key + '/' + model] = getBuf(`./static/models/cross/${key}_${model}.q`));
  async function show(key, model) {
    const my = ++token; loading.classList.remove('done');
    const { meta, tex } = await get(key);
    model = meta.models.includes(model) ? model : meta.models[0];
    const buf = await getPts(key, model);
    if (my !== token) return;
    cur = { key, model };
    modelBox.innerHTML = meta.models.map((m) => `<button class="mtab${m === model ? ' is-active' : ''}" data-m="${m}">${MODEL_NAME[m]}</button>`).join('');
    modelBox.querySelectorAll('.mtab').forEach((b) => b.addEventListener('click', () => show(cur.key, b.dataset.m)));
    inBox.innerHTML = meta.inputs.map((im, i) => `<figure><img src="./static/images/cross/${im.file}" alt="${meta.title} input view ${i + 1}"><figcaption>view ${i + 1}</figcaption></figure>`).join('') + '<p class="inputs-label">Input images</p>';
    pv.clear();
    const aspect = meta.inputs.map((im) => im.w / im.h), size = Math.min(0.15, Math.max(0.09, meta.cam_size * 0.7));
    const cm = new THREE.Vector3(); meta.gt_cams.forEach((T) => cm.add(new THREE.Vector3(T[0][3], T[1][3], T[2][3]))); cm.divideScalar(meta.gt_cams.length);
    const tg = cm.multiplyScalar(0.4);   // between the scene centre and the cameras
    const r2 = [];   // squared distances of both arms' points from the target, to frame the whole reconstruction
    pv.views.forEach((v) => {
      const a = meta.arms.find((x) => x.model === model && x.kind === v.arm);
      const pos = decPos(buf, a.pos, a.n, a.lo, a.hi), rgb = decRgb(buf, a.rgb, a.n);
      for (let i = 0; i < a.n; i += 7) { const dx = pos[3 * i] - tg.x, dy = pos[3 * i + 1] - tg.y, dz = pos[3 * i + 2] - tg.z; r2.push(dx * dx + dy * dy + dz * dz); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(linColors(rgb), 3));
      v.scene.add(pointsPx(g, 3));
      v.gt = meta.gt_cams.map((T, i) => camRig(T, { color: gtHex(), size, aspect: aspect[i], mats: v.mats, width: 1.8 }));
      const pr = a.cams.map((T, i) => camRig(T, { color: COL[v.arm], size, aspect: aspect[i], tex: tex[i], mats: v.mats, width: 2.4 }));
      [...v.gt, ...pr].forEach((r) => v.scene.add(r));
      v.scene.add(errLinks(pr, v.gt, COL[v.arm], v.mats));
      v.el.querySelector('.viewer-tag span.t').textContent = v.arm === 'native' ? `Native ${MODEL_NAME[model]}` : `${MODEL_NAME[model]} + adapter (Ours)`;
      v.el.querySelector('.viewer-metric').innerHTML = `pose AUC@30 <b>${a.auc30.toFixed(1)}</b>`;
    });
    r2.sort((x, y) => x - y);
    const rad = CROSS_RAD[key] || Math.sqrt(r2[Math.floor(0.9 * (r2.length - 1))]);
    const dist = Math.max(2.0, rad / Math.tan(THREE.MathUtils.degToRad(19))), eye = viewBehindCams(meta.gt_cams, tg, dist);
    const pan = CROSS_PAN[key] || 0;   // screen-space pan (as a right-drag), in fractions of the view height; > 0 moves the scene down
    if (pan) {
      const f = tg.clone().sub(eye).normalize(), r = f.clone().cross(new THREE.Vector3(0, 0, 1)).normalize(), u = r.clone().cross(f);
      const d = u.multiplyScalar(pan * 2 * eye.distanceTo(tg) * Math.tan(THREE.MathUtils.degToRad(19)));
      eye.add(d); tg.add(d);
    }
    pv.setHome(eye, tg);
    pv.resize();
    document.getElementById('cross-caption').textContent = CROSS_NOTE[key];
    loading.classList.add('done');
    idle(() => meta.models.forEach((m) => getPts(key, m)));   // warm the other models of this scene
  }
  document.querySelectorAll('#cross-tabs .gtab').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#cross-tabs .gtab').forEach((x) => x.classList.toggle('is-active', x === b));
    ob.disconnect(); show(b.dataset.k, null);
  }));
  const ob = new IntersectionObserver((es) => { if (es[0].isIntersecting) { ob.disconnect(); heroReady.then(() => { if (token === 0) show('aachen', null); }); } }, { rootMargin: '1200px' });
  ob.observe(root);
}

/* ---------------- bibtex copy ---------------- */
document.getElementById('copy-bib')?.addEventListener('click', async (e) => {
  try { await navigator.clipboard.writeText(document.getElementById('bib-text').textContent); e.currentTarget.innerHTML = '<i class="fas fa-check"></i> Copied'; } catch (err) { /* clipboard unavailable */ }
});

// hero first; the teaser and the gallery start once the hero cloud is in, so they do not compete for bandwidth
const heroReady = heroMorph().catch(() => {});
relightPad(); lightcityStrip(); heroReady.then(() => teaser()); chart('quant', RESULTS, METRIC, 'lightcity', 'auc30'); chart('quant-cross', CROSS_RESULTS, CROSS_METRIC, 'wildcity', 'auc30'); crossGallery();
