import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { qrcode } from './lib/qrcode.js';
import { zipSync, strToU8 } from './lib/fflate.js';
import { $, VERSION, DEFAULTS, mergeConfig, loadGLB, fitModel, buildSurroundings, addLights, targetOutline } from './common.js';

const el = (id) => document.getElementById(id);
const num = (id) => Number(el(id).value);
const msg = (t, err = false) => { el('msg').textContent = t; el('msg').className = err ? 'err' : ''; };
const thumb = el('thumb');
const files = { model: null, occluder: null, photos: [] }; // ArrayBuffer, ArrayBuffer, HTMLCanvasElement[]
let modelObj = null, holder = null, surround = null, outline = null;

// ---------- QR in tabla ----------
function drawQR(ctx, text, x, y, size) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount(), quiet = 3, cell = size / (n + quiet * 2);
  ctx.fillStyle = '#fff';
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) ctx.fillRect(x + (c + quiet) * cell, y + (r + quiet) * cell, Math.ceil(cell), Math.ceil(cell));
}

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Tabla: nepravilen kontrasten vzorec (dobra tarca za prepoznavanje) s QR kodo v sredini.
function drawBoard(canvas, url, seed, title) {
  const S = canvas.width, ctx = canvas.getContext('2d'), r = rng(seed);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, S, S);
  const greys = ['#000', '#000', '#1d1d1d', '#444', '#777', '#a8a8a8', '#d0d0d0', '#0f7b6c', '#d1603d'];
  for (let i = 0; i < 230; i++) {
    const x = r() * S, y = r() * S, s = [14, 20, 28, 40, 60, 90, 130][Math.floor(r() * 7)], kind = Math.floor(r() * 3);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(r() * Math.PI);
    ctx.fillStyle = greys[Math.floor(r() * greys.length)];
    ctx.beginPath();
    if (kind === 0) ctx.arc(0, 0, s / 2, 0, Math.PI * 2);
    else if (kind === 1) ctx.rect(-s / 2, -s * (0.2 + r() * 0.5) / 2, s, s * (0.2 + r() * 0.5));
    else { ctx.moveTo(-s / 2, s / 2); ctx.lineTo(s / 2, s / 2); ctx.lineTo((r() - 0.5) * s, -s / 2); ctx.closePath(); }
    ctx.fill();
    if (r() < 0.35) { ctx.lineWidth = 3 + r() * 6; ctx.strokeStyle = r() < 0.5 ? '#fff' : '#000'; ctx.stroke(); }
    ctx.restore();
  }
  ctx.lineWidth = S * 0.012;
  ctx.strokeStyle = '#000';
  ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, S - ctx.lineWidth, S - ctx.lineWidth);
  const box = S * 0.46, bx = (S - box) / 2, by = (S - box) / 2;
  ctx.fillStyle = '#fff';
  ctx.fillRect(bx, by, box, box);
  ctx.lineWidth = S * 0.006;
  ctx.strokeRect(bx, by, box, box);
  const qs = box * 0.8;
  drawQR(ctx, url, bx + (box - qs) / 2, by + box * 0.04, qs);
  ctx.fillStyle = '#000';
  ctx.textAlign = 'center';
  ctx.font = `600 ${Math.round(box * 0.07)}px system-ui, Arial, sans-serif`;
  ctx.fillText(title.slice(0, 34), S / 2, by + box * 0.94, box * 0.92);
}

function qrSign(url, title) {
  const c = document.createElement('canvas');
  c.width = 1000; c.height = 1180;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  drawQR(ctx, url, 60, 60, 880);
  ctx.fillStyle = '#000'; ctx.textAlign = 'center';
  ctx.font = '600 54px system-ui, Arial, sans-serif'; ctx.fillText(title.slice(0, 34), 500, 1030, 900);
  ctx.font = '36px system-ui, Arial, sans-serif'; ctx.fillText('Skeniraj in usmeri kamero v fasado', 500, 1100, 900);
  return c;
}

// ---------- stanje ----------
function readConfig() {
  const kind = el('kind').value;
  const id = el('id').value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'lokacija';
  return mergeConfig({
    id, name: el('name').value.trim() || id, description: el('description').value.trim(),
    hint: kind === 'board' ? 'tablo s QR kodo' : 'fasado',
    target: {
      mind: 'target.mind', image: kind === 'board' ? 'target.png' : 'target.jpg', kind,
      count: kind === 'board' ? 1 : Math.max(1, files.photos.length),
      widthM: num('widthM'), aspect: thumb.height / thumb.width, px: thumb.width, centerHeightM: num('centerHeightM'),
    },
    object: { model: 'model.glb', position: [num('px'), num('py'), num('pz')], rotationYDeg: num('rotationYDeg'), heightM: num('heightM') },
    occluder: files.occluder ? 'occluder.glb' : null,
    hideBehindWall: el('hideBehindWall').checked,
  });
}
const viewUrl = (cfg) => el('baseUrl').value.replace(/[^/]*$/, '') + '?id=' + cfg.id;

