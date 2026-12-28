import { Clock } from "./clock.js";
const BUILD = "__BUILD__"; // replaced by the server; shown to the admin so stale pages are noticed
import { EMOTIONS } from "./emotions.js";
import { cleanParticipantId, isParticipantId, roleLabel } from "./participant.js";

const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

const rand = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
const baseId = store.get("deviceId") || rand();
store.set("deviceId", baseId);
// Each tab gets its own id, so several recorder tabs in one browser don't overwrite each other.
let tabId;
try { tabId = sessionStorage.getItem("tabId") || rand().slice(0, 8); sessionStorage.setItem("tabId", tabId); }
catch { tabId = rand().slice(0, 8); }
const deviceId = `${baseId}-${tabId}`;
$("label").value = roleLabel(store.get("label") || "spk1");
const cleanLabel = (s) => String(s || "").replace(/[^A-Za-z0-9_-]+/g, "").slice(0, 24);
const POS = [["spk1", "S1"], ["spk2", "S2"], ["spk3", "S3"], ["spk4", "S4"], ["center", "Center"], ["lav", "Lav"], ["ai", "AI"]];
const isAiLabel = (l) => /^ai([-_0-9][A-Za-z0-9_-]*)?$/.test(l || "");
function renderChips() { for (const b of $("posChips").children) b.classList.toggle("on", b.dataset.pos === $("label").value); }
for (const [v, t] of POS) {
  const b = document.createElement("button");
  b.className = "chip"; b.dataset.pos = v; b.textContent = t;
  b.onclick = () => { $("label").value = v; store.set("label", v); renderChips(); };
  $("posChips").append(b);
}
renderChips();
$("speaker").value = store.get("speaker") || "";

const clock = new Clock();
let ws = null;
let ctx = null, stream = null, node = null, wakeLock = null, outGain = null;
let armed = false, channels = 0, sampleRate = 0, micCh = 0;
let problem = "";
let micLabel = "";

// Current recording. Chunks stay in `queue` until the server acks them, so a
// Wi-Fi drop only delays upload; nothing is lost while this page stays open.
let rec = null;
let seqCounter = 0;
const queue = new Map(); // seq -> { buf, sent }
let level = { rms: 0, peak: 0 };
let interruptedAt = null;
const QUIET_DB = -45, QUIET_WINDOW = 80; // 80 x 250 ms = 20 s
const recentDb = [];
let quiet = false;
let emotion = "neutral"; // current emotion; logged with a frame position while recording

// Face video (optional). The camera opens with the mic when "Face video" is on. While recording, a
// MediaRecorder films it together with the mic (the sound is only there so tools.align can find the
// chirps in the video). Chunks go up one at a time, in order, and stay in `vqueue` until the server
// confirms them, so a Wi-Fi drop only delays the upload, as for the audio.
let camStream = null, camError = "", camLabel = "";
let vrec = null;              // video of the current recording
let vqueue = [];            // [{ sid, seq, blob }] oldest first
let vBusy = false;
// Upload progress of the take(s) still on their way: bytes and chunks put in the queues and confirmed so far,
// per file kind. Reset once everything is confirmed. `up.samples` gives the speed over the last seconds.
const upNew = () => ({ a: { tot: 0, done: 0, n: 0, nd: 0 }, v: { tot: 0, done: 0, n: 0, nd: 0 }, samples: [] });
let up = upNew();

// ---------------- outbox: unsent chunks survive a page reload ----------------
// Every audio and video chunk is also kept in IndexedDB until the server confirms it. If the page is reloaded
// (or crashes) the server still holds the session open and tells the new page to "resume": the page then
// uploads what was left and reports the take as finished. Reloading during a recording still ends that
// recording (the mic and camera close with the page); what was captured up to then is kept.
let obDb = null;
const obOpen = () => obDb || (obDb = new Promise((res) => {
  try {
    const r = indexedDB.open("recorder-outbox", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("chunks"); r.result.createObjectStore("meta"); };
    r.onsuccess = () => res(r.result);
    r.onerror = r.onblocked = () => res(null);
  } catch { res(null); }
}));
// One transaction; `fn` gets the object store and may return a request whose result is handed back.
async function ob(store, mode, fn) {
  try {
    const db = await obOpen();
    if (!db) return undefined;
    return await new Promise((res) => {
      const tx = db.transaction(store, mode), req = fn(tx.objectStore(store));
      tx.oncomplete = () => res(req && req.result);
      tx.onerror = tx.onabort = () => res(undefined);
    });
  } catch { return undefined; }
}
const obKey = (sid, kind, seq) => `${sid}|${kind}|${String(seq).padStart(9, "0")}`;
const obRange = (sid) => IDBKeyRange.bound(`${sid}|`, `${sid}|\uffff`);
const obPut = (c) => ob("chunks", "readwrite", (s) => s.put(c, obKey(c.sid, c.kind, c.seq)));
const obDel = (sid, kind, seq) => ob("chunks", "readwrite", (s) => s.delete(obKey(sid, kind, seq)));
const obClear = async (sid) => {
  await ob("chunks", "readwrite", (s) => s.delete(obRange(sid)));
  await ob("meta", "readwrite", (s) => s.delete(sid));
};
function obSaveMeta() {
  if (!rec) return;
  ob("meta", "readwrite", (s) => s.put({
    sid: rec.sid, did: deviceId, framesSent: rec.framesSent, events: rec.events, emotions: rec.emotions,
    ai: rec.ai, aiTurns: rec.aiTurns, stopped: rec.stopped,
    video: vrec && vrec.sid === rec.sid ? videoInfo(vrec) : null, updated: Date.now() }, rec.sid));
}
// at page load: forget what is older than 3 days, and never reuse a sequence number that is still stored
(async () => {
  const old = (await ob("meta", "readonly", (s) => s.getAll())) || [];
  for (const m of old) if (Date.now() - (m.updated || 0) > 3 * 864e5) await obClear(m.sid);
  for (const k of (await ob("chunks", "readonly", (s) => s.getAllKeys())) || []) {
    const [, kind, seq] = String(k).split("|");
    if (kind === "a") seqCounter = Math.max(seqCounter, +seq + 1);
  }
})();

let recovered = null;   // a take that a page reload cut off: { sid, meta, stop, sent }
async function recoverSession(m) {
  const meta = await ob("meta", "readonly", (s) => s.get(m.sid));
  if (!meta || meta.did !== deviceId) {
    problem = "This page was reloaded during a session — its recording was lost.";
    return;
  }
  for (const c of (await ob("chunks", "readonly", (s) => s.getAll(obRange(m.sid)))) || []) {
    if (c.kind === "a") { queue.set(c.seq, { buf: c.buf, sent: false, sid: m.sid }); up.a.tot += c.buf.byteLength; up.a.n++; }
    else { vqueue.push({ sid: m.sid, seq: c.seq, blob: c.blob, mime: c.mime }); up.v.tot += c.blob.size; up.v.n++; }
  }
  vqueue.sort((a, b) => a.seq - b.seq);
  recovered = { sid: m.sid, meta, stop: m.state === "stopping", sent: false };
  pump();
  vpump();
  checkRecovered();
}

