import { Clock } from "./clock.js";
import { chirpWavUrl } from "./chirp.js";
import { EMOTIONS } from "./emotions.js";
import { cleanParticipantId, isParticipantId } from "./participant.js";
const BUILD = "__BUILD__"; // replaced by the server

const $ = (id) => document.getElementById(id);
const POS = [["spk1", "S1"], ["spk2", "S2"], ["spk3", "S3"], ["spk4", "S4"], ["center", "Center"], ["lav", "Lav"], ["ai", "AI"]];
const isAi = (l) => /^ai([-_0-9][A-Za-z0-9_-]*)?$/.test(l || "");
const AI_HINT = {
  none: "",
  room: "Run the agent's own app (ChatGPT, Gemini, …) on a phone or speaker at the table, and put an iPad named \"ai\" right next to its speaker.",
  laptop: "Run the agent in the laptop's browser or app, and start tools/loopback.py on the laptop. It records the agent's sound directly.",
  api: "The server talks to the AI service. The iPad named \"ai\" is its speaker and microphone, and records exactly what the AI says.",
};
const PRE_CHIRP_S = 1.5; // start chirp plays this long after the session starts

const clock = new Clock();
const audio = new Audio();
const urls = {
  start: chirpWavUrl(PRE_CHIRP_S, 0.3),
  stop: chirpWavUrl(0.3, 1.0),
  extra: chirpWavUrl(0.1, 0.1),
};
let ws = null;
let state = null;
let mode = "B";
let aiScen = localStorage.getItem("aiScen") || "none";
let stoppingSince = null;
let stopBusy = false;

// ---------------- connection ----------------
function connect() {
  ws = new WebSocket(`wss://${location.host}/ws`);
  ws.onopen = () => {
    ws.send(JSON.stringify({ type: "hello", role: "admin" }));
    for (let i = 0; i < 5; i++) setTimeout(() => clock.ping(ws), i * 150);
  };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "pong") clock.onPong(m);
    else if (m.type === "state") { state = m; render(); }
    else if (m.type === "error") show(m.text, "err", 10000);
    else if (m.type === "info") show(m.text, "info", 6000);
  };
  ws.onclose = () => { $("conn").className = "dot bad"; setTimeout(connect, 1000); };
  ws.onerror = () => ws.close();
}
const send = (m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));

function show(text, kind, ms = 3000) {
  const d = document.createElement("div");
  d.className = `msg ${kind}`;
  d.textContent = text;
  $("msgs").prepend(d);
  setTimeout(() => d.remove(), ms);
}

// ---------------- chirp playback ----------------
// iOS only lets an <audio> element start from a user gesture. The slide gesture ends in pointerup,
// which not every iOS version counts, so the first touch anywhere "unlocks" the element with silence.
function silentWavUrl() {
  const sr = 8000, n = 800, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVE"); str(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}
const silentUrl = silentWavUrl();
let audioUnlocked = false;
function unlockAudio() {
  if (audioUnlocked) return;
  audioUnlocked = true;
  audio.src = silentUrl;
  audio.play().then(() => { if (audio.src === silentUrl) audio.pause(); }).catch(() => { audioUnlocked = false; });
}
for (const t of ["pointerdown", "touchend", "click", "keydown"]) addEventListener(t, unlockAudio, { capture: true });

// Plays a chirp through an <audio> element (works with the silent switch on).
function playChirp(kind, onChirp, onEnded) {
  try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch {}
  const pre = kind === "start" ? PRE_CHIRP_S : kind === "stop" ? 0.3 : 0.1;
  audio.src = urls[kind];
  audio.onplaying = () => setTimeout(onChirp, pre * 1000);
  // Give the audio session back when the chirp is over, so a microphone on this device isn't blocked.
  const release = () => { try { if (navigator.audioSession) navigator.audioSession.type = "auto"; } catch {} };
  audio.onended = () => { release(); if (onEnded) onEnded(); };
  return audio.play().catch((err) => {
    release();
    show(`Chirp did not play (${err.message}). Tap Chirp to play it again.`, "err", 10000);
    if (onEnded) setTimeout(onEnded, 500);
  });
}

// ---------------- slide-to-confirm ----------------
function makeSlide(el, onDone) {
  const thumb = el.querySelector(".thumb"), label = el.querySelector(".label");
  let x0 = 0, dx = 0, max = 0, dragging = false;
  const set = (v) => {
    dx = Math.max(0, Math.min(max, v));
    thumb.style.transform = `translateX(${dx}px)`;
    label.style.opacity = max ? String(Math.max(0, 1 - (dx / max) * 1.3)) : "1";
  };
  const home = () => { thumb.style.transition = "transform .2s"; set(0); };
  thumb.addEventListener("pointerdown", (e) => {
    dragging = true; max = el.clientWidth - thumb.clientWidth - 10; x0 = e.clientX - dx;
    thumb.setPointerCapture(e.pointerId); thumb.style.transition = "none";
  });
  thumb.addEventListener("pointermove", (e) => { if (dragging) set(e.clientX - x0); });
  thumb.addEventListener("pointerup", () => {
    if (!dragging) return;
    dragging = false;
    if (dx >= max * 0.85) { thumb.style.transition = "transform .1s"; set(max); onDone(); setTimeout(home, 500); } else home();
  });
  thumb.addEventListener("pointercancel", () => { dragging = false; home(); });
  el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onDone(); } });
}

