// Skupne funkcije za ogled (index.html) in vnos (admin.html).
// Koordinatni sistem lokacije: izhodisce je sredisce tarce (table ali fasade),
// x = desno (ko gledas proti tarci), y = gor, z = iz stene proti gledalcu. Enote so metri.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const VERSION = '0.12';

export const DEFAULTS = {
  id: 'lokacija',
  name: 'Nova lokacija',
  description: '',
  hint: 'tablo',
  target: { mind: 'target.mind', image: 'target.jpg', count: 1, widthM: 0.6, aspect: 1, px: 1200, centerHeightM: 1.5 },
  object: { model: 'model.glb', position: [0, -1.5, 2], rotationYDeg: 0, heightM: 3 },
  occluder: null,
  hideBehindWall: false,
};

export function mergeConfig(cfg) {
  const c = structuredClone(DEFAULTS);
  Object.assign(c, cfg);
  c.target = Object.assign(structuredClone(DEFAULTS.target), cfg.target || {});
  c.object = Object.assign(structuredClone(DEFAULTS.object), cfg.object || {});
  return c;
}

export async function loadConfig(id) {
  const base = `locations/${encodeURIComponent(id)}/`;
  const r = await fetch(base + 'config.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error(`Lokacije "${id}" ni mogoče naložiti (${r.status}).`);
  return { cfg: mergeConfig(await r.json()), base };
}

const loader = new GLTFLoader();
export function loadGLB(src) {
  // src je URL ali ArrayBuffer
  return new Promise((res, rej) => {
    if (src instanceof ArrayBuffer) loader.parse(src, '', (g) => res(g.scene), rej);
    else loader.load(src, (g) => res(g.scene), undefined, () => rej(new Error('Modela ni mogoče naložiti: ' + src)));
  });
}

export function basisQuaternion(obj) {
  const q = new THREE.Quaternion();
  if (!obj.basis) return q;
  const v = (a) => new THREE.Vector3().fromArray(a);
  return q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(v(obj.basis.right), v(obj.basis.up), v(obj.basis.out)));
}

// Model postavi tako, da je sredisce njegovega podnozja v izhodiscu, in ga umeri na zeleno visino.
export function fitModel(model, obj) {
  const holder = new THREE.Group();
  holder.add(model);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const k = obj.heightM > 0 && size.y > 0 ? obj.heightM / size.y : (obj.scale || 1);
  const c = box.getCenter(new THREE.Vector3());
  model.position.sub(new THREE.Vector3(c.x, box.min.y, c.z));
  holder.scale.setScalar(k);
  holder.position.fromArray(obj.position);
  // basis: usmeritev stene v koordinatah tarce (right, up, out), izracunana iz bezisc fotografije (scripts/wall_pose.py).
  // wallMount: model lezi na steni, njegova os navzgor kaze iz stene (out).
  holder.quaternion.copy(basisQuaternion(obj)).multiply(new THREE.Quaternion().setFromEuler(
    new THREE.Euler(obj.wallMount ? Math.PI / 2 : 0, THREE.MathUtils.degToRad(obj.rotationYDeg || 0), 0)));
  holder.userData.sizeM = size.clone().multiplyScalar(k);
  return holder;
}

// Nevidna geometrija, ki pise samo v globinski medpomnilnik: kar je za njo, se ne izrise.
export function makeOccluder(object3d) {
  const mat = new THREE.MeshBasicMaterial({ colorWrite: false });
  object3d.traverse((o) => { if (o.isMesh) { o.material = mat; o.renderOrder = -1; } });
  object3d.renderOrder = -1;
  return object3d;
}

// Stena, na kateri je tarca, kot maska: objekt za steno se ne vidi skozi zid.
export function wallOccluder(cfg) {
  const w = Math.max(cfg.target.widthM * 30, 60);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w), new THREE.MeshBasicMaterial({ colorWrite: false }));
  m.renderOrder = -1;
  return m;
}