// The reloaded page reports the cut-off take once the admin has stopped the session and everything is uploaded.
function checkRecovered() {
  const r = recovered;
  if (!r || r.sent || !r.stop || !ws || ws.readyState !== 1) return;
  if ([...queue.values()].some((q) => q.sid === r.sid) || vqueue.some((q) => q.sid === r.sid)) return;
  const m = r.meta;
  ws.send(JSON.stringify({ type: "finished", sid: r.sid, frames: m.framesSent,
                          events: [...(m.events || []), { type: "page_reloaded", server_ms: clock.serverNow() }],
                          emotions: m.emotions || [], ...(m.ai ? { ai_turns: m.aiTurns || [] } : {}),
                          ...(m.video ? { video: m.video } : {}) }));
  r.sent = true;
}

// ---------------- networking ----------------
function connect() {
  ws = new WebSocket(`wss://${location.host}/ws`);
  ws.binaryType = "arraybuffer";
  ws.onopen = () => {
    ws.send(JSON.stringify({ type: "hello", role: "device", id: deviceId, ...describe() }));
    for (const q of queue.values()) q.sent = false;
    for (let i = 0; i < 5; i++) setTimeout(() => clock.ping(ws), i * 150);
    pump();
    checkFinished();
    checkRecovered();
  };
  ws.onmessage = (e) => (typeof e.data === "string" ? handle(JSON.parse(e.data)) : onAiAudio(e.data));
  ws.onclose = () => setTimeout(connect, 1000);
  ws.onerror = () => ws.close();
}

function handle(m) {
  switch (m.type) {
    case "pong": clock.onPong(m); break;
    case "ack": {
      const q = queue.get(m.seq);
      queue.delete(m.seq);
      if (q) { obDel(q.sid, "a", m.seq); up.a.done += q.buf.byteLength; up.a.nd++; }
      checkFinished(); checkRecovered();
      break;
    }
    case "saved":
      if (rec && rec.sid === m.sid) showReview(m);
      if (recovered && recovered.sid === m.sid) recovered = null;
      obClear(m.sid);
      break;
    case "start": hideReview(); startRec(m.sid, !!m.ai_bridge, !!m.barge_in); break;
    case "ai_clear": if (node) node.port.postMessage({ type: "clear" }); break;
    case "stop":
      if (rec && rec.sid === m.sid) stopRec();
      else if (recovered && recovered.sid === m.sid) { recovered.stop = true; checkRecovered(); }
      break;
    case "resume":
      if (rec && rec.sid === m.sid) {
        if (m.state === "stopping" && !rec.stopped) stopRec();
      } else if (!recovered || recovered.sid !== m.sid) {
        recoverSession(m);   // reloaded: upload what was left, then report the take
      } else if (m.state === "stopping") { recovered.stop = true; checkRecovered(); }
      break;
    case "assign":
      if (rec && !rec.stopped) break;
      if (m.label) { $("label").value = m.label; store.set("label", m.label); renderChips(); }
      if (m.speaker != null) { $("speaker").value = m.speaker; store.set("speaker", m.speaker); }
      break;
    case "view": setParticipant(!!m.participant); break;
    case "rotate": if (m.epoch !== rotEpoch || !m.on) rotReset(); rotOn = !!m.on; rotEpoch = m.epoch || 0; applyRotate(); break;
    case "disarm": disarm(); break;
    case "lang": setLang(m.lang); break;
    case "identify":
      document.body.classList.remove("flash"); void document.body.offsetWidth;
      document.body.classList.add("flash");
      break;
  }
}

function describe() {
  return {
    label: $("label").value, speaker: $("speaker").value, armed,
    sample_rate: sampleRate, channels, mic: micLabel, ua: navigator.userAgent,
    participant: document.body.classList.contains("participant"), lang, build: BUILD,
    camera: camStream ? "on" : camError ? "error" : "off", cam: camLabel,
    cam_wanted: $("camOn").checked,   // the server expects a video even if the camera failed or is still opening
  };
}

function pump() {
  if (!ws || ws.readyState !== 1) return;
  for (const q of queue.values()) if (!q.sent) { ws.send(q.buf); q.sent = true; }
}

// ---------------- recording ----------------
// ai: this iPad is the AI agent's voice (API scenario). It plays the AI and records it as an extra channel.
function startRec(sid, ai = false, bargeIn = false) {
  if (!armed || !ctx || ctx.state !== "running") {
    problem = "Start received but microphone not armed/running!";
    return;
  }
  problem = "";
  rec = { sid, framesSent: 0, pend: [], pendFrames: 0, stopped: false, finishedSent: false,
          t0: null, events: [], emotions: [], startedPerf: performance.now(),
          ch: micCh + (ai ? 1 : 0), ai, bargeIn, aiTurns: [], aiOpen: new Map(), aiActive: false };
  if (ai) setAiMode(true);
  logEmotion(emotion); // every recording starts with an emotion label at frame 0
  if (camStream) startVideo(sid);
}

function stopRec() {
  rec.stopped = true;
  flush();
  stopVideo();
  obSaveMeta();
  if (rec.ai) {
    setAiMode(false);
    for (const [turn, start] of rec.aiOpen) closeAiTurn(turn, start, rec.framesSent);
    rec.aiOpen.clear();
  }
  checkFinished();
}

// ---------------- face video ----------------
// Safari records MP4 (H.264 + AAC); other browsers fall back to WebM. The first type supported wins.
const VIDEO_TYPES = ['video/mp4;codecs="avc1.42E01E,mp4a.40.2"', "video/mp4", 'video/webm;codecs="vp8,opus"', "video/webm"];
const VIDEO_SLICE_MS = 2000;

async function openCamera() {
  camError = "";
  if (!window.MediaRecorder) { camError = "This Safari can't record video (needs iPadOS 14.5 or newer)."; renderCam(); return; }
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
      facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
  } catch (e) {
    camStream = null;
    camError = `Camera error: ${e.name || ""} ${e.message || e}`.trim();
    renderCam();
    return;
  }
  const t = camStream.getVideoTracks()[0];
  const st = t.getSettings();
  camLabel = `${st.width || "?"}×${st.height || "?"} · ${Math.round(st.frameRate || 0)} fps`;
  const log = (type) => { if (vrec && !vrec.stopped) vrec.events.push({ type, server_ms: clock.serverNow() }); };
  t.onmute = () => log("camera_muted");      // e.g. iPadOS pauses the camera while the page is hidden
  t.onunmute = () => log("camera_unmuted");
  t.onended = () => { log("camera_ended"); closeCamera(); camError = "Camera stopped (taken by another app?)"; renderCam(); };
  $("camPreview").srcObject = camStream;
  renderCam();
}

function closeCamera() {
  // Switched off or lost during a take: the video ends here (with sound on, the recorder would go on without a picture).
  if (camStream && vrec && !vrec.stopped) vrec.events.push({ type: "camera_closed", server_ms: clock.serverNow() });
  if (camStream) camStream.getTracks().forEach((t) => { t.onended = t.onmute = t.onunmute = null; t.stop(); });
  camStream = null; camLabel = ""; camError = "";
  $("camPreview").srcObject = null;
  renderCam();
}

function renderCam() {
  $("camCard").hidden = !camStream && !camError;
  $("camPreview").hidden = !camStream;
  $("camInfo").textContent = camError || `Recording face video · ${camLabel}`;
  $("camInfo").classList.toggle("err", !!camError);
}

