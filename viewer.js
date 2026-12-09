import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { $, VERSION, loadConfig, buildContent, buildSurroundings, addLights, targetOutline, deviceQuaternion, holdMatrix } from './common.js?v=0.13';

const qs = new URLSearchParams(location.search);
const id = qs.get('id');
const card = $('#card'), body = $('#cardbody'), statusEl = $('#status');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const api = (window.__ar = { state: 'init', version: VERSION });

// Izpis korakov na zaslon: na telefonu ni konzole, zato mora biti vidno, kje se zagon ustavi.
const steps = [];
const t0 = performance.now();
function step(msg) {
  steps.push(`${((performance.now() - t0) / 1000).toFixed(1)} s  ${msg}`);
  api.steps = steps;
  const el = document.getElementById('steps');
  if (el) el.textContent = steps.join('\n');
}
const stepsBox = () => `<pre id="steps" class="small" style="white-space:pre-wrap;text-align:left">${esc(steps.join('\n'))}</pre>`;
const within = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what + ': ni odziva v ' + ms / 1000 + ' s.')), ms))]);
addEventListener('error', (e) => step('NAPAKA: ' + (e.message || e.type) + (e.filename ? ' @ ' + e.filename.split('/').pop() + ':' + e.lineno : '')));
addEventListener('unhandledrejection', (e) => step('NAPAKA: ' + ((e.reason && (e.reason.message || e.reason.name)) || e.reason)));

function fail(msg) {
  card.style.display = 'flex';
  body.innerHTML = `<h1>Ne gre</h1><p>${esc(msg)}</p><div class="row"><button onclick="location.reload()">Poskusi znova</button></div>${stepsBox()}<p class="small">Različica ${VERSION}. ${esc(navigator.userAgent)}</p>`;
  api.state = 'error'; api.error = msg;
}

async function listLocations() {
  let items = [];
  try { items = await (await fetch('locations/index.json', { cache: 'no-cache' })).json(); } catch {}
  body.innerHTML = `<h1>AR točke</h1><p>Na lokaciji skeniraj QR kodo na tabli. Seznam objavljenih točk:</p>
    <ul>${items.map((i) => `<li><a href="?id=${encodeURIComponent(i.id)}">${esc(i.name)}</a></li>`).join('') || '<li>Ni objavljenih točk.</li>'}</ul>
    <p class="small"><a href="admin.html">Vnos nove točke</a> · različica ${VERSION}</p>`;
  api.state = 'list';
}

function setStatus(state, cfg) {
  if (api.state === state) return;
  api.state = state;
  statusEl.className = state;
  statusEl.textContent = {
    scan: `Usmeri kamero v ${cfg.hint}`,
    track: 'Sidrano',
    hold: 'Tarča ni v kadru. Stoj na mestu, položaj drži žiroskop.',
    frozen: 'Tarča ni v kadru. Usmeri kamero nazaj vanjo.',
  }[state] || state;
}

async function main() {
  if (!id) return listLocations();
  let cfg, base;
  try { ({ cfg, base } = await loadConfig(id)); } catch (e) { return fail(e.message); }
  document.title = cfg.name + ' · AR';
  api.cfg = cfg;
  body.innerHTML = `<h1>${esc(cfg.name)}</h1>
    ${cfg.description ? `<p>${esc(cfg.description)}</p>` : ''}
    <p>Dovoli uporabo kamere in gibanja, nato usmeri telefon v <strong>${esc(cfg.hint)}</strong>.</p>
    <img src="${base + cfg.target.image}" alt="Tarča">
    <div class="row"><button id="go">Začni</button><button id="pre" class="ghost">Predogled brez kamere</button></div>
    <p class="small">Deluje v brskalniku, brez nameščanja. Različica ${VERSION}.</p>`;
  $('#go').onclick = () => startAR(cfg, base).catch((e) => fail(e.message || String(e)));
  $('#pre').onclick = () => startPreview(cfg, base).catch((e) => fail(e.message || String(e)));
  api.state = 'ready';
  if (qs.get('preview') === '1') $('#pre').click();
  if (qs.get('auto') === '1') $('#go').click();
}

const sources = (cfg, base) => ({ model: base + cfg.object.model, occluder: cfg.occluder ? base + cfg.occluder : null });

