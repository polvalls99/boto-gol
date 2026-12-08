"use strict";

const $ = (sel) => document.querySelector(sel);
const SOUNDS = (window.SOUNDS || []).map((s) => ({ ...s }));   // + els himnes propis (user:…)
const nameOf = (f) => (SOUNDS.find((s) => s.file === f) || {}).name || f || "";

const state = {
  playing: false,
  random: true,
  activeFile: null,   // himne fix (quan NO és aleatori)
  currentFile: null,  // el que sona ara
  ready: false,       // algun himne carregat
  who: null,          // jugador que ha marcat (si s'ha triat)
};

function buzz(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (_) {} }

// kind: "err" (vermell) per a errors; per defecte, avís neutre.
function toast(msg, kind) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.toggle("err", kind === "err");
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

const srcOf = (f) => (SOUNDS.find((s) => s.file === f) || {}).src || f;

function getEl(file) {
  let el = els.get(file);
  if (el) return el;
  el = new Audio();
  el.preload = "auto";
  el.setAttribute("playsinline", "");
  el.src = srcOf(file);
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
  if (p && p.catch) p.catch(() => { testing = false; render(); toast("No ha sonat: torna-ho a provar", "err"); });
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
// opts: {file, who} — per als botons de jugador
function playGoal(opts = {}) {
  forcePlaybackSession();
  const file = (opts.file && SOUNDS.some((x) => x.file === opts.file)) ? opts.file : pickFile();
  state.who = opts.who || null;
  if (!file) { toast("No hi ha himnes", "err"); return; }
  stopAll(false);
  const el = getEl(file);
  cancelFade(el);
  // si un error de xarxa l'ha deixat penjat, torna'l a carregar
  if (el.error || el.networkState === 3) { el.src = srcOf(file); el.load(); }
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
      toast("No ha sonat: torna a prémer GOL", "err");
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
  name.textContent = gooo ? (state.who ? "GOOOOL de " + state.who + "!" : "GOOOOL!")
    : state.playing ? "▶ " + (state.who ? state.who + " · " : "") + nameOf(state.currentFile)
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

function soundOptions(sel, randomLabel) {
  sel.innerHTML = "";
  const add = (parent, value, text) => {
    const o = document.createElement("option");
    o.value = value; o.textContent = text; parent.appendChild(o);
  };
  add(sel, "__random__", randomLabel);
  const club = SOUNDS.filter((s) => !s.user);
  const mine = SOUNDS.filter((s) => s.user);
  const group = (label, list) => {
    if (!list.length) return;
    const g = document.createElement("optgroup");
    g.label = label;
    for (const s of list) add(g, s.file, s.name);
    sel.appendChild(g);
  };
  if (mine.length) { group("Del club", club); group("Els meus", mine); }
  else for (const s of club) add(sel, s.file, s.name);
}

function fillSelect() {
  const sel = $("#sound-select");
  soundOptions(sel, "🎲  Aleatori");
  const o = document.createElement("option");
  o.value = "__manage__";
  o.textContent = "⚙  Afegeix himnes i jugadors…";
  sel.appendChild(o);
  if (state.activeFile && !SOUNDS.some((x) => x.file === state.activeFile)) {
    state.activeFile = null; state.random = true;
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
  if (ev.target.value === "__manage__") {
    ev.target.value = state.random ? "__random__" : state.activeFile;
    openLib();
    return;
  }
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
let deferredPrompt = null;
function markInstalled() { try { localStorage.setItem(INSTALLED_KEY, "1"); } catch (_) {} }
function isInstalled() {
  if (isStandalone()) return true;
  try { return localStorage.getItem(INSTALLED_KEY) === "1"; } catch (_) { return false; }
}
// Android/Chrome: el botó només surt si el navegador diu que es pot instal·lar
// (si ja està instal·lada, no ho diu). iPhone: surt fins que diguis "ja la tinc".
function refreshInstallUI() {
  const show = !isInstalled() && (isIOS() ? true : !!deferredPrompt);
  $("#install").hidden = !show;
}

if (isStandalone()) markInstalled();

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
$("#install-done").addEventListener("click", () => {
  markInstalled();
  refreshInstallUI();
  toast("D'acord, ja no et sortirà més");
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshInstallUI();
});
refreshInstallUI();

/* ------------------------------------------------------------------ himnes propis i jugadors
   Els himnes propis es guarden al mòbil (IndexedDB) i funcionen sense xarxa.
   Els jugadors, a localStorage: [{id, name, file|null}] (null = aleatori). */
const DBNAME = "botogol";
function idb() {
  if (idb._p) return idb._p;
  idb._p = new Promise((res, rej) => {
    const r = indexedDB.open(DBNAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("himnes", { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => { idb._p = null; rej(r.error); };
  });
  return idb._p;
}
async function dbTx(mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction("himnes", mode);
    const req = fn(tx.objectStore("himnes"));
    tx.oncomplete = () => res(req && req.result);
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
}

async function loadMine() {
  let recs = [];
  try { recs = (await dbTx("readonly", (st) => st.getAll())) || []; } catch (_) { return; }
  recs.sort((a, b) => a.added - b.added);
  for (const r of recs) {
    const file = "user:" + r.id;
    if (SOUNDS.some((x) => x.file === file)) continue;
    const src = URL.createObjectURL(new Blob([r.data], { type: r.type || "audio/mpeg" }));
    SOUNDS.push({ file, name: r.name, src, user: true });
    getEl(file);
  }
  afterLibChange();
}

async function addMine(fileObj) {
  if (!fileObj) return;
  if (fileObj.size > 25 * 1024 * 1024) { toast("Massa gran (màx. 25 MB)", "err"); return; }
  const base = fileObj.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 28);
  const name = (window.prompt("Nom de l'himne:", base) || "").trim() || base || "Himne";
  try {
    const data = await fileObj.arrayBuffer();
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await dbTx("readwrite", (st) => st.put({ id, name, data, type: fileObj.type || "audio/mpeg", added: Date.now() }));
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (_) {}
    await loadMine();
    toast("Afegit: " + name);
  } catch (_) {
    toast("No s'ha pogut guardar l'himne", "err");
  }
}

async function delMine(file) {
  const s = SOUNDS.find((x) => x.file === file);
  if (!s || !window.confirm("Esborrar «" + s.name + "»?")) return;
  try { await dbTx("readwrite", (st) => st.delete(file.slice(5))); } catch (_) {}
  const el = els.get(file);
  if (el) { if (el === current) stopGoal(); hardStop(el); el.removeAttribute("src"); els.delete(file); }
  try { URL.revokeObjectURL(s.src); } catch (_) {}
  SOUNDS.splice(SOUNDS.indexOf(s), 1);
  for (const p of players) if (p.file === file) p.file = null;
  savePlayers();
  afterLibChange();
}

const PL_KEY = "botogol.players";
let players = [];
try { players = JSON.parse(localStorage.getItem(PL_KEY) || "[]") || []; } catch (_) { players = []; }
function savePlayers() { try { localStorage.setItem(PL_KEY, JSON.stringify(players)); } catch (_) {} }

function renderChips() {
  const box = $("#players");
  box.innerHTML = "";
  box.hidden = !players.length;
  for (const p of players) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.textContent = p.name;
    b.addEventListener("click", () => {
      buzz(45);
      playGoal({ file: p.file, who: p.name });
    });
    box.appendChild(b);
  }
}

function renderLib() {
  const my = $("#my-list");
  my.innerHTML = "";
  const mine = SOUNDS.filter((x) => x.user);
  if (!mine.length) my.innerHTML = '<li class="empty">Encara no n\'has afegit cap.</li>';
  for (const s of mine) {
    const li = document.createElement("li");
    const n = document.createElement("span"); n.className = "nm"; n.textContent = s.name;
    const del = document.createElement("button");
    del.type = "button"; del.className = "x"; del.setAttribute("aria-label", "Esborra " + s.name); del.textContent = "✕";
    del.addEventListener("click", () => delMine(s.file));
    li.append(n, del);
    my.appendChild(li);
  }

  const pl = $("#pl-list");
  pl.innerHTML = "";
  if (!players.length) pl.innerHTML = '<li class="empty">Cap jugador encara.</li>';
  players.forEach((p, i) => {
    const li = document.createElement("li");
    const n = document.createElement("span"); n.className = "nm"; n.textContent = p.name;
    const sel = document.createElement("select");
    sel.className = "lcd-select mini";
    sel.setAttribute("aria-label", "Himne de " + p.name);
    soundOptions(sel, "🎲 Aleatori");
    sel.value = p.file && SOUNDS.some((x) => x.file === p.file) ? p.file : "__random__";
    sel.addEventListener("change", () => {
      p.file = sel.value === "__random__" ? null : sel.value;
      savePlayers();
    });
    const del = document.createElement("button");
    del.type = "button"; del.className = "x"; del.setAttribute("aria-label", "Treu " + p.name); del.textContent = "✕";
    del.addEventListener("click", () => {
      players.splice(i, 1); savePlayers(); renderLib(); renderChips();
    });
    li.append(n, sel, del);
    pl.appendChild(li);
  });
}

function afterLibChange() {
  fillSelect();
  renderChips();
  if (!$("#lib-panel").hidden) renderLib();
}

function openLib() { renderLib(); $("#lib-panel").hidden = false; }
function closeLib() { $("#lib-panel").hidden = true; }
$("#lib-close").addEventListener("click", closeLib);
$("#lib-panel").addEventListener("click", (e) => { if (e.target.id === "lib-panel") closeLib(); });
$("#file-in").addEventListener("change", (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = "";
  addMine(f);
});
$("#pl-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const inp = $("#pl-name");
  const name = inp.value.trim().slice(0, 16);
  if (!name) return;
  players.push({ id: Date.now().toString(36), name, file: null });
  savePlayers();
  inp.value = "";
  renderLib();
  renderChips();
});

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
renderChips();
updateFoot();
checkSounds();
loadMine();