function startVideo(sid) {
  const type = VIDEO_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const v = vrec = { sid, mr: null, type: type || "", seq: 0, bytes: 0, start_frame: null, start_server_ms: null,
                     stopped: false, done: false, events: [], settings: camStream.getVideoTracks()[0].getSettings() };
  try {
    // the mic track goes in only when "Sound in face video" is on; the WAV always has the audio
    const tracks = [...camStream.getVideoTracks(), ...($("camSound").checked ? stream.getAudioTracks() : [])];
    v.mr = new MediaRecorder(new MediaStream(tracks), {
      ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 64_000 });
  } catch (e) {
    v.done = v.stopped = true;
    v.events.push({ type: "error", server_ms: clock.serverNow(), message: `${e.name || ""} ${e.message || e}`.trim() });
    camError = "Video recorder failed to start";
    renderCam();
    return;
  }
  const mime = () => v.mr.mimeType || v.type;
  v.mr.onstart = () => {
    // Where the video starts on this iPad's audio timeline (to within tens of ms; the chirps refine it).
    if (rec && rec.sid === sid) v.start_frame = rec.framesSent + rec.pendFrames;
    v.start_server_ms = clock.serverNow();
  };
  v.mr.ondataavailable = (e) => {
    if (!e.data || !e.data.size) return;
    const seq = v.seq++;
    up.v.tot += e.data.size; up.v.n++;
    vqueue.push({ sid, seq, blob: e.data, mime: mime() });
    obPut({ sid, kind: "v", seq, blob: e.data, mime: mime() });
    v.bytes += e.data.size;
    vpump();
  };
  v.mr.onstop = () => {
    if (!v.stopped) v.events.push({ type: "stopped_early", server_ms: clock.serverNow() });
    v.done = true; obSaveMeta(); checkFinished();
  };
  v.mr.onerror = (e) => v.events.push({ type: "error", server_ms: clock.serverNow(), message: String((e.error && e.error.message) || e.error || "") });
  v.mr.start(VIDEO_SLICE_MS);
}

function stopVideo() {
  const v = vrec;
  if (!v || v.stopped) return;
  v.stopped = true;
  try { if (v.mr.state !== "inactive") v.mr.stop(); else v.done = true; } catch { v.done = true; }
  // never let a recorder that does not report "stop" hold the session open
  setTimeout(() => { if (!v.done) { v.done = true; v.events.push({ type: "no_stop_event" }); checkFinished(); } }, 5000);
}

// Upload the oldest chunk; the next one only after the server has it, so the file is written in order.
async function vpump() {
  if (vBusy || !vqueue.length) return;
  vBusy = true;
  const q = vqueue[0];
  let ok = false;
  try {
    const r = await fetch(`/video/${encodeURIComponent(q.sid)}/${encodeURIComponent(deviceId)}/${q.seq}?mime=${encodeURIComponent(q.mime)}`,
                          { method: "POST", body: q.blob });
    ok = r.ok;   // also ok when the server no longer wants it (session gone): nothing more to do
    if (!ok && r.status >= 400 && r.status < 500) {
      // The server refuses this chunk (e.g. 409: it lost the earlier ones, after a restart), and would refuse a retry too.
      // Giving up on this take's video lets the audio finish; the video is then marked incomplete.
      for (const x of vqueue) if (x.sid === q.sid) { obDel(x.sid, "v", x.seq); up.v.tot -= x.blob.size; up.v.n--; }
      vqueue = vqueue.filter((x) => x.sid !== q.sid);
      if (vrec && vrec.sid === q.sid) { vrec.events.push({ type: "upload_refused", status: r.status, seq: q.seq, server_ms: clock.serverNow() }); camError = `Video upload refused by the server (${r.status}); the video of this take is incomplete`; renderCam(); }
      vBusy = false;
      checkFinished();
      return vpump();
    }
  } catch {}
  vBusy = false;
  if (ok) { vqueue.shift(); up.v.done += q.blob.size; up.v.nd++; obDel(q.sid, "v", q.seq); checkFinished(); checkRecovered(); vpump(); }
  else setTimeout(vpump, 1000);
}

const videoPending = (sid) => vqueue.some((q) => q.sid === sid) || !!(vrec && vrec.sid === sid && !vrec.done);

function videoInfo(v) {
  const s = v.settings || {};
  return { mime: (v.mr && v.mr.mimeType) || v.type, chunks: v.seq, bytes: v.bytes, slice_ms: VIDEO_SLICE_MS,
           start_frame: v.start_frame, start_server_ms: v.start_server_ms,
           width: s.width || null, height: s.height || null, frame_rate: s.frameRate || null, events: v.events };
}

// ---------------- AI agent (API scenario) ----------------
function setAiMode(on) {
  if (!node) return;
  node.port.postMessage({ type: "ai", on });
  if (outGain) outGain.gain.value = on ? 1 : 0;  // the worklet's output is the AI's voice
}

// AI audio from the server: [u32 header length][JSON {turn}][float32 samples at this iPad's rate]
function onAiAudio(buf) {
  if (!node || !rec || !rec.ai || rec.stopped) return;
  const hlen = new DataView(buf).getUint32(0, true);
  const hdr = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hlen)));
  const data = new Float32Array(buf.slice(4 + hlen));
  node.port.postMessage({ type: "play", turn: hdr.turn, data }, [data.buffer]);
}

function closeAiTurn(turn, start, end) {
  const t = { turn, start_frame: start, end_frame: end };
  rec.aiTurns.push(t);
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "ai_turn", sid: rec.sid, ...t }));
}

// Turn start/end marks from the worklet -> frames of this recording (base = frame of the block's first sample).
function aiMarks(marks, frame0, base) {
  for (const mk of marks) {
    const f = base + (mk.frame - frame0);
    if (mk.kind === "start") rec.aiOpen.set(mk.turn, rec.aiOpen.get(mk.turn) ?? f);
    else if (rec.aiOpen.has(mk.turn)) { closeAiTurn(mk.turn, rec.aiOpen.get(mk.turn), f); rec.aiOpen.delete(mk.turn); }
  }
}

// The mic goes to the AI live (separate from the archival upload). While the AI is talking the mic is
// replaced by silence (unless barge-in is on), so the AI does not hear itself through this iPad's speaker.
function sendAiInput(data, ch, base, aiActive) {
  if (!ws || ws.readyState !== 1) return;
  const n = data.length / ch;
  const mic = new Float32Array(n);
  if (!(aiActive && !rec.bargeIn)) for (let i = 0; i < n; i++) mic[i] = data[i * ch];
  const hb = new TextEncoder().encode(JSON.stringify({ kind: "ai_in", sid: rec.sid, frame: base }));
  const msg = new Uint8Array(4 + hb.length + mic.byteLength);
  new DataView(msg.buffer).setUint32(0, hb.length, true);
  msg.set(hb, 4);
  msg.set(new Uint8Array(mic.buffer), 4 + hb.length);
  ws.send(msg.buffer);
}

// ---------------- emotion labels ----------------
// A label applies from its frame until the next one. `frame` counts audio frames of this
// device's own recording, so tools.align can place it on the aligned timeline.
function logEmotion(id) {
  const ev = { frame: rec.framesSent + rec.pendFrames, server_ms: clock.serverNow(), emotion: id };
  rec.emotions.push(ev);
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "emotion", sid: rec.sid, ...ev }));
}

function setEmotion(id) {
  if (id === emotion) return;
  emotion = id;
  if (rec && !rec.stopped) logEmotion(id);
  renderEmotions();
}

function renderEmotions() {
  for (const b of $("emoGrid").children) b.classList.toggle("on", b.dataset.id === emotion);
}

