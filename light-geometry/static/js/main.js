// Light Shouldn't Distort Geometry: project page logic (theme, reveal, 3D viewers, charts, gallery).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';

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
const plyCache = {};
function loadPly(url) {
  if (!plyCache[url]) plyCache[url] = new Promise((res, rej) => new PLYLoader().load(url, res, undefined, rej));
  return plyCache[url];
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
    fetch('./static/models/hero_morph.bin').then((r) => r.arrayBuffer()),
  ]);
  const n = meta.n;
  const a0 = new Float32Array(buf, 0, n * 3), a1 = new Float32Array(buf, n * 12, n * 3);
  const rgb = new Uint8Array(buf, n * 24, n * 3), vid = new Uint8Array(buf, n * 27, n);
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

/* ---------------- interactive teaser (two synced viewers) ---------------- */
async function teaser() {
  const root = document.getElementById('teaser-viewer');
  if (!root) return;
  const meta = await (await fetch('./static/models/teaser_cams.json')).json();
  const arms = ['native', 'ours'];
  const views = arms.map((arm) => {
    const el = root.querySelector(`.viewer.${arm}`);
    const canvas = el.querySelector('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    const scene = new THREE.Scene();
    return { arm, el, canvas, renderer, scene, gt: [] };
  });
  // one camera + one controls object drive both canvases
  const cam = new THREE.PerspectiveCamera(38, 1, 0.01, 100);
  cam.up.set(0, 0, 1);
  const home = () => {
    const el = THREE.MathUtils.degToRad(20), az = THREE.MathUtils.degToRad(-35), r = 4.6;
    const tg = new THREE.Vector3(0, -1.0, 0);   // between the scene and the cameras (cameras sit at y ~ -2.5)
    cam.position.set(tg.x + r * Math.cos(el) * Math.cos(az), tg.y + r * Math.cos(el) * Math.sin(az), tg.z + r * Math.sin(el));
    controlsList.forEach((c) => { c.target.copy(tg); c.update(); });
  };
  const controlsList = views.map((v) => {
    const c = new OrbitControls(cam, v.canvas);
    c.enableDamping = true; c.dampingFactor = 0.08; c.rotateSpeed = 0.7; c.minDistance = 0.6; c.maxDistance = 8;
    c.autoRotate = !reduceMotion; c.autoRotateSpeed = 0.6;
    return c;
  });
  const controls = controlsList[0];
  controlsList.forEach((c) => c.addEventListener('change', () => controlsList.forEach((o) => { if (o !== c) o.target.copy(c.target); })));
  const stopSpin = () => { controlsList.forEach((c) => (c.autoRotate = false)); spinBtn.innerHTML = '<i class="fas fa-play"></i> Auto-rotate'; };
  const spinBtn = document.getElementById('teaser-spin');
  spinBtn.addEventListener('click', () => {
    const on = !controlsList[0].autoRotate;
    controlsList.forEach((c) => (c.autoRotate = on));
    spinBtn.innerHTML = on ? '<i class="fas fa-pause"></i> Auto-rotate' : '<i class="fas fa-play"></i> Auto-rotate';
  });
  if (reduceMotion) spinBtn.innerHTML = '<i class="fas fa-play"></i> Auto-rotate';
  views.forEach((v) => v.canvas.addEventListener('pointerdown', stopSpin));
  document.getElementById('teaser-reset').addEventListener('click', home);
  home();

  await Promise.all(views.map(async (v) => {
    const geo = await loadPly(`./static/models/teaser_${v.arm}.ply`);
    v.scene.add(pointsFrom(geo, 0.011));
    meta.cams.gt.forEach((c) => { const f = frustum(c, isLight() ? COL.gt : COL.gtDark); v.gt.push(f); v.scene.add(f); });
    meta.cams[v.arm].forEach((c) => v.scene.add(frustum(c, COL[v.arm])));
    const m = meta.metrics[v.arm];
    v.el.querySelector('.viewer-metric').innerHTML = `rot. err <b>${m.rot.toFixed(1)}&deg;</b> &middot; trans. err <b>${m.trans.toFixed(1)}&deg;</b>`;
  }));
  themeListeners.push(() => views.forEach((v) => v.gt.forEach((f) => f.material.color.setHex(isLight() ? COL.gt : COL.gtDark))));
  document.getElementById('teaser-loading').classList.add('done');

  let visible = true;
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; }).observe(root);
  function resize() {
    views.forEach((v) => { const w = v.canvas.clientWidth, h = v.canvas.clientHeight; v.renderer.setSize(w, h, false); cam.aspect = w / h; });
    cam.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize); resize();
  (function loop() {
    if (visible) {
      controlsList.forEach((c) => c.update());
      views.forEach((v) => v.renderer.render(v.scene, cam));
    }
    requestAnimationFrame(loop);
  })();
}

