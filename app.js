"use strict";

const $ = (sel) => document.querySelector(sel);
const SOUNDS = (window.SOUNDS || []).map((s) => ({ ...s }));
const nameOf = (f) => (SOUNDS.find((s) => s.file === f) || {}).name || f || "";

const state = {
  playing: false,
  random: true,
  volume: 80,
  activeFile: null,   // himne fix (quan NO és aleatori)
  currentFile: null,  // el que sona ara
  ready: false,       // sons descodificats a memòria
};

function buzz(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (_) {} }

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 2800);
}

/* ================================================================= àudio
   Dues vies de reproducció, perquè soni SEMPRE:

   1) Web Audio (principal): sons descodificats a memòria, latència zero i
      volum per GainNode (a iOS `audio.volume` s'ignora).
   2) <audio> HTML (recanvi): si el context de Web Audio no està sa — iOS el
      deixa "interrupted" en tornar de multitasca, d'una trucada, de Siri o
      del bloqueig; o el deixa "running" però amb el rellotge encallat després
      d'estar molta estona quiet o de canvis de Bluetooth — el so surt per un
      element <audio> dins del mateix toc (que sempre està permès) i el context
      es reconstrueix per al pròxim gol.

   A més, un vigilant comprova mig segon després de cada gol que el so
   realment avança; si no, passa al recanvi. I l'estat "sonant" ja no es
   pot quedar encallat: es calcula de la realitat, no d'una variable. */
const AC = window.AudioContext || window.webkitAudioContext;
let actx = null;
let gain = null;
let ctxEverRan = false;   // el context ha arribat a sonar mai?
let ctxBroken = false;    // el context s'ha detectat encallat → refer-lo
let lastSample = null;    // {t, ct} per detectar rellotge encallat
let current = null;       // què sona ara: {kind:"wa"|"el", ...}
const buffers = new Map();   // file -> AudioBuffer
const blobUrls = new Map();  // file -> blob: URL (per als <audio>)
const els = new Map();       // file -> HTMLAudioElement
let elsUnlocked = false;

// iOS: fes que el so ignori l'interruptor de silenci (com una app de música)
function forcePlaybackSession() {
  try {
    if ("audioSession" in navigator && navigator.audioSession.type !== "playback") {
      navigator.audioSession.type = "playback";
    }
  } catch (_) {}
}
forcePlaybackSession();

const vol01 = () => Math.max(0, Math.min(1, state.volume / 100));

function createContext() {
  if (!AC) return;
  if (actx) {
    const old = actx;
    actx = null;
    try { old.onstatechange = null; old.close().catch(() => {}); } catch (_) {}
  }
  try { actx = new AC({ latencyHint: "interactive" }); }
  catch (_) { try { actx = new AC(); } catch (_) { actx = null; return; } }
  gain = actx.createGain();
  gain.gain.value = vol01();
  gain.connect(actx.destination);
  ctxBroken = false;
  lastSample = null;
  const ctx = actx;
  ctx.onstatechange = () => {
    if (ctx !== actx) return;
    if (ctx.state === "running") ctxEverRan = true;
    syncPlaying();
  };
  forcePlaybackSession();
}

function ctxHealthy() {
  return !!actx && !ctxBroken && actx.state === "running";
}

// Intenta tornar a posar el context en marxa (millor dins d'un toc).
function wakeContext() {
  forcePlaybackSession();
  if (!AC) return;
  if (!actx || actx.state === "closed" || ctxBroken) createContext();
  if (actx && actx.state !== "running") {
    try { actx.resume().catch(() => {}); } catch (_) {}
  }
}

// Rellotge del context: si diu "running" però no avança, està encallat.
setInterval(() => {
  if (!actx || document.visibilityState !== "visible") { lastSample = null; return; }
  const now = performance.now();
  const ct = actx.currentTime;
  if (actx.state === "running" && lastSample && now - lastSample.t > 700 && ct === lastSample.ct) {
    ctxBroken = true;
  }
  lastSample = { t: now, ct };
  syncPlaying();
}, 1000);