for (const e of EMOTIONS) {
  const b = document.createElement("button");
  b.className = "emo";
  b.dataset.id = e.id;
  b.style.setProperty("--c", e.color);
  const em = document.createElement("span"); em.className = "em"; em.textContent = e.emoji;
  const ja = document.createElement("span"); ja.className = "ja"; ja.textContent = e.ja;
  const en = document.createElement("span"); en.className = "en"; en.textContent = e.en;
  b.append(em, ja, en);
  b.addEventListener("pointerdown", (ev) => { ev.preventDefault(); setEmotion(e.id); });
  $("emoGrid").append(b);
}
renderEmotions();

// Participant view hides everything except the emotion buttons. The Back button (or the admin
// phone) returns to the setup view; leaving the view never stops a recording.
function setParticipant(on) {
  document.body.classList.toggle("participant", on);
}
$("toPart").onclick = () => setParticipant(true);
$("pback").onclick = () => {
  if (rec && !rec.stopped && !confirm(UI.confirmBack)) return;
  setParticipant(false);
};

// ---------------- language (which label is big) ----------------
// ja: Japanese emotion label big, English small. en: English big, Japanese small. Only the emotion
// labels and the participant hint follow the language; status text stays English for the operator.
const HINT = {
  ja: "話しながら、今の気持ちに一番近いボタンを押してください。",
  en: "While you speak, tap the button closest to how you feel right now.",
};
const UI = { confirmBack: "Go back to setup? Recording continues." };
let lang = new URLSearchParams(location.search).get("lang") || store.get("lang") || "ja";
if (!HINT[lang]) lang = "ja";
function setLang(l) {
  lang = HINT[l] ? l : "ja";
  store.set("lang", lang);
  document.body.classList.toggle("lang-en", lang === "en");
  $("phint").textContent = HINT[lang];
  for (const b of document.querySelectorAll(".plang button")) b.classList.toggle("on", b.dataset.lang === lang);
}
for (const b of document.querySelectorAll(".plang button")) b.addEventListener("click", () => setLang(b.dataset.lang));
setLang(lang);
if (new URLSearchParams(location.search).get("view") === "participant") setParticipant(true);

// Play back the take as the server saved it (so it also proves the upload is intact).
function showReview(m) {
  $("revAudio").src = `/take/${encodeURIComponent(m.sid)}/${encodeURIComponent(m.file)}`;
  $("revInfo").textContent = `${fmt(m.frames / (m.sr || sampleRate || 48000))} · saved on server`;
  $("review").hidden = false;
}
function hideReview() {
  const a = $("revAudio");
  a.pause(); a.removeAttribute("src"); a.load();
  $("review").hidden = true;
}
{
  // capture needs "play-and-record"; the output route is steadier in "playback" while listening
  const a = $("revAudio"), as = navigator.audioSession;
  a.addEventListener("play", () => { try { if (as) as.type = "playback"; } catch {} });
  for (const ev of ["pause", "ended"]) a.addEventListener(ev, () => { try { if (as && armed) as.type = "play-and-record"; } catch {} });
}

// ---- "mics toward participant": track the physical turn, tick when it is ~180°, then flip the UI ----
// Flat on a table the only sensor is the compass; held upright iOS also rotates the screen, which we
// compare against. If neither works the participant turns it by hand and taps Done.
let rotOn = false, rotEpoch = 0;
const rs = { phase: "start", base: null, offset: 0, heading: null, delta: 0, near: 0, ok: false, tickUntil: 0, waitUntil: 0, listening: false };
const rotSpeaker = () => !["center", "lav"].includes($("label").value) && !isAiLabel($("label").value);
const norm = (d) => ((d % 360) + 360) % 360;
// How far iPadOS has auto-rotated the page. The compass works in the iPad's own frame (top edge = mic),
// but the page turns with auto-rotate, so the mic sits at the top, a side or the bottom of the page.
const screenAngle = () => (typeof window.orientation === "number" ? window.orientation : screen.orientation ? screen.orientation.angle : 0) || 0;
const micOnScreen = () => norm(-screenAngle());   // clockwise from the page's top
const dist180 = (d) => Math.abs(norm(d) - 180);   // how far a turn of d degrees is from a half turn

function onOrient(e) {
  const h = typeof e.webkitCompassHeading === "number" ? e.webkitCompassHeading : e.alpha != null ? norm(360 - e.alpha) : null;
  if (h == null || Number.isNaN(h)) return;
  rs.heading = rs.heading == null ? h : norm(rs.heading + 0.35 * (((h - rs.heading + 540) % 360) - 180));
}
function rotReset() { Object.assign(rs, { phase: "start", base: null, offset: 0, heading: null, delta: 0, near: 0, ok: false, tickUntil: 0 }); }

// Starts by itself. iOS asks for motion access only after a touch, so if the automatic request is
// refused the overlay pulses and the first tap anywhere on it grants access.
async function rotBegin() {
  rs.phase = "wait"; rs.waitUntil = Infinity;   // the clock starts once access is granted
  try {
    if (typeof DeviceOrientationEvent !== "undefined" && DeviceOrientationEvent.requestPermission) {
      if ((await DeviceOrientationEvent.requestPermission()) !== "granted") throw new Error("denied");
    }
    if (!rs.listening) { window.addEventListener("deviceorientation", onOrient); rs.listening = true; }
    rs.heading = null; rs.waitUntil = Date.now() + 2500;
  } catch (err) { rs.phase = err && err.name === "NotAllowedError" ? "tap" : "manual"; }
  applyRotate();
}
$("rotate").addEventListener("pointerdown", () => { if (rs.phase === "tap") rotBegin(); });
$("rotAlready").onclick = () => { rs.offset = norm(rs.offset + 180 - rs.delta); applyRotate(); };
$("rotDone").onclick = () => { rs.ok = true; rs.tickUntil = Date.now() + 1500; store.set("flipOff", ""); applyRotate(); };
$("flipBtn").onclick = () => { store.set("flipOff", store.get("flipOff") === "1" ? "" : "1"); applyRotate(); };