// Razlaga napake kamere v jeziku obiskovalca.
function cameraHelp(e) {
  const inApp = /FBAN|FBAV|Instagram|LinkedInApp|Line\/|; wv\)|GSA\//.test(navigator.userAgent);
  const open = 'Odpri to povezavo v brskalniku Safari (iPhone) ali Chrome (Android): kopiraj naslov ali v meniju izberi »Odpri v brskalniku«.';
  if (!window.isSecureContext) return 'Kamera deluje samo prek HTTPS. Naslov strani se mora začeti s https://.';
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return 'Ta brskalnik strani ne dovoli kamere. ' + open;
  const n = e && e.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Dostop do kamere je zavrnjen ali ga brskalnik ni ponudil. '
    + (inApp ? open : 'iPhone: Nastavitve → Aplikacije → Safari → Kamera → Vprašaj ali Dovoli; ali tapni »aA« v naslovni vrstici → Nastavitve spletnega mesta. Android: tapni ključavnico ob naslovu → Dovoljenja → Kamera. Če si stran odprl iz druge aplikacije, jo odpri neposredno v Safariju ali Chromu.');
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Na tej napravi ni najdene kamere.';
  if (n === 'NotReadableError' || n === 'AbortError') return 'Kamero trenutno uporablja druga aplikacija. Zapri jo in poskusi znova.';
  return 'Kamera ni na voljo (' + (n || (e && e.message) || 'neznana napaka') + ').';
}

