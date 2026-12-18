import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {STLLoader} from 'three/addons/loaders/STLLoader.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {toCreasedNormals} from 'three/addons/utils/BufferGeometryUtils.js';

const $ = id => document.getElementById(id);
const PALETTE = [
  ['White','#F5F5F2'],['Ivory','#EDE6D0'],['Light grey','#C8C8C8'],['Grey','#8A8A8A'],['Silver','#B4B7BA'],
  ['Charcoal','#3A3A3C'],['Black','#161616'],['Red','#C62828'],['Orange','#F07C1F'],['Ginger','#E8913A'],
  ['Yellow','#F6D22B'],['Gold','#C9A227'],['Lime','#9BCB3B'],['Green','#2E8B57'],['Teal','#13897F'],
  ['Cyan','#1BB3D4'],['Blue','#2E62C9'],['Navy','#1B2A5E'],['Purple','#6B3FA0'],['Lilac','#B79BDB'],
  ['Pink','#F08BB4'],['Brown','#6B4423'],['Wood','#B98B5A']
];

// ---------- scene ----------
const stage = $('stage');
const renderer = new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping; // keeps filament colours close to their hex values
renderer.toneMappingExposure = 0.95;
stage.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe9e6e0);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.6;
const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
const key = new THREE.DirectionalLight(0xfff6ea, 1.4);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.radius = 6;
key.shadow.bias = -0.0005;
scene.add(key, key.target);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.ShadowMaterial({opacity: 0.25}));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const root = new THREE.Group();
root.rotation.x = -Math.PI / 2; // Z-up -> Y-up
scene.add(root);

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);

// ---------- state ----------
let linked = null;
let designs = [], current = null, parts = [], selected = null;
const geoCache = new Map();
let loadToken = 0;
const norm = h => {
  h = String(h).trim();
  if (/^[0-9a-f]{6}$/i.test(h)) h = '#' + h;
  return /^#[0-9a-f]{6}$/i.test(h) ? h.toLowerCase() : null;
};
const storeKey = () => 'showpiece-colors:' + current.id;
const saveColors = () => {
  const o = {};
  parts.forEach(p => { if (p.editable && p.color !== p.defaultColor) o[p.id] = p.color; });
  try { localStorage.setItem(storeKey(), JSON.stringify(o)); } catch (e) {}
};

// ---------- loading ----------
function disposeDesign() {
  root.clear();
  geoCache.forEach(g => g.dispose());
  geoCache.clear();
  parts.forEach(p => p.mesh.material.dispose());
  parts = []; selected = null; linked = null;
}

function loadSTL(url, onBytes) {
  return new Promise((res, rej) => {
    let last = 0;
    new STLLoader().load(url, g => {
      g = toCreasedNormals(g, 30 * Math.PI / 180);
      res(g);
    }, e => { if (e.loaded) { onBytes(e.loaded - last); last = e.loaded; } }, () => rej(new Error('Failed: ' + url)));
  });
}

async function loadDesign(id) {
  const token = ++loadToken;
  disposeDesign();
  renderList(); renderFilaments(); updateEditor();
  $('loading').hidden = false;
  $('loadbar').style.width = '0%';
  $('loadtext').textContent = 'Loading...';
  document.querySelectorAll('.tab').forEach(t => t.setAttribute('aria-selected', t.dataset.id === id));
  try {
    const def = await (await fetch(`models/${id}/parts.json`)).json();
    if (token !== loadToken) return;
    current = def;
    const urls = [...new Set(def.parts.map(p => new URL(p.file, new URL(`models/${id}/parts.json`, location.href)).href))];
    let done = 0;
    const map = new Map();
    await Promise.all(urls.map(async u => {
      const g = await loadSTL(u, () => {});
      map.set(u, g);
      done++;
      $('loadbar').style.width = (done / urls.length * 100) + '%';
      $('loadtext').textContent = `Loading ${done} / ${urls.length} files`;
    }));
    if (token !== loadToken) { map.forEach(g => g.dispose()); return; }
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(storeKey()) || '{}'); } catch (e) {}
    def.parts.forEach(pd => {
      const u = new URL(pd.file, new URL(`models/${id}/parts.json`, location.href)).href;
      const g = map.get(u);
      geoCache.set(u, g);
      const def0 = norm(pd.color) || '#cccccc';
      const editable = pd.editable !== false;
      const col = editable && norm(saved[pd.id]) || def0;
      const mat = new THREE.MeshPhysicalMaterial({color: col, roughness: 0.55, metalness: 0, clearcoat: 0, side: THREE.DoubleSide});
      if (!editable) { mat.roughness = 0.15; }
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = true; mesh.receiveShadow = true;
      const p = {id: pd.id, label: pd.label || pd.id, group: pd.group || 'Parts', editable, defaultColor: def0, color: col, mesh};
      mesh.userData.part = p;
      root.add(mesh);
      parts.push(p);
    });
    frame();
    $('loading').hidden = true;
    renderList(); renderFilaments(); updateEditor();
  } catch (e) {
    $('loadtext').textContent = 'Error: ' + e.message;
    $('loadbar').style.width = '0%';
  }
}

