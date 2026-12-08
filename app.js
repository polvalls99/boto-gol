"use strict";

const $ = (sel) => document.querySelector(sel);
const SOUNDS = (window.SOUNDS || []).map((s) => ({ ...s }));
const nameOf = (f) => (SOUNDS.find((s) => s.file === f) || {}).name || f || "";

const state = {
  playing: false,
  random: true,
  activeFile: null,   // himne fix (quan NO és aleatori)
  currentFile: null,  // el que sona ara
  ready: false,       // algun himne carregat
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
   Només <audio> HTML: és la via més fiable als mòbils. Cada toc de GOL fa
   play() dins del mateix toc, cosa que el navegador sempre permet, passi el
   temps que passi, tant si tornes de multitasca com d'una trucada o del
   bloqueig. El volum es controla amb els botons del mòbil.
   L'estat "sonant" surt del mateix element (no es pot quedar encallat). */
const els = new Map();   // file -> HTMLAudioElement
let current = null;      // l'element que sona (o que s'està engegant)

// iOS: fes que el so ignori l'interruptor de silenci (com una app de música)
function forcePlaybackSession() {
  try {
    if ("audioSession" in navigator && navigator.audioSession.type !== "playback") {
      navigator.audioSession.type = "playback";
    }
  } catch (_) {}
}
forcePlaybackSession();

function updateReady() {
  const ok = [...els.values()].some((el) => el.readyState >= 3);
  if (ok && !state.ready) { state.ready = true; render(); }
}

// Baixa els himnes (queden guardats pel service worker per anar sense xarxa).
async function checkSounds() {
  const res = await Promise.all(SOUNDS.map((s) =>
    fetch(s.file).then((r) => r.ok, () => false)));
  if (res.some(Boolean)) { state.ready = true; render(); }
}

function getEl(file) {
  let el = els.get(file);
  if (el) return el;
  el = new Audio();
  el.preload = "auto";
  el.setAttribute("playsinline", "");
  el.src = file;
  for (const ev of ["canplaythrough", "loadeddata"]) el.addEventListener(ev, updateReady);
  const sync = () => { if (el === current) render(); };
  for (const ev of ["playing", "pause", "ended", "error"]) el.addEventListener(ev, sync);
  el.addEventListener("playing", () => { el._began = true; });
  el.addEventListener("ended", () => { if (el === current) current = null; render(); });
  els.set(file, el);
  return el;
}

function isPlaying() {
  if (!current) return false;
  if (current.ended || current.error) return false;
  // just premut i encara arrencant: compta com a sonant
  if (current.paused) {
    return !current._began && !current._failed && performance.now() - current._started < 1500;
  }
  return true;
}

function stopAll() {
  current = null;
  for (const el of els.values()) {
    if (!el.paused) { try { el.pause(); } catch (_) {} }
    try { el.currentTime = 0; } catch (_) {}
  }
}

// S'ha de cridar DINS del toc de l'usuari.
function playGoal() {
  forcePlaybackSession();
  const file = pickFile();
  if (!file) { toast("No hi ha himnes"); return; }
  stopAll();
  const el = getEl(file);
  // si un error de xarxa l'ha deixat penjat, torna'l a carregar
  if (el.error || el.networkState === 3) { el.src = file; el.load(); }
  el._started = performance.now();
  el._failed = false;
  el._began = false;
  current = el;
  state.currentFile = file;
  let p;
  try { p = el.play(); } catch (e) { p = Promise.reject(e); }
  if (p && p.catch) {
    p.catch(() => {
      if (current !== el) return;
      el._failed = true;
      current = null;
      render();
      toast("No ha sonat: torna a prémer GOL");
    });
  }
  render();
}

function stopGoal() {
  stopAll();
  render();
}

// L'estat visual es posa al dia sol (per si el sistema ha aturat el so).
setInterval(() => {
  const p = isPlaying();
  if (p !== state.playing) render();
}, 500);

/* ------------------------------------------------------------------ render */
function render() {
  state.playing = isPlaying();
  if (!state.playing) state.currentFile = null;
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

/* ------------------------------------------------------------------ tornar a l'app */
function onReturn() {
  forcePlaybackSession();
  render();
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") onReturn();
});
window.addEventListener("pageshow", onReturn);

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
for (const s of SOUNDS) getEl(s.file);
fillSelect();
updateFoot();
checkSounds();