function decode(arrayBuffer) {
  return new Promise((resolve, reject) => {
    const p = actx.decodeAudioData(arrayBuffer, resolve, reject);
    if (p && typeof p.then === "function") p.then(resolve, reject);
  });
}

function getEl(file) {
  let el = els.get(file);
  if (!el) {
    el = new Audio();
    el.preload = "auto";
    el.setAttribute("playsinline", "");
    el.src = blobUrls.get(file) || file;
    els.set(file, el);
  }
  return el;
}

let loading = null;
function loadSounds() {
  if (loading) return loading;
  if (!actx) createContext();
  loading = Promise.all(SOUNDS.map(async (s) => {
    if (buffers.has(s.file)) return;
    try {
      const res = await fetch(s.file);
      if (!res.ok) throw new Error(res.status);
      const arr = await res.arrayBuffer();
      if (!blobUrls.has(s.file)) {
        const url = URL.createObjectURL(new Blob([arr.slice(0)], { type: res.headers.get("content-type") || "audio/mpeg" }));
        blobUrls.set(s.file, url);
        const el = els.get(s.file);
        if (el && el.paused) { el.src = url; try { el.load(); } catch (_) {} }
      }
      if (actx) buffers.set(s.file, await decode(arr));
    } catch (_) { /* es tornarà a provar al pròxim gol */ }
  })).then(() => {
    loading = null;
    state.ready = buffers.size > 0 || blobUrls.size > 0;
    render();
  });
  return loading;
}

// Al primer toc, "desbloqueja" els <audio> perquè el recanvi pugui sonar
// fins i tot fora d'un toc (el vigilant).
function unlockEls(except) {
  if (elsUnlocked) return;
  elsUnlocked = true;
  for (const s of SOUNDS) {
    if (s.file === except) continue;
    const el = getEl(s.file);
    try {
      el.muted = true;
      const p = el.play();
      const done = () => {
        if (current && current.el === el) return;
        try { el.pause(); el.currentTime = 0; } catch (_) {}
        el.muted = false;
      };
      if (p && p.then) p.then(done, () => { el.muted = false; }); else done();
    } catch (_) { el.muted = false; }
  }
}

function finish() {
  current = null;
  if (state.playing) {
    state.playing = false;
    state.currentFile = null;
    render();
  }
}

// Sona de veritat ara mateix?
function isPlaying() {
  if (!current) return false;
  if (current.kind === "wa") {
    if (current.ctx !== actx) return false;
    // just engegat i el context encara s'està despertant
    if (performance.now() - current.wall < 1000 && actx.state !== "closed") return true;
    return actx.state === "running" && actx.currentTime < current.endCt;
  }
  const el = current.el;
  if (performance.now() - current.wall < 1500 && !el.ended && !current.failed) return true;
  return !el.paused && !el.ended;
}

function syncPlaying() {
  if (current && !isPlaying()) { stopCurrent(); finish(); }
}

function stopCurrent() {
  const c = current;
  current = null;
  if (!c) return;
  if (c.kind === "wa") {
    try { c.src.onended = null; c.src.stop(); } catch (_) {}
    try { c.src.disconnect(); } catch (_) {}
  } else {
    try { c.el.onended = null; c.el.pause(); c.el.currentTime = 0; } catch (_) {}
  }
}

function markPlaying(file) {
  state.currentFile = file;
  state.playing = true;
  render();
}

function playWithWebAudio(file) {
  const ctx = actx;
  const src = ctx.createBufferSource();
  src.buffer = buffers.get(file);
  src.connect(gain);
  const rec = {
    kind: "wa", ctx, src, file,
    wall: performance.now(),
    startCt: ctx.currentTime,
    endCt: ctx.currentTime + src.buffer.duration + 0.1,
  };
  src.onended = () => { if (current === rec) finish(); };
  src.start();
  current = rec;
  markPlaying(file);

  // Vigilant: mig segon després, el so ha d'estar avançant.
  setTimeout(() => {
    if (current !== rec) return;
    if (ctx === actx && ctx.state === "running" && ctx.currentTime > rec.startCt + 0.2) {
      ctxEverRan = true;
      return;
    }
    ctxBroken = true;           // al pròxim toc es refà
    stopCurrent();
    playWithElement(file);      // i ara sona pel recanvi
  }, 700);
}