function frame() {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
  const r = Math.max(s.length() / 2, 1);
  const dist = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.02;
  const dir = new THREE.Vector3(0.55, 0.4, 1).normalize(); // +Z in three = -Y in model (front)
  camera.position.copy(c).addScaledVector(dir, dist);
  camera.near = dist / 100; camera.far = dist * 20;
  camera.updateProjectionMatrix();
  controls.target.copy(c);
  controls.update();
  ground.position.y = box.min.y;
  key.position.set(c.x + r * 1.5, box.max.y + r * 3, c.z + r * 2);
  key.target.position.copy(c);
  const sc = key.shadow.camera;
  sc.left = sc.bottom = -r * 2; sc.right = sc.top = r * 2;
  sc.near = 1; sc.far = r * 10;
  sc.updateProjectionMatrix();
}

// ---------- selection / UI ----------
function select(p) {
  linked = null;
  selected = p && p.editable ? p : null;
  renderList(); updateEditor(); renderFilaments();
}

function setColor(p, hex) {
  hex = norm(hex);
  if (!hex || !p.editable) return;
  const group = linked && linked.includes(p) ? linked : [p];
  group.forEach(q => { q.color = hex; q.mesh.material.color.set(hex); });
  saveColors();
  renderList(); renderFilaments(); updateEditor();
}

const EYE = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-2.9 3.9M6.6 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="M2 2l20 20"/></svg>';
function eyeButton(visible, label, onClick) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'eye';
  b.innerHTML = visible ? EYE : EYE_OFF;
  b.setAttribute('aria-pressed', !visible);
  b.setAttribute('aria-label', (visible ? 'Hide ' : 'Show ') + label);
  b.title = (visible ? 'Hide ' : 'Show ') + label;
  b.addEventListener('click', onClick);
  return b;
}
function setVisible(list, v) {
  list.forEach(p => { p.mesh.visible = v; });
  renderList();
}

function renderList() {
  const box = $('partlist');
  box.textContent = '';
  const groups = new Map();
  parts.forEach(p => { if (!groups.has(p.group)) groups.set(p.group, []); groups.get(p.group).push(p); });
  groups.forEach((list, name) => {
    const d = document.createElement('div'); d.className = 'group';
    const h = document.createElement('h3');
    const hn = document.createElement('span'); hn.textContent = name;
    const allVis = list.every(p => p.mesh.visible);
    h.append(hn, eyeButton(allVis, 'all ' + name, () => setVisible(list, !allVis)));
    d.append(h);
    list.forEach(p => {
      const r = document.createElement('div');
      r.className = 'partrow' + (p.mesh.visible ? '' : ' hidden-part');
      const b = document.createElement('button');
      b.className = 'part'; b.type = 'button';
      b.setAttribute('aria-pressed', p === selected);
      b.disabled = !p.editable;
      const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = p.color;
      const t = document.createElement('span'); t.textContent = p.label + (p.editable ? '' : ' (fixed)');
      b.append(sw, t);
      b.addEventListener('click', () => select(p === selected ? null : p));
      r.append(b, eyeButton(p.mesh.visible, p.label, () => setVisible([p], !p.mesh.visible)));
      d.append(r);
    });
    box.append(d);
  });
}

function updateEditor() {
  const on = !!selected;
  $('selname').textContent = on ? selected.label : 'No part selected';
  ['picker', 'hex', 'applyall', 'resetpart'].forEach(i => $(i).disabled = !on);
  document.querySelectorAll('#palette button').forEach(b => b.disabled = !on);
  $('applyall').setAttribute('aria-pressed', !!linked);
  $('applyall').textContent = linked ? 'Linked: edits apply to all ' + linked.length + ' (click to unlink)' : 'Apply to all parts with this colour';
  if (on) {
    if (document.activeElement !== $('hex')) $('hex').value = selected.color;
    $('picker').value = selected.color;
  }
}

function renderFilaments() {
  const ul = $('filaments'); ul.textContent = '';
  const m = new Map();
  parts.filter(p => p.editable).forEach(p => { if (!m.has(p.color)) m.set(p.color, []); m.get(p.color).push(p); });
  [...m.entries()].sort((a, b) => b[1].length - a[1].length).forEach(([hex, list]) => {
    const li = document.createElement('li');
    const b = document.createElement('button'); b.type = 'button';
    const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = hex;
    const t = document.createElement('span');
    t.textContent = `${hex.toUpperCase()}  x${list.length} `;
    const s = document.createElement('small'); s.textContent = list.map(p => p.label).join(', ');
    const w = document.createElement('span'); w.append(t, s);
    b.append(sw, w);
    b.title = 'Select first part with this colour';
    b.addEventListener('click', () => select(list[0]));
    li.append(b); ul.append(li);
  });
}