// Find-my style guide. The dial, the "you" marker and the text counter-rotate by the measured turn, so
// they stay fixed on the table and readable for the participant; the mic marker is attached to the iPad's
// top edge and visibly travels round the dial toward them. The big number is the turn still needed.
let rotDisp = 0, rotRaf = 0;
{
  const g = $("rotTicks"), NS = "http://www.w3.org/2000/svg";
  for (let a = 0; a < 360; a += 5) {
    const major = a % 45 === 0, r0 = major ? 98 : 102, r1 = 110, s = Math.sin(a * Math.PI / 180), c = -Math.cos(a * Math.PI / 180);
    const l = document.createElementNS(NS, "line");
    l.setAttribute("x1", r0 * s); l.setAttribute("y1", r0 * c); l.setAttribute("x2", r1 * s); l.setAttribute("y2", r1 * c);
    if (major) l.setAttribute("class", "major");
    g.append(l);
  }
}
const ROT_R = 128;
const rotPt = (a) => [ROT_R * Math.sin(a * Math.PI / 180), -ROT_R * Math.cos(a * Math.PI / 180)];
const lerp = (x, y, p) => Math.round(x + (y - x) * p);
function rotFrame() {
  const el = $("rotate");
  if (el.hidden) { rotRaf = 0; return; }
  const st = el.dataset.state;
  const target = st === "track" ? rs.delta : st === "ok" ? 180 : 0;
  rotDisp += ((((target - rotDisp) % 360) + 540) % 360 - 180) * 0.14;   // ease, the short way round
  const a = norm(rotDisp);
  const cw = a <= 180, left = cw ? 180 - a : a - 180;                      // turn still needed
  const prox = st === "ok" ? 1 : Math.max(0, 1 - left / 70);
  // not eased: iPadOS animates its own auto-rotation, and the drawing must stay put on the table through it
  $("rotWorld").setAttribute("transform", `rotate(${(micOnScreen() - rotDisp).toFixed(2)})`);
  $("rotMicArm").setAttribute("transform", `rotate(${rotDisp.toFixed(2)})`);
  // arc from the mic to the participant, in the direction to keep turning
  const away = 26 / ROT_R * 180 / Math.PI;                                   // stop short of both markers
  const a0 = cw ? a + away : a - away, a1 = cw ? 180 - away : 180 + away;
  const span = cw ? a1 - a0 : a0 - a1;
  if (span > 2) {
    const [x0, y0] = rotPt(a0), [x1, y1] = rotPt(a1);
    $("rotArc").setAttribute("d", `M${x0.toFixed(1)} ${y0.toFixed(1)}A${ROT_R} ${ROT_R} 0 ${span > 180 ? 1 : 0} ${cw ? 1 : 0} ${x1.toFixed(1)} ${y1.toFixed(1)}`);
  } else $("rotArc").setAttribute("d", "");
  $("rotArc").setAttribute("stroke", `rgb(${lerp(255, 48, prox)},${lerp(255, 209, prox)},${lerp(255, 88, prox)})`);
  $("rotDeg").textContent = `${Math.round(left)}°`;
  $("rotLbl").setAttribute("y", st === "ok" ? 92 : 56);   // under the ✓ once it is done
  $("rotLbl").textContent =
    st === "ok" ? "Mic is facing you" :
    st === "tap" ? "Tap the screen to start" :
    st === "manual" ? "Turn it around, then tap ✓" :
    st !== "track" || left > 170 ? "Turn your iPad around" :
    left <= 25 ? "Almost there" : cw ? "Keep turning clockwise ↻" : "Keep turning anticlockwise ↺";
  el.style.background = st === "ok" ? "#1f9d55" : `rgb(${lerp(11, 20, prox)},${lerp(13, 83, prox)},${lerp(16, 45, prox)})`;
  rotRaf = requestAnimationFrame(rotFrame);
}
function applyRotate() {
  const active = rotOn && rotSpeaker();
  const recording = !!rec && !rec.stopped;
  const now = Date.now();
  if (!active) { rotReset(); }
  else if (rs.phase === "wait") {
    if (rs.heading != null) {
      // Where does the iPad start? Assume the participant reads the page upright (auto-rotate follows how
      // they picked it up), i.e. they sit at the page's bottom. If the page is upside-down the mic already
      // faces them; sideways means a quarter turn is left. "Already facing me" corrects a wrong guess.
      rs.base = rs.heading; rs.offset = Math.round(micOnScreen() / 90) % 4 * 90; rs.phase = "track";
    }
    else if (now > rs.waitUntil) rs.phase = "manual";
  } else if (rs.phase === "track") {
    rs.delta = norm(rs.heading - rs.base + rs.offset);   // physical turn (compass ignores auto-rotate)
    const d = dist180(rs.delta);
    if (d <= 25) { rs.near ||= now; if (!rs.ok && now - rs.near >= 700) { rs.ok = true; rs.tickUntil = now + 1500; } }
    else { rs.near = 0; if (d > 40) rs.ok = false; }
  }
  if (active && !recording && rs.phase === "start") rotBegin();
  const showTick = active && rs.ok && now < rs.tickUntil;
  const el = $("rotate");
  el.hidden = !(active && !recording && (!rs.ok || showTick));
  const state = showTick ? "ok" : rs.phase;
  el.dataset.state = state;
  if (!el.hidden && !rotRaf) rotRaf = requestAnimationFrame(rotFrame);
  // Upright for the participant = page turned by (mic position - physical turn), in quarter turns.
  // Auto-rotate may already have done it (0); otherwise flip (2) or turn the page sideways (1 / 3).
  const turn = rs.phase === "track" ? rs.delta : 180;
  const need = active && rs.ok && store.get("flipOff") !== "1" ? Math.round(norm(micOnScreen() - turn) / 90) % 4 : 0;
  document.body.classList.toggle("flip", need === 2);
  document.body.classList.toggle("rot90", need === 1);
  document.body.classList.toggle("rot270", need === 3);
  $("flipBtn").hidden = !(active && rs.ok);
}
window.addEventListener("orientationchange", applyRotate);

function checkFinished() {
  if (!rec || !rec.stopped || rec.finishedSent || queue.size > 0 || videoPending(rec.sid)) return;
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: "finished", sid: rec.sid, frames: rec.framesSent, events: rec.events,
                          emotions: rec.emotions, ...(rec.ai ? { ai_turns: rec.aiTurns } : {}),
                          ...(vrec && vrec.sid === rec.sid ? { video: videoInfo(vrec) } : {}) }));
  rec.finishedSent = true;
}

function append(data) {
  if (rec.framesSent === 0 && rec.pendFrames === 0) {
    const now = clock.serverNow();
    rec.t0 = now == null ? null : now - ((data.length / rec.ch) / sampleRate) * 1000 - (ctx.baseLatency || 0) * 1000;
  }
  rec.pend.push(data);
  rec.pendFrames += data.length / rec.ch;
  if (rec.pendFrames >= sampleRate) flush();
}

function flush() {
  if (!rec || rec.pendFrames === 0) return;
  const n = rec.pendFrames;
  const pcm = new Float32Array(n * rec.ch);
  let o = 0;
  for (const b of rec.pend) { pcm.set(b, o); o += b.length; }
  const hdr = { sid: rec.sid, seq: seqCounter, start: rec.framesSent, frames: n, ch: rec.ch };
  if (rec.framesSent === 0) hdr.t0_server_ms = rec.t0;
  const hb = new TextEncoder().encode(JSON.stringify(hdr));
  const msg = new Uint8Array(4 + hb.length + pcm.byteLength);
  new DataView(msg.buffer).setUint32(0, hb.length, true);
  msg.set(hb, 4);
  msg.set(new Uint8Array(pcm.buffer), 4 + hb.length);
  const seq = seqCounter++;
  queue.set(seq, { buf: msg.buffer, sent: false, sid: rec.sid });
  up.a.tot += msg.byteLength; up.a.n++;
  obPut({ sid: rec.sid, kind: "a", seq, buf: msg.buffer });
  obSaveMeta();
  rec.framesSent += n;
  rec.pend = [];
  rec.pendFrames = 0;
  pump();
}

function onBlock({ ch, data, frame0, marks, aiActive }) {
  channels = micCh || ch;
  // level of the microphone channels only (an AI iPad's extra channel is the AI's own voice)
  let peak = 0, sum = 0, cnt = 0;
  for (let i = 0; i < data.length; i++) {
    if (i % ch >= channels) continue;
    const a = Math.abs(data[i]); sum += a * a; cnt++; if (a > peak) peak = a;
  }
  level.rms = Math.max(level.rms, Math.sqrt(sum / Math.max(1, cnt)));
  level.peak = Math.max(level.peak, peak);
  if (!rec || rec.stopped || ch !== rec.ch) return;  // blocks from before the AI channel was switched on
  const base = rec.framesSent + rec.pendFrames;
  if (rec.ai) {
    rec.aiActive = aiActive;
    if (marks && marks.length) aiMarks(marks, frame0, base);
    sendAiInput(data, ch, base, aiActive);
  }
  append(data);
}