async function startAR(cfg, base) {
  // Oba poziva (kamera, gibanje) morata biti sprožena neposredno ob dotiku, pred vsakim čakanjem.
  step('dotik Začni');
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error(cameraHelp());
  const camP = navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment' } }).then((s) => ({ s }), (e) => ({ e }));
  let motP = Promise.resolve('ni podprto');
  if (typeof DeviceOrientationEvent !== 'undefined') {
    motP = typeof DeviceOrientationEvent.requestPermission === 'function'
      ? DeviceOrientationEvent.requestPermission().catch(() => 'denied') : Promise.resolve('granted');
  }
  body.innerHTML = '<p>Zaganjam. Če se vprašanje za kamero ne prikaže, stran odpri neposredno v Safariju ali Chromu.</p>' + stepsBox();
  step('kamera: čakam na dovoljenje');
  const cam = await camP;
  if (cam.e) { step('kamera: ' + cam.e.name + ' ' + (cam.e.message || '')); throw new Error(cameraHelp(cam.e)); }
  step('kamera: dovoljena');
  cam.s.getTracks().forEach((t) => t.stop());
  const motion = await within(motP, 20000, 'Dovoljenje za gibanje').catch(() => 'ni odziva');
  step('gibanje: ' + motion);

  const portrait = innerHeight >= innerWidth;
  const fovKey = 'ar.fov.' + (portrait ? 'p' : 'l');
  const fov = Number(qs.get('fov') || store.get(fovKey, cfg.fovPortrait && portrait ? cfg.fovPortrait : portrait ? 62 : 48));
  const k = Number(qs.get('scale') || store.get('ar.scale.' + cfg.id, 1));

  const content = await within(buildContent(cfg, sources(cfg, base)), 30000, 'Nalaganje modela');
  step('model naložen');
  const unitsPerM = cfg.target.px / cfg.target.widthM;
  window.MINDAR_FOVY = fov;
  window.MINDAR_NEAR = Math.max(5, 0.03 * unitsPerM * Math.min(1, k * 5));
  window.MINDAR_FAR = Math.max(1e5, (content.userData.reachM + 30) * unitsPerM * 2);

  const { MindARThree } = await within(import('./lib/mindar-image-three.prod.js'), 30000, 'Nalaganje knjižnice');
  step('knjižnica naložena');
  const mind = new MindARThree({
    container: $('#ar'), imageTargetSrc: base + cfg.target.mind, maxTrack: 1,
    uiLoading: 'no', uiScanning: 'no', uiError: 'no',
    filterMinCF: Number(qs.get('mincf') || 0.001), filterBeta: Number(qs.get('beta') || 10), warmupTolerance: 3, missTolerance: 8,
  });
  const anchors = [];
  for (let i = 0; i < (cfg.target.count || 1); i++) anchors.push(mind.addAnchor(i));

  // world: koordinatni sistem tarce v enotah knjiznice (1 = sirina tarce); meters: isti sistem v metrih.
  const world = new THREE.Group();
  world.matrixAutoUpdate = false;
  world.visible = false;
  const meters = new THREE.Group();
  meters.scale.setScalar(k / cfg.target.widthM);
  meters.add(content);
  const outline = targetOutline(cfg);
  outline.scale.setScalar(1 / k);
  outline.visible = store.get('ar.outline', '0') === '1';
  meters.add(outline);
  world.add(meters);
  mind.scene.add(world);
  addLights(mind.scene);

  const devQ = new THREE.Quaternion(), lastQ = new THREE.Quaternion(), lastM = new THREE.Matrix4();
  let haveQ = false, haveLast = false, lastHadQ = false;
  const screenAngle = () => (screen.orientation && typeof screen.orientation.angle === 'number' ? screen.orientation.angle : Number(window.orientation) || 0);
  if (motion === 'granted') {
    window.addEventListener('deviceorientation', (e) => {
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      deviceQuaternion(devQ, e.alpha, e.beta, e.gamma, screenAngle());
      haveQ = true;
    });
  }

  step('zaganjam sledenje');
  try { await within(mind.start(), 40000, 'Zagon kamere in sledenja'); }
  catch (e) { step('zagon: ' + ((e && (e.name + ' ' + e.message)) || 'zavrnjen')); throw new Error(e && /ni odziva/.test(e.message) ? e.message : cameraHelp(e)); }
  step('sledenje teče');

  card.style.display = 'none';
  $('#hud').style.display = 'flex';
  setStatus('scan', cfg);

  // Zlivanje z ziroskopom: zasuk telefona pride iz ziroskopa (hiter, brez suma), prepoznava slike pa samo
  // pocasi popravlja, kje v prostoru je tarca. Tarca na stavbi miruje, zato se njena lega v prostoru mocno gladi.
  // Prepoznava zamuja za nekaj deset ms; zamik se oceni sam (tisti, pri katerem tarca v prostoru najbolj miruje).
  // Brez ziroskopa ostane navadno glajenje. ?smooth=0 izklopi, ?lat=ms dolocen zamik.
  const smooth = Number(qs.get('smooth') ?? 1);
  const fP = new THREE.Vector3(), fQ = new THREE.Quaternion(), fS = new THREE.Vector3(1, 1, 1);
  const mP = new THREE.Vector3(), mQ = new THREE.Quaternion(), mS = new THREE.Vector3(), invQ = new THREE.Quaternion();
  const dQ = new THREE.Quaternion(), cQ = new THREE.Quaternion(), lastMeas = new THREE.Matrix4();
  let haveF = false, fusedMode = null;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const hist = [];                                   // zadnje usmeritve ziroskopa: [cas ms, kvaternion]
  const LAGS = qs.get('lat') != null ? [Number(qs.get('lat'))] : [0, 25, 50, 75, 100, 125, 150];
  const lagStat = LAGS.map(() => ({ prev: null, ema: 0, n: 0 }));
  let lagIdx = Math.min(2, LAGS.length - 1);
  function gyroAt(out, tMs) {                        // usmeritev ziroskopa ob casu tMs (linearno med vzorcema)
    if (!hist.length) return out.copy(devQ);
    let i = hist.length - 1;
    while (i > 0 && hist[i][0] > tMs) i--;
    const a = hist[i], b = hist[Math.min(i + 1, hist.length - 1)];
    const u = b[0] > a[0] ? clamp((tMs - a[0]) / (b[0] - a[0]), 0, 1) : 0;
    return out.copy(a[1]).slerp(b[1], u);
  }
  function smoothed(m) {
    if (!(smooth > 0)) return m;
    const now = performance.now();
    const mode = haveQ ? 'gyro' : 'plain';
    if (mode !== fusedMode) { haveF = false; fusedMode = mode; }
    if (haveQ) {
      hist.push([now, devQ.clone()]);
      while (hist.length > 2 && hist[0][0] < now - 400) hist.shift();
    }
    if (!haveF || !m.equals(lastMeas)) {              // nova meritev prepoznave
      lastMeas.copy(m);
      m.decompose(mP, mQ, mS);
      fS.copy(mS);
      if (haveQ) {
        LAGS.forEach((lag, i) => {                    // ocena zamika
          const st = lagStat[i];
          cQ.copy(gyroAt(dQ, now - lag)).multiply(mQ);
          if (st.prev) { const r = st.prev.angleTo(cQ); st.ema += (r * r - st.ema) * 0.01; st.n++; st.prev.slerp(cQ, 0.05); } else st.prev = cQ.clone();
        });
        if (lagStat[0].n > 150) lagIdx = lagStat.reduce((b, st, i) => (st.ema < lagStat[b].ema ? i : b), 0);
        gyroAt(dQ, now - LAGS[lagIdx]);
        mQ.premultiply(dQ); mP.applyQuaternion(dQ);   // lega tarce v prostoru ziroskopa
      }
      if (!haveF) { fP.copy(mP); fQ.copy(mQ); haveF = true; }
      else {
        const rel = fP.distanceTo(mP) / Math.max(1e-6, mP.length());
        const ang = fQ.angleTo(mQ);
        const k = haveQ
          ? clamp(0.5 * Math.pow(Math.max(rel / 0.06, ang / 0.2), 2) / smooth, 0.05 / smooth, 0.6)
          : clamp(Math.max(rel * 10, ang * 2) / smooth, 0.08 / smooth, 0.6);
        fP.lerp(mP, k); fQ.slerp(mQ, k);              // ista utez za polozaj in zasuk
      }
      api.lagMs = LAGS[lagIdx];
    }
    if (!haveQ) return m.compose(fP, fQ, fS);
    invQ.copy(devQ).invert();
    return m.compose(mP.copy(fP).applyQuaternion(invQ), mQ.copy(invQ).multiply(fQ), fS);
  }
  const tmpM = new THREE.Matrix4();

  mind.renderer.setAnimationLoop(() => {
    const a = anchors.find((x) => x.visible);
    if (a) {
      world.matrix.copy(smoothed(tmpM.copy(a.group.matrix)));
      lastM.copy(world.matrix);
      lastHadQ = haveQ;
      if (haveQ) lastQ.copy(devQ);
      haveLast = true;
      world.visible = true;
      setStatus('track', cfg);
    } else if (haveLast && haveQ && lastHadQ) {
      holdMatrix(world.matrix, lastM, lastQ, devQ);
      setStatus('hold', cfg);
    } else if (haveLast) {
      setStatus('frozen', cfg);
    } else {
      setStatus('scan', cfg);
    }
    world.matrixWorldNeedsUpdate = true;
    mind.renderer.render(mind.scene, mind.camera);
    api.frames = (api.frames || 0) + 1;
  });
  Object.assign(api, { mind, world, meters, content, motion, fov, scale: k });

  // nastavitve
  const panel = $('#panel'), fovEl = $('#fov'), scaleEl = $('#scale');
  fovEl.value = fov; $('#fovv').textContent = fov;
  fovEl.oninput = () => ($('#fovv').textContent = fovEl.value);
  if (![...scaleEl.options].some((o) => Number(o.value) === k)) scaleEl.add(new Option(`1 : ${Math.round(1 / k)}`, k));
  scaleEl.value = String(k);
  $('#outline').checked = outline.visible;
  $('#outline').onchange = (e) => { outline.visible = e.target.checked; store.set('ar.outline', outline.visible ? '1' : '0'); };
  $('#gear').onclick = () => (panel.style.display = panel.style.display === 'block' ? 'none' : 'block');
  $('#close').onclick = () => (panel.style.display = 'none');
  $('#apply').onclick = () => {
    store.set(fovKey, fovEl.value);
    store.set('ar.scale.' + cfg.id, scaleEl.value);
    const u = new URL(location.href);
    u.searchParams.delete('fov'); u.searchParams.delete('scale');
    location.href = u.toString();
  };
}