// Scheduled sessions take their participant IDs from the scheduler; otherwise every speaker device needs its own.
// The server refuses the start for the same reasons.
const pid = (d) => (d.speaker || "").trim().toUpperCase();
const usesId = (d) => !chosenBooking() && isSpk(d.label) && d.kind !== "loopback";
const needsId = (d) => usesId(d) && !isParticipantId(pid(d));
function idIssues() {
  const armed = (state?.devices || []).filter((d) => d.online && d.armed);
  const devs = armed.filter(usesId);
  const same = devs.filter((d) => !needsId(d) && devs.some((o) => o !== d && pid(o) === pid(d)));
  return [...devs.filter(needsId).map((d) => `${d.label} needs a participant ID`),
    ...new Set(same.map((d) => `duplicate participant ID ${pid(d)}`)),
    ...devs.filter((d) => pid(d) !== d.label && armed.some((o) => o.label === pid(d))).map((d) => `participant ID ${pid(d)} is also a device name`)];
}

function preflight() {
  const devs = (state?.devices || []).filter((d) => d.online);
  const issues = [];
  if (aiScen !== "none") {
    const ai = devs.filter((d) => isAi(d.label) && d.armed);
    const loop = ai.filter((d) => d.kind === "loopback");
    if (aiScen === "laptop" && !loop.length) issues.push("loopback not running");
    else if ((aiScen === "room" || aiScen === "api") && !ai.some((d) => d.kind !== "loopback")) issues.push("no armed ai iPad");
    if (aiScen === "api") {
      const p = (state?.ai_agents || []).find((a) => a.key === $("aiProvider").value);
      if (!p) issues.push("choose AI provider");
      else if (!p.ready) issues.push(`${p.title}: no API key`);
    }
  }
  // any number of devices: every online device for this mode must be ready
  const mine = devs.filter((d) => (mode === "A" ? d.label === "lav" : d.label !== "lav"));
  if (!mine.some((d) => mode === "A" || isSpk(d.label))) issues.push(mode === "A" ? "lav offline" : "no speaker devices");
  for (const d of mine) {
    const l = d.label;
    if (!d.armed) issues.push(`${l} not armed`);
    else if (d.ctx !== "running") issues.push(`${l} audio ${d.ctx}`);
    else if (d.quiet) issues.push(`${l} quiet`);
    else if (d.rot_on && !d.rot_ok) issues.push(`${l} not turned`);
    if (d.camera === "error") issues.push(`${l} camera error`);
  }
  issues.push(...idIssues());
  const labels = devs.filter((d) => d.armed).map((d) => d.label);
  for (const l of new Set(labels)) if (labels.filter((x) => x === l).length > 1) issues.push(`duplicate ${l}`);
  return issues;
}

let bookings = [], loadedDay, lastTake, assignmentKey;
const jst = (date) => new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", dateStyle: "short", timeStyle: "short",
}).format(new Date(date));
$("scheduleDay").value = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);