// Audio was interrupted (Siri, call, app switch). Fill the gap with silence
// so this track's timeline stays roughly aligned; the event is logged.
function onCtxState() {
  const st = ctx.state;
  if (st !== "running") {
    if (interruptedAt == null) interruptedAt = performance.now();
    if (rec && !rec.stopped) rec.events.push({ type: "interrupted", frame: rec.framesSent + rec.pendFrames,
                                               server_ms: clock.serverNow(), state: st });
    problem = `Audio ${st} — tap the screen to resume`;
  } else if (interruptedAt != null) {
    const gapMs = performance.now() - interruptedAt;
    interruptedAt = null;
    problem = "";
    if (rec && !rec.stopped) {
      const gap = Math.round((gapMs / 1000) * sampleRate);
      rec.events.push({ type: "resumed", frame: rec.framesSent + rec.pendFrames, gap_frames: gap,
                        server_ms: clock.serverNow() });
      for (let left = gap; left > 0; left -= 4096) append(new Float32Array(Math.min(4096, left) * rec.ch));
    }
  }
}

// The iPad's own inputs, as Safari names them; anything else listed is an external microphone.
const BUILTIN_MIC = /\b(ipad|iphone|front|back|bottom|top|built-?in|internal)\b/i;

const micGot = () => stream?.getAudioTracks()[0]?.label || "";
let micWarn = "";
// Closes the open input and asks for the chosen one again, after a pause so Safari lets go of the first one.
async function reopenMic() {
  stream.getTracks().forEach((tr) => { tr.onended = null; tr.stop(); });
  await new Promise((r) => setTimeout(r, 500));
  try { if (navigator.audioSession) navigator.audioSession.type = "play-and-record"; } catch {}
  stream = await openMic($("label").value === "lav" ? 4 : 1);
}

async function populateMics() {
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
    const sel = $("mic"), saved = store.get("mic") || "";
    sel.replaceChildren(new Option("Default microphone", ""));
    devs.filter((d) => d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications")
      .forEach((d, i) => sel.append(new Option(d.label || `Input ${i + 1}`, d.deviceId)));
    sel.value = [...sel.options].some((o) => o.value === saved) ? saved : "";
    // Shown whenever the iPad lists a microphone by name, even a single one: with an external mic plugged in, the
    // iPad often lists only that one, and the operator wants to see which input is used (and that it is not the built-in).
    $("micRow").hidden = sel.options.length < 2;
  } catch {}
}

let micRefused = "";
// Mic decisions go to recordings/mictest.log on the laptop too, so a wrong input can be debugged without the iPad.
const mlog = (m) => fetch("/api/mictest", { method: "POST", body: `recorder ${deviceId.slice(0, 6)}: ${m}` }).catch(() => {});
// Polls Safari's input list until the input with this id is listed again, for up to `ms`. A Lightning/USB microphone
// drops out of the list for several seconds after an open input is closed (seen on iPadOS 18 and 26 with a Shure MV88).
async function waitForInput(id, ms) {
  for (const t0 = performance.now(); performance.now() - t0 < ms; await new Promise((r) => setTimeout(r, 500))) {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      if (devs.some((d) => d.kind === "audioinput" && d.deviceId === id)) return true;
    } catch {}
  }
  return false;
}

async function openMic(wantCh) {
  micRefused = "";
  const base = { echoCancellation: false, noiseSuppression: false, autoGainControl: false,
                 channelCount: { ideal: wantCh } };
  // On the first open the list is still empty, so use the input remembered from last time, if any: asking for
  // "default" first and switching afterwards is what makes the external mic vanish from the list.
  const id = $("mic").value || (store.get("micPick") === "default" ? "" : store.get("mic") || "");
  const gum = (a) => navigator.mediaDevices.getUserMedia({ audio: a });
  mlog(`open: asked for ${id ? "id " + id.slice(0, 8) + " (" + ($("mic").selectedOptions[0]?.text || "remembered") + ")" : "default"}`);
  if (!id) { const st = await gum(base); mlog(`open: default -> “${st.getAudioTracks()[0]?.label}”`); return st; }
  const named = $("mic").selectedOptions[0]?.value === id ? $("mic").selectedOptions[0].text : "the chosen microphone";
  try {
    const st = await gum({ ...base, deviceId: { exact: id } });
    mlog(`open: exact id -> “${st.getAudioTracks()[0]?.label}”`);
    return st;
  } catch (e) {
    mlog(`open: exact id refused: ${e.name}`);
    if (e.name !== "OverconstrainedError" && e.name !== "NotFoundError") throw e;
  }
  // Not listed right now. Give it time to come back, then ask once more.
  problem = `Waiting for ${named} to show up…`;
  const back = await waitForInput(id, 15000);
  if (problem.startsWith("Waiting for")) problem = "";
  mlog(`open: waited, input ${back ? "is listed again" : "never came back"}`);
  if (back) {
    try { const st = await gum({ ...base, deviceId: { exact: id } }); mlog(`open: retry -> “${st.getAudioTracks()[0]?.label}”`); return st; }
    catch (e) { if (e.name !== "OverconstrainedError" && e.name !== "NotFoundError") throw e; micRefused = e.name; }
  } else micRefused = "not listed";
  // Still refused: record from the default input, but keep the choice shown so the warning says what is happening.
  const st = await gum(base);
  mlog(`open: fell back to default -> “${st.getAudioTracks()[0]?.label}”`);
  return st;
}

// Builds ctx -> worklet -> (muted) destination for the open stream. Tries the microphone's own
// sample rate first, because some browsers refuse to connect a stream to a context running
// at a different rate; falls back to the default rate.
async function buildGraph(track, trackCh) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const micRate = track.getSettings().sampleRate;
  const attempts = micRate ? [micRate, undefined] : [undefined];
  let lastErr;
  for (const rate of attempts) {
    let c = null;
    try {
      c = rate ? new Ctx({ sampleRate: rate }) : new Ctx();
      await c.audioWorklet.addModule("/static/worklet.js");
      const n = new AudioWorkletNode(c, "capture", {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
        channelCount: trackCh, channelCountMode: "explicit", channelInterpretation: "discrete",
      });
      c.createMediaStreamSource(stream).connect(n);
      const mute = c.createGain();   // silent, except on the AI iPad while it speaks for the AI
      mute.gain.value = 0;
      n.connect(mute).connect(c.destination);
      return { ctx: c, node: n, outGain: mute };
    } catch (e) {
      lastErr = e;
      try { if (c) await c.close(); } catch {}
    }
  }
  throw lastErr;
}

const iosVersion = (navigator.userAgent.match(/OS (\d+)[_.](\d+)/) || [])[0] || "";

// Returns why this browser can't record, or "" if it can.
function unsupportedReason() {
  const old = "Update iPadOS: Settings → General → Software Update (needs iPadOS 14.5 or newer).";
  if (!(window.AudioContext || window.webkitAudioContext)) return `This Safari is too old to record audio. ${old}`;
  if (typeof AudioWorkletNode === "undefined") return `This Safari has no AudioWorklet. ${old}`;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
    return "Microphone unavailable: open this page via https:// with the trusted certificate installed.";
  return "";
}

