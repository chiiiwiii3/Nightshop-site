/* Installable app + lock-screen alerts (Web Push). Exposes window.nightshopPwa. */
const VAPID_PUBLIC_KEY = "BFsjnxSrEUlVHC5-RySJwjLb9feks9cYTzdUx-0FvSqJpaJysVL7Ch9srsBncFeDRQu1VAbPUyL6saOaKpbJr8M";

const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let installEvent = null, registration = null;
const panels = [];

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").then(r => { registration = r; refresh(); }).catch(e => console.warn("Service worker failed:", e));
}
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvent = e; refresh(); });
addEventListener("appinstalled", () => { installEvent = null; refresh(); });

const b64 = s => { const p = "=".repeat((4 - s.length % 4) % 4); const r = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(r, c => c.charCodeAt(0)); };
const key = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const pushOK = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function sheet() {
  let el = document.querySelector("#install-sheet");
  if (!el) {
    el = document.createElement("div");
    el.id = "install-sheet"; el.className = "sheet"; el.hidden = true;
    el.innerHTML = '<div class="sheet-card" role="dialog" aria-modal="true"><button type="button" class="sheet-close" aria-label="Close">×</button><h2>INSTALL THE APP</h2><div class="install-steps"></div></div>';
    el.addEventListener("click", e => { if (e.target === el || e.target.closest(".sheet-close")) el.hidden = true; });
    document.body.append(el);
  }
  return el;
}
async function openInstall() {
  if (installEvent) {
    installEvent.prompt();
    try { await installEvent.userChoice; } catch { /* ignore */ }
    installEvent = null; refresh(); return;
  }
  const el = sheet();
  el.querySelector(".install-steps").innerHTML = isIOS
    ? '<ol class="small"><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (square with an arrow).</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open <b>Lu’s Lounge</b> from your Home Screen and sign in there. Alerts only work from the Home Screen app on iPhone.</li></ol>'
    : '<ol class="small"><li>Open the browser menu <b>⋮</b> (top right in Chrome).</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li><li>Open <b>Lu’s Lounge</b> from your home screen.</li></ol>';
  el.hidden = false;
}

const footerBtn = () => document.querySelector("#install-btn");
function refresh() {
  const b = footerBtn();
  if (b) b.hidden = standalone();
  panels.forEach(fn => fn());
}
document.addEventListener("click", e => { if (e.target.closest("#install-btn")) openInstall(); });
if (document.readyState !== "loading") refresh(); else addEventListener("DOMContentLoaded", refresh);

async function current() {
  if (!("serviceWorker" in navigator)) return null;
  try { return await (await navigator.serviceWorker.ready).pushManager.getSubscription(); } catch { return null; }
}