function refreshTarget() {
  const cfg = readConfig(), board = el('kind').value === 'board';
  el('photoBox').style.display = board ? 'none' : 'block';
  el('boardBox').style.display = board ? 'block' : 'none';
  if (board) {
    thumb.width = thumb.height = 1200;
    drawBoard(thumb, viewUrl(cfg), num('seed'), cfg.name);
  } else if (files.photos[0]) {
    thumb.width = files.photos[0].width; thumb.height = files.photos[0].height;
    thumb.getContext('2d').drawImage(files.photos[0], 0, 0);
  } else {
    const c = thumb.getContext('2d');
    c.fillStyle = '#ddd'; c.fillRect(0, 0, thumb.width, thumb.height);
  }
  el('reach').textContent = `Ocena: telefon tarčo zanesljivo drži do približno ${(num('widthM') * 6).toFixed(1).replace('.', ',')} m razdalje (preveri na terenu).`;
  refreshScene();
}

// ---------- 3D predogled ----------
const stage = el('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.outputEncoding = THREE.sRGBEncoding;
stage.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe9e6e0);
addLights(scene);
const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 5000);
camera.position.set(4, 1.5, 7);
const controls = new OrbitControls(camera, renderer.domElement);
const fit = () => { const w = stage.clientWidth, h = stage.clientHeight; renderer.setSize(w, h); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); };
new ResizeObserver(fit).observe(stage);
renderer.setAnimationLoop(() => renderer.render(scene, camera));

function refreshScene() {
  const cfg = readConfig();
  if (surround) for (const o of Object.values(surround)) { scene.remove(o); o.geometry?.dispose(); }
  if (outline) scene.remove(outline);
  surround = buildSurroundings(scene, cfg, thumb);
  outline = targetOutline(cfg, 0x0f7b6c);
  scene.add(outline);
  if (holder) { scene.remove(holder); holder = null; }
  if (modelObj) {
    modelObj.position.set(0, 0, 0);
    holder = fitModel(modelObj, cfg.object);
    scene.add(holder);
    const s = holder.userData.sizeM;
    el('modelInfo').textContent = `Velikost v prostoru: ${s.x.toFixed(2)} × ${s.z.toFixed(2)} × ${s.y.toFixed(2)} m (š × g × v).`;
  }
}
function frame() {
  const cfg = readConfig(), p = new THREE.Vector3().fromArray(cfg.object.position);
  const reach = Math.max(p.length() + cfg.object.heightM, cfg.target.widthM * 3, 3);
  controls.target.copy(p).multiplyScalar(0.5).setY(-cfg.target.centerHeightM + cfg.object.heightM / 2);
  camera.position.set(reach * 0.9, -cfg.target.centerHeightM + reach * 0.6, reach * 1.6);
  controls.update();
}

// ---------- vnos datotek ----------
async function setModel(buf) { files.model = buf; modelObj = await loadGLB(buf.slice(0)); refreshScene(); frame(); }
el('model').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { await setModel(await f.arrayBuffer()); msg(''); } catch { msg('Datoteke ni mogoče prebrati kot GLB.', true); } };
el('occluder').onchange = async (e) => { const f = e.target.files[0]; files.occluder = f ? await f.arrayBuffer() : null; };

function toCanvas(img, maxW = 1200) {
  const k = Math.min(1, maxW / img.naturalWidth), c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}
const loadImage = (url) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Slike ni mogoče prebrati.')); i.src = url; });
el('photos').onchange = async (e) => {
  files.photos = [];
  for (const f of e.target.files) { const u = URL.createObjectURL(f); files.photos.push(toCanvas(await loadImage(u))); URL.revokeObjectURL(u); }
  refreshTarget();
};

for (const id of ['id', 'name', 'baseUrl', 'kind', 'widthM', 'centerHeightM', 'seed']) el(id).addEventListener('input', refreshTarget);
for (const id of ['heightM', 'rotationYDeg', 'px', 'py', 'pz', 'hideBehindWall']) el(id).addEventListener('input', refreshScene);
el('ground').onclick = () => { el('py').value = -num('centerHeightM'); refreshScene(); };
el('reset').onclick = () => location.assign(location.pathname);

// ---------- izvoz ----------
const canvasBytes = (c, type, q) => new Promise((res) => c.toBlob(async (b) => res(new Uint8Array(await b.arrayBuffer())), type, q));
const canvasImage = (c) => loadImage(c.toDataURL('image/png'));