// Sestavi vsebino lokacije v metrih. Vrne skupino, ki jo postavis v koordinatni sistem tarce.
export async function buildContent(cfg, sources) {
  const g = new THREE.Group();
  const model = await loadGLB(sources.model);
  // colors: barve materialov modela po vrstnem redu (sRGB hex), npr. ["#e3001b", "#e6007e"].
  if (Array.isArray(cfg.object.colors)) {
    const mats = [];
    model.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (!mats.includes(m)) mats.push(m); });
    mats.forEach((m, i) => { const c = cfg.object.colors[i % cfg.object.colors.length]; if (c && m.color) { m.color.set(c).convertSRGBToLinear(); m.roughness = 0.6; } });
  }
  const holder = fitModel(model, cfg.object);
  holder.name = 'objekt';
  g.add(holder);
  // plinth [sirina, visina, globina] v metrih: plosca na steni s srediscem v polozaju objekta (npr. cez okno).
  if (Array.isArray(cfg.object.plinth)) {
    const [pw, ph, pd] = cfg.object.plinth;
    const pl = new THREE.Mesh(new THREE.BoxGeometry(pw, ph, pd), new THREE.MeshStandardMaterial({ color: new THREE.Color(cfg.object.plinthColor || '#e4e1da').convertSRGBToLinear(), roughness: 0.6 }));
    const out = new THREE.Vector3().fromArray(cfg.object.basis ? cfg.object.basis.out : [0, 0, 1]);
    pl.quaternion.copy(basisQuaternion(cfg.object));
    pl.position.fromArray(cfg.object.position).addScaledVector(out, pd / 2);
    pl.name = 'podstavek';
    g.add(pl);
    if (cfg.object.wallMount) holder.position.addScaledVector(out, pd);
  }
  if (sources.occluder) {
    const occ = makeOccluder(await loadGLB(sources.occluder));
    occ.name = 'maska';
    g.add(occ);
  }
  if (cfg.hideBehindWall) { const w = wallOccluder(cfg); w.name = 'stena'; g.add(w); }
  g.userData.reachM = holder.position.length() + holder.userData.sizeM.length();
  return g;
}

export function addLights(scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8478, 1.0));
  const d = new THREE.DirectionalLight(0xffffff, 0.9);
  d.position.set(3, 8, 5);
  scene.add(d);
}

export function targetOutline(cfg, color = 0x00d0a0) {
  const w = cfg.target.widthM, h = w * cfg.target.aspect;
  const pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => new THREE.Vector3(x, y, 0));
  const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, depthTest: false }));
  l.renderOrder = 10;
  return l;
}

// Usmerjenost naprave (alpha, beta, gamma v stopinjah) -> kvaternion kamere v svetu.
const _e = new THREE.Euler(), _z = new THREE.Vector3(0, 0, 1), _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
export function deviceQuaternion(out, alpha, beta, gamma, screenAngleDeg) {
  const r = THREE.MathUtils.degToRad;
  _e.set(r(beta), r(alpha), -r(gamma), 'YXZ');
  out.setFromEuler(_e).multiply(_q1).multiply(_q0.setFromAxisAngle(_z, -r(screenAngleDeg)));
  return out;
}

// Polozaj tarce v novem pogledu kamere, ce se je telefon samo zasukal (brez premika).
const _rel = new THREE.Quaternion(), _rm = new THREE.Matrix4();
export function holdMatrix(out, lastM, lastQ, nowQ) {
  _rel.copy(nowQ).invert().multiply(lastQ);
  return out.copy(_rm.makeRotationFromQuaternion(_rel)).multiply(lastM);
}

// Tarca kot slika na steni, tla in figura cloveka za obcutek merila.
export function buildSurroundings(scene, cfg, image) {
  const w = cfg.target.widthM, h = w * cfg.target.aspect, y0 = -cfg.target.centerHeightM;
  const tex = typeof image === 'string' ? new THREE.TextureLoader().load(image) : new THREE.CanvasTexture(image);
  tex.encoding = THREE.sRGBEncoding;
  const t = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  t.name = 'tarca';
  scene.add(t);
  const size = Math.max(20, Math.ceil(w * 4 / 10) * 10);
  const grid = new THREE.GridHelper(size, size, 0x8a8478, 0xc9c4ba);
  grid.position.y = y0;
  scene.add(grid);
  const man = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 1.26, 4, 12), new THREE.MeshStandardMaterial({ color: 0xd1603d }));
  man.position.set(0, y0 + 0.85, Math.max(2, w * 1.5));
  man.name = 'clovek';
  scene.add(man);
  return { t, grid, man };
}


export const $ = (s, el = document) => el.querySelector(s);