async function enable(supabase) {
  if (!pushOK()) throw new Error(isIOS && !standalone() ? "On iPhone, install the app to your Home Screen first, then turn alerts on inside it." : "This browser can't receive alerts.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Notifications are blocked. Allow them in your phone's settings for this app, then try again.");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  const want = b64(VAPID_PUBLIC_KEY);
  if (sub && sub.options?.applicationServerKey && key(sub.options.applicationServerKey) !== VAPID_PUBLIC_KEY) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
  const j = sub.toJSON();
  const { error } = await supabase.rpc("register_push", { p_endpoint: sub.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
  if (error) {
    console.error("register_push failed:", error);
    throw new Error("Alerts aren't set up on the server yet (the owner needs to run the alert setup). " + (error.message || ""));
  }
  try { localStorage.setItem("ns-alerts", "on"); } catch { /* storage blocked */ }       // once on, they stay on until the person turns them off
}
async function disable(supabase) {
  try { localStorage.setItem("ns-alerts", "off"); } catch { /* storage blocked */ }
  const sub = await current();
  if (sub) { try { await supabase.rpc("unregister_push", { p_endpoint: sub.endpoint }); } catch { /* ignore */ } await sub.unsubscribe(); }
}
// Alerts stay on at all times once turned on: signing out, being kicked out or reopening the app never turns them off.
// Only "Turn alerts off" does. Each time the app opens, this quietly re-registers the phone if it dropped off.
let keeping = false;
async function keepOn(supabase) {
  if (keeping) return; keeping = true;
  try {
    if (!pushOK() || Notification.permission !== "granted") return;
    const sub = await current();
    let pref = null; try { pref = localStorage.getItem("ns-alerts"); } catch { /* ignore */ }
    if (pref === null && sub) { pref = "on"; try { localStorage.setItem("ns-alerts", "on"); } catch { /* ignore */ } }   // turned on before this update
    if (pref === "on") await enable(supabase);
  } catch (e) { console.warn("keepOn:", e && e.message); }
  finally { keeping = false; }
}
async function release() { /* intentionally does nothing now: alerts are not turned off by signing out */ }

function mountPanel(el, { supabase, toast }) {
  if (!el) return;
  el.hidden = false;
  const draw = async () => {
    const sub = await current();
    const on = Boolean(sub) && Notification.permission === "granted";
    let msg;
    if (standalone()) msg = "📲 App installed.";
    else if (isIOS) msg = "📲 Add this to your Home Screen to install it. (Required for alerts on iPhone.)";
    else msg = installEvent ? "📲 You can install this as an app." : "📲 Install it from your browser menu for a full-screen app.";
    const alerts = !pushOK()
      ? (isIOS && !standalone() ? "🔕 Lock-screen alerts need the Home Screen app on iPhone." : "🔕 Lock-screen alerts aren't supported in this browser.")
      : Notification.permission === "denied" ? "🔕 Alerts are blocked in your phone settings."
      : on ? "🔔 Lock-screen alerts are ON for this phone." : "🔕 Lock-screen alerts are off.";
    el.innerHTML = '<h2>APP &amp; ALERTS</h2><p class="app-state">' + msg + '</p><p class="app-state">' + alerts + '</p><div class="app-row">' +
      (standalone() ? "" : '<button type="button" class="ghost" data-app="install">Install the app</button>') +
      (pushOK() ? (on ? '<button type="button" class="ghost" data-app="off">Turn alerts off</button>' : '<button type="button" data-app="on">Turn on lock-screen alerts</button>') : "") +
      "</div>";
  };
  el.addEventListener("click", async e => {
    const btn = e.target.closest("[data-app]"); if (!btn) return;
    btn.disabled = true;
    try {
      if (btn.dataset.app === "install") await openInstall();
      if (btn.dataset.app === "on") { await enable(supabase); toast("Lock-screen alerts are on for this phone. 🔔"); }
      if (btn.dataset.app === "off") { await disable(supabase); toast("Alerts turned off for this phone."); }
    } catch (err) { toast(err.message || "That didn't work.", "alert"); }
    draw();
  });
  panels.push(draw); draw();
}

/* Invitation link (?invite=1): in a normal browser, show an install screen first. */
function inviteGate() {
  let invited = false;
  try { invited = new URLSearchParams(location.search).get("invite") === "1"; } catch { /* ignore */ }
  if (!invited || standalone()) return;
  const el = document.createElement("div");
  el.id = "invite-gate"; el.className = "invite-gate";
  const steps = isIOS
    ? '<ol class="small"><li>Tap the <b>Share</b> button (square with an arrow). Use <b>Safari</b> if you opened this in another app.</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open <b>Lu’s Lounge</b> from your Home Screen. Come back here only to add it.</li></ol>'
    : '<p class="small" id="gate-help">Tap the button below to add it to your home screen.</p>';
  el.innerHTML = '<div class="gate-card"><div class="crest">♛</div><h1>LU’S LOUNGE</h1><p class="small">You\'re invited. Add the app to your phone to come in.</p>' + steps +
    (isIOS ? "" : '<button type="button" id="gate-install" class="order-go">📲 ADD TO HOME SCREEN</button>') +
    (isIOS ? "" : '<button type="button" class="ghost" id="gate-skip">Continue in browser</button>') + '</div>';   // iPhones: Home Screen only, no browser option
  document.body.append(el);
  const close = () => { el.remove(); try { history.replaceState(null, "", location.pathname); } catch { /* ignore */ } };
  el.querySelector("#gate-skip")?.addEventListener("click", close);
  el.querySelector("#gate-install")?.addEventListener("click", async () => {
    if (installEvent) { installEvent.prompt(); try { await installEvent.userChoice; } catch { /* ignore */ } installEvent = null; close(); }
    else el.querySelector("#gate-help").textContent = "Open your browser menu (⋮) and tap Install app or Add to Home screen.";
  });
  addEventListener("appinstalled", close);
}
if (document.readyState !== "loading") inviteGate(); else addEventListener("DOMContentLoaded", inviteGate);

window.nightshopPwa = { mountPanel, release, openInstall, keepOn };

/* the close button is painted into the corner of every pop-up frame: tapping that corner closes it */
document.addEventListener("click", e => {
  const card = e.target.classList && e.target.classList.contains("sheet-card") ? e.target : null;
  if (!card) return;
  const r = card.getBoundingClientRect();
  if (e.clientX > r.right - 48 && e.clientY < r.top + 44) card.querySelector(".sheet-close")?.click();
});

/* ---------- Shadow: optional disguise for the home-screen icon (per phone; the member chooses it) ---------- */
(() => {
  const KEY = "lulounge-disguise";
  const head = document.head, manifestLink = document.querySelector('link[rel="manifest"]');
  const originalManifest = manifestLink ? manifestLink.getAttribute("href") : "";
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } };
  const setLink = (rel, href, sizes) => {
    document.querySelectorAll(`link[rel="${rel}"]`).forEach(l => l.remove());
    const l = document.createElement("link"); l.rel = rel; l.href = href; if (sizes) l.sizes = sizes; head.append(l);
  };
  const setMeta = (name, content) => { let m = document.querySelector(`meta[name="${name}"]`); if (!m) { m = document.createElement("meta"); m.name = name; head.append(m); } m.content = content; };
  const tellWorker = name => { try { caches.open("nightshop-prefs").then(c => c.put("/alert-name", new Response(name || ""))); } catch { /* ignore */ } };   // the alert uses this name
  function apply() {
    const d = read(); tellWorker(d && d.name ? d.name : "");
    if (!d || !d.name || !d.i512) return;
    document.title = d.name;
    setMeta("apple-mobile-web-app-title", d.name);
    setLink("apple-touch-icon", d.apple || d.i192 || d.i512); setLink("icon", d.i192 || d.i512);
    const base = new URL("./", location.href).href;
    const manifest = { id: base, name: d.name, short_name: d.name.slice(0, 12), start_url: base, scope: base, display: "standalone", orientation: "portrait", background_color: "#05070d", theme_color: "#080b19",
      icons: [{ src: d.i192, sizes: "192x192", type: "image/png", purpose: "any" }, { src: d.i512, sizes: "512x512", type: "image/png", purpose: "any" }] };
    if (manifestLink) manifestLink.href = URL.createObjectURL(new Blob([JSON.stringify(manifest)], { type: "application/manifest+json" }));
  }
  function restore() {
    try { localStorage.removeItem(KEY); } catch { /* ignore */ }
    tellWorker("");
    document.title = "Lu’s Lounge"; setMeta("apple-mobile-web-app-title", "Lu’s Lounge");
    setLink("apple-touch-icon", "./icons/apple-touch-icon.png"); setLink("icon", "./icons/icon-192.png");
    if (manifestLink) manifestLink.href = originalManifest;
  }
  const PRESETS = [
    { id: "calc", name: "Calculator", glyph: "🧮", bg: "#2b2b30" }, { id: "notes", name: "Notes", glyph: "📝", bg: "#f2c94c" },
    { id: "weather", name: "Weather", glyph: "⛅", bg: "#3a8dde" }, { id: "clock", name: "Clock", glyph: "🕐", bg: "#111114" },
    { id: "cal", name: "Calendar", glyph: "📅", bg: "#e5484d" }, { id: "music", name: "Music", glyph: "🎵", bg: "#c2379b" }
  ];
  function draw(size, paint) { const c = document.createElement("canvas"); c.width = c.height = size; const x = c.getContext("2d"); paint(x, size); return c.toDataURL("image/png"); }
  const presetIcon = (p, size) => draw(size, (x, s) => { x.fillStyle = p.bg; x.fillRect(0, 0, s, s); x.font = Math.round(s * 0.58) + 'px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(p.glyph, s / 2, s * 0.54); });
  async function fileIcon(file, size) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("That picture can't be read.")); i.src = url; });
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      return draw(size, (x, s) => x.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, s, s));
    } finally { URL.revokeObjectURL(url); }
  }
  const abs = u => new URL(u, location.href).href;
  const blankIcon = size => draw(size, () => {});                        // fully transparent
  const keepIcons = () => ({ i512: abs("./icons/icon-512.png"), i192: abs("./icons/icon-192.png"), apple: abs("./icons/apple-touch-icon.png") });
  function save(name, i512, i192, apple) { try { localStorage.setItem(KEY, JSON.stringify({ name: String(name).trim().slice(0, 20), i512, i192, apple: apple || "" })); } catch { throw new Error("This phone won't let the app save that."); } apply(); }
  /* hand the chosen disguise to the browser: the page carries it in its address so a fresh browser tab (separate storage on iPhone) can show it */
  const BLANK = "\u2800";
  const small = src => new Promise(ok => { const i = new Image(); i.onload = () => { const c = document.createElement("canvas"); c.width = c.height = 180; c.getContext("2d").drawImage(i, 0, 0, 180, 180); ok(c.toDataURL("image/jpeg", 0.85)); }; i.onerror = () => ok(""); i.src = src; });
  async function goAdd() {
    const d = read(); if (!d) return false;
    const mode = d.name === BLANK ? "none" : String(d.i512).startsWith("http") ? "keep" : "img";
    const payload = { n: d.name, m: mode, i: mode === "img" ? await small(d.i192 || d.i512) : "" };
    const url = new URL("./", location.href).href + "#dg=" + encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify(payload)))));
    if (!standalone()) { if (installEvent) { await openInstall(); } else { showAddSteps(d.name); } return true; }          // already in a browser
    if (window.NightshopNative && window.NightshopNative.openBrowser) { window.NightshopNative.openBrowser(url); return true; }
    const left = Date.now();
    if (isIOS) location.href = "x-safari-" + url;
    else location.href = "intent://" + url.replace(/^https?:\/\//, "") + "#Intent;scheme=https;package=com.android.chrome;end";
    setTimeout(async () => {                                                                                         // still here: the phone refused, so hand over the link instead
      if (document.hidden || Date.now() - left < 1200) return;
      try { await navigator.clipboard.writeText(url); } catch { /* ignore */ }
      alert("Link copied. Open " + (isIOS ? "Safari" : "Chrome") + ", paste it in the address bar, and follow the steps there.");
    }, 1600);
    return true;
  }
  function showAddSteps(name) {
    const el = sheet(); const label = name === BLANK ? "your icon" : "“" + String(name).replace(/[<>&]/g, "") + "”";
    el.querySelector(".install-steps").innerHTML = isIOS
      ? '<ol class="small"><li>Tap the <b>Share</b> button (square with an arrow) at the bottom of Safari.</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open ' + label + ' from your home screen. You can delete the old icon.</li></ol>'
      : '<ol class="small"><li>Tap the browser menu <b>⋮</b> (top right).</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li><li>Open ' + label + ' from your home screen. You can remove the old icon.</li></ol>';
    el.hidden = false;
  }
  function receive() {                                                                                                // arriving from the app with a disguise in the address
    const m = /^#dg=(.+)$/.exec(location.hash); if (!m) return;
    try {
      const d = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(m[1])))));
      if (d.m === "none") save(BLANK, blankIcon(512), blankIcon(192), blankIcon(180));
      else if (d.m === "keep") { const k = keepIcons(); save(d.n, k.i512, k.i192, k.apple); }
      else if (d.i) save(d.n, d.i, d.i, d.i);
      history.replaceState(null, "", location.pathname + location.search);
      if (!standalone()) setTimeout(() => showAddSteps(d.n), 400);
    } catch { /* bad link: ignore */ }
  }
  window.nightshopDisguise = { read, apply, restore, save, PRESETS, presetIcon, fileIcon, blankIcon, keepIcons, goAdd };
  const DISGUISE_ON = false;                                      // switched off for now; any disguise saved earlier is cleared
  if (DISGUISE_ON) { apply(); receive(); } else restore();
})();

/* light deterrent against casual snooping: no long-press/right-click menu outside text fields, no view-source or devtools shortcuts.
   This only stops casual poking; real protection is the server rules, since a website's code is always visible to its visitors. */
(() => {
  const typing = t => t && t.closest && t.closest("input, textarea, [contenteditable]");
  document.addEventListener("contextmenu", e => { if (!typing(e.target)) e.preventDefault(); });
  document.addEventListener("keydown", e => {
    const k = String(e.key || "").toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (k === "f12" || (mod && e.shiftKey && ["i", "j", "c"].includes(k)) || (mod && ["u", "s"].includes(k))) e.preventDefault();
  });
})();