async function compileTargets(canvases, onProgress) {
  const { Compiler } = await import('./lib/mindar-image.prod.js');
  const compiler = new Compiler();
  const imgs = [];
  for (const c of canvases) imgs.push(await canvasImage(c));
  await compiler.compileImageTargets(imgs, onProgress);
  return new Uint8Array(await compiler.exportData());
}

async function buildPackage(onProgress = () => {}) {
  const cfg = readConfig(), board = cfg.target.kind === 'board';
  if (!files.model) throw new Error('Najprej izberi 3D model (GLB).');
  if (!board && !files.photos.length) throw new Error('Najprej naloži fotografijo tarče.');
  const targets = board ? [thumb] : files.photos;
  const mind = await compileTargets(targets, onProgress);
  const dir = `locations/${cfg.id}/`, out = {};
  out[dir + 'config.json'] = strToU8(JSON.stringify(cfg, null, 2));
  out[dir + 'model.glb'] = new Uint8Array(files.model);
  out[dir + 'target.mind'] = mind;
  out[dir + cfg.target.image] = board ? await canvasBytes(thumb, 'image/png') : await canvasBytes(targets[0], 'image/jpeg', 0.9);
  if (files.occluder) out[dir + 'occluder.glb'] = new Uint8Array(files.occluder);
  const mm = Math.round(cfg.target.widthM * 1000);
  if (board) out[`tisk/${cfg.id}_tabla_${mm}mm.png`] = out[dir + cfg.target.image];
  else out[`tisk/${cfg.id}_qr.png`] = await canvasBytes(qrSign(viewUrl(cfg), cfg.name), 'image/png');
  out['NAVODILA.txt'] = strToU8([
    `AR točka: ${cfg.name} (${cfg.id})`, `Naslov: ${viewUrl(cfg)}`, '',
    `1. Mapo locations/${cfg.id} dodaj v mapo locations na strani.`,
    `2. V locations/index.json dodaj vrstico {"id": "${cfg.id}", "name": "${cfg.name}"}.`,
    board ? `3. Tablo iz mape tisk natisni tako, da je široka natanko ${mm} mm, na mat podlago, in jo pritrdi navpično s središčem ${cfg.target.centerHeightM} m nad tlemi.`
          : `3. QR kodo iz mape tisk postavi tja, od koder je fasada dobro vidna. Fasada mora biti v naravi široka ${cfg.target.widthM} m (kot izrez na fotografiji).`,
    '4. Na lokaciji skeniraj QR in usmeri kamero v tarčo.', '', `Različica ${VERSION}`,
  ].join('\r\n'));
  return { cfg, zip: zipSync(out, { level: 0 }), files: out };
}

el('export').onclick = async () => {
  el('export').disabled = true;
  try {
    const { cfg, zip } = await buildPackage((p) => msg(`Pripravljam tarčo za prepoznavanje: ${Math.round(p)} %`));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
    a.download = `ar_${cfg.id}.zip`;
    a.click();
    msg(`Paket ar_${cfg.id}.zip je pripravljen. Naslov točke: ${viewUrl(cfg)}`);
  } catch (e) { msg(e.message || String(e), true); }
  el('export').disabled = false;
};

// ---------- zagon ----------
async function openExisting(id) {
  const base = `locations/${id}/`, cfg = mergeConfig(await (await fetch(base + 'config.json', { cache: 'no-cache' })).json());
  el('id').value = cfg.id; el('name').value = cfg.name; el('description').value = cfg.description;
  el('kind').value = cfg.target.kind || 'board';
  el('widthM').value = cfg.target.widthM; el('centerHeightM').value = cfg.target.centerHeightM;
  el('heightM').value = cfg.object.heightM; el('rotationYDeg').value = cfg.object.rotationYDeg;
  [el('px').value, el('py').value, el('pz').value] = cfg.object.position;
  el('hideBehindWall').checked = !!cfg.hideBehindWall;
  if (el('kind').value === 'photo') files.photos = [toCanvas(await loadImage(base + cfg.target.image))];
  if (cfg.occluder) files.occluder = await (await fetch(base + cfg.occluder)).arrayBuffer();
  await setModel(await (await fetch(base + cfg.object.model)).arrayBuffer());
}

el('baseUrl').value = location.href.replace(/[^/]*$/, '');
const open = new URLSearchParams(location.search).get('id');
fit();
refreshTarget();
frame();
if (open) openExisting(open).then(() => { refreshTarget(); frame(); msg(`Odprta obstoječa točka "${open}".`); }).catch(() => msg(`Točke "${open}" ni mogoče odpreti.`, true));
window.__admin = { buildPackage, setModel, refreshTarget, frame, files, readConfig, DEFAULTS };