function playWithElement(file) {
  const el = getEl(file);
  const rec = { kind: "el", el, file, wall: performance.now(), failed: false };
  el.onended = () => { if (current === rec) finish(); };
  el.muted = false;
  try { el.volume = vol01(); } catch (_) {}
  try { el.currentTime = 0; } catch (_) {}
  current = rec;
  markPlaying(file);
  let p;
  try { p = el.play(); } catch (e) { p = Promise.reject(e); }
  if (p && p.catch) {
    p.catch(() => {
      if (current !== rec) return;
      rec.failed = true;
      finish();
      toast("No ha sonat: torna a prémer GOL");
    });
  }
}

// S'ha de cridar DINS del toc de l'usuari.
function playGoal() {
  const file = pickFile();
  if (!file) { toast("No hi ha himnes"); return; }
  stopCurrent();

  const firstStart = actx && !ctxEverRan && actx.state === "suspended" && !ctxBroken;
  const useWA = buffers.has(file) && actx && (ctxHealthy() || firstStart);

  if (useWA) {
    if (actx.state !== "running") { try { actx.resume().catch(() => {}); } catch (_) {} }
    playWithWebAudio(file);
  } else {
    // Context adormit/encallat o himne encara no descodificat:
    // sona pel <audio> ara i deixem Web Audio a punt per al pròxim.
    playWithElement(file);
    wakeContext();
  }
  unlockEls(file);
  if (buffers.size < SOUNDS.length) loadSounds();
}

function stopGoal() {
  stopCurrent();
  finish();
}

/* ------------------------------------------------------------------ render */
function render() {
  $("#led-so").className = "led " + (state.ready ? "led-green" : "led-off");
  $("#led-rnd").className = "led " + (state.random ? "led-amber" : "led-off");
  $("#led-air").className = "led " + (state.playing ? "led-red" : "led-off");

  $("#goal").classList.toggle("is-playing", state.playing);
  $("#random").setAttribute("aria-pressed", state.random ? "true" : "false");
  $("#random").classList.toggle("lit", state.random);
  $("#stop").classList.toggle("lit", state.playing);

  $("#bt-name").textContent = state.playing
    ? "▶ " + nameOf(state.currentFile)
    : (!SOUNDS.length ? "Sense himnes" : (state.ready ? "A punt" : "Carregant…"));

  $("#sound-mode").textContent = state.random
    ? "ALEATORI"
    : (nameOf(state.activeFile) || "—").toUpperCase();

  const sel = $("#sound-select");
  const want = state.random ? "__random__" : (state.activeFile || "__random__");
  if (sel.value !== want && document.activeElement !== sel) sel.value = want;

  const v = $("#vol");
  if (document.activeElement !== v) v.value = state.volume;
  v.style.setProperty("--v", state.volume + "%");
  $("#vol-val").textContent = Math.round(state.volume) + "%";
}

function fillSelect() {
  const sel = $("#sound-select");
  sel.innerHTML = '<option value="__random__">🎲  Aleatori</option>';
  for (const s of SOUNDS) {
    const o = document.createElement("option");
    o.value = s.file;
    o.textContent = s.name;
    sel.appendChild(o);
  }
  render();
}

function pickFile() {
  if (!SOUNDS.length) return null;
  if (!state.random) return state.activeFile || SOUNDS[0].file;
  const pool = SOUNDS.filter((s) => s.file !== state.currentFile);
  const from = pool.length ? pool : SOUNDS;
  return from[Math.floor(Math.random() * from.length)].file;
}

/* ------------------------------------------------------------------ controls */
$("#goal").addEventListener("click", () => {
  buzz(45);
  isPlaying() ? stopGoal() : playGoal();
});

$("#stop").addEventListener("click", () => {
  buzz(20);
  if (!isPlaying()) { stopGoal(); toast("Ja està aturat"); return; }
  stopGoal();
});

$("#random").addEventListener("click", () => {
  buzz(15);
  state.random = true;
  render();
  toast("Mode aleatori");
});