async function startPreview(cfg, base) {
  body.innerHTML = '<p>Nalagam model</p>';
  const el = $('#ar');
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(devicePixelRatio);
  renderer.outputEncoding = THREE.sRGBEncoding;
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe9e6e0);
  addLights(scene);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 5000);
  const content = await buildContent(cfg, sources(cfg, base));
  scene.add(content);
  buildSurroundings(scene, cfg, base + cfg.target.image);
  const reach = Math.max(content.userData.reachM, cfg.target.widthM * 3, 3);
  camera.position.set(reach * 0.9, reach * 0.35, reach * 1.6);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(content.getObjectByName('objekt').position).multiplyScalar(0.5);
  if (Array.isArray(cfg.viewpoint)) {
    // stojisce fotografije: od tod se objekt in fasada perspektivno ujemata
    camera.position.fromArray(cfg.viewpoint);
    controls.target.copy(content.getObjectByName('objekt').position);
    camera.fov = 32; camera.updateProjectionMatrix();
  }
  controls.update();
  const resize = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  addEventListener('resize', resize); resize();
  renderer.setAnimationLoop(() => { renderer.render(scene, camera); api.frames = (api.frames || 0) + 1; });
  card.style.display = 'none';
  $('#hud').style.display = 'flex';
  $('#gear').style.display = 'none';
  statusEl.textContent = 'Predogled: tarča, tla in objekt. Vleci za vrtenje.';
  api.state = 'preview';
  Object.assign(api, { content, scene, camera, controls });
}

main();