/* ---------------- quantitative chart (main Tab. 1) ---------------- */
const RESULTS = {
  lightcity: {
    auc30: { VGGT: [54.1, 21.4, 78.9], DA3: [87.2, 39.1, 82.6], 'VGGT-Ω': [85.2, 63.2, 85.0], 'π³': [65.5, 40.9, 81.0] },
    ate: { VGGT: [108.3, 214.5, 62.5], DA3: [27.2, 154.7, 57.0], 'VGGT-Ω': [31.2, 96.7, 45.4], 'π³': [77.7, 143.0, 54.9] },
  },
  sk3d: {
    auc30: { VGGT: [94.8, 79.0, 98.1], DA3: [97.3, 60.8, 97.5], 'VGGT-Ω': [96.1, 73.7, 97.9], 'π³': [93.9, 55.0, 97.2] },
    ate: { VGGT: [0.35, 2.31, 0.25], DA3: [0.27, 4.67, 0.46], 'VGGT-Ω': [0.26, 3.78, 0.26], 'π³': [0.42, 5.61, 0.30] },
  },
};
const NOTE = {
  auc30: 'AUC@30 (×100) of camera poses on the test sets, higher is better.',
  ate: { lightcity: 'ATE in LightCity GT units ×100, lower is better.', sk3d: 'ATE in SK3D GT units ×100, lower is better.' },
};
function chart() {
  const box = document.getElementById('quant-chart');
  if (!box) return;
  let ds = 'lightcity', metric = 'auc30';
  function draw() {
    const data = RESULTS[ds][metric];
    const max = metric === 'auc30' ? 100 : Math.max(...Object.values(data).flat()) * 1.08;
    box.innerHTML = '';
    Object.entries(data).forEach(([name, [same, multi, ours]]) => {
      const g = document.createElement('div'); g.className = 'qgroup';
      const fmt = (x) => (metric === 'ate' && ds === 'sk3d' ? x.toFixed(2) : x.toFixed(1));
      g.innerHTML = `<div class="qbars">
          <div class="qbar same" data-h="${same / max}"><span>${fmt(same)}</span></div>
          <div class="qbar multi" data-h="${multi / max}"><span>${fmt(multi)}</span></div>
          <div class="qbar ours" data-h="${ours / max}"><span>${fmt(ours)}</span></div>
        </div><div class="qname">${name}</div>`;
      const gap = metric === 'auc30' ? (ours - multi) : (multi - ours);
      const sign = metric === 'auc30' ? '+' : '−';
      const gl = document.createElement('div'); gl.className = 'qgain';
      gl.textContent = metric === 'auc30' ? `${sign}${gap.toFixed(1)} vs. native MIXED` : `${sign}${(100 * gap / multi).toFixed(0)}% ATE vs. native MIXED`;
      g.appendChild(gl); box.appendChild(g);
    });
    requestAnimationFrame(() => box.querySelectorAll('.qbar').forEach((b) => (b.style.height = `${Math.max(2, 100 * b.dataset.h)}%`)));
    document.getElementById('quant-note').textContent = metric === 'auc30' ? NOTE.auc30 : NOTE.ate[ds];
  }
  document.querySelectorAll('.qtab').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.qtab').forEach((x) => x.classList.toggle('is-active', x === b)); ds = b.dataset.ds; draw();
  }));
  document.querySelectorAll('.qm').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.qm').forEach((x) => x.classList.toggle('is-active', x === b)); metric = b.dataset.m; draw();
  }));
  const ob = new IntersectionObserver((es) => { if (es[0].isIntersecting) { draw(); ob.disconnect(); } }, { threshold: 0.3 });
  ob.observe(box);
}

/* ---------------- video gallery ---------------- */
const GALLERY = {
  aachen_grid: 'Aachen Day-Night: real day and night photographs of the same street. VGGT-Ω (top) and π³ (bottom), native (left) and with our adapter (right).',
  eth3d_grid: 'ETH3D with relit views. VGGT-Ω (top) and π³ (bottom), native (left) and with our adapter (right).',
  co3d_grid: 'CO3Dv2 with relit views. VGGT-Ω (top) and π³ (bottom), native (left) and with our adapter (right).',
  re10k_grid: 'RealEstate10K with relit views. VGGT-Ω (top) and π³ (bottom), native (left) and with our adapter (right).',
  '25_wc_Scene49': 'WildCity with views under different light, all four backbones. Native (top) and with our adapter (bottom). Numbers give point-map F-score / AUC@30.',
};
function gallery() {
  const v = document.getElementById('gallery-video');
  if (!v) return;
  const cap = document.getElementById('gallery-caption');
  cap.textContent = GALLERY.aachen_grid;
  document.querySelectorAll('.gtab').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.gtab').forEach((x) => x.classList.toggle('is-active', x === b));
    v.poster = `./static/videos/${b.dataset.v}.jpg`; v.src = `./static/videos/${b.dataset.v}.mp4`;
    v.play().catch(() => {}); cap.textContent = GALLERY[b.dataset.v];
  }));
}

/* ---------------- bibtex copy ---------------- */
document.getElementById('copy-bib')?.addEventListener('click', async (e) => {
  try { await navigator.clipboard.writeText(document.getElementById('bib-text').textContent); e.currentTarget.innerHTML = '<i class="fas fa-check"></i> Copied'; } catch (err) { /* clipboard unavailable */ }
});

heroMorph(); relightPad(); lightcityStrip(); teaser(); chart(); gallery();