$("#sound-select").addEventListener("change", (ev) => {
  buzz(10);
  if (ev.target.value === "__random__") {
    state.random = true;
    toast("Mode aleatori");
  } else {
    state.random = false;
    state.activeFile = ev.target.value;
  }
  render();
});

$("#vol").addEventListener("input", (ev) => {
  state.volume = Number(ev.target.value);
  if (gain && actx) {
    try { gain.gain.setTargetAtTime(vol01(), actx.currentTime, 0.01); }
    catch (_) { gain.gain.value = vol01(); }
  }
  for (const el of els.values()) { try { el.volume = vol01(); } catch (_) {} }
  ev.target.style.setProperty("--v", state.volume + "%");
  $("#vol-val").textContent = state.volume + "%";
});

$("#help").addEventListener("click", () => {
  buzz(10);
  $("#help-panel").classList.toggle("show");
});
$("#help-panel").addEventListener("click", () => $("#help-panel").classList.remove("show"));

/* ------------------------------------------------------------------ instal·lar (PWA) */
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  window.navigator.standalone === true;

const isIOS = () =>
  /iP(hone|ad|od)/.test(navigator.platform) ||
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes("Mac") && "ontouchend" in document);

const INSTALLED_KEY = "botogol.installed";
function markInstalled() { try { localStorage.setItem(INSTALLED_KEY, "1"); } catch (_) {} }
function isInstalled() {
  if (isStandalone()) return true;
  try { return localStorage.getItem(INSTALLED_KEY) === "1"; } catch (_) { return false; }
}
function refreshInstallUI() { $("#install").hidden = isInstalled(); }

if (isStandalone()) markInstalled();

let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredPrompt = e; refreshInstallUI(); });
window.addEventListener("appinstalled", () => { markInstalled(); refreshInstallUI(); });

$("#install").addEventListener("click", async () => {
  buzz(10);
  if (deferredPrompt) {
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    deferredPrompt = null;
    if (outcome === "accepted") { markInstalled(); refreshInstallUI(); }
    return;
  }
  document.body.dataset.plat = isIOS() ? "ios" : "other";
  $("#install-panel").classList.add("show");
});
$("#install-panel").addEventListener("click", () => $("#install-panel").classList.remove("show"));

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshInstallUI();
});
refreshInstallUI();

/* ------------------------------------------------------------------ pantalla encesa */
let wakeLock = null;
async function keepAwake() {
  try {
    if (!("wakeLock" in navigator)) return;
    if (document.visibilityState !== "visible") return;
    if (wakeLock && !wakeLock.released) return;
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => { wakeLock = null; });
  } catch (_) { /* el navegador no ho permet ara mateix */ }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") keepAwake();
});
document.addEventListener("pointerdown", keepAwake);

/* ------------------------------------------------------------------ tornar a l'app
   En tornar de multitasca/bloqueig: posa al dia l'estat (que el botó no es
   quedi "sonant" fals) i intenta despertar l'àudio. El primer toc ho acaba
   d'arreglar si cal (veure playGoal). */
function onReturn() {
  lastSample = null;
  syncPlaying();
  if (actx && actx.state !== "running" && actx.state !== "closed") {
    try { actx.resume().catch(() => {}); } catch (_) {}
  }
  if (buffers.size < SOUNDS.length) loadSounds();
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") onReturn();
});
window.addEventListener("pageshow", onReturn);
window.addEventListener("focus", onReturn);
// Qualsevol toc a la pantalla aprofita per despertar l'àudio (no el GOL, que ho fa ell).
for (const ev of ["touchend", "click"]) {
  document.addEventListener(ev, (e) => {
    if (e.target && e.target.closest && e.target.closest("#goal")) return;
    if (actx && (actx.state !== "running" || ctxBroken) && !isPlaying()) wakeContext();
  }, true);
}
keepAwake();

/* ------------------------------------------------------------------ offline */
function updateFoot() {
  $("#foot").textContent = navigator.onLine
    ? "connecta el mòbil a l'altaveu · el so surt pel mòbil"
    : "sense connexió · funciona igual";
}
window.addEventListener("online", updateFoot);
window.addEventListener("offline", updateFoot);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

/* ------------------------------------------------------------------ arrencada */
fillSelect();
updateFoot();
loadSounds();