let arming = false;
async function arm() {
  const unsupported = unsupportedReason();
  if (unsupported) { problem = unsupported; return; }
  arming = true;
  let step = "microphone";
  // Safari/iPadOS: capture needs the "play-and-record" audio category. Another page that left it on
  // "playback" (e.g. the Control page's chirp player) makes getUserMedia fail with InvalidStateError.
  try { if (navigator.audioSession) navigator.audioSession.type = "play-and-record"; } catch {}
  try {
    stream = await openMic($("label").value === "lav" ? 4 : 1);
    await populateMics();  // labels are only available after permission
    // iPadOS keeps using the built-in microphone for "Default" even with an external one plugged in. Unless the
    // operator chose "Default microphone" on purpose, switch to the external input as soon as the names are known.
    const ext = store.get("micPick") === "default" || $("mic").value ? null
      : [...$("mic").options].find((o) => o.value && !BUILTIN_MIC.test(o.text));
    if (ext) {
      $("mic").value = ext.value;
      await reopenMic();
    }
    // Did the iPad really give us the input that was asked for? (WebKit can keep the first capture source.)
    if ($("mic").value && micGot() !== $("mic").selectedOptions[0]?.text) await reopenMic();
    store.set("mic", $("mic").value);
    step = "audio engine";
    const track = stream.getAudioTracks()[0];
    const trackCh = track.getSettings().channelCount || 1;
    ({ ctx, node, outGain } = await buildGraph(track, trackCh));
    node.port.onmessage = (e) => onBlock(e.data);
    step = "start audio";
    await ctx.resume();
    ctx.onstatechange = onCtxState;
    track.onended = () => { problem = "Microphone was taken by another app!"; };
    sampleRate = ctx.sampleRate;
    channels = micCh = trackCh;
    micLabel = track.label || "";
    micWarn = micRefused && $("mic").value
      ? `Safari refused to open “${$("mic").selectedOptions[0]?.text}” (${micRefused}). Recording from “${micLabel}” instead.`
      : $("mic").value && micLabel && micLabel !== $("mic").selectedOptions[0]?.text
      ? `Asked for “${$("mic").selectedOptions[0].text}” but the iPad is recording “${micLabel}”.`
      // Safari's label is not proof: on iPadOS 18 and 26 an external Lightning mic (Shure MV88) was reported as the
      // input while the sound still came from the built-in mic (same noise floor and spectrum as with it unplugged).
      : micLabel && !BUILTIN_MIC.test(micLabel)
      ? `Safari says “${micLabel}”, but some iPads still record from the built-in mic. Tap the external mic and watch the level to check.` : "";
    armed = true;
    mlog(`armed: recording from “${micLabel}”, select “${$("mic").selectedOptions[0]?.text}”, ${trackCh} ch, ${sampleRate} Hz${micWarn ? ", WARNING: " + micWarn : ""}`);
    await keepAwake();
    if ($("camOn").checked) await openCamera();   // a camera problem is shown on its own; the mic stays armed
  } catch (err) {
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    const hint = /AudioSession/i.test(err.message || "")
      ? " — close other tabs/apps that play or record audio (e.g. the Control page on this iPad), then tap Arm again." : "";
    problem = `Mic error (${step}): ${err.name || ""} ${err.message || err}${hint}`.trim();
  } finally {
    arming = false;
  }
}

// Releases the microphone and audio engine. Used by Disarm (tap or from the admin) and by re-arming.
async function releaseMic() {
  armed = false; quiet = false; recentDb.length = 0;
  closeCamera();
  try {
    if (ctx) ctx.onstatechange = null;
    if (node) node.port.onmessage = null;
    if (stream) stream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    if (ctx) await ctx.close();
    if (wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
  stream = ctx = node = outGain = null; sampleRate = 0; channels = micCh = 0; micLabel = micWarn = ""; interruptedAt = null;
  if (/^(Audio|Microphone)/.test(problem)) problem = "";
  try { if (navigator.audioSession) navigator.audioSession.type = "auto"; } catch {}
}

// Never while recording: that would cut the take. Uploads of a finished take are not affected.
async function disarm() {
  if (!armed || (rec && !rec.stopped) || arming) return;
  await releaseMic();
}

async function keepAwake() {
  try {
    if ("wakeLock" in navigator && !document.hidden) wakeLock = await navigator.wakeLock.request("screen");
  } catch {}
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (rec && !rec.stopped) rec.events.push({ type: "hidden", server_ms: clock.serverNow() });
  } else {
    keepAwake();
  }
});
document.addEventListener("touchend", () => { if (ctx && ctx.state !== "running") ctx.resume(); });

$("arm").onclick = () => (armed ? disarm() : arm());
// Switching the input while armed (and not recording) re-opens the microphone with the new one.
async function rearm() {
  await releaseMic();
  await arm();
}
$("mic").onchange = () => { store.set("mic", $("mic").value); store.set("micPick", $("mic").value ? "" : "default"); if (armed && !(rec && !rec.stopped)) rearm(); };
$("label").oninput = () => { const v = cleanLabel($("label").value); if (v !== $("label").value) $("label").value = v; renderChips(); };
$("label").onchange = () => { $("label").value = roleLabel(cleanLabel($("label").value)) || "spk1"; store.set("label", $("label").value); renderChips(); };
$("speaker").oninput = (e) => {
  if (e.isComposing) return;   // a Japanese keyboard is still composing; cleaned on change
  const v = cleanParticipantId($("speaker").value);
  if (v !== $("speaker").value) $("speaker").value = v;
  store.set("speaker", v);     // after a rewrite from script the browser may not fire "change"
};
$("speaker").onchange = () => { $("speaker").value = cleanParticipantId($("speaker").value); store.set("speaker", $("speaker").value); };
$("camOn").checked = store.get("camOn") === "1";
$("camSound").checked = store.get("camSound") === "1";
$("camSound").onchange = () => store.set("camSound", $("camSound").checked ? "1" : "");
$("camOn").onchange = () => {
  store.set("camOn", $("camOn").checked ? "1" : "");
  if (!armed) return;              // the camera opens when the mic is armed
  if ($("camOn").checked) openCamera(); else closeCamera();
};

// ---------------- UI + status ----------------
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

const MB = (b) => (b / 1e6).toFixed(b < 1e7 ? 2 : 1);
const fmtEta = (s) => (s < 60 ? `${Math.ceil(s)} s` : s < 3600 ? `${Math.floor(s / 60)} min ${String(Math.ceil(s % 60)).padStart(2, "0")} s` : `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")} min`);

// Progress of the upload: percent, speed over the last ~12 s, and the time left at that speed.
function uploadStats() {
  const tot = up.a.tot + up.v.tot, done = up.a.done + up.v.done, left = tot - done;
  const now = performance.now();
  up.samples.push({ t: now, d: done });
  while (up.samples.length > 2 && now - up.samples[0].t > 12000) up.samples.shift();
  const s0 = up.samples[0], span = (now - s0.t) / 1000;
  const speed = span >= 2 ? Math.max(0, (done - s0.d) / span) : null;   // bytes per second
  return { tot, done, left, pct: tot ? Math.floor((100 * done) / tot) : 100, speed, eta: speed > 1000 && left > 0 ? left / speed : null };
}
const upShort = (u) => `${u.pct}%${u.eta != null ? ` · about ${fmtEta(u.eta)} left` : u.left > 0 ? " · …" : ""}`;