async function localSchedule(path, method = "GET") {
  const res = await fetch("/schedule/" + path, {
    method, headers: { "X-Control-Key": $("controlKey").value },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.detail || "Schedule unavailable");
  return body;
}

function resetSchedule() {
  bookings = [];
  $("booking").replaceChildren(new Option("Manual recording", ""));
  $("scheduleInfo").textContent = "";
  $("results").replaceChildren();
  updateAssignments();
}
$("scheduleDay").onchange = $("controlKey").oninput = resetSchedule;

function chosenBooking() {
  return bookings.find(b => b.version === $("booking").value);
}
function updateAssignments() {
  const row = chosenBooking();
  const labels = (state?.devices || []).filter(d => d.online && d.armed && isSpk(d.label))
    .map(d => d.label).sort();
  const signature = JSON.stringify([row?.version, labels]);
  if (signature === assignmentKey) return;
  assignmentKey = signature;
  $("assignments").replaceChildren();
  $("name").readOnly = !!row;
  if (!row) {
    if ($("name").dataset.scheduled) $("name").value = "";
    delete $("name").dataset.scheduled;
    return;
  }
  $("name").dataset.scheduled = "1";
  $("name").value = row.team + " #" + row.sessionNumber;
  if (labels.length !== row.participants.length) {
    $("assignments").textContent = "Arm " + row.participants.length + " speaker devices and check their labels.";
    return;
  }
  labels.forEach((label, index) => {
    const line = document.createElement("label");
    line.className = "row";
    line.textContent = label;
    const select = document.createElement("select");
    select.className = "grow";
    row.participants.forEach((id, i) => select.add(new Option(row.participantNames[i] || id, id)));
    select.selectedIndex = index;
    select.dataset.label = label;
    line.append(select);
    $("assignments").append(line);
  });
}
$("booking").onchange = updateAssignments;

async function showResults() {
  try {
    const items = await localSchedule("results");
    $("results").replaceChildren();
    for (const item of items) {
      const {recordingId, durationSeconds, status} = item.body;
      const line = document.createElement("p");
      line.style.overflowWrap = "anywhere";
      line.textContent = [recordingId, fmt(durationSeconds), status, item.state,
        item.state === "pending" && item.error, item.state === "conflict" && "Check admin plan"].filter(Boolean).join(" · ");
      if (item.state === "review") {
        for (const choice of ["completed", "retry"]) {
          const button = document.createElement("button");
          button.textContent = choice === "completed" ? "Complete" : "Re-record";
          button.disabled = choice === "completed" && item.incomplete;
          button.onclick = async () => {
            if (!confirm(recordingId + " — submit as " + choice + "?")) return;
            try {
              await localSchedule("results/" + recordingId + "/" + choice, "POST");
              await showResults();
            } catch (e) { alert(e.message); }
          };
          line.append(" ", button);
        }
      }
      $("results").append(line);
    }
  } catch (e) { $("results").textContent = e.message; }
}
$("loadSchedule").onclick = async () => {
  resetSchedule();
  loadedDay = $("scheduleDay").value;
  $("loadSchedule").disabled = true;
  $("scheduleInfo").textContent = "Loading…";
  showResults();
  try {
    const response = await localSchedule("sessions?day=" + loadedDay);
    if (loadedDay !== $("scheduleDay").value) return;
    bookings = response.sessions;
    $("scheduleInfo").textContent = (response.cached ? "Offline · check cached bookings from " : "Updated ") +
      jst(response.fetchedAt) + " · " + bookings.length + " sessions";
    for (const b of bookings) $("booking").add(new Option(
      jst(b.startTime) + " · " + b.team + " #" + b.sessionNumber + " · " + b.durationMinutes + " min", b.version));
  } catch (e) { $("scheduleInfo").textContent = e.message; }
  finally { $("loadSchedule").disabled = false; }
};
setInterval(() => {
  if ($("schedule").open && $("controlKey").value && !state?.session) showResults();
}, 15000);

function startSession() {
  const booking = chosenBooking();
  let selection;
  if (booking) {
    const selects = Array.from($("assignments").querySelectorAll("select"));
    const participants = selects.map(s => s.value);
    // the server refuses the start if the armed speaker devices no longer match these labels
    const labels = selects.map(s => s.dataset.label);
    if (new Set(participants).size !== booking.participants.length) return alert("Assign each speaker once.");
    if (!confirm(jst(booking.startTime) + " JST · " + $("name").value + " — speaker assignments checked?")) return;
    selection = { day: loadedDay, version: booking.version, participants, labels, key: $("controlKey").value };
  }
  // these can't be overridden; stop here so the start chirp does not play for nothing
  const ids = idIssues();
  if (ids.length) return alert(`Each speaker device needs its own three-letter participant ID:\n• ${ids.join("\n• ")}`);
  const issues = preflight();
  if (issues.length && !confirm(`Problems:\n• ${issues.join("\n• ")}\n\nStart anyway?`)) return;
  playChirp("start", () => send({ type: "chirp", label: "start", server_ms: clock.serverNow() }));
  send({ type: "start", selection, mode, name: $("name").value, notes: $("notes").value,
         ai: { scenario: aiScen, agent: aiScen === "api" ? ($("aiProvider").selectedOptions[0]?.textContent || "") : $("aiAgent").value,
               provider: $("aiProvider").value } });
}

function stopSession() {
  if (stopBusy) return;
  stopBusy = true;
  $("slideStop").querySelector(".label").textContent = "Stopping…";
  playChirp("stop", () => send({ type: "chirp", label: "end", server_ms: clock.serverNow() }),
    () => { send({ type: "stop" }); stopBusy = false; });
}

makeSlide($("slideStart"), startSession);
makeSlide($("slideStop"), stopSession);

$("chirpBtn").onclick = () => {
  playChirp("extra", () => send({ type: "chirp", label: "extra", server_ms: clock.serverNow() }));
  show("♪ Chirp", "info", 1500);
};

// Marker: tap = instant marker, hold = marker with a label.
function addMarker(label) {
  send({ type: "marker", label, server_ms: clock.serverNow() });
  show(label ? `⚑ ${label}` : "⚑ Marker added", "info", 1800);
}
{
  const b = $("markBtn");
  let timer = null, long = false;
  b.addEventListener("pointerdown", () => {
    long = false;
    timer = setTimeout(() => { long = true; const label = prompt("Marker label (e.g. topic change, door noise):", ""); if (label !== null) addMarker(label); }, 600);
  });
  for (const t of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(t, () => clearTimeout(timer));
  b.addEventListener("click", () => { if (!long) addMarker(""); });
}

$("force").onclick = () => {
  if (confirm("Save now? Devices that haven't finished uploading will be cut short.")) send({ type: "force_close" });
};

// setup: mode + notes
for (const b of $("mode").querySelectorAll("button")) b.onclick = () => { mode = b.dataset.mode; render(); };
for (const b of $("aiScen").querySelectorAll("button")) b.onclick = () => {
  aiScen = b.dataset.ai; localStorage.setItem("aiScen", aiScen);
  if (aiScen === "api") send({ type: "ai_agents" });  // re-read ai_agents.json and API keys
  render();
};
$("aiAgent").value = localStorage.getItem("aiAgent") || "";
$("aiAgent").onchange = () => localStorage.setItem("aiAgent", $("aiAgent").value);
$("aiProvider").onchange = () => { localStorage.setItem("aiProvider", $("aiProvider").value); render(); };
$("aiMute").onchange = (e) => send({ type: "ai_mute", on: e.target.checked });
$("aiInterrupt").onclick = () => send({ type: "ai_interrupt" });
$("notesBtn").onclick = () => { const t = $("notes"); t.hidden = !t.hidden; if (!t.hidden) t.focus(); };

// all speaker iPads
for (const b of $("langAll").querySelectorAll("button")) b.onclick = () => send({ type: "lang_all", lang: b.dataset.lang });
$("rotAll").onchange = (e) => send({ type: "rotate_all", on: e.target.checked });
$("pvAll").onchange = (e) => send({ type: "view_all", participant: e.target.checked });
$("disarmAll").onclick = () => send({ type: "disarm_all" });

// ---------------- devices ----------------
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const rows = new Map();
const open = new Set();
const emoji = (id) => (EMOTIONS.find((x) => x.id === id) || {}).emoji || "";
const isSpk = (l) => !!l && l !== "center" && l !== "lav" && !isAi(l);
const posRank = (l) => { const i = POS.findIndex(([v]) => v === l); return i < 0 ? 99 : i; };

function makeRow(d) {
  const wrap = document.createElement("div");
  wrap.className = "devwrap";
  wrap.innerHTML = `
    <div class="dev">
      <div class="devhead">
        <span class="dot"></span>
        <div class="devname"><b class="title"></b><small class="who"></small></div>
        <div class="devmeter"><div class="meter"><div></div></div></div>
        <div class="devflags"></div>
        <span class="chev">›</span>
      </div>
      <div class="devpanel" hidden>
        <input class="lbl" placeholder="Device name (e.g. spk1, alice)" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="24">
        <div class="chips pos">${POS.map(([v, t]) => `<button class="chip" data-pos="${v}">${t}</button>`).join("")}</div>
        <input class="spk" placeholder="Participant ID (3 letters, e.g. ABC)" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="3">
        <div class="row">
          <div class="seg lg"><button data-lang="ja">日本語</button><button data-lang="en">English</button></div>
          <span class="grow"></span><span class="muted">Participant view</span>
          <span class="switch"><input type="checkbox" class="pv"><i></i></span>
        </div>
        <div class="row"><button class="ghost small ident">Identify</button><button class="ghost small disarm" hidden>Disarm</button><button class="danger small rm" hidden>Remove</button>
          <span class="muted grow info" style="text-align:right"></span></div>
      </div>
    </div>`;
  const dev = wrap.querySelector(".dev"), head = wrap.querySelector(".devhead"), panel = wrap.querySelector(".devpanel");
  let justSwiped = false;
  head.onclick = () => {
    if (justSwiped) return;
    const o = !open.has(d.id);
    if (o) open.add(d.id); else open.delete(d.id);
    panel.hidden = !o; dev.classList.toggle("open", o);
  };
  for (const b of wrap.querySelectorAll(".pos .chip")) b.onclick = () => send({ type: "assign", id: d.id, label: b.dataset.pos });
  wrap.querySelector(".lbl").onchange = (e) => { const v = e.target.value.replace(/[^A-Za-z0-9_-]+/g, ""); if (v) send({ type: "assign", id: d.id, label: v }); else e.target.value = d.label || ""; };
  wrap.querySelector(".spk").onchange = (e) => {
    const v = cleanParticipantId(e.target.value);
    if (isParticipantId(v) || !e.target.value.trim()) { e.target.value = v; send({ type: "assign", id: d.id, speaker: v }); }
    else {   // keep the current ID; only an emptied field clears it
      show("Participant ID must be three letters.", "err", 5000);
      e.target.value = state.devices.find((x) => x.id === d.id)?.speaker || "";
    }
  };
  for (const b of wrap.querySelectorAll(".lg button")) b.onclick = () => send({ type: "lang", id: d.id, lang: b.dataset.lang });
  wrap.querySelector(".pv").onchange = (e) => send({ type: "view", id: d.id, participant: e.target.checked });
  wrap.querySelector(".ident").onclick = () => send({ type: "identify", id: d.id });
  wrap.querySelector(".disarm").onclick = () => send({ type: "disarm", id: d.id });
  wrap.querySelector(".rm").onclick = () => send({ type: "remove", id: d.id });

  // swipe left to remove an offline device
  let sx = null, dx = 0, swiping = false;
  head.addEventListener("pointerdown", (e) => {
    if (!wrap.dataset.offline) return;
    sx = e.clientX; dx = 0; swiping = false;
  });
  dev.addEventListener("pointermove", (e) => {
    if (sx == null) return;
    dx = e.clientX - sx;
    if (!swiping && Math.abs(dx) > 8) { swiping = true; dev.setPointerCapture(e.pointerId); wrap.classList.add("swiping"); dev.style.transition = "none"; }
    if (swiping) dev.style.transform = `translateX(${Math.min(0, dx)}px)`;
  });
  const endSwipe = () => {
    if (sx == null) return;
    const remove = swiping && dx < -90;
    if (swiping) { justSwiped = true; setTimeout(() => (justSwiped = false), 80); }
    sx = null; dev.style.transition = "transform .18s";
    if (remove) { dev.style.transform = "translateX(-110%)"; setTimeout(() => send({ type: "remove", id: d.id }), 150); }
    else { dev.style.transform = ""; wrap.classList.remove("swiping"); }
  };
  dev.addEventListener("pointerup", endSwipe);
  dev.addEventListener("pointercancel", endSwipe);

  rows.set(d.id, wrap);
  return wrap;
}

function flagsFor(d, s) {
  const f = [];
  if (!d.online) f.push(["offline", "bad"]);
  else {
    if (!d.armed) f.push(["not armed", "warn"]);
    if (!s && needsId(d)) f.push(["no participant ID", "warn"]);
    if (d.hidden) f.push(["background", "bad"]);
    if (d.armed && d.ctx !== "running") f.push([`audio ${d.ctx}`, "bad"]);
    if (d.armed && d.quiet) f.push(["quiet", "warn"]);
    if (d.rot_on) f.push(d.rot_ok ? ["✓ turned", "ok"] : ["not turned", "warn"]);
    if (d.camera === "on") f.push(["cam", ""]);
    else if (d.camera === "error") f.push(["camera error", "bad"]);
    if (state.build && d.build !== state.build && d.kind !== "loopback") f.push(["old page", "bad"]);
    if (d.kind === "loopback") f.push(["laptop loopback", ""]);
    if (d.ai_speaking) f.push(["AI speaking", "ok"]);
    if (d.problem) f.push(["error", "bad"]);
    if (s && d.armed && !s.members.includes(d.label)) f.push(["not in session", "warn"]);
    if (d.up_left_mb > 0.3) {   // upload of the take(s) still on the iPad: percent, speed and the time left at that speed
      const eta = d.up_eta_s == null ? "" : d.up_eta_s < 60 ? ` · ~${Math.ceil(d.up_eta_s)}s` : ` · ~${Math.ceil(d.up_eta_s / 60)} min`;
      f.push([`upload ${d.up_pct ?? 0}% · ${d.up_left_mb.toFixed(1)} MB left${d.up_mbs != null ? ` · ${d.up_mbs.toFixed(1)} MB/s` : ""}${eta}`, d.up_left_mb > 50 ? "warn" : ""]);
    } else if (d.backlog_s > 1.5) f.push([`upload ${d.backlog_s.toFixed(0)}s`, ""]);
  }
  return f;
}

function updateRow(wrap, d, s) {
  const flags = flagsFor(d, s);
  const st = flags.some(([, c]) => c === "bad") ? "bad" : flags.some(([, c]) => c === "warn") ? "warn" : d.recording ? "rec" : "ok";
  wrap.dataset.offline = d.online ? "" : "1";
  wrap.querySelector(".dot").className = `dot ${st}`;
  wrap.querySelector(".title").textContent = d.label || "?";
  wrap.querySelector(".who").textContent = d.speaker || "";
  const db = d.level_db ?? -120, bar = wrap.querySelector(".meter > div");
  bar.style.width = d.armed && d.online ? `${Math.max(0, Math.min(100, (db + 60) * (100 / 60)))}%` : "0%";
  bar.classList.toggle("hot", (d.peak_db ?? -120) > -1);
  const fl = wrap.querySelector(".devflags");
  fl.replaceChildren(...flags.map(([t, c]) => Object.assign(document.createElement("span"), { className: `flag ${c}`, textContent: t })));
  if (d.recording && d.emotion) fl.prepend(Object.assign(document.createElement("span"), { className: "emoji", textContent: emoji(d.emotion) }));

  const o = open.has(d.id);
  wrap.querySelector(".devpanel").hidden = !o;
  wrap.querySelector(".dev").classList.toggle("open", o);
  for (const b of wrap.querySelectorAll(".pos .chip")) { b.classList.toggle("on", b.dataset.pos === d.label); b.disabled = !!d.recording; }
  const lbl = wrap.querySelector(".lbl");
  if (document.activeElement !== lbl) lbl.value = d.label || "";
  lbl.disabled = !!d.recording;
  const spk = wrap.querySelector(".spk");
  if (document.activeElement !== spk) spk.value = d.speaker || "";
  spk.disabled = !!d.recording;
  for (const b of wrap.querySelectorAll(".lg button")) { b.classList.toggle("on", b.dataset.lang === (d.lang === "en" ? "en" : "ja")); b.disabled = !d.online; }
  const pv = wrap.querySelector(".pv");
  pv.checked = !!d.participant; pv.disabled = !d.online;
  wrap.querySelector(".ident").hidden = !d.online;
  const da = wrap.querySelector(".disarm");
  da.hidden = !(d.online && d.armed);
  da.disabled = !!d.recording || !!s;  // never while a session is running
  wrap.querySelector(".rm").hidden = d.online;
  wrap.querySelector(".info").textContent = [
    d.sample_rate ? `${(d.sample_rate / 1000).toFixed(1)} kHz · ${d.channels} ch` : null,
    d.rtt_ms != null ? `${d.rtt_ms.toFixed(0)} ms` : null,
    d.problem || null,
  ].filter(Boolean).join(" · ");
}

function staleWarnings() {
  const out = [];
  // An old server can't stamp pages, so every page would look "old". Say what is actually wrong.
  if (!state.build) return ["The server is running old code — stop it (Ctrl+C in its terminal) and run python server.py again."];
  if (state.server_stale) out.push("server.py changed since the server started — stop it (Ctrl+C) and run python server.py again.");
  if (BUILD !== state.build) out.push("This admin page is out of date — reload it.");
  const old = state.devices.filter((d) => d.online && d.build !== state.build && d.kind !== "loopback").map((d) => d.label);
  if (old.length) out.push(`Out-of-date recorder page on: ${old.join(", ")} — reload that iPad's page (close the tab if it persists).`);
  return out;
}

// ---------------- render ----------------
function render() {
  const warn = staleWarnings();
  $("stale").hidden = !warn.length;
  $("stale").textContent = warn.join("  ");
  const u = state.update;
  $("update").hidden = !u;
  if (u) $("update").textContent = `Update available: ${u.behind} new commit${u.behind === 1 ? "" : "s"}${u.latest ? ` — “${u.latest}”` : ""}. On the server run git pull, then restart it.`;
  $("conn").className = `dot ${ws.readyState === 1 ? "ok" : "bad"}`;

  const s = state.session;
  $("schedule").hidden = !state.scheduleEnabled || !!s;
  if (state.scheduleEnabled && !s) {
    if (lastTake !== state.last_session && $("controlKey").value) {
      $("booking").value = "";
      showResults();
    }
    lastTake = state.last_session;
    updateAssignments();
  }
  const recording = s?.state === "recording";
  const stopping = s?.state === "stopping";
  const devs = state.devices;
  const online = devs.filter((d) => d.online);

  // hero
  const hero = $("heroState"), sub = $("heroSub");
  const issues = s ? [] : preflight();
  if (recording) {
    const now = clock.serverNow() ?? state.server_ms;
    hero.textContent = `● ${fmt((now - s.started_at) / 1000)}`; hero.className = "rec";
    if (s.minutes) hero.textContent += " / " + fmt(s.minutes * 60);
    sub.textContent = `${s.members.length} ${s.members.length === 1 ? "device" : "devices"}`;
  } else if (stopping) {
    hero.textContent = "Saving…"; hero.className = "";
    sub.textContent = `${s.finished.length} of ${s.members.length} uploaded`;
  } else if (!online.length) {
    hero.textContent = "No devices"; hero.className = "";
    sub.textContent = state.last_session ? `last: ${state.last_session}` : "";
  } else if (issues.length) {
    hero.textContent = `${issues.length} to fix`; hero.className = "warn";
    sub.textContent = issues.slice(0, 3).join(" · ") + (issues.length > 3 ? ` +${issues.length - 3}` : "");
  } else {
    hero.textContent = "Ready"; hero.className = "ok";
    sub.textContent = state.last_session ? `last: ${state.last_session}` : "";
  }
  $("hero").classList.toggle("rec", recording);
  $("sessName").textContent = s ? (s.name || s.id) : "";

  $("setup").hidden = !!s;
  for (const b of $("mode").querySelectorAll("button")) b.classList.toggle("on", b.dataset.mode === mode);
  $("slideStart").hidden = !!s;
  $("slideStop").hidden = !recording;
  if (!stopBusy) $("slideStop").querySelector(".label").textContent = "Slide to stop";
  $("live").hidden = !recording;
  if (stopping) stoppingSince ??= Date.now(); else stoppingSince = null;
  $("force").hidden = !(stoppingSince && Date.now() - stoppingSince > 15000);

  // AI agent: setup choice + live card
  for (const b of $("aiScen").querySelectorAll("button")) b.classList.toggle("on", b.dataset.ai === aiScen);
  $("aiAgent").hidden = !(aiScen === "room" || aiScen === "laptop");
  const sel = $("aiProvider"), agents = state.ai_agents || [];
  sel.hidden = aiScen !== "api";
  const want = agents.map((a) => `${a.key}:${a.ready}`).join(",");
  if (sel.dataset.sig !== want) {
    sel.dataset.sig = want;
    const keep = sel.value || localStorage.getItem("aiProvider") || "";
    sel.replaceChildren(...agents.map((a) => new Option(`${a.title}${a.ready ? "" : " (no API key)"}`, a.key)));
    if (agents.some((a) => a.key === keep)) sel.value = keep;
  }
  $("aiHint").hidden = aiScen === "none";
  $("aiHint").textContent = AI_HINT[aiScen] || "";
  const sAi = s?.ai, st = state.ai_status;
  $("aiCard").hidden = !(sAi && sAi.scenario !== "none");
  if (sAi && sAi.scenario !== "none") {
    $("aiName").textContent = `· ${sAi.agent || sAi.provider || ""} (${{ room: "room mic", laptop: "laptop loopback", api: "API" }[sAi.scenario]})`;
    const api = sAi.scenario === "api";
    const aiDev = devs.find((d) => d.label === sAi.device);
    const label = api && st ? st.state : aiDev?.ai_speaking ? "speaking" : aiDev?.online ? "recording" : "offline";
    $("aiState").textContent = label;
    $("aiState").className = `flag ${label === "error" || label === "offline" ? "bad" : label === "speaking" ? "ok" : ""}`;
    $("aiLast").textContent = api && st?.last_ai ? `AI: “${st.last_ai}”` : "";
    $("aiHeard").textContent = api && st?.last_heard ? `Heard: “${st.last_heard}”` : "";
    $("aiErr").textContent = api && st?.error ? st.error : "";
    $("aiMuteRow").hidden = $("aiBtns").hidden = !(api && recording);
    $("aiMute").checked = !!st?.muted;
  }

  // all speaker iPads
  const spk = online.filter((d) => isSpk(d.label));
  $("group").hidden = !spk.length;
  if (spk.length) {
    $("pvAll").checked = spk.every((d) => d.participant);
    $("rotAll").checked = !!state.rotate;
    const armedN = spk.filter((d) => d.armed).length;
    $("armCount").textContent = `${armedN} of ${spk.length} armed`;
    $("disarmAll").hidden = armedN === 0;
    $("disarmAll").disabled = !!s;
    const langs = new Set(spk.map((d) => (d.lang === "en" ? "en" : "ja")));
    for (const b of $("langAll").querySelectorAll("button")) b.classList.toggle("on", langs.size === 1 && langs.has(b.dataset.lang));
  }

  // devices
  $("empty").hidden = devs.length > 0;
  const sorted = [...devs].sort((a, b) => posRank(a.label) - posRank(b.label) || String(a.label).localeCompare(String(b.label)));
  const seen = new Set();
  sorted.forEach((d, i) => {
    seen.add(d.id);
    const wrap = rows.get(d.id) || makeRow(d);
    updateRow(wrap, d, s);
    const host = $("devices");
    if (host.children[i] !== wrap) host.insertBefore(wrap, host.children[i] || null);
  });
  for (const [id, wrap] of rows) if (!seen.has(id)) { wrap.remove(); rows.delete(id); open.delete(id); }
}

setInterval(() => clock.ping(ws), 2000);
connect();