function schemeJSON() {
  const o = {design: current.id, parts: {}};
  parts.forEach(p => { o.parts[p.id] = p.color; });
  return JSON.stringify(o, null, 2);
}
const status = msg => { $('status').textContent = msg; setTimeout(() => $('status').textContent = '', 2500); };

// palette
PALETTE.forEach(([n, hex]) => {
  const b = document.createElement('button');
  b.type = 'button'; b.title = n; b.setAttribute('aria-label', n + ' ' + hex);
  b.style.background = hex; b.disabled = true;
  b.addEventListener('click', () => selected && setColor(selected, hex));
  $('palette').append(b);
});
$('picker').addEventListener('input', e => selected && setColor(selected, e.target.value));
$('hex').addEventListener('input', e => {
  if (selected && norm(e.target.value)) { setColor(selected, e.target.value); }
});
$('applyall').addEventListener('click', () => {
  if (!selected) return;
  if (linked) { linked = null; } else { linked = parts.filter(p => p.editable && p.color === selected.color); }
  updateEditor();
  if (linked) status(`Linked: edits now change ${linked.length} part(s)`);
});
$('resetpart').addEventListener('click', () => { if (selected) { linked = null; setColor(selected, selected.defaultColor); } });
$('resetall').addEventListener('click', () => { linked = null; parts.forEach(p => setColor(p, p.defaultColor)); });
$('download').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([schemeJSON()], {type: 'application/json'}));
  a.download = `${current.id}-colors.json`; a.click();
  URL.revokeObjectURL(a.href);
});
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(schemeJSON()); status('Copied'); } catch (e) { status('Copy failed'); }
});

// ---------- pointer interaction ----------
const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
let down = null;
function pick(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  ptr.set((ev.clientX - r.left) / r.width * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ptr, camera);
  const h = ray.intersectObjects(root.children.filter(o => o.visible), false)[0];
  return h ? h.object.userData.part : null;
}
renderer.domElement.addEventListener('pointerdown', e => { down = {x: e.clientX, y: e.clientY}; });
renderer.domElement.addEventListener('pointerup', e => {
  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
    const p = pick(e);
    select(p && p.editable ? p : null);
  }
  down = null;
});
renderer.domElement.addEventListener('pointermove', e => {
  if (e.buttons) { $('tip').hidden = true; return; }
  const p = pick(e), tip = $('tip');
  renderer.domElement.style.cursor = p && p.editable ? 'pointer' : 'grab';
  if (p) {
    const r = stage.getBoundingClientRect();
    tip.textContent = p.label; tip.hidden = false;
    tip.style.left = (e.clientX - r.left + 12) + 'px';
    tip.style.top = (e.clientY - r.top + 12) + 'px';
  } else tip.hidden = true;
});
renderer.domElement.addEventListener('pointerleave', () => $('tip').hidden = true);

// ---------- loop ----------
const glow = new THREE.Color(0x2f7bff), black = new THREE.Color(0x000000);
let outline = null, outlined = null;
function updateOutline() {
  // crisp blue edge overlay on the selected part, so the highlight shows on any colour
  if (outlined === selected) return;
  if (outline) { outline.parent.remove(outline); outline.geometry.dispose(); outline.material.dispose(); outline = null; }
  outlined = selected;
  if (!selected) return;
  outline = new THREE.LineSegments(new THREE.EdgesGeometry(selected.mesh.geometry, 35),
    new THREE.LineBasicMaterial({color: 0x2f7bff, depthTest: true}));
  selected.mesh.add(outline);
}
renderer.setAnimationLoop(t => {
  const k = 0.18 + 0.12 * Math.sin(t / 250);
  updateOutline();
  parts.forEach(p => {
    const m = p.mesh.material;
    if (p === selected) { m.emissive.copy(glow); m.emissiveIntensity = k; }
    else if (m.emissiveIntensity) { m.emissive.copy(black); m.emissiveIntensity = 0; }
  });
  controls.update();
  renderer.render(scene, camera);
});

// ---------- init ----------
async function init() {
  resize();
  try {
    designs = (await (await fetch('models/designs.json')).json()).designs;
  } catch (e) { $('loadtext').textContent = 'Could not load models/designs.json'; return; }
  const tabs = $('tabs');
  designs.forEach(d => {
    const b = document.createElement('button');
    b.className = 'tab'; b.type = 'button'; b.dataset.id = d.id; b.setAttribute('role', 'tab');
    b.innerHTML = '<b></b><small></small>';
    b.firstChild.textContent = d.title; b.lastChild.textContent = d.subtitle || '';
    b.addEventListener('click', () => { location.hash = d.id; });
    tabs.append(b);
  });
  const go = () => {
    const id = designs.find(d => d.id === location.hash.slice(1))?.id || designs[0].id;
    loadDesign(id);
  };
  addEventListener('hashchange', go);
  go();
}
init();
