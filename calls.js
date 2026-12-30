/* In-app voice and video calls over wifi or mobile data (WebRTC). No phone numbers are used or shown.
   Signalling goes through two small database tables (calls, call_ice) that only the member and the owner can read. */
const ICE = { iceServers: [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  { urls: ["turn:openrelay.metered.ca:80", "turn:openrelay.metered.ca:443", "turns:openrelay.metered.ca:443?transport=tcp"], username: "openrelayproject", credential: "openrelayproject" }   // free public relay; swap for your own later
] };
const RING_MS = 55000, FRESH_MS = 58000;

export function initCalls({ supabase, me, isOwner, nameOf, toast }) {
  const mySide = isOwner ? "owner" : "member";
  let cur = null, ringTimer = 0, tone = null;
  const $ = s => document.querySelector(s);

  document.body.insertAdjacentHTML("beforeend", `
    <div id="call-ui" class="call-ui" hidden>
      <video id="call-remote" autoplay playsinline></video>
      <video id="call-local" autoplay playsinline muted></video>
      <div class="call-info"><div class="call-ava" aria-hidden="true">👤</div><b id="call-name"></b><small id="call-status"></small></div>
      <div class="call-btns">
        <button type="button" id="call-mute" aria-label="Mute microphone">🎙️</button>
        <button type="button" id="call-spk" aria-label="Speaker on or off">🔈</button>
        <button type="button" id="call-cam" aria-label="Turn camera on or off">📷</button>
        <button type="button" id="call-end" class="end" aria-label="Hang up">📞</button>
      </div>
    </div>
    <div id="call-sure" class="call-ui call-incoming" hidden>
      <div class="call-info"><div class="call-ava" aria-hidden="true">👤</div><b id="call-sure-name"></b><small id="call-sure-kind"></small></div>
      <div class="call-btns call-sure-btns"><button type="button" id="call-sure-no" class="end" aria-label="Cancel">✕</button><button type="button" id="call-sure-yes" class="ok" aria-label="Call">📞</button></div>
      <p class="call-sure-lbl"><span>Cancel</span><span>Call</span></p>
    </div>
    <div id="call-in" class="call-ui call-incoming" hidden>
      <div class="call-info"><div class="call-ava" aria-hidden="true">👤</div><b id="call-in-name"></b><small id="call-in-kind"></small></div>
      <div class="call-btns"><button type="button" id="call-decline" class="end" aria-label="Decline">✕</button><button type="button" id="call-accept" class="ok" aria-label="Answer">📞</button></div>
    </div>`);
  const ui = $("#call-ui"), inc = $("#call-in"), remote = $("#call-remote"), local = $("#call-local");

  /* ---------- tones ---------- */
  function ring(on) {
    try { clearInterval(tone && tone.t); tone && tone.ctx && tone.ctx.close(); } catch { /* ignore */ }
    tone = null; try { navigator.vibrate && navigator.vibrate(0); } catch { /* ignore */ }
    if (!on) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)(); tone = { ctx };
      const beep = () => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 480; g.gain.value = 0.15; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.5); try { navigator.vibrate && navigator.vibrate([400, 200, 400]); } catch { /* ignore */ } };
      ctx.resume && ctx.resume(); beep(); tone.t = setInterval(beep, 2200);
    } catch { /* silent ring */ }
  }

  /* ---------- shared bits ---------- */
  const status = t => { $("#call-status").textContent = t; };
  async function media(kind) {
    try { return await navigator.mediaDevices.getUserMedia({ audio: true, video: kind === "video" ? { facingMode: "user" } : false }); }
    catch { toast(kind === "video" ? "Allow the camera and microphone to make video calls." : "Allow the microphone to make calls.", "alert"); return null; }
  }
  function build(call) {
    const pc = new RTCPeerConnection(ICE), remoteStream = new MediaStream();
    cur = { id: call.id || null, call, side: call.side, pc, stream: null, polls: [], lastIce: 0, queued: [], started: 0, ended: false, camOn: call.kind === "video" };
    pc.ontrack = e => { e.streams[0] ? (remote.srcObject = e.streams[0]) : remoteStream.addTrack(e.track); if (!remote.srcObject) remote.srcObject = remoteStream; remote.play && remote.play().catch(() => {}); };
    pc.onicecandidate = e => { if (!e.candidate) return; const row = { side: cur.side, cand: e.candidate.toJSON() }; if (cur.id) sendIce(row); else cur.queued.push(row); };
    pc.onconnectionstatechange = () => {
      if (!cur) return;
      if (pc.connectionState === "connected") { cur.started = cur.started || Date.now(); ui.classList.add("live"); tick(); }
      if (pc.connectionState === "failed") { toast("The call could not connect. Try again, ideally on wifi.", "alert"); finish("ended"); }
    };
    return pc;
  }
  const sendIce = row => supabase.from("call_ice").insert({ call_id: cur.id, side: row.side, cand: row.cand }).then(() => {}, () => {});
  function tick() {
    if (!cur || !cur.started) return; clearTimeout(cur.tt);
    const s = Math.floor((Date.now() - cur.started) / 1000); status(String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0")); cur.tt = setTimeout(tick, 1000);
  }
  function showCall(name, kind) {
    $("#call-name").textContent = name; status("Calling… tap red to cancel"); ui.hidden = false; ui.classList.toggle("video", kind === "video"); ui.classList.remove("live");
    $("#call-cam").hidden = kind !== "video"; $("#call-mute").textContent = "🎙️";
    speaker(kind === "video", true);                                              // voice calls start at the ear, video calls start on speaker
  }
  /* speaker or earpiece. The app (APK) switches the phone itself; in a browser it is best effort: iPhone/Android Chrome may not let a web page choose. */
  let spkOn = false;
  async function speaker(on, quiet) {
    spkOn = on; const b = $("#call-spk"); b.textContent = on ? "🔊" : "🔈"; b.classList.toggle("on", on);
    let did = false;
    try { if (window.NightshopNative && window.NightshopNative.setSpeaker) { window.NightshopNative.setSpeaker(on); did = true; } } catch { /* ignore */ }
    try { if (navigator.audioSession) { navigator.audioSession.type = on ? "playback" : "play-and-record"; did = true; } } catch { /* ignore */ }
    try {
      if (remote.setSinkId && navigator.mediaDevices.enumerateDevices) {
        const outs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audiooutput");
        const want = outs.find(d => on ? /speaker/i.test(d.label) : /ear|handset|receiver|phone/i.test(d.label) && !/speaker/i.test(d.label));
        if (want) { await remote.setSinkId(want.deviceId); did = true; }
      }
    } catch { /* ignore */ }
    if (!did && !quiet) toast("This phone's browser can't switch it. Use the volume or speaker control on your phone.", "");
  }
  $("#call-spk").addEventListener("click", () => speaker(!spkOn, false));
  function attachLocal(stream, kind) { cur.stream = stream; local.srcObject = stream; local.hidden = kind !== "video"; stream.getTracks().forEach(t => cur.pc.addTrack(t, stream)); }
  async function pullIce() {
    if (!cur || !cur.id) return;
    const other = cur.side === "caller" ? "callee" : "caller";
    const { data } = await supabase.from("call_ice").select("id,cand").eq("call_id", cur.id).eq("side", other).gt("id", cur.lastIce).order("id", { ascending: true });
    for (const r of data || []) { cur.lastIce = Math.max(cur.lastIce, r.id); if (cur.pc.remoteDescription) { try { await cur.pc.addIceCandidate(r.cand); } catch { /* late or duplicate */ } } else { cur.lastIce = r.id - 1; break; } }
  }
  function finish(newStatus) {
    if (!cur || cur.ended) return; const c = cur; c.ended = true; cur = null;
    clearTimeout(ringTimer); clearTimeout(c.tt); c.polls.forEach(clearInterval); ring(false);
    try { c.stream && c.stream.getTracks().forEach(t => t.stop()); } catch { /* ignore */ }
    try { c.pc.close(); } catch { /* ignore */ }
    remote.srcObject = null; local.srcObject = null; ui.hidden = true; inc.hidden = true; ui.classList.remove("live", "video");
    if (c.id && newStatus) supabase.from("calls").update({ status: newStatus, updated_at: new Date().toISOString() }).eq("id", c.id).in("status", ["ringing", "active"]).then(() => {}, () => {});
  }

  /* ---------- placing a call ---------- */
  function sure(label, kind) {                                       // "Call Lu’s Lounge?" so a stray tap never rings anyone
    return new Promise(done => {
      const box = $("#call-sure"); $("#call-sure-name").textContent = label || "Call"; $("#call-sure-kind").textContent = kind === "video" ? "Start a video call?" : "Start a voice call?";
      const end = ok => { box.hidden = true; $("#call-sure-yes").onclick = $("#call-sure-no").onclick = null; done(ok); };
      $("#call-sure-yes").onclick = () => end(true); $("#call-sure-no").onclick = () => end(false); box.hidden = false;
    });
  }
  async function start(memberId, kind, label) {
    if (cur) return;
    if (!await sure(label, kind)) return;
    if (!navigator.mediaDevices || !window.RTCPeerConnection) { toast("This phone's browser can't make calls.", "alert"); return; }
    const stream = await media(kind); if (!stream) return;
    build({ kind, side: "caller" }); showCall(label || "Calling", kind); attachLocal(stream, kind);
    try {
      await cur.pc.setLocalDescription(await cur.pc.createOffer());
      const { data, error } = await supabase.from("calls").insert({ member_id: memberId, caller: mySide, kind, offer: cur.pc.localDescription.toJSON() }).select("id").single();
      if (error || !data) throw error || new Error("no call");
      cur.id = data.id; cur.queued.splice(0).forEach(sendIce);
      // an alert for the other side (and a line in the chat, like a call log)
      const note = kind === "video" ? "🎥 Video call" : "📞 Voice call";
      await supabase.from("messages").insert(isOwner ? { customer_id: memberId, message: "📣DM", reply: note, replied_at: new Date().toISOString(), owner_read_at: new Date().toISOString() } : { customer_id: me.id, message: note });
    } catch (e) { console.error(e); toast("The call could not start.", "alert"); finish(null); return; }
    const c = cur;
    ringTimer = setTimeout(() => { if (cur === c && !c.started) { toast("No answer.", ""); finish("missed"); } }, RING_MS);
    c.polls.push(setInterval(async () => {
      if (cur !== c) return;
      const { data } = await supabase.from("calls").select("status,answer").eq("id", c.id).maybeSingle();
      if (!data || cur !== c) return;
      if (data.answer && !c.pc.remoteDescription) { try { await c.pc.setRemoteDescription(data.answer); status("Connecting…"); } catch (e) { console.error(e); } }
      if (data.status === "declined") { toast("Declined.", ""); finish(null); return; }
      if (data.status === "ended" || data.status === "missed") { if (c.started) toast("Call ended.", ""); finish(null); return; }
      pullIce();
    }, 1000));
  }

  /* ---------- receiving a call ---------- */
  let offered = null;
  async function checkIncoming() {
    if (cur || offered || document.hidden) return;
    const since = new Date(Date.now() - FRESH_MS).toISOString();
    let q = supabase.from("calls").select("id,member_id,kind,offer,created_at").eq("status", "ringing").eq("caller", isOwner ? "member" : "owner").gt("created_at", since).order("created_at", { ascending: false }).limit(1);
    if (!isOwner) q = q.eq("member_id", me.id);
    const { data } = await q; const call = data && data[0]; if (!call || cur || offered) return;
    offered = call; $("#call-in-name").textContent = isOwner ? await nameOf(call.member_id) : "Lu’s Lounge";
    $("#call-in-kind").textContent = call.kind === "video" ? "Incoming video call" : "Incoming voice call"; inc.hidden = false; ring(true);
    offered.watch = setInterval(async () => {                                   // caller gave up?
      const { data: row } = await supabase.from("calls").select("status").eq("id", call.id).maybeSingle();
      if (!offered || offered.id !== call.id) return;
      if (!row || row.status !== "ringing") dismissOffer();
    }, 1500);
  }
  function dismissOffer() { if (!offered) return; clearInterval(offered.watch); offered = null; inc.hidden = true; ring(false); }
  $("#call-decline").addEventListener("click", () => { if (!offered) return; const id = offered.id; dismissOffer(); supabase.from("calls").update({ status: "declined", updated_at: new Date().toISOString() }).eq("id", id).eq("status", "ringing").then(() => {}, () => {}); });
  $("#call-accept").addEventListener("click", async () => {
    if (!offered) return; const call = offered; dismissOffer();
    const stream = await media(call.kind); if (!stream) { supabase.from("calls").update({ status: "declined" }).eq("id", call.id).then(() => {}, () => {}); return; }
    build({ id: call.id, kind: call.kind, side: "callee" }); showCall(isOwner ? await nameOf(call.member_id) : "Lu’s Lounge", call.kind); status("Connecting…"); attachLocal(stream, call.kind);
    const c = cur;
    try {
      await c.pc.setRemoteDescription(call.offer);
      await c.pc.setLocalDescription(await c.pc.createAnswer());
      const { error } = await supabase.from("calls").update({ answer: c.pc.localDescription.toJSON(), status: "active", updated_at: new Date().toISOString() }).eq("id", call.id).eq("status", "ringing");
      if (error) throw error;
    } catch (e) { console.error(e); toast("The call could not connect.", "alert"); finish(null); return; }
    c.polls.push(setInterval(async () => {
      if (cur !== c) return;
      const { data } = await supabase.from("calls").select("status").eq("id", c.id).maybeSingle();
      if (!data || cur !== c) return;
      if (data.status === "ended" || data.status === "missed" || data.status === "declined") { if (c.started) toast("Call ended.", ""); finish(null); return; }
      pullIce();
    }, 1000));
  });

  /* ---------- in-call buttons ---------- */
  $("#call-end").addEventListener("click", () => finish("ended"));
  $("#call-mute").addEventListener("click", () => { if (!cur || !cur.stream) return; const t = cur.stream.getAudioTracks()[0]; if (!t) return; t.enabled = !t.enabled; $("#call-mute").textContent = t.enabled ? "🎙️" : "🔇"; });
  $("#call-cam").addEventListener("click", () => { if (!cur || !cur.stream) return; const t = cur.stream.getVideoTracks()[0]; if (!t) return; t.enabled = !t.enabled; $("#call-cam").textContent = t.enabled ? "📷" : "🚫"; local.hidden = !t.enabled; });

  setInterval(checkIncoming, 1500); setTimeout(checkIncoming, 600);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkIncoming(); });
  window.addEventListener("beforeunload", () => finish("ended"));
  return { start, busy: () => Boolean(cur) };
}