function renderUpload(u, recording) {
  const pending = u.left > 0 || (vrec && !vrec.done) || (rec && rec.stopped && !rec.finishedSent);
  $("upCard").hidden = !(u.tot > 0 && (pending || recording));
  if ($("upCard").hidden) return;
  const name = $("label").value || "device";
  const row = (id, file, k, active, waiting) => {
    const r = $(id), c = up[k];
    r.querySelector(".up-name").textContent = file;
    r.querySelector(".up-st").textContent = `${MB(c.done)} / ${MB(c.tot)} MB · chunk ${Math.min(c.nd + (c.nd < c.n ? 1 : 0), c.n)} of ${c.n}${waiting ? " · waiting to retry" : ""}`;
    r.querySelector(".meter > div").style.width = `${c.tot ? (100 * c.done) / c.tot : 100}%`;
    r.classList.toggle("live", active);
    r.hidden = c.tot === 0;
  };
  row("upA", `${name}.wav  audio`, "a", queue.size > 0, false);
  row("upV", `${name}.mp4  video`, "v", vBusy, vqueue.length > 0 && !vBusy);
  const sp = u.speed != null ? `${(u.speed / 1e6).toFixed(2)} MB/s (${((u.speed * 8) / 1e6).toFixed(1)} Mbit/s)` : "measuring…";
  $("upSum").textContent = `${u.pct}% · ${MB(u.done)} / ${MB(u.tot)} MB · ${sp}${u.eta != null ? ` · about ${fmtEta(u.eta)} left` : ""}`;
}

setInterval(() => {
  const recording = !!rec && !rec.stopped;
  if (!recording && !queue.size && !vqueue.length && !(vrec && !vrec.done)) up = upNew();   // all confirmed: start counting afresh
  const u = uploadStats();
  renderUpload(u, recording);
  const backlogS = [...queue.values()].reduce((a, q) => a + q.buf.byteLength, 0) / (4 * (rec ? rec.ch : Math.max(1, channels)) * (sampleRate || 48000));
  const vMB = vqueue.reduce((a, q) => a + q.blob.size, 0) / 1e6;
  const vLeft = vMB >= 0.1 ? ` · video ${vMB.toFixed(1)} MB` : "";
  const db = level.rms > 0 ? 20 * Math.log10(level.rms) : -120;
  const pdb = level.peak > 0 ? 20 * Math.log10(level.peak) : -120;

  let status = armed ? "Ready" : "Not armed", scls = armed ? "ok" : "";
  if (recording) {
    status = `● REC ${fmt((performance.now() - rec.startedPerf) / 1000)}`; scls = "rec";
    if (rec.ai) status += rec.aiActive ? " · AI speaking" : " · AI listening";
  }
  else if (rec && !rec.finishedSent) status = u.left <= 0 ? "Finishing…" : `Uploading ${upShort(u)}`;
  else if (rec) { status = "Saved ✓"; scls = "ok"; }
  if (recovered && !recovered.sent) { status = `Page reloaded: sending the saved part of the take…${vLeft}`; scls = "ok"; }
  if (problem) { status = `⚠ ${problem}`; scls = "bad"; }
  $("status").textContent = status;
  $("status").className = scls;
  // participant header: only show a chip when something needs attention
  const recFrames = rec ? rec.framesSent + rec.pendFrames : 0;
  $("ptime").textContent = rec ? fmt(recFrames / (sampleRate || 48000)) : "0:00";
  $("plvl").style.width = `${Math.max(0, Math.min(100, (db + 60) * (100 / 60)))}%`;
  $("plvl").classList.toggle("hot", pdb > -1);
  const uploading = !recording && rec && !rec.finishedSent;
  const [ccls, ctxt] = problem ? ["bad", "⚠ Tell staff"] : !armed ? ["warn", "Mic off"]
    : uploading ? ["up", u.left <= 0 ? "Finishing…" : `Uploading ${upShort(u)}`] : !recording && rec ? ["saved", "✓ Saved"] : [null, ""];
  $("pchip").className = ccls ? `show ${ccls}` : "";
  $("pchip").textContent = ctxt;
  // the same on the front page
  $("ttime").textContent = $("ptime").textContent;
  $("tlvl").style.width = $("plvl").style.width;
  $("tlvl").classList.toggle("hot", pdb > -1);
  $("tchip").className = $("pchip").className;
  $("tchip").textContent = ctxt;
  $("phint").style.visibility = recording || uploading ? "hidden" : "visible";
  document.body.classList.toggle("recording", recording);
  $("label").disabled = $("speaker").disabled = $("mic").disabled = $("camOn").disabled = $("camSound").disabled = recording;
  // Only a hint: this page can't tell whether the next session is scheduled. The control page blocks the start.
  // center, lav and AI devices record no single participant (rotSpeaker: a speaker iPad)
  $("idWarn").style.display = rotSpeaker() && !isParticipantId($("speaker").value) ? "" : "none";
  $("arm").disabled = recording || arming;
  $("arm").textContent = armed ? "Disarm" : arming ? "Arming…" : "Arm microphone";
  $("arm").className = armed ? "big ghost" : "big";
  for (const c of $("posChips").children) c.disabled = recording;

  if (armed) {
    recentDb.push(db);
    if (recentDb.length > QUIET_WINDOW) recentDb.shift();
    quiet = recentDb.length === QUIET_WINDOW && Math.max(...recentDb) < QUIET_DB;
  } else { recentDb.length = 0; quiet = false; }
  $("quietWarn").style.display = quiet ? "" : "none";
  $("micWarn").textContent = armed ? micWarn : "";
  $("micWarn").style.display = armed && micWarn ? "" : "none";

  $("lvl").style.width = `${Math.max(0, Math.min(100, (db + 60) * (100 / 60)))}%`;
  $("lvl").classList.toggle("hot", pdb > -1);
  $("db").textContent = armed ? `${db.toFixed(0)} dB` : "–";
  $("info").textContent = [
    armed ? `${micLabel || "mic"} · ${(sampleRate / 1000).toFixed(1)} kHz · ${channels} ch` : "mic off",
    ws && ws.readyState === 1 ? "online" : "OFFLINE",
    clock.rtt != null ? `${clock.rtt.toFixed(0)} ms` : "connecting…",
    iosVersion,
    lang,
    `v${BUILD.slice(0, 6)}`,
  ].filter(Boolean).join(" · ");

  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify({
      type: "status", ...describe(), ctx: ctx ? ctx.state : null, hidden: document.hidden,
      level_db: db, peak_db: pdb, rtt_ms: clock.rtt, offset_ms: clock.offset,
      ai_speaking: !!(rec && rec.ai && !rec.stopped && rec.aiActive),
      rot_on: rotOn && rotSpeaker(), rot_ok: rs.ok, rot_deg: rs.phase === "track" ? Math.round(rs.delta) : null, backlog_s: backlogS, quiet, emotion, recording, sid: rec ? rec.sid : null, problem,
      video_backlog_mb: vMB, cam_error: camError,
      up_pct: u.tot ? u.pct : null, up_left_mb: u.left / 1e6, up_mbs: u.speed != null ? u.speed / 1e6 : null, up_eta_s: u.eta,
    }));
  }
  level = { rms: 0, peak: 0 };
  applyRotate();
}, 250);

setInterval(() => clock.ping(ws), 2000);
problem = unsupportedReason();
connect();
