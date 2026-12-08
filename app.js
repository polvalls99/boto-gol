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

// Es pot canviar el volum d'un <audio>? (a iOS no: el mana el mòbil)
const CAN_FADE = (() => {
  try { const a = new Audio(); a.volume = 0.5; return Math.abs(a.volume - 0.5) < 0.01; }
  catch (_) { return false; }
})();

function cancelFade(el) {
  if (el._fade) { clearInterval(el._fade); el._fade = null; }
  try { el.volume = 1; } catch (_) {}
}

function hardStop(el) {
  cancelFade(el);
  try { el.pause(); } catch (_) {}
  try { el.currentTime = 0; } catch (_) {}
}

// Final suau: baixa el volum en ~0,5 s i després atura.
function fadeOut(el) {
  if (!CAN_FADE || el.paused) { hardStop(el); return; }
  if (el._fade) return;
  const t0 = performance.now();
  const v0 = el.volume;
  el._fade = setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / 500);
    try { el.volume = v0 * (1 - k) * (1 - k); } catch (_) {}
    if (k >= 1 || el.paused) hardStop(el);
  }, 30);
}

function stopAll(smooth) {
  current = null;
  for (const el of els.values()) {
    if (!el.paused) smooth ? fadeOut(el) : hardStop(el);
    else if (!el._fade) { try { el.currentTime = 0; } catch (_) {} }
  }
  if (testEl && !testEl.paused) hardStop(testEl);
}

/* ------------------------------------------------------------------ prova de so */
let testEl = null;
let testing = false;
function playTest() {
  forcePlaybackSession();
  stopAll(false);
  if (!testEl) {
    testEl = new Audio("sounds/prova.wav");
    testEl.preload = "auto";
    testEl.setAttribute("playsinline", "");
    testEl.addEventListener("ended", () => { testing = false; render(); });
    testEl.addEventListener("pause", () => { testing = false; render(); });
  }
  try { testEl.currentTime = 0; } catch (_) {}
  testing = true;
  render();
  let p;
  try { p = testEl.play(); } catch (e) { p = Promise.reject(e); }
  if (p && p.catch) p.catch(() => { testing = false; render(); toast("No ha sonat: torna-ho a provar"); });
  toast("Sona per l'altaveu? Si no, connecta-hi el mòbil per Bluetooth");
}

/* ------------------------------------------------------------------ celebració */
const REDUCED = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let goooUntil = 0;
function celebrate() {
  goooUntil = performance.now() + 1700;
  setTimeout(render, 1750);
  const fx = $("#fx");
  fx.classList.remove("flash");
  void fx.offsetWidth;               // reinicia l'animació
  fx.classList.add("flash");
  if (REDUCED) return;
  const colors = ["#e5342b", "#ffffff", "#ffd23f", "#ffb03a", "#82ffa6", "#3ec6da"];
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 70; i++) {
    const c = document.createElement("i");
    c.className = "confetti";
    c.style.left = Math.random() * 100 + "vw";
    c.style.background = colors[i % colors.length];
    c.style.setProperty("--x", (Math.random() * 30 - 15) + "vw");
    c.style.setProperty("--r", (Math.random() * 900 - 450) + "deg");
    c.style.setProperty("--d", (1.6 + Math.random() * 1.4) + "s");
    c.style.animationDelay = Math.random() * 0.35 + "s";
    if (i % 3 === 0) { c.style.width = "6px"; c.style.height = "6px"; c.style.borderRadius = "50%"; }
    frag.appendChild(c);
  }
  fx.appendChild(frag);
  setTimeout(() => { fx.querySelectorAll(".confetti").forEach((c) => c.remove()); }, 3400);
}

/* ------------------------------------------------------------------ progrés */
const fmt = (sec) => {
  sec = Math.max(0, Math.ceil(sec));
  return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
};
function drawProgress() {
  const el = state.playing ? current : null;
  const d = el && isFinite(el.duration) ? el.duration : 0;
  const t = el ? el.currentTime : 0;
  $("#prog").style.width = d ? Math.min(100, (t / d) * 100) + "%" : "0%";
  $("#time").textContent = d ? "-" + fmt(d - t) : "";
}
(function loop() {
  if (state.playing) drawProgress();
  requestAnimationFrame(loop);
})();

// S'ha de cridar DINS del toc de l'usuari.
function playGoal() {
  forcePlaybackSession();
  const file = pickFile();
  if (!file) { toast("No hi ha himnes"); return; }
  stopAll(false);
  const el = getEl(file);
  cancelFade(el);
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
  $("#toast").classList.remove("show");
  render();
  celebrate();
}

function stopGoal() {
  stopAll(true);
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

  const gooo = state.playing && performance.now() < goooUntil;
  const name = $("#bt-name");
  name.classList.toggle("goool", gooo);
  name.textContent = gooo ? "GOOOOL!"
    : state.playing ? "▶ " + nameOf(state.currentFile)
    : testing ? "♪ Prova de so…"
    : (!SOUNDS.length ? "Sense himnes" : (state.ready ? "A punt" : "Carregant…"));
  $("#test").classList.toggle("lit", testing);
  drawProgress();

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

$("#test").addEventListener("click", () => {
  buzz(15);
  playTest();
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
