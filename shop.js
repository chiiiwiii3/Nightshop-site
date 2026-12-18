import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase-client.js";
import { checkDevice } from "./device.js";
import { initCalls } from "./calls.js";

const root = document.querySelector("#shop-app");
const { data: { user } } = await supabase.auth.getUser();
if (!user || !root) throw new Error("Member session unavailable");
async function kickedOut() {                                       // another phone signed in: this one is signed out
  try { sessionStorage.setItem("ns-idle", "other"); } catch { /* ignore */ }
  try { await supabase.auth.signOut(); } catch { /* ignore */ }
  location.reload();
}
const ownerEarly = (await supabase.from("profiles").select("is_owner").eq("id", user.id).maybeSingle()).data?.is_owner === true;   // the owner is never signed out automatically
if (!ownerEarly && await checkDevice(user.id) === "other") { await kickedOut(); throw new Error("This account is signed in on another phone."); }
const deviceWatch = async () => { if (!ownerEarly && !document.hidden && await checkDevice(user.id) === "other") kickedOut(); };
async function clearAlerts() {                                    // you're looking at the app: take the old alerts (and the icon count) off the phone
  try { const reg = await navigator.serviceWorker?.getRegistration(); const list = reg?.getNotifications ? await reg.getNotifications() : []; list.forEach(n => n.close()); } catch { /* ignore */ }
  try { navigator.clearAppBadge?.(); } catch { /* ignore */ }
}
clearAlerts();
document.addEventListener("visibilitychange", () => { if (!document.hidden) clearAlerts(); });
window.addEventListener("focus", clearAlerts);
setInterval(() => { if (!document.hidden) clearAlerts(); }, 5000);
setInterval(deviceWatch, 20000);
document.addEventListener("visibilitychange", deviceWatch);
window.addEventListener("focus", deviceWatch);

const { data: profile, error: profileError } = await supabase.from("profiles")
  .select("display_name,is_owner,access_enabled,avatar,created_at").eq("id", user.id).single();
if (profileError || !profile) {
  console.error("Profile load failed:", profileError);
  throw new Error("Could not load your member profile. Ask the owner to check your account.");
}
if (!profile.access_enabled) {
  await supabase.auth.signOut();
  throw new Error("Your membership is not active. Please contact the owner.");
}
const isOwner = Boolean(profile.is_owner);

/* ---------- helpers ---------- */
const $ = selector => root.querySelector(selector);
const $$ = selector => [...root.querySelectorAll(selector)];
const calls = initCalls({ supabase, me: user, isOwner, toast,
  nameOf: async id => { const { data } = await supabase.from("profiles").select("display_name,username").eq("id", id).maybeSingle(); return data?.display_name || data?.username || "A member"; } });
const safe = value => { const el = document.createElement("span"); el.textContent = value ?? ""; return el.innerHTML; };
const money = value => "$" + Number(value || 0).toFixed(2);
const when = value => new Date(value).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const cls = value => String(value || "").replace(/[^a-z]/gi, "").toLowerCase();
const STATUS_LABEL = { pending: "Waiting", confirmed: "Confirmed ✅", denied: "Denied", waitlisted: "Waitlist ⏳", done: "Done ✅", cancelled: "Cancelled" };
const statusLabel = status => STATUS_LABEL[cls(status)] || safe(status);

/* pop-up notice; pass onClick to make it tappable (it jumps straight to the conversation) */
function toast(text, kind = "info", onClick) {
  const el = document.createElement("div");
  el.className = "toast " + kind + (onClick ? " tap" : "");
  const label = document.createElement("span");
  label.textContent = text;
  el.append(label);
  if (onClick) {
    const hint = document.createElement("small");
    hint.textContent = "Tap to open ›";
    el.append(hint);
    el.setAttribute("role", "button");
    el.tabIndex = 0;
    const go = () => { el.remove(); onClick(); };
    el.addEventListener("click", go);
    el.addEventListener("keydown", event => { if (event.key === "Enter") go(); });
  }
  $("#toasts")?.append(el);
  try { navigator.vibrate?.(kind === "alert" ? [120, 60, 120] : 50); } catch { /* not supported */ }
  setTimeout(() => el.remove(), onClick ? 12000 : 7000);
}
function flash(el) {
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.add("flash");
  setTimeout(() => el.classList.remove("flash"), 2200);
}

/* in-app confirm box (the browser's own box would show the website address instead of "Shadowman") */
function ask(text, okLabel = "OK") {
  return new Promise(resolve => {
    const el = document.createElement("div");
    el.className = "sheet"; el.style.zIndex = 400;
    el.innerHTML = '<div class="sheet-card" role="alertdialog" aria-modal="true" style="--c:#ffd98a"><h2>🕴️ SHADOWMAN</h2><p class="ask-text"></p><div class="app-row"><button type="button" class="ghost" data-a="no">Cancel</button><button type="button" data-a="yes"></button></div></div>';
    el.querySelector(".ask-text").textContent = text;
    el.querySelector('[data-a="yes"]').textContent = okLabel;
    const done = v => { el.remove(); resolve(v); };
    el.addEventListener("click", e => { const a = e.target.closest("[data-a]"); if (a) done(a.dataset.a === "yes"); else if (e.target === el) done(false); });
    document.body.append(el);
    el.querySelector('[data-a="no"]').focus();
  });
}

/* redraw a list only when it changed, and keep whatever the person is typing in it (the app refreshes every 15 seconds) */
function patch(el, html) {
  if (!el || el.__html === html) return;
  const drafts = new Map(); let focusKey = null, caret = 0;
  el.querySelectorAll("[data-draft]").forEach(field => {
    if (field.value) drafts.set(field.dataset.draft, field.value);
    if (document.activeElement === field) { focusKey = field.dataset.draft; caret = field.selectionStart ?? field.value.length; }
  });
  el.innerHTML = html; el.__html = html;
  el.querySelectorAll("[data-draft]").forEach(field => {
    if (drafts.has(field.dataset.draft)) field.value = drafts.get(field.dataset.draft);
    if (field.dataset.draft === focusKey) { field.focus({ preventScroll: true }); try { field.setSelectionRange(caret, caret); } catch { /* not a text field */ } }
  });
}

const tabsMarkup = (id, a, b, c) => `<div class="tabs" id="${id}"><button type="button" data-tab="active" class="on">${a} <span class="count" id="${id}-count-active">0</span></button><button type="button" data-tab="history">${b} <span class="count" id="${id}-count-history">0</span></button>${c ? `<button type="button" data-tab="balances">${c}</button>` : ""}</div>`;

/* ---------- the menu: three floating holograms ---------- */
const ITEMS = [
  { id: "ice",  icon: "❄️", name: "Honeydrippers", detail: "Frozen Kool-Aid ice cups with candy and/or fruit", kind: "amount", color: "mint",  spot: { l: 9, t: 33.7, w: 6, h: 11 } },
  { id: "tea",  icon: "🌴", name: "Herbal teas",   detail: "Small or Big · choose a bundle",                    kind: "tea",    color: "green", spot: { l: 17, t: 33.2, w: 6, h: 11 } },
  { id: "shot", icon: "⚕️", name: "Herbal shots",  detail: "Small or Medium · priced per shot glass",           kind: "shot",   color: "gold",  spot: { l: 25, t: 32.4, w: 6, h: 11 } }
];
const COLORS = { mint: "#8dffe6", green: "#38ff7a", gold: "#ffd36a" };
/* stock is kept per option: ice, tea_small, tea_big, shot_small, shot_medium (each "ok" | "low" | "out") */
const STOCK = [
  { key: "ice", item: "ice", label: "❄️ Honeydrippers" },
  { key: "tea_small", item: "tea", size: "Small", label: "🌴 Herbal teas · Small" },
  { key: "tea_big", item: "tea", size: "Big", label: "🌴 Herbal teas · Big" },
  { key: "shot_small", item: "shot", size: "Small", label: "⚕️ Herbal shots · Small" },
  { key: "shot_medium", item: "shot", size: "Medium", label: "⚕️ Herbal shots · Medium" }
];

const ownerOrdersMarkup = isOwner ? `
    ${tabsMarkup("owner-tabs", "Active", "History", "💵 Balances")}
    <h3 id="owner-orders-title">INCOMING ORDERS</h3>
    <div id="owner-hist-tools" class="ms-tools" hidden><button type="button" class="ghost" data-oh="old">🗑 Delete older than 30 days</button><button type="button" class="ghost" data-oh="all">🗑 Clear all history</button></div>
    <div id="owner-orders" class="stack">Loading…</div>
    <div id="owner-balances" hidden></div>` : "";
const ownerMessagesMarkup = isOwner ? `
    ${tabsMarkup("msg-tabs", "Open", "History")}
    <h3 id="owner-messages-title">CUSTOMER MESSAGES</h3>
    <div id="owner-messages" class="stack">Loading…</div>` : "";
const ownerControlsMarkup = isOwner ? `
    <h3>SHOP LIGHTS</h3>
    <button id="toggle-shop" class="lights-btn" type="button">💡 LIGHTS</button>
    <p class="muted small">Blue lights = shop open. Red lights = shop closed. Members see the change within seconds.</p>
    <h3>INVITE MEMBERS</h3>
    <p class="muted small">Show this to someone and have them scan it with their camera, or tap Share. It opens an install screen first, so they get the app on their Home Screen.</p>
    <div class="invite-box"><img id="invite-qr" src="./icons/invite-qr.svg" alt="Scan to join Lu’s Lounge" width="200" height="200"></div>
    <div class="app-row"><button type="button" id="invite-share">📤 Share invite</button><button type="button" class="ghost" id="invite-copy">Copy link</button></div>
    <p class="muted small" id="invite-note" aria-live="polite"></p>
    <h3>INVENTORY</h3>
    <p class="muted small">Low: the hologram blinks red but people can still order. Out: the hologram disappears and nobody can order it.</p>
    <div id="inv-rows" class="inv-rows">${STOCK.map(row => `<div class="inv-row" data-inv="${row.key}"><b>${row.label}</b><div class="inv-btns"><button type="button" data-level="ok" class="on">In stock</button><button type="button" data-level="low">Low</button><button type="button" data-level="out">Out</button></div></div>`).join("")}</div>
    <p id="inv-status" class="small" aria-live="polite"></p>
    <h3>ADD A MEMBER</h3>
    <p class="muted small">Make a one-time invite code (good for 7 days, one person), or make the account yourself for someone who has no phone service.</p>
    <button type="button" id="mem-invite" class="lights-btn">🎟 NEW INVITE CODE</button>
    <div id="mem-code" class="mem-code" hidden></div>
    <p class="muted small" style="margin-top:14px">Or create the account now. Give them the username and temporary password; they can change it in their profile.</p>
    <input id="mem-user" placeholder="Username (3–24 letters or numbers)" maxlength="24" autocomplete="off" autocapitalize="off">
    <input id="mem-pass" placeholder="Temporary password (6+ characters)" maxlength="128" autocomplete="off">
    <button type="button" id="mem-create" class="ghost">Create account</button>
    <p id="mem-status" class="small" aria-live="polite"></p>
    <h3>AUTO-CLOSE</h3>
    <p class="muted small">Close the shop by itself at a set time on the days you pick. If you open it by hand after the closing time, it stays open until the next closing time.</p>
    <label class="sch-master"><input type="checkbox" id="sch-enabled"> Auto-close is on</label>
    <div id="sch-days" class="sch-days"></div>
    <div class="app-row"><button type="button" class="ghost" id="sch-all">Same time every day</button><button type="button" id="sch-save">Save schedule</button></div>
    <p id="sch-status" class="small" aria-live="polite"></p>
    <h3>EXTERIOR ARTWORK</h3>
    <p class="muted small">Replace the storefront picture from your phone Gallery. JPG, PNG, or WebP · up to 15 MB.</p>
    <input id="exterior-upload" type="file" accept="image/jpeg,image/png,image/webp">
    <p id="exterior-upload-status" aria-live="polite"></p>
    <h3>LOUNGE PAINTING</h3>
    <p class="muted small">Pick a picture for the Florida frame by the bathroom door. It is cropped to fit the frame for you. A tall picture works best.</p>
    <input id="painting-upload" type="file" accept="image/jpeg,image/png,image/webp">
    <div class="app-row"><button type="button" class="ghost" id="painting-reset">Put the gator back</button></div>
    <p id="painting-status" aria-live="polite"></p>` : "";
const ownerTabsMarkup = isOwner ? '<div class="tabs pf-top" id="pf-top"><button type="button" data-pane="me" class="on">👤 Profile</button><button type="button" data-pane="orders">🧾 Orders</button><button type="button" data-pane="members" id="msg-pane-btn">👥 Members</button><button type="button" data-pane="controls">⚙ Controls</button></div>' : "";
const ownerMembersMarkup = isOwner ? `
    <h3 id="owner-help-title" hidden>HELP REQUESTS · FROM OUTSIDE</h3>
    <div id="owner-help" class="stack" hidden></div>
    <h3>MEMO BOARD</h3>
    <p class="muted small">Post a notice that shows on every member's profile, like holiday hours.</p>
    <form id="memo-form" autocomplete="off"><textarea name="body" id="memo-body" maxlength="600" rows="3" placeholder="Write a notice for all members…" required></textarea><button type="submit" class="lights-btn">📌 POST TO ALL MEMBERS</button></form>
    <p id="memo-status" class="small" aria-live="polite"></p>
    <div id="memo-list" class="stack"></div>
    <h3>MEMBERS <span class="count" id="mem-count">0</span></h3>
    <p class="muted small">Only you can see this list. Members can only ever see their own profile.</p>
    <div id="mem-list" class="stack">Loading…</div>` : "";
const ownerPanes = isOwner ? `<div class="pf-pane owner-pane" data-pane="members" hidden>${ownerMembersMarkup}</div>`+`<div class="pf-pane owner-pane" data-pane="orders" hidden>${ownerOrdersMarkup}</div><div class="pf-pane owner-pane" data-pane="messages" hidden>${ownerMessagesMarkup}</div><div class="pf-pane owner-pane" data-pane="controls" hidden>${ownerControlsMarkup}</div>` : "";

root.innerHTML = `
<div class="nsx">
  <header class="nsx-top">
    <div class="nsx-actions"><button id="open-profile" class="avatar-btn" type="button" aria-label="Open your profile"></button><span id="shop-pill" class="pill">Checking…</span><button id="sign-out" class="ghost" type="button">Sign out</button></div>
  </header>

  <section class="lounge" aria-label="Lu’s Lounge lounge">
    <div class="lounge-viewport" id="lounge-viewport">
      <div class="lounge-world" id="lounge-world">
        <div class="lounge-copy">
          <img class="lounge-art" src="./art/lounge.jpg" alt="The private lounge: black leather seating, a pool table, a poker table and a glowing Lu’s Lounge sign, a bar and green velvet seating" draggable="false">
          <img class="lounge-painting" alt="" hidden draggable="false">
          ${ITEMS.map(item => `<button type="button" class="spot spot-${item.color}" data-product="${item.id}" aria-label="Order ${item.name}" style="left:${item.spot.l}%;top:${item.spot.t}%;width:${item.spot.w}%;height:${item.spot.h}%"><span class="holo-glyph" aria-hidden="true">${item.icon}</span><span class="spot-ring"></span><span class="spot-tag">${item.icon} ${item.name}</span></button>`).join("")}
          <button type="button" class="spot-profile" data-profile aria-label="Open your profile"><img src="./art/profile-icon.png" alt="" draggable="false"></button>
          <button type="button" class="spot-help" data-help aria-label="Questions and answers: how to use the lounge"><span class="help-q">?</span></button>
          <button type="button" class="spot-door" data-bath aria-label="Open the bathroom window" style="left:68.7%;top:27.8%;width:6.8%;height:22.6%"><span class="spot-ring"></span></button>
        </div>
        <div class="lounge-copy">
          <img class="lounge-art" src="./art/lounge.jpg" alt="The private lounge: black leather seating, a pool table, a poker table and a glowing Lu’s Lounge sign, a bar and green velvet seating" draggable="false">
          <img class="lounge-painting" alt="" hidden draggable="false">
          ${ITEMS.map(item => `<button type="button" class="spot spot-${item.color}" data-product="${item.id}" aria-label="Order ${item.name}" style="left:${item.spot.l}%;top:${item.spot.t}%;width:${item.spot.w}%;height:${item.spot.h}%"><span class="holo-glyph" aria-hidden="true">${item.icon}</span><span class="spot-ring"></span><span class="spot-tag">${item.icon} ${item.name}</span></button>`).join("")}
          <button type="button" class="spot-profile" data-profile aria-label="Open your profile"><img src="./art/profile-icon.png" alt="" draggable="false"></button>
          <button type="button" class="spot-help" data-help aria-label="Questions and answers: how to use the lounge"><span class="help-q">?</span></button>
          <button type="button" class="spot-door" data-bath aria-label="Open the bathroom window" style="left:68.7%;top:27.8%;width:6.8%;height:22.6%"><span class="spot-ring"></span></button>
        </div>
        <div class="lounge-copy">
          <img class="lounge-art" src="./art/lounge.jpg" alt="The private lounge: black leather seating, a pool table, a poker table and a glowing Lu’s Lounge sign, a bar and green velvet seating" draggable="false">
          <img class="lounge-painting" alt="" hidden draggable="false">
          ${ITEMS.map(item => `<button type="button" class="spot spot-${item.color}" data-product="${item.id}" aria-label="Order ${item.name}" style="left:${item.spot.l}%;top:${item.spot.t}%;width:${item.spot.w}%;height:${item.spot.h}%"><span class="holo-glyph" aria-hidden="true">${item.icon}</span><span class="spot-ring"></span><span class="spot-tag">${item.icon} ${item.name}</span></button>`).join("")}
          <button type="button" class="spot-profile" data-profile aria-label="Open your profile"><img src="./art/profile-icon.png" alt="" draggable="false"></button>
          <button type="button" class="spot-help" data-help aria-label="Questions and answers: how to use the lounge"><span class="help-q">?</span></button>
          <button type="button" class="spot-door" data-bath aria-label="Open the bathroom window" style="left:68.7%;top:27.8%;width:6.8%;height:22.6%"><span class="spot-ring"></span></button>
        </div>
      </div>
    </div>
    <button class="look look-left" id="look-left" type="button" aria-label="Look left">‹</button>
    <button class="look look-right" id="look-right" type="button" aria-label="Look right">›</button>
    <div class="closed-veil" id="closed-veil" hidden><b>THE LOUNGE IS CLOSED</b><span>You can still check your orders in your profile and message the shadow through the bathroom door.</span></div>
  </section>




  <div class="sheet tour-sheet" id="tour-sheet" hidden>
    <div class="sheet-card tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title" style="--c:#e9b93a">
      <button type="button" class="sheet-close" id="tour-close" aria-label="Skip the tour">×</button>
      <img class="shadow-head" src="./art/shadowman.jpg" alt="The shadow" draggable="false">
      <h2 id="tour-title"></h2>
      <p id="tour-text" class="tour-text"></p>
      <div class="tour-dots" id="tour-dots" aria-hidden="true"></div>
      <div class="app-row"><button type="button" class="ghost" id="tour-back">Back</button><button type="button" id="tour-next">Next</button></div>
      <button type="button" class="ghost tour-extra" id="tour-extra" hidden></button>
    </div>
  </div>
  <div class="sheet tour-sheet" id="help-sheet" hidden>
    <div class="sheet-card tour-card" role="dialog" aria-modal="true" aria-labelledby="help-title" style="--c:#e9b93a">
      <button type="button" class="sheet-close" id="help-close" aria-label="Close">×</button>
      <img class="shadow-head small" src="./art/shadowman.jpg" alt="The shadow" draggable="false">
      <h2 id="help-title">Ask the shadow</h2>
      <p class="muted small">Tap a question.</p>
      <div id="help-list" class="faq"></div>
      <button type="button" class="ghost" id="help-replay">▶ Replay the tutorial</button>
    </div>
  </div>
  <div class="sheet tour-sheet profile-sheet" id="member-sheet" hidden>
    <div class="sheet-card pf-card tour-card" role="dialog" aria-modal="true" aria-labelledby="ms-name" style="--c:#e9b93a">
      <button type="button" class="sheet-close" id="ms-close" aria-label="Close">×</button>
      <div class="ms-body">
      <div class="pf-avatar ms-avatar" id="ms-avatar"></div>
      <h2 id="ms-name"></h2>
      <p class="muted small" id="ms-sub"></p>
      <p id="ms-balance" class="ms-balance"></p>
      <div class="ms-calls"><button type="button" class="ghost" id="ms-call-voice">📞 Call</button><button type="button" class="ghost" id="ms-call-video">🎥 Video call</button></div>
      <div class="tabs" id="ms-tabs"><button type="button" data-mstab="profile" class="on">👤 Profile</button><button type="button" data-mstab="msgs">💬 Messages <span class="count" id="ms-msg-count">0</span></button></div>
      <div id="ms-pane-profile">
        <h3 class="ms-h">RECENT ORDERS</h3>
        <div id="ms-orders" class="pf-ledger"></div>
      </div>
      <div id="ms-pane-msgs" hidden><div class="ms-tools"><button type="button" class="ghost" data-ms-act="done">✅ Close open messages</button><button type="button" class="ghost" data-ms-act="old">🗑 Clear older than 30 days</button><button type="button" class="ghost" data-ms-act="all">🗑 Clear all messages</button><button type="button" class="ghost" data-ms-act="cleared" id="ms-cleared">👁 Show cleared</button></div><div id="ms-chat"></div></div>
      </div>
      <div class="ms-foot" hidden>
      <div class="reply-chip" id="ms-chip" hidden><span></span><button type="button" aria-label="Cancel reply">✕</button></div>
      <form id="ms-form" autocomplete="off"><input type="file" accept="image/*" id="ms-file" hidden><textarea id="ms-text" rows="3" maxlength="1000" placeholder="Send a direct message to this member…" required></textarea><div class="ms-send"><button type="button" class="photo-btn" id="ms-photo" aria-label="Send a picture or GIF">📷</button><button type="submit" class="lights-btn">💬 SEND MESSAGE</button></div></form>
      <p id="ms-status" class="small" aria-live="polite"></p>
      </div>
    </div>
  </div>
  <div class="sheet" id="order-sheet" hidden>
    <div class="sheet-card" role="dialog" aria-modal="true" aria-labelledby="order-title">
      <button type="button" class="sheet-close" id="order-close" aria-label="Close">×</button>
      <div class="sheet-holo"><span id="order-glyph" aria-hidden="true"></span></div>
      <h2 id="order-title"></h2>
      <p id="order-detail" class="muted"></p>
      <div id="order-options"></div>
      <label for="order-msg">Message with your order (optional)</label>
      <textarea id="order-msg" rows="2" maxlength="400" placeholder="Anything the owner should know…"></textarea>
      <p class="order-total">TOTAL <b id="order-total">$0.00</b></p>
      <button type="button" id="place-order" class="order-go">ORDER NOW</button>
      <p id="order-note" aria-live="polite" class="small"></p>
    </div>
  </div>
  <div class="sheet" id="thread-sheet" hidden>
    <div class="sheet-card" style="--c:var(--accent)" role="dialog" aria-modal="true" aria-labelledby="thread-title">
      <button type="button" class="sheet-close" id="thread-close" aria-label="Close">×</button>
      <h2 id="thread-title">ORDER CHAT</h2>
      <p id="thread-sum" class="muted"></p>
      <p id="thread-status-line"></p>
      <div id="thread-choose" hidden><button type="button" class="ghost" id="thread-choose-btn">🚚 Delivery or 🤝 meet up?</button></div>
      <div id="thread-log" class="chat"></div>
      <form id="thread-form" class="msg-bar"><input id="thread-input" maxlength="600" placeholder="Add directions or change your order…" autocomplete="off" required><button type="submit" aria-label="Send">➤</button></form>
      <p id="thread-note" aria-live="polite" class="small"></p>
      <p id="thread-closed" class="muted small" hidden>✅ This order is complete, so the chat is closed.</p>
    </div>
  </div>
  <div class="sheet" id="fulfil-sheet" hidden>
    <div class="sheet-card" role="dialog" aria-modal="true" aria-labelledby="fulfil-title">
      <button type="button" class="sheet-close" id="fulfil-close" aria-label="Close">×</button>
      <h2 id="fulfil-title">ORDER SENT ✅</h2>
      <p id="fulfil-sum" class="muted"></p>
      <div id="fulfil-choices">
        <label>How do you want to get it?</label>
        <div class="fulfil-choices"><button type="button" data-fulfil="delivery">🚚<br>DELIVERY</button><button type="button" data-fulfil="meetup">🤝<br>MEET UP</button></div>
        <button type="button" class="ghost" id="fulfil-later">Decide later</button>
      </div>
      <form id="delivery-form" hidden>
        <label for="delivery-text">Address and any info</label>
        <textarea id="delivery-text" rows="4" maxlength="700" placeholder="Street, apt / unit, gate code, name to ask for, best time…" required></textarea>
        <button type="submit" class="order-go">SEND WITH ORDER</button>
        <button type="button" class="ghost" id="delivery-back">Back</button>
      </form>
      <p id="fulfil-note" aria-live="polite" class="small"></p>
    </div>
  </div>
  <div class="sheet" id="bath-sheet" hidden>
    <div class="sheet-card" style="--c:#ffd98a" role="dialog" aria-modal="true" aria-labelledby="bath-title">
      <button type="button" class="sheet-close" id="bath-close" aria-label="Close">×</button>
      <div class="bath-art" role="img" aria-label="The bathroom: black marble and gold, a stall door ajar and a shadowy figure in a hat watching from inside"></div>
      <div class="bath-chat">
      <h2 id="bath-title">THE BATHROOM</h2>
      <p class="muted small">Someone is watching from the stall. Messages and photos now go through your profile.</p>
      <input type="file" accept="image/*" id="photo-file" hidden>
      <button type="button" class="pf-btn" id="bath-to-msgs">💬 Message me through your profile</button>
      <form id="message-form" hidden><input id="member-message"><p id="message-note"></p></form>
      <button type="button" class="ghost" id="clear-chat" hidden>🗑 Delete my conversation with the shadow</button>
      <div id="message-history" class="stack" hidden></div>
      </div>
    </div>
  </div>
  <div class="sheet profile-sheet" id="profile-sheet" hidden>
    <div class="sheet-card pf-card" role="dialog" aria-modal="true" aria-label="Your profile">
      <button type="button" class="sheet-close" id="profile-close" aria-label="Close profile">✕</button>
      ${ownerTabsMarkup}
      <div class="pf-pane" data-pane="me"><div class="pf-grid" id="pf-grid" data-screen="home">
        <div class="pf-left">
          <section class="pf-box pf-me" data-s="home">
            <div class="pf-avatar" id="pf-avatar"></div>
            <div class="pf-name" id="pf-name"></div>
            <button type="button" class="pf-btn" id="pf-photo">📷 Add Profile Photo</button>
            <input type="file" id="pf-file" accept="image/*" hidden>
          </section>
          <section class="pf-box pf-memo" id="pf-memo-box" data-s="home" hidden>
            <h3><span class="pf-ico">📌</span> Memo board</h3>
            <div id="pf-memos" class="pf-memos"></div>
          </section>
          <section class="pf-box pf-balance" id="pf-balance-box" data-s="home">
            <h3>Balance</h3>
            <div class="pf-money"><span class="pf-coin">$</span><div><b id="pf-due">$0.00</b><small id="pf-due-note">No Balance Due</small></div></div>
            <div id="pf-ledger" class="pf-ledger"></div>
          </section>
          <button type="button" class="pf-btn pf-close" id="pf-close2" hidden>✕ Close Profile</button>
        </div>
        <div class="pf-right">
          <section class="pf-box pf-settings" data-s="settings">
            <h3><span class="pf-ico">⚙</span> Settings</h3>
            <button type="button" class="pf-row" data-pf="pw"><span class="pf-ico">🔒</span><span>Change Password</span><i>›</i></button>
            <form class="pf-sub" id="pf-pw" hidden autocomplete="off">
              <input type="password" name="a" placeholder="New password (6+ characters)" minlength="6" maxlength="128" autocomplete="new-password" required>
              <input type="password" name="b" placeholder="Type it again" minlength="6" maxlength="128" autocomplete="new-password" required>
              <button type="submit" class="pf-btn">Save new password</button>
              <p class="pf-note" id="pf-pw-note" aria-live="polite"></p>
            </form>
            <button type="button" class="pf-row" data-pf="pin"><span class="pf-ico">🛡️</span><span>App Lock PIN<small id="pf-pin-state">(For phone security)</small></span><i>›</i></button>
            <div class="pf-sub" id="pf-pin" hidden>
              <form id="pf-pin-form" autocomplete="off">
                <div class="tabs pin-mode" id="pf-pin-mode"><button type="button" data-mode="pin" class="on">6 digits</button><button type="button" data-mode="pattern">Swipe pattern</button></div>
                <div id="pf-cur-pat" hidden><small class="pf-note">Draw your current pattern</small><div class="pat-host" id="pf-pat-cur"></div></div>
                <input type="password" inputmode="numeric" pattern="[0-9]*" name="cur" placeholder="Current PIN" maxlength="6" autocomplete="off" hidden>
                <div id="pf-pin-fields">
                  <input type="password" inputmode="numeric" pattern="[0-9]{6}" name="a" placeholder="New PIN (6 digits)" maxlength="6" minlength="6" autocomplete="off" required>
                  <input type="password" inputmode="numeric" pattern="[0-9]{6}" name="b" placeholder="Type it again" maxlength="6" minlength="6" autocomplete="off" required>
                </div>
                <div id="pf-pat-fields" hidden><small class="pf-note" id="pf-pat-label">Draw a new pattern (connect at least 4 dots)</small><div class="pat-host" id="pf-pat-new"></div></div>
                <button type="submit" class="pf-btn">Save lock</button>
              </form>
              <button type="button" class="pf-btn pf-danger-lite" id="pf-pin-off" hidden>Remove lock</button>
              <p class="pf-note" id="pf-pin-note" aria-live="polite">The lock works on this phone only. Each time you leave the app, it asks for it before letting you back in. Without a lock, leaving the app signs you out.</p>
            </div>
            <button type="button" class="pf-row" data-pf="app"><span class="pf-ico">📲</span><span>App &amp; Alerts</span><i>›</i></button>
            <div class="pf-sub" id="pf-app" hidden><div id="app-panel"></div></div>
            <button type="button" class="pf-row" data-pf="shadow"><span class="pf-ico">🕴️</span><span>Shadow<small>(Disguise &amp; privacy · optional)</small></span><i>›</i></button>
            <div class="pf-sub" id="pf-shadow" hidden>
              <div id="sh-disguise" hidden><!-- disguise is switched off for now: set DISGUISE_ON in pwa.js and remove "hidden" to bring it back -->
              <h4 class="sh-h">Disguise the app icon</h4>
              <p class="pf-note">Optional. Pick a name and picture for the icon on this phone's home screen. Nothing changes unless you save it.</p>
              <label class="pf-note">Icon</label>
              <div class="seg sh-mode" id="sh-mode"><button type="button" data-mode="keep" class="on">Keep my icon</button><button type="button" data-mode="none">Invisible</button><button type="button" data-mode="pic">Pick a picture</button></div>
              <div id="sh-pic-box" hidden>
                <div class="sh-presets" id="sh-presets"></div>
                <button type="button" class="pf-btn" id="sh-upload">🖼 Use my own picture</button><input type="file" id="sh-file" accept="image/*" hidden>
              </div>
              <label class="pf-note" for="sh-name">Name under the icon</label>
              <input id="sh-name" maxlength="20" placeholder="Lu’s Lounge" autocomplete="off">
              <div class="sh-prev"><img id="sh-img" alt=""><b id="sh-label">Lu’s Lounge</b></div>
              <button type="button" class="pf-btn" id="sh-apply">Save disguise</button>
              <button type="button" class="pf-btn" id="sh-go" hidden>➡ Take me there to add it to my home screen</button>
              <button type="button" class="ghost" id="sh-reset">Back to normal</button>
              <p class="pf-note" id="sh-note" aria-live="polite"></p>
              </div>
              <h4 class="sh-h">Privacy on this phone</h4>
              <label class="sh-toggle"><input type="checkbox" id="sh-blank"><span>Blank the app preview when I switch apps</span></label>
              <label class="sh-toggle"><input type="checkbox" id="sh-amts"><span>Hide money amounts until I tap them</span></label>
              <p class="pf-note">Both are off until you turn them on, and they only apply to this phone.</p>
              <h4 class="sh-h">Messages disappear</h4>
              <label class="sh-toggle"><input type="checkbox" id="sh-vanish"><span>Hide my messages 24 hours after they're sent</span></label>
              <p class="pf-note">Only your side is cleared, including your order chats. The shop keeps its own copy, and your orders and balance are not affected.</p>
              <h4 class="sh-h">Hide the icon &amp; secret dial code</h4>
              <div id="sh-native" hidden>
                <p class="pf-note">Choose a secret number. Open the app by dialing it and pressing call, or by dialing <b id="sh-dialfmt">*#*#___#*#*</b>. Both work even when the icon is hidden.</p>
                <input id="sh-code" inputmode="numeric" maxlength="8" placeholder="Your secret number (4–8 digits)" autocomplete="off">
                <button type="button" class="pf-btn" id="sh-code-save">Save my number</button>
                <div id="sh-dialbox" hidden><button type="button" class="pf-btn" id="sh-dialon">📞 Turn on: dial my number, then call</button><p class="pf-note" id="sh-dialstate"></p></div>
                <button type="button" class="pf-btn" id="sh-pin" hidden>📌 Put my disguise on the home screen</button>
                <label class="sh-toggle"><input type="checkbox" id="sh-hide"><span>Hide the app icon on this phone</span></label>
                <p class="pf-note" id="sh-native-note" aria-live="polite"></p>
              </div>
              <p class="pf-note" id="sh-native-off">Android app only. iPhone can't hide the icon or use a dial code.</p>
            </div>
            <button type="button" class="pf-row" data-pf="out"><span class="pf-ico">🚪</span><span>Sign out</span><i>›</i></button>
            <button type="button" class="pf-row pf-del" data-pf="del" id="pf-del-row"><span class="pf-ico">🗑</span><span>Delete Account</span><i>›</i></button>
          </section>
          <section class="pf-box pf-messages" id="pf-msg-box" data-s="msgs">
            <div class="chat-head"><span class="chat-ava" aria-hidden="true">💬</span><div><b>Messages</b><small>Lu’s Lounge</small></div><div class="chat-calls"><button type="button" id="pf-call-voice" aria-label="Voice call">📞</button><button type="button" id="pf-call-video" aria-label="Video call">🎥</button></div></div>
            <button type="button" class="pf-row pf-from" data-pf="msg"><span style="font-size:26px;margin-right:12px" aria-hidden="true">💬</span><span>Messages<small>Tap to open your conversation</small></span><i>›</i></button>
            <div class="pf-sub" id="pf-msg" hidden>
              <div class="tabs pf-tabs" id="pf-msg-tabs"><button type="button" data-ptab="open" class="on">Open <span class="count" id="pf-count-open">0</span></button><button type="button" data-ptab="history">History <span class="count" id="pf-count-history">0</span></button></div>
              <div id="pf-msg-list" class="stack"></div>
              <div class="reply-chip" id="pf-chip" hidden><span></span><button type="button" aria-label="Cancel reply">✕</button></div>
              <form id="pf-msg-form" class="msg-bar" hidden><button type="button" class="photo-btn" data-photo-pick aria-label="Send a photo">📷</button><input id="pf-msg-input" name="message" maxlength="1000" placeholder="Message the owner…" autocomplete="off"><button type="submit" aria-label="Send">➤</button></form>
              <button type="button" class="ghost" id="pf-clear" hidden>🗑 Clear history</button>
              <p class="pf-note" id="pf-msg-note" hidden></p>
              <button type="button" class="pf-btn" id="pf-to-bath" hidden>🚪 See Shadowman</button>
            </div>
          </section>
          <section class="pf-box pf-myorders" data-s="orders">
            <h3><span class="pf-ico">🧾</span> My Orders</h3>
            ${tabsMarkup("my-tabs", "Orders", "History")}
            <div id="order-history" class="stack">Loading…</div>
          </section>
        </div>
      </div>
      <nav class="pf-nav" id="pf-nav" aria-label="Profile sections">
        <button type="button" data-screen="home" class="on"><i aria-hidden="true">🏠</i><span>Home</span></button>
        <button type="button" data-screen="orders"><i aria-hidden="true">🧾</i><span>Orders</span></button>
        <button type="button" data-screen="msgs"><i aria-hidden="true">💬</i><span>Messages</span></button>
        <button type="button" data-screen="settings"><i aria-hidden="true">⚙️</i><span>Settings</span></button>
      </nav></div>
      ${ownerPanes}
    </div>
  </div>
  <div class="toasts" id="toasts" aria-live="polite"></div>
</div>`;

try { window.nightshopPwa?.mountPanel($("#app-panel"), { supabase, toast }); } catch (e) { console.error("App panel failed:", e); }

/* ---------- look around the lounge: drag or swipe, or use the arrows. It stops at each end of the panorama ---------- */
const RATIO = 1672 / 941;
const viewport = $("#lounge-viewport");
const world = $("#lounge-world");
let pan = 0, maxPan = 0, picW = 0, laidOut = false, dragged = false, spinning = null;

function setPan(value) {
  if (!picW) return;
  maxPan = Math.max(0, picW - viewport.clientWidth);
  pan = Math.min(maxPan, Math.max(0, value));                 // never past either end, so the picture's join is never shown
  world.style.transform = "translate3d(" + (-(picW + pan)) + "px,0,0)";   // the middle copy of the picture is the one in view
  $("#look-left").disabled = pan <= 1;
  $("#look-right").disabled = pan >= maxPan - 1;
}
function layout() {
  const vw = viewport.clientWidth;
  if (!vw) return;                                          // shop not on screen yet; the observer below calls us again
  // fill the rest of the first screen; the picture covers it (cropped, never distorted)
  const top = viewport.getBoundingClientRect().top + window.scrollY;
  const target = Math.max(320, Math.round(window.innerHeight - top));
  const height = Math.max(target, vw / RATIO);
  const width = height * RATIO, before = picW;
  viewport.style.height = target + "px";
  world.style.marginTop = (-(height - target) / 2) + "px";
  world.style.width = (width * 3) + "px";
  world.style.height = height + "px";
  world.style.setProperty("--wu", (width / 100) + "px");     // 1% of the picture's width, so the holograms scale with the scene
  picW = width;
  // first view: look at the coffee table and the holograms
  setPan(laidOut ? pan * (width / before) : 0.30 * width - vw / 2);
  laidOut = true;
}
layout();
new ResizeObserver(layout).observe(viewport);               // re-fit whenever the shop appears or the window changes size
window.addEventListener("resize", layout);
window.addEventListener("orientationchange", () => setTimeout(layout, 250));

function spinTo(target, ms = 380) {
  cancelAnimationFrame(spinning);
  const from = pan, t0 = performance.now();
  const step = now => {
    const k = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - k, 3);
    setPan(from + (target - from) * e);
    if (k < 1) spinning = requestAnimationFrame(step);
  };
  spinning = requestAnimationFrame(step);
}
let dragStart = null, last = null, velocity = 0;
viewport.addEventListener("pointerdown", event => {
  cancelAnimationFrame(spinning);
  dragStart = { x: event.clientX, pan, id: event.pointerId };
  last = { x: event.clientX, t: performance.now() }; velocity = 0;
  dragged = false;
});
viewport.addEventListener("pointermove", event => {
  if (!dragStart || event.pointerId !== dragStart.id) return;
  const dx = event.clientX - dragStart.x;
  if (!dragged && Math.abs(dx) > 6) { dragged = true; viewport.setPointerCapture?.(event.pointerId); }
  if (dragged) {
    setPan(dragStart.pan - dx);
    const now = performance.now(), dt = Math.max(1, now - last.t);
    velocity = 0.8 * velocity + 0.2 * ((last.x - event.clientX) / dt); last = { x: event.clientX, t: now };
  }
});
const endDrag = () => {
  const wasDrag = dragged; dragStart = null;
  setTimeout(() => { dragged = false; }, 0);
  if (wasDrag && Math.abs(velocity) > 0.05) {                 // keep gliding after you let go
    let v = velocity * 16, prev = performance.now();
    const glide = now => { const dt = (now - prev) / 16; prev = now; setPan(pan + v * dt); v *= Math.pow(0.94, dt); if (pan <= 0 || pan >= maxPan) v = 0; if (Math.abs(v) > 0.15) spinning = requestAnimationFrame(glide); };
    spinning = requestAnimationFrame(glide);
  }
};
viewport.addEventListener("pointerup", endDrag);
viewport.addEventListener("pointercancel", endDrag);
$("#look-left").addEventListener("click", () => spinTo(pan - viewport.clientWidth * 0.5));
$("#look-right").addEventListener("click", () => spinTo(pan + viewport.clientWidth * 0.5));
window.__spin = { get pan() { return pan; }, set: setPan };   // used by the tests

/* ---------- shop open (blue lights) / closed (red lights) ---------- */
let shopOpen = false, statusKnown = false;
let inventory = {};                                           // { ice|tea|shot: "ok" | "low" | "out" } from the owner
const stockKey = (itemId, size) => STOCK.find(s => s.item === itemId && (!s.size || s.size === size))?.key;
const levelOfKey = key => inventory[key] || "ok";
function itemLevel(itemId) {                                  // the hologram: gone only if every option is out; blinks if any is low or out
  const levels = STOCK.filter(s => s.item === itemId).map(s => levelOfKey(s.key));
  if (levels.every(l => l === "out")) return "out";
  return levels.some(l => l !== "ok") ? "low" : "ok";
}
function setInventory(next) {
  if (!next || typeof next !== "object") return;
  inventory = next; applyTheme();
}
function applyTheme() {
  document.body.classList.toggle("theme-open", shopOpen);
  document.body.classList.toggle("theme-closed", !shopOpen);
  const pill = $("#shop-pill");
  pill.textContent = shopOpen ? "● OPEN" : "● CLOSED";
  pill.className = "pill " + (shopOpen ? "pill-open" : "pill-closed");
  $("#closed-veil").hidden = shopOpen;
  let tint = document.querySelector("#closed-tint");
  if (!tint) { tint = document.createElement("div"); tint.id = "closed-tint"; tint.setAttribute("aria-hidden", "true"); document.body.append(tint); }
  tint.classList.toggle("on", statusKnown && !shopOpen);          // red over the whole screen while the shop is closed
  $$("[data-product]").forEach(button => {
    const level = itemLevel(button.dataset.product);
    button.disabled = !shopOpen || level === "out"; button.hidden = !shopOpen || level === "out";   // out of stock: the hologram disappears
    button.classList.toggle("low", level === "low");                                              // low: it blinks red but can still be ordered
  });
  if (selected && selected.kind === "amount" ? false : selected && itemLevel("tea") === "out" && itemLevel("shot") === "out") closeOrder();
  else if (selected && !$("#order-sheet").hidden) { if (selected.kind !== "amount") for (const k of ["tea", "shot"]) { if (levelOfKey(stockKey(k, opt[k].size)) === "out") { const alt = STOCK.find(x => x.item === k && levelOfKey(x.key) !== "out"); if (alt?.size) opt[k].size = alt.size; else opt[k].qty = 0; } } renderOptions(); }
  if (!shopOpen) closeOrder();
  const lights = $("#toggle-shop");
  if (lights) lights.textContent = shopOpen ? "💡 LIGHTS BLUE · SHOP OPEN — tap to close" : "💡 LIGHTS RED · SHOP CLOSED — tap to open";
}
let lastTick = 0;
async function tickClock() {                                  // the auto-close schedule is applied by the server whenever anyone checks
  if (Date.now() - lastTick < 15000) return;
  lastTick = Date.now();
  try {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 4000);
    const response = await fetch(SUPABASE_URL + "/functions/v1/shop-clock", { method: "POST", headers: { "Content-Type": "application/json", "apikey": SUPABASE_ANON_KEY }, body: "{}", signal: ctl.signal });
    clearTimeout(timer);
    const result = await response.json().catch(() => ({}));
    if (result?.inventory) setInventory(result.inventory);
  } catch { /* the schedule is a bonus; a normal status read follows */ }
}
async function refreshStatus() {
  await tickClock();
  const { data, error } = await supabase.from("shop_status").select("is_open").eq("id", 1).maybeSingle();
  if (error || !data) return;                                 // couldn't read it: keep what we show rather than claim "closed"
  const next = Boolean(data.is_open);
  if (statusKnown && next !== shopOpen && !isOwner) toast(next ? "The lights just turned blue — the shop is open." : "The lights turned red — the shop is closed.");
  shopOpen = next; statusKnown = true;
  applyTheme();
}

/* ---------- ordering ---------- */
let selected = null, opt = {};
const HERBAL = { tea: { icon: "🌴", name: "Herbal teas", price: { Small: 20, Big: 35 }, sizes: [["Small", "Small · $20"], ["Big", "Big · $35"]], per: "bundle" }, shot: { icon: "⚕️", name: "Herbal shots", price: { Small: 5, Medium: 10 }, sizes: [["Small", "Small · $5 each"], ["Medium", "Medium · $10 each"]], per: "shot" } };
const herbalLines = () => ["tea", "shot"].map(k => ({ k, size: opt[k].size, qty: opt[k].qty, each: HERBAL[k].price[opt[k].size], label: HERBAL[k].name + " · " + opt[k].size })).filter(l => l.qty > 0).map(l => ({ ...l, sub: l.each * l.qty }));
function computeOrder() {
  if (selected.kind === "amount") return { item: selected.name + " · spending amount", quantity: 1, total: opt.amount };
  const lines = herbalLines(), total = lines.reduce((n, l) => n + l.sub, 0);
  if (lines.length === 1) return { item: lines[0].label, quantity: lines[0].qty, total };                      // one kind: same as before
  return { item: lines.map(l => l.label + " ×" + l.qty).join(" + "), quantity: 1, total };                     // both: the counts are in the item text
}
const orderLine = o => String(o.item).includes(" + ") ? o.item : o.item + " × " + o.quantity;
function sized(itemId, values) {                              // out sizes are crossed off; low sizes say so but can still be ordered
  return values.map(([value, label]) => { const level = levelOfKey(stockKey(itemId, value)); return [value, label + (level === "out" ? " · OUT" : level === "low" ? " · low" : ""), level === "out"]; });
}
function renderOptions() {
  const seg = (act, values, current) => '<div class="seg">' + values.map(([value, label, off]) =>
    `<button type="button" data-act="${act}" data-v="${value}" class="${String(current) === String(value) ? "on" : ""}${off ? " out" : ""}"${off ? " disabled" : ""}>${label}</button>`).join("") + "</div>";
  const stepper = (minus, text, plus) => `<div class="stepper"><button type="button" data-act="${minus}" aria-label="Less">−</button><output>${text}</output><button type="button" data-act="${plus}" aria-label="More">+</button></div>`;
  let html = "";
  if (selected.kind === "amount") {
    html = "<label>Spending amount (minimum $20, $5 steps)</label>" + stepper("amt-", money(opt.amount), "amt+");
  } else {
    html = '<p class="muted small herbal-hint">Order teas, shots, or both. Set how many of each; the total updates as you go.</p>';
    for (const k of ["tea", "shot"]) {
      const h = HERBAL[k], gone = itemLevel(k) === "out", st = opt[k];
      html += `<div class="herbal-box ${st.qty > 0 ? "on" : ""}${gone ? " gone" : ""}"><h4>${h.icon} ${h.name}${gone ? " · sold out" : ""}</h4>` + (gone ? "" :
        seg("size-" + k, sized(k, h.sizes), st.size) +
        `<div class="herbal-qty"><span>How many ${h.per}s</span>${stepper("q-" + k + "-", String(st.qty), "q-" + k + "+")}</div>` +
        (st.qty > 0 ? `<div class="herbal-sub">${st.qty} × ${money(h.price[st.size])} = <b>${money(h.price[st.size] * st.qty)}</b></div>` : '<div class="herbal-sub muted">None selected</div>')) + "</div>";
    }
    const lines = herbalLines();
    html += '<div class="herbal-sum"><h4>Your order</h4>' + (lines.length ? lines.map(l => `<div><span>${HERBAL[l.k].icon} ${safe(l.label)} × ${l.qty}</span><b>${money(l.sub)}</b></div>`).join("") : '<div class="muted"><span>Nothing selected yet</span></div>') + "</div>";
  }
  $("#order-options").innerHTML = html;
  $("#order-total").textContent = money(selected.kind === "amount" ? opt.amount : computeOrder().total);
}
function openOrder(item) {
  if (!shopOpen) return;
  selected = item;
  opt = { amount: 20, tea: { size: "Small", qty: 0 }, shot: { size: "Small", qty: 0 } };
  for (const k of ["tea", "shot"]) { const ok = STOCK.find(x => x.item === k && levelOfKey(x.key) !== "out"); if (ok?.size) opt[k].size = ok.size; }
  if (item.kind === "tea" || item.kind === "shot") { opt[item.kind].qty = itemLevel(item.kind) === "out" ? 0 : 1; if (!opt.tea.qty && !opt.shot.qty) opt[item.kind === "tea" ? "shot" : "tea"].qty = 1; }
  const sheet = $("#order-sheet");
  sheet.style.setProperty("--c", COLORS[item.color]);
  const herbal = item.kind === "tea" || item.kind === "shot";
  $("#order-glyph").textContent = herbal ? "🌴⚕️" : item.icon;
  $("#order-title").textContent = herbal ? "🌴 Herbal teas & ⚕️ shots" : item.icon + " " + item.name;
  $("#order-detail").textContent = herbal ? "Get either one, or both in the same order." : item.detail;
  $("#order-note").textContent = "";
  renderOptions();
  sheet.hidden = false;
}
function closeOrder() { const sheet = $("#order-sheet"); if (sheet) sheet.hidden = true; selected = null; }

root.addEventListener("click", event => {
  const product = event.target.closest("[data-product]");
  if (product) {
    if (dragged) return;                                        // it was a swipe, not a tap
    const item = ITEMS.find(entry => entry.id === product.dataset.product);
    if (item) openOrder(item);
  }
});
/* the restroom sign opens the bathroom window */
const bathSheet = $("#bath-sheet");
const closeBath = () => { bathSheet.hidden = true; };
root.addEventListener("click", event => { if (event.target.closest("[data-profile]")) { if (dragged) return; openProfile(); } });
root.addEventListener("click", event => { if (event.target.closest("[data-bath]")) { if (dragged) return; bathSheet.hidden = false; } });
$("#bath-close").addEventListener("click", closeBath);
bathSheet.addEventListener("click", event => { if (event.target.id === "bath-sheet") closeBath(); });
document.addEventListener("keydown", event => { if (event.key === "Escape") { closeProfile(); closeBath(); closeOrder(); closeFulfil(); closeThread(); } });

$("#order-close").addEventListener("click", closeOrder);
$("#order-sheet").addEventListener("click", event => { if (event.target.id === "order-sheet") closeOrder(); });
$("#order-options").addEventListener("click", event => {
  const button = event.target.closest("[data-act]"); if (!button || !selected) return;
  const act = button.dataset.act, value = button.dataset.v;
  if (act === "amt-") opt.amount = Math.max(20, opt.amount - 5);
  if (act === "amt+") opt.amount = Math.min(10000, opt.amount + 5);
  const m = act.match(/^(size|q)-(tea|shot)([+-]?)$/);
  if (m) {
    const st = opt[m[2]];
    if (m[1] === "size") st.size = value; else st.qty = Math.max(0, Math.min(99, st.qty + (m[3] === "+" ? 1 : -1)));
  }
  renderOptions();
});
/* ---------- order conversations ----------
   Everything about an order (delivery / meet-up details, extra directions, changes, the owner's replies) is kept as
   private messages tagged "[order:ID]". The chat stays open until the owner adds a "✅ DONE" line to the last reply. */
const TAG = /\s*\[order:([\w-]+)\]\s*$/;
/* photos: a member can send pictures to the owner only. Stored privately; message = "📷|path|caption" */
const photoOf = m => { const t = String(m?.message || ""); if (!t.startsWith("📷|")) return null; const [, path = "", ...cap] = t.split("|"); return { path, caption: cap.join("|") }; };
const photoUrls = new Map();
const bodyHtml = m => { const ph = photoOf(m); if (!ph) { const q = splitQuote(m.message); return quoteHtml(q.quote) + safe(q.body); } const url = photoUrls.get(ph.path); return `<img class="chat-photo" ${url ? `src="${url}" ` : ""}data-photo="${safe(ph.path)}" alt="Photo">${ph.caption ? `<span class="photo-cap">${safe(ph.caption)}</span>` : ""}`; };
/* swipe-to-reply: a quoted message is stored as "↪snippet↵text" */
const splitQuote = t => { t = String(t ?? ""); if (!t.startsWith("↪")) return { quote: "", body: t }; const i = t.indexOf("↵"); return i < 0 ? { quote: "", body: t } : { quote: t.slice(1, i), body: t.slice(i + 1) }; };
const withQuote = (quote, text) => quote ? "↪" + String(quote).replace(/[↵\n]/g, " ").slice(0, 80) + "↵" + text : text;
const snip = raw => { if (photoOf({ message: raw })) return "📷 Photo"; return splitQuote(raw).body.replace(/\s+/g, " ").trim().slice(0, 80); };
const quoteHtml = q => q ? `<div class="quote">${safe(q)}</div>` : "";
const bub = (cls, id, raw, inner) => `<div class="bubble ${cls} swipe" data-mid="${safe(id)}" data-q="${safe(snip(raw))}" data-line="${safe(raw)}">${inner}</div>`;
function enableSwipe(container, onLeft, onRight) {
  let st = null, last = 0;
  container.addEventListener("pointerdown", e => { const b = e.target.closest(".swipe"); if (!b || (e.pointerType === "mouse" && e.button !== 0)) return; st = { b, x: e.clientX, y: e.clientY, dx: 0, lock: null, id: e.pointerId }; });
  container.addEventListener("pointermove", e => {
    if (!st || e.pointerId !== st.id) return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y;
    if (st.lock === null) { if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.5) st.lock = "x"; else if (Math.abs(dy) > 10) st.lock = "y"; }
    if (st.lock === "x") { st.dx = Math.max(-130, Math.min(130, dx)); st.b.classList.add("dragging"); st.b.style.transform = `translateX(${st.dx}px)`; st.b.classList.toggle("sw-del", st.dx < -70); st.b.classList.toggle("sw-rep", st.dx > 70); }
  });
  const end = (e, cancel) => {
    if (!st || e.pointerId !== st.id) return;
    const { b, dx, lock } = st; st = null;
    b.classList.remove("dragging", "sw-del", "sw-rep"); b.style.transform = "";
    if (lock === "x") last = Date.now();
    if (cancel || lock !== "x") return;
    if (dx < -70) onLeft(b); else if (dx > 70) onRight(b);
  };
  container.addEventListener("pointerup", e => end(e, false));
  container.addEventListener("pointercancel", e => end(e, true));
  container.addEventListener("click", e => { if (Date.now() - last < 400) { e.stopPropagation(); e.preventDefault(); } }, true);   // a swipe is not a tap
}
const lineHtml = l => { const ph = photoOf({ message: l }); if (ph) return bodyHtml({ message: l }); const q = splitQuote(l); return quoteHtml(q.quote) + safe(q.body); };
const previewText = m => photoOf(m) ? "📷 sent a photo" : splitQuote(m.message).body.slice(0, 50);
let hydrating = false, hydrateAgain = false;
async function photoSrc(path) {
  if (photoUrls.has(path)) return photoUrls.get(path);
  let url = "";
  const signed = await supabase.storage.from("nightshop-photos").createSignedUrl(path, 3600);
  if (signed.data?.signedUrl) url = signed.data.signedUrl;
  else {
    console.warn("photo sign:", signed.error && signed.error.message);
    const dl = await supabase.storage.from("nightshop-photos").download(path);          // fallback: fetch the file itself
    if (dl.data) url = URL.createObjectURL(dl.data); else console.warn("photo download:", dl.error && dl.error.message);
  }
  if (url) photoUrls.set(path, url);
  return url;
}
async function hydratePhotos() {
  if (hydrating) { hydrateAgain = true; return; }
  hydrating = true;
  try {
    do {
      hydrateAgain = false;
      for (const img of [...document.querySelectorAll("img.chat-photo[data-photo]")]) {
        if (img.getAttribute("src")) continue;
        const url = await photoSrc(img.dataset.photo);
        if (img.isConnected && url) img.src = url; else if (!url) img.alt = "Photo could not load";
      }
    } while (hydrateAgain);
  } catch (e) { console.warn("photos:", e && e.message); }
  hydrating = false;
}
new MutationObserver(() => { clearTimeout(hydratePhotos.t); hydratePhotos.t = setTimeout(hydratePhotos, 120); }).observe(document.body, { childList: true, subtree: true });
document.addEventListener("click", event => {
  const img = event.target.closest("img.chat-photo"); if (!img || !img.src) return;
  const box = document.createElement("div"); box.className = "photo-lightbox"; box.innerHTML = `<img src="${img.src}" alt="Photo">`;
  box.addEventListener("click", () => box.remove()); document.body.append(box);
});
async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("That picture can't be read.")); i.src = url; });
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", 0.82));
    if (!blob) throw new Error("That picture can't be sent.");
    return blob;
  } finally { URL.revokeObjectURL(url); }
}
async function uploadPicture(file, folder) {                      // pictures are shrunk; GIFs go up untouched so they keep moving
  const gif = file.type === "image/gif";
  if (gif && file.size > 5 * 1024 * 1024) throw new Error("That GIF is over 5 MB.");
  const blob = gif ? file : await shrinkPhoto(file), path = `${folder}/${Date.now()}.${gif ? "gif" : "jpg"}`;
  const up = await supabase.storage.from("nightshop-photos").upload(path, blob, { contentType: gif ? "image/gif" : "image/jpeg" });
  if (up.error) throw new Error("The picture could not be uploaded.");
  return path;
}
const cleanCaption = c => String(c || "").replace(/\|/g, "/").replace(/\n/g, " ").slice(0, 300);
async function sendPhoto(file, caption) {
  const path = await uploadPicture(file, user.id);
  const { error } = await supabase.from("messages").insert({ customer_id: user.id, message: "📷|" + path + (caption ? "|" + cleanCaption(caption) : "") });
  if (error) { try { await supabase.storage.from("nightshop-photos").remove([path]); } catch { /* ignore */ } throw new Error("The picture could not be sent."); }
}
const isDM = m => String(m?.message || "").startsWith("📣DM");     // a message the owner started: only the owner's text shows, no "You" bubble
const DONE = "✅ DONE";
function parseTagged(m) {
  const full = String(m?.message ?? "");
  const hit = TAG.exec(full);
  if (!hit) return null;
  const text = full.replace(TAG, "");
  const [head, ...rest] = text.split("\n");
  const kind = head.startsWith("📦") ? "delivery" : head.startsWith("🤝") ? "meetup" : head.startsWith("🧾") ? "order" : "note";
  const body = kind === "note" ? text.replace(/^💬\s*/, "") : rest.join("\n").trim();
  return { orderId: hit[1], kind, head, body };
}
const kindLabel = kind => kind === "delivery" ? "📦 Delivery" : kind === "meetup" ? "🤝 Meet up" : "💬 Note";
const threadFor = (orderId, messages, customerId) => messages
  .filter(m => (!customerId || m.customer_id === customerId) && parseTagged(m)?.orderId === String(orderId))
  .sort((x, y) => new Date(x.created_at) - new Date(y.created_at));
const replyLines = reply => String(reply || "").split("\n").map(line => line.trim()).filter(line => line && line !== DONE);
const hasDone = m => String(m?.reply || "").split("\n").some(line => line.trim() === DONE);
const isDone = (order, thread) => cls(order.status) === "done" || thread.some(hasDone);
const isFinished = (order, thread) => isDone(order, thread) || cls(order.status) === "denied" || cls(order.status) === "cancelled";   // finished orders live in History
const stripDone = reply => String(reply || "").split("\n").filter(line => line.trim() !== DONE).join("\n").trim();
const myChoice = thread => thread.some(m => ["delivery", "meetup"].includes(parseTagged(m).kind));

/* hide-from-view list: used only if the database does not allow customers to delete their own messages */
const hideKey = "nsx-hidden-messages-" + user.id;
let hiddenIds = new Set();
try { hiddenIds = new Set(JSON.parse(localStorage.getItem(hideKey) || "[]")); } catch { /* storage blocked */ }
const rememberHidden = ids => {
  ids.forEach(id => hiddenIds.add(String(id)));
  try { localStorage.setItem(hideKey, JSON.stringify([...hiddenIds])); } catch { /* storage blocked */ }
};

/* ---------- placing an order ---------- */
$("#place-order").addEventListener("click", async () => {
  const note = $("#order-note");
  if (!shopOpen || !selected) { note.textContent = "The shop is closed."; return; }
  if (selected.kind !== "amount") {
    const lines = herbalLines();
    if (!lines.length) { note.textContent = "Choose at least one tea or shot."; return; }
    if (lines.some(l => levelOfKey(stockKey(l.k, l.size)) === "out")) { note.textContent = "Sorry, one of those just ran out."; return; }
  }
  const order = computeOrder();
  if (selected.kind === "amount" && (!Number.isFinite(order.total) || order.total < 20 || order.total > 10000 || order.total % 5 !== 0)) { note.textContent = "Choose $20 or more in $5 steps."; return; }
  if (!await ask("Send this order? " + order.item + " · " + order.quantity + " · " + money(order.total) + ". The shop gets alerted right away.", "SEND")) { note.textContent = "Not sent."; return; }
  const color = COLORS[selected.kind === "amount" ? selected.color : "gold"], orderMsg = $("#order-msg").value.trim().slice(0, 400);
  const go = $("#place-order"); go.disabled = true; note.textContent = "Sending…";
  const { error } = await supabase.from("orders").insert({ customer_id: user.id, item: order.item, quantity: order.quantity, total_amount: order.total });
  go.disabled = false;
  if (error) { console.error(error); note.textContent = "Could not send the order. Please try again."; return; }
  $("#order-msg").value = "";
  closeOrder();
  await loadOrders();
  const placed = myOrders[0];                                   // newest first
  if (!placed) { toast("Order sent. You'll get a reply here as soon as the owner answers."); return; }
  // every order gets its own conversation, opened with a first line that carries the order id
  const first = await supabase.from("messages").insert({ customer_id: user.id, message: "🧾 ORDER · " + orderLine(placed) + " · " + money(placed.total_amount) + (orderMsg ? "\n" + orderMsg : "") + " [order:" + placed.id + "]" });
  if (first.error) console.error(first.error);
  await loadMessages();
  openFulfil(placed, color);                                    // next step: delivery or meet up
});

/* ---------- after ordering: delivery or meet up ---------- */
let fulfilOrder = null;
const fulfilSheet = $("#fulfil-sheet");
function openFulfil(order, color) {
  fulfilOrder = order;
  fulfilSheet.style.setProperty("--c", color || "var(--accent)");
  $("#fulfil-sum").textContent = orderLine(order) + " · " + money(order.total_amount);
  $("#fulfil-choices").hidden = false;
  $("#delivery-form").hidden = true;
  $("#delivery-text").value = "";
  $("#fulfil-note").textContent = "";
  fulfilSheet.hidden = false;
}
function closeFulfil() { fulfilSheet.hidden = true; fulfilOrder = null; }
async function sendFulfil(kind, details) {
  const o = fulfilOrder; if (!o) return;
  const note = $("#fulfil-note"); note.textContent = "Sending…";
  const head = (kind === "delivery" ? "📦 DELIVERY" : "🤝 MEET UP") + " · " + orderLine(o) + " · " + money(o.total_amount);
  const message = head + (details ? "\n" + details : "") + " [order:" + o.id + "]";
  const { error } = await supabase.from("messages").insert({ customer_id: user.id, message });
  if (error) { console.error(error); note.textContent = "Could not send. Please try again."; return; }
  toast(kind === "delivery" ? "Delivery details sent with your order." : "Meet up requested. The owner has been notified.");
  closeFulfil();
  await Promise.all([loadMessages(), loadOrders()]);
}
$("#fulfil-choices").addEventListener("click", event => {
  const button = event.target.closest("[data-fulfil]"); if (!button) return;
  if (button.dataset.fulfil === "delivery") { $("#fulfil-choices").hidden = true; $("#delivery-form").hidden = false; $("#delivery-text").focus(); }
  else sendFulfil("meetup", "");
});
$("#delivery-form").addEventListener("submit", event => {
  event.preventDefault();
  const text = $("#delivery-text").value.trim();
  if (text) sendFulfil("delivery", text);
});
$("#delivery-back").addEventListener("click", () => { $("#delivery-form").hidden = true; $("#fulfil-choices").hidden = false; });
$("#fulfil-close").addEventListener("click", closeFulfil);
$("#fulfil-later").addEventListener("click", closeFulfil);
fulfilSheet.addEventListener("click", event => { if (event.target.id === "fulfil-sheet") closeFulfil(); });

/* ---------- the order chat: stays open for directions or changes until the owner marks the order done ---------- */
let threadOrderId = null;
const threadSheet = $("#thread-sheet");
function openThread(orderId) { threadOrderId = String(orderId); renderThread(); threadSheet.hidden = false; const log = $("#thread-log"); log.scrollTop = log.scrollHeight; }
function closeThread() { threadSheet.hidden = true; threadOrderId = null; }
function renderThread() {
  if (threadOrderId == null) return;
  const order = myOrders.find(o => String(o.id) === threadOrderId);
  if (!order) return;
  const thread = threadFor(order.id, myMessages), done = isDone(order, thread);
  $("#thread-sum").textContent = orderLine(order) + " · " + money(order.total_amount);
  $("#thread-status-line").innerHTML = done ? '<span class="status status-done">Done ✅</span>' : `<span class="status status-${cls(order.status)}">${statusLabel(order.status)}</span>`;
  $("#thread-choose").hidden = done || myChoice(thread);
  const bubbles = [];
  thread.forEach(m => {
    const t = parseTagged(m);
    if (t.kind !== "order") {
      const mine = t.kind === "delivery" ? "📦 Delivery" + (t.body ? "\n" + t.body : "") : t.kind === "meetup" ? "🤝 Meet up requested" + (t.body ? "\n" + t.body : "") : t.body;
      bubbles.push(`<div class="bubble me">${safe(mine)}<small>${when(m.created_at)}</small></div>`);
    }
    replyLines(m.reply).forEach(line => bubbles.push(`<div class="bubble them">${lineHtml(line)}</div>`));
  });
  if (done) bubbles.push('<div class="bubble sys">✅ Order complete</div>');
  const log = $("#thread-log"), atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40, keep = log.scrollTop;
  log.innerHTML = bubbles.join("") || '<p class="muted small">No messages yet. Add directions or changes below.</p>';
  log.scrollTop = atBottom ? log.scrollHeight : keep;
  $("#thread-form").hidden = done;
  $("#thread-closed").hidden = !done;
}
$("#thread-close").addEventListener("click", closeThread);
threadSheet.addEventListener("click", event => { if (event.target.id === "thread-sheet") closeThread(); });
$("#thread-choose-btn").addEventListener("click", () => {
  const order = myOrders.find(o => String(o.id) === threadOrderId);
  if (order) openFulfil(order);
});
$("#thread-form").addEventListener("submit", async event => {
  event.preventDefault();
  const input = $("#thread-input"), note = $("#thread-note"), text = input.value.trim();
  if (!text || threadOrderId == null) return;
  note.textContent = "Sending…";
  const { error } = await supabase.from("messages").insert({ customer_id: user.id, message: "💬 " + text + " [order:" + threadOrderId + "]" });
  if (error) { console.error(error); note.textContent = "Could not send. Please try again."; return; }
  input.value = ""; note.textContent = "";
  await loadMessages();
  const log = $("#thread-log"); log.scrollTop = log.scrollHeight;
});
$("#order-history").addEventListener("click", async event => {
  const stop = event.target.closest("[data-cancel-order]");
  if (stop) {                                                          // accidental order: take it back while the shop hasn't answered
    if (!await ask("Cancel this order? The shop will see that you cancelled it.", "CANCEL ORDER")) return;
    const { data, error } = await supabase.rpc("member_cancel_order", { p_id: stop.dataset.cancelOrder });
    if (error) { console.error(error); toast("Could not cancel it.", "alert"); return; }
    toast(data ? "Order cancelled." : "It was already answered, so it can't be cancelled now. Message the shop.", data ? "info" : "alert");
    await loadOrders(); renderMyOrders(); return;
  }
  const button = event.target.closest("[data-thread]"); if (button) openThread(button.dataset.thread);
});

/* ---------- profile menu ---------- */
const profileSheet = $("#profile-sheet");
const closeProfile = () => { profileSheet.hidden = true; };
let myAvatar = typeof profile.avatar === "string" && profile.avatar.startsWith("data:image/jpeg;base64,") ? profile.avatar : "";
const SILHOUETTE = '<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="38" r="17" fill="#021208"/><path d="M14 98c2-26 18-36 36-36s34 10 36 36z" fill="#021208"/></svg>';
function paintAvatars() {
  for (const el of [$("#pf-avatar"), $("#open-profile")]) {
    el.textContent = "";
    if (myAvatar) { const img = new Image(); img.alt = ""; img.src = myAvatar; el.append(img); } else el.innerHTML = SILHOUETTE;
  }
}
let myLedger = [], myMemos = [];
async function loadMemos() {
  const { data, error } = await supabase.from("memos").select("id,body,created_at").order("created_at", { ascending: false }).limit(8);
  if (!error) myMemos = data || [];
  if (isOwner) return;
  let seen = null; try { seen = localStorage.getItem("ns-memo-seen"); } catch { /* storage blocked */ }
  const newest = myMemos[0]?.id || null;
  if (newest && seen === null) { try { localStorage.setItem("ns-memo-seen", newest); } catch { /* ignore */ } }   // first run: nothing counts as new
  else if (newest && newest !== seen) $$("#open-profile, .spot-profile").forEach(el => el.classList.add("has-new"));   // a dot until they open their profile
}
function markMemosSeen() {
  if (isOwner || !myMemos[0]) return;
  try { localStorage.setItem("ns-memo-seen", myMemos[0].id); } catch { /* ignore */ }
  $$("#open-profile, .spot-profile").forEach(el => el.classList.remove("has-new"));
}
async function loadLedger() {
  if (isOwner) return;
  await loadMemos();
  const { data, error } = await supabase.from("ledger").select("id,amount,note,created_at").eq("customer_id", user.id).order("created_at", { ascending: false }).limit(200);
  if (!error) myLedger = data || [];
}
let pfTab = "open";
function renderProfile() {
  $("#pf-name").textContent = profile.display_name || "Member";
  paintAvatars();
  $("#pf-memo-box").hidden = isOwner || !myMemos.length;
  $("#pf-memos").innerHTML = myMemos.map(m => `<div class="memo"><p>${safe(m.body)}</p><small>${when(m.created_at)}</small></div>`).join("");
  $("#pf-balance-box").hidden = isOwner; $("#pf-msg-box").hidden = isOwner; $("#pf-del-row").hidden = isOwner;
  const due = Math.round(myLedger.reduce((sum, r) => sum + Number(r.amount), 0) * 100) / 100;
  $("#pf-due").textContent = money(Math.abs(due));
  $("#pf-due").classList.toggle("owes", due > 0);
  $("#pf-due-note").textContent = due > 0 ? "Balance owed to the shop" : due < 0 ? "Credit on your account" : "No Balance Due";
  $("#pf-ledger").innerHTML = myLedger.slice(0, 12).map(r => `<div class="bal-entry"><span>${when(r.created_at)}</span><span>${safe(r.note || (Number(r.amount) > 0 ? "Charge" : "Payment"))}</span><b class="${Number(r.amount) > 0 ? "owes" : "paid"}">${Number(r.amount) > 0 ? "+" : "−"}${money(Math.abs(r.amount))}</b></div>`).join("");
  const mine = myMessages.filter(m => !parseTagged(m) && !hiddenIds.has(String(m.id)));
  const openConvos = mine.filter(m => !hasDone(m)), history = mine.filter(hasDone);
  $("#pf-count-open").textContent = openConvos.length; $("#pf-count-history").textContent = history.length;
  $$("#pf-msg-tabs [data-ptab]").forEach(btn => btn.classList.toggle("on", btn.dataset.ptab === pfTab));
  const shown = pfTab === "history" ? history : openConvos;
  const chatRows = [...shown].sort((x, y) => String(x.created_at).localeCompare(String(y.created_at))).slice(-40);   // oldest first, like a chat
  $("#pf-msg-list").innerHTML = chatRows.length ? `<div class="chat">${chatRows.map(m => `${isDM(m) ? "" : bub("me", m.id, m.message, `${bodyHtml(m)}<small>${when(m.created_at)}</small>`)}${replyLines(m.reply).map(l => bub("them", m.id, l, `${lineHtml(l)}`)).join("")}`).join("")}</div>` : `<p class="pf-note">${pfTab === "history" ? "No past conversations." : "No open conversations."}</p>`;
  const live = pfTab !== "history";                     // an open conversation can be continued right here
  pfChatRows = chatRows; $("#pf-clear").hidden = pfTab !== "history" || !chatRows.length;
  $("#pf-msg-form").hidden = !live; $("#pf-to-bath").hidden = live; $("#pf-msg-note").hidden = live;
  const isPat0 = () => getPin()?.type === "pattern";
  const hasPin = Boolean(getPin());
  $("#pf-pin-state").textContent = hasPin ? (isPat0() ? "(Pattern on · tap to change)" : "(On · tap to change)") : "(For phone security)";
  const isPat = hasPin && getPin().type === "pattern";
  $("#pf-pin-form").elements.cur.hidden = !hasPin || isPat; $("#pf-pin-form").elements.cur.required = hasPin && !isPat; $("#pf-cur-pat").hidden = !isPat; $("#pf-pin-off").hidden = !hasPin;
}
const paneHooks = {};
function setPfPane(name) {
  if (paneHooks[name]) paneHooks[name]();
  $$(".pf-pane").forEach(p => { p.hidden = p.dataset.pane !== name; });
  $$("#pf-top [data-pane]").forEach(b => b.classList.toggle("on", b.dataset.pane === name));
}
let pfScreen = "home";
function setPfScreen(name) {
  pfScreen = name;
  $("#pf-grid").dataset.screen = name;
  $$("#pf-nav [data-screen]").forEach(b => b.classList.toggle("on", b.dataset.screen === name));
  const g = $("#pf-grid"); if (g) g.scrollTop = 0;
  if (name === "msgs" && !isOwner) { $("#pf-msg").hidden = false; setTimeout(() => { const l = $("#pf-msg-list"); if (l) l.scrollTop = l.scrollHeight; }, 60); markMyRead(); }
}
$("#pf-call-voice").addEventListener("click", () => calls.start(user.id, "voice", "Lu’s Lounge"));
$("#pf-call-video").addEventListener("click", () => calls.start(user.id, "video", "Lu’s Lounge"));
$("#pf-nav").addEventListener("click", event => { const b = event.target.closest("[data-screen]"); if (b) setPfScreen(b.dataset.screen); });
if (isOwner) { $('#pf-nav [data-screen="msgs"]').hidden = true; $('#pf-nav [data-screen="orders"]').hidden = true; }
new MutationObserver(() => { const l = $("#pf-msg-list"); if (pfScreen === "msgs" && l) l.scrollTop = l.scrollHeight; }).observe($("#pf-msg-list"), { childList: true, subtree: true });
function openProfile(pane = "me", screen = "home") {
  Promise.all([loadOrders(), loadMessages(), loadLedger()]).finally(() => { renderProfile(); markMemosSeen(); if (pfScreen === "msgs") markMyRead(); });
  renderProfile();
  Object.values(SUBS).forEach(sel => { $(sel).hidden = true; });
  if (!isOwner) $("#pf-msg").hidden = false;               // the conversations are open as soon as the profile opens
  setPfPane(isOwner ? pane : "me");
  profileSheet.hidden = false;
  setPfScreen(isOwner && screen === "msgs" ? "home" : screen);
}
$("#open-profile").addEventListener("click", () => openProfile());
$("#pf-top")?.addEventListener("click", event => { const b = event.target.closest("[data-pane]"); if (b) setPfPane(b.dataset.pane); });
$("#profile-close").addEventListener("click", closeProfile);
$("#pf-close2").addEventListener("click", closeProfile);
profileSheet.addEventListener("click", event => { if (event.target.id === "profile-sheet") closeProfile(); });
$("#bath-to-msgs").addEventListener("click", () => openBath());
let pfReplyTo = "";
const setPfReply = q => { pfReplyTo = q || ""; $("#pf-chip").hidden = !pfReplyTo; $("#pf-chip span").textContent = "↩ " + pfReplyTo; if (q) $("#pf-msg-input").focus(); };
$("#pf-chip button").addEventListener("click", () => setPfReply(""));
enableSwipe($("#pf-msg-list"), async b => {
  const m = myMessages.find(x => String(x.id) === b.dataset.mid);
  if (m && await ask("Delete this message" + (replyLines(m.reply).length && !isDM(m) ? " and the reply attached to it" : "") + " from your side?", "DELETE")) { await deleteMessages([m]); renderProfile(); }
}, b => setPfReply(b.dataset.q));
$("#pf-clear").addEventListener("click", async () => {
  if (pfChatRows.length && await ask("Clear all " + pfChatRows.length + " past conversation" + (pfChatRows.length === 1 ? "" : "s") + " from your side? This can't be undone.", "CLEAR")) { await deleteMessages(pfChatRows); renderProfile(); }
});
$("#pf-msg-tabs").addEventListener("click", event => { const btn = event.target.closest("[data-ptab]"); if (btn) { pfTab = btn.dataset.ptab; renderProfile(); } });
paintAvatars();

/* Shadow privacy options (per phone, opt-in): blank app-switcher preview, and money amounts hidden until tapped */
{
  const KEY = "lulounge-privacy";
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } };
  const prefs = load();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* ignore */ } };
  // 1) the cover that hides the screen in the phone's recent-apps view
  const cover = document.createElement("div"); cover.id = "privacy-cover"; cover.setAttribute("aria-hidden", "true"); cover.hidden = true; document.body.append(cover);
  const covered = on => { cover.hidden = !(on && prefs.blank); };
  document.addEventListener("visibilitychange", () => covered(document.hidden));
  window.addEventListener("pagehide", () => covered(true));
  window.addEventListener("blur", () => covered(true));
  window.addEventListener("focus", () => covered(false));
  window.addEventListener("pageshow", () => covered(false));
  document.addEventListener("pointerdown", () => covered(false), true);
  // 2) money amounts: wrapped in a span so they can be blurred; a tap shows one for a few seconds
  const AMT = /\$\d[\d,]*(?:\.\d{2})?/g;
  let wrapping = false, timer = 0;
  function wrapAmounts() {
    if (wrapping || !prefs.amts) return; wrapping = true;
    try {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: n => {
        const p = n.parentElement; if (!p || !n.nodeValue.includes("$")) return NodeFilter.FILTER_REJECT;
        if (p.closest(".amt, script, style, textarea, input, #order-sheet, #privacy-cover")) return NodeFilter.FILTER_REJECT;
        AMT.lastIndex = 0; return AMT.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT; } });
      const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
      for (const n of nodes) {
        const frag = document.createDocumentFragment(); let last = 0, m; AMT.lastIndex = 0; const t = n.nodeValue;
        while ((m = AMT.exec(t))) { frag.append(t.slice(last, m.index)); const sp = document.createElement("span"); sp.className = "amt"; sp.textContent = m[0]; frag.append(sp); last = m.index + m[0].length; }
        frag.append(t.slice(last)); n.replaceWith(frag);
      }
    } catch (e) { console.warn("amounts:", e && e.message); }
    wrapping = false;
  }
  new MutationObserver(() => { if (!prefs.amts || wrapping) return; clearTimeout(timer); timer = setTimeout(wrapAmounts, 80); }).observe(document.body, { childList: true, subtree: true, characterData: true });
  document.addEventListener("click", event => {
    const a = event.target.closest(".amt"); if (!a || !prefs.amts) return;
    event.stopPropagation(); a.classList.add("show"); setTimeout(() => a.classList.remove("show"), 5000);
  }, true);
  const applyAmts = () => { document.body.classList.toggle("hide-amts", Boolean(prefs.amts)); if (prefs.amts) wrapAmounts(); };
  applyAmts();
  $("#sh-blank").checked = Boolean(prefs.blank); $("#sh-amts").checked = Boolean(prefs.amts);
  $("#sh-blank").addEventListener("change", e => { prefs.blank = e.target.checked; save(); toast(prefs.blank ? "The preview will be blank when you switch apps." : "Preview back to normal."); });
  $("#sh-amts").addEventListener("change", e => { prefs.amts = e.target.checked; save(); applyAmts(); toast(prefs.amts ? "Amounts are hidden. Tap one to see it." : "Amounts are visible."); });
}
/* Shadow settings: optional disguise + disappearing messages */
{
  const dg = window.nightshopDisguise, presets = $("#sh-presets");
  let pick = { mode: "keep", name: "", i512: "", i192: "" };
  const BLANK = "\u2800";                                           // an invisible character: the name under the icon looks empty
  const setMode = m => { pick.mode = m; $$("#sh-mode [data-mode]").forEach(x => x.classList.toggle("on", x.dataset.mode === m)); $("#sh-pic-box").hidden = m !== "pic"; $("#sh-note").textContent = ""; show(); };
  const show = () => {
    const img = $("#sh-img"); img.classList.toggle("blank", pick.mode === "none");
    img.src = pick.mode === "keep" ? "./icons/icon-192.png" : pick.mode === "none" ? dg.blankIcon(64) : (pick.i192 || "./icons/icon-192.png");
    $("#sh-label").textContent = pick.mode === "none" ? "(no name)" : ($("#sh-name").value.trim() || "Lu’s Lounge");
  };
  if (dg) {
    const cur = dg.read();
    if (cur) { pick.name = cur.name === BLANK ? "" : cur.name; $("#sh-name").value = pick.name; if (cur.name === BLANK) pick.mode = "none"; else if (cur.i512 && !String(cur.i512).startsWith("http")) { pick.mode = "pic"; pick.i512 = cur.i512; pick.i192 = cur.i192; } }
    presets.innerHTML = dg.PRESETS.map(p => `<button type="button" class="sh-preset" data-pre="${p.id}"><img src="${dg.presetIcon(p, 96)}" alt=""><span>${p.name}</span></button>`).join("");
    $("#sh-mode").addEventListener("click", event => { const b = event.target.closest("[data-mode]"); if (b) setMode(b.dataset.mode); });
    presets.addEventListener("click", event => {
      const b = event.target.closest("[data-pre]"); if (!b) return; const p = dg.PRESETS.find(x => x.id === b.dataset.pre);
      pick.i512 = dg.presetIcon(p, 512); pick.i192 = dg.presetIcon(p, 192); if (!$("#sh-name").value.trim()) $("#sh-name").value = p.name; $("#sh-note").textContent = ""; show();
    });
    $("#sh-upload").addEventListener("click", () => { $("#sh-file").value = ""; $("#sh-file").click(); });
    $("#sh-file").addEventListener("change", async event => {
      const f = event.target.files?.[0]; if (!f) return;
      try { pick.i512 = await dg.fileIcon(f, 512); pick.i192 = await dg.fileIcon(f, 192); $("#sh-note").textContent = ""; show(); } catch (e) { $("#sh-note").textContent = e.message; }
    });
    $("#sh-name").addEventListener("input", show);
    $("#sh-apply").addEventListener("click", () => {
      const note = $("#sh-note"), name = $("#sh-name").value.trim();
      try {
        if (pick.mode === "none") dg.save(BLANK, dg.blankIcon(512), dg.blankIcon(192), dg.blankIcon(180));
        else if (pick.mode === "pic") { if (!pick.i512) { note.textContent = "Pick a picture first."; return; } if (!name) { note.textContent = "Give the icon a name."; return; } dg.save(name, pick.i512, pick.i192); }
        else { if (!name) { note.textContent = "Type the new name you want under the icon."; return; } const k = dg.keepIcons(); dg.save(name, k.i512, k.i192, k.apple); }
      } catch (e) { note.textContent = e.message; return; }
      $("#sh-go").hidden = Boolean(window.NightshopNative);
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      note.textContent = (ios ? "Saved. Tap the button below. It opens Safari, where you tap Share → Add to Home Screen." : "Saved. Tap the button below. It opens Chrome, where you tap ⋮ → Add to Home screen (or Install app).")
        + (pick.mode === "none" ? (ios ? " On iPhone an invisible icon shows as a plain black square." : " The icon will look blank on most phones.") : " The new name and icon are used.");
    });
    $("#sh-go").addEventListener("click", () => { if (!dg.read()) { $("#sh-note").textContent = "Save your disguise first."; return; } dg.goAdd(); });
    if (dg.read() && !window.NightshopNative) $("#sh-go").hidden = false;
    $("#sh-reset").addEventListener("click", () => { dg.restore(); pick = { mode: "keep", name: "", i512: "", i192: "" }; $("#sh-name").value = ""; setMode("keep"); $("#sh-note").textContent = "Back to normal. To change the icon on your home screen, remove it and add the app again."; });
    setMode(pick.mode);
  }
  show();
  const nat = window.NightshopNative;                              // only exists inside the Android app
  if (nat) {
    $("#sh-native").hidden = false; $("#sh-native-off").hidden = true;
    const st = () => { try { return JSON.parse(nat.state()); } catch { return { code: "", hidden: false }; } };
    const refresh = () => { const s = st(); $("#sh-dialbox").hidden = !s.dialOk; $("#sh-dialon").hidden = !!s.dialOn; $("#sh-dialstate").textContent = s.dialOn ? "On. Type " + (s.code || "your number") + " in the dialer and press call. The app opens instead of calling." : "Android will ask you once to allow it."; $("#sh-pin").hidden = false; $("#sh-code").value = s.code; $("#sh-hide").checked = s.hidden; $("#sh-dialfmt").textContent = "*#*#" + (s.code || "___") + "#*#*"; };
    refresh();
    $("#sh-code-save").addEventListener("click", () => {
      const note = $("#sh-native-note"), code = $("#sh-code").value.trim();
      if (!/^[0-9]{4,8}$/.test(code)) { note.textContent = "Use 4 to 8 digits, numbers only."; return; }
      note.textContent = nat.setCode(code) ? "Saved. Dial *#*#" + code + "#*#* to open the app. Try it before hiding the icon." : "That number can't be used.";
      refresh();
    });
    $("#sh-dialon").addEventListener("click", () => { if (!st().code) { $("#sh-native-note").textContent = "Save your secret number first."; return; } nat.requestDialRole(); setTimeout(refresh, 4000); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
    $("#sh-pin").addEventListener("click", () => {                  // no browser: the app puts the shortcut on the home screen itself
      const note = $("#sh-native-note"), name = pick.mode === "none" ? BLANK : ($("#sh-name").value.trim() || "Lu’s Lounge");
      let png = "";
      if (pick.mode === "pic" && pick.i192) png = pick.i192.split(",")[1] || ""; else if (pick.mode === "none") png = dg.blankIcon(192).split(",")[1] || "";
      if (pick.mode === "pic" && !png) { note.textContent = "Pick a picture first."; return; }
      note.textContent = nat.pinShortcut(name, png) ? "Confirm adding it when Android asks. Then turn on “Hide the app icon” below to remove the original." : "This phone could not add it. Use the steps above instead.";
    });
    $("#sh-hide").addEventListener("change", async event => {
      const note = $("#sh-native-note"), want = event.target.checked;
      if (want && !st().code) { event.target.checked = false; note.textContent = "Save your secret number first, so you can get back in."; return; }
      if (want && !(await ask("Hide the app icon? To open the app you'll dial *#*#" + st().code + "#*#* in your phone's dialer. Make sure you remember it, and test it first.", "Hide it"))) { event.target.checked = false; return; }
      if (!nat.setIconHidden(want)) { event.target.checked = !want; note.textContent = "Could not change that."; return; }
      note.textContent = want ? "The icon is hidden. Dial *#*#" + st().code + "#*#* to open the app. It may take a moment to disappear from your home screen." : "The icon is back.";
    });
  }
  $("#sh-vanish").addEventListener("change", async event => {
    const on = event.target.checked, { error } = await supabase.rpc("set_my_disappear", { p_on: on });
    if (error) { console.error(error); event.target.checked = !on; toast("Could not change that. Try again.", "alert"); return; }
    disappearOn = on; lastExpire = 0;
    if (on) await expireNow(); await loadMessages(); renderProfile();
    toast(on ? "Your messages will now hide after 24 hours." : "Messages will stay.");
  });
}
const SUBS = { pw: "#pf-pw", pin: "#pf-pin", app: "#pf-app", shadow: "#pf-shadow", msg: "#pf-msg" };
profileSheet.addEventListener("click", async event => {
  const row = event.target.closest("[data-pf]"); if (!row) return;
  const key = row.dataset.pf;
  if (SUBS[key]) { const box = $(SUBS[key]); const open = box.hidden; Object.values(SUBS).forEach(sel => { $(sel).hidden = true; }); box.hidden = !open; return; }
  if (key === "out") { $("#sign-out").click(); return; }
  if (key === "del") {
    if (!(await ask("Delete your account? You will be signed out and will not be able to log back in. Your past orders stay in the shop's records.", "Delete my account"))) return;
    const { error } = await supabase.rpc("delete_my_account");
    if (error) { console.error(error); toast("Could not delete the account. Try again.", "alert"); return; }
    try { localStorage.removeItem(PIN_KEY); await window.nightshopPwa?.release?.(supabase); } catch { /* ignore */ }
    await supabase.auth.signOut(); location.reload();
  }
});

/* profile photo: pick, shrink to a small square, save */
$("#pf-photo").addEventListener("click", () => $("#pf-file").click());
$("#pf-file").addEventListener("change", async event => {
  const file = event.target.files[0]; event.target.value = ""; if (!file) return;
  try {
    const bmp = await createImageBitmap(file);
    const side = Math.min(bmp.width, bmp.height), size = 256, c = document.createElement("canvas"); c.width = c.height = size;
    c.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
    const url = c.toDataURL("image/jpeg", 0.82);
    const { error } = await supabase.rpc("set_my_avatar", { p_avatar: url });
    if (error) throw error;
    myAvatar = url; paintAvatars(); toast("Profile photo saved.");
  } catch (e) { console.error(e); toast("That photo could not be saved.", "alert"); }
});

/* change password */
$("#pf-pw").addEventListener("submit", async event => {
  event.preventDefault();
  const f = event.target, note = $("#pf-pw-note");
  if (f.elements.a.value !== f.elements.b.value) { note.textContent = "The two passwords don't match."; return; }
  const { error } = await supabase.auth.updateUser({ password: f.elements.a.value });
  if (error) { console.error(error); note.textContent = "Could not change it: " + (error.message || "try again"); return; }
  f.reset(); note.textContent = ""; $("#pf-pw").hidden = true; toast("Password changed. 🔒");
});

/* app lock PIN: kept on this phone only (a salted hash, never the PIN itself) */
const PIN_KEY = "lulounge-pin-v1";
function getPin() { try { return JSON.parse(localStorage.getItem(PIN_KEY) || "null"); } catch { return null; } }
async function sha(text) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join(""); }
async function savePin(pin, type = "pin") { const salt = [...crypto.getRandomValues(new Uint8Array(8))].join("-"); localStorage.setItem(PIN_KEY, JSON.stringify({ salt, type, len: type === "pin" ? pin.length : 0, hash: await sha(salt + pin) })); }
async function pinOk(pin) { const p = getPin(); return Boolean(p) && Boolean(pin) && (await sha(p.salt + pin)) === p.hash; }

/* swipe pattern pad: a 3x3 grid; the value is the dot numbers in the order they were touched, e.g. "0-1-2-5" */
function makePad(host, onDone, onShort) {
  host.innerHTML = '<div class="pat"><svg class="pat-lines" viewBox="0 0 300 300" aria-hidden="true"><polyline points="" /></svg>' + [0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => `<span class="pat-dot" data-d="${i}"></span>`).join("") + "</div>";
  const box = host.querySelector(".pat"), line = host.querySelector("polyline"), dots = [...box.querySelectorAll(".pat-dot")];
  let seq = [], drawing = false, locked = false;
  const centre = i => [(i % 3) * 100 + 50, Math.floor(i / 3) * 100 + 50];
  const draw = pt => { line.setAttribute("points", seq.map(i => centre(i).join(",")).concat(pt ? [pt.join(",")] : []).join(" ")); dots.forEach((d, i) => d.classList.toggle("on", seq.includes(i))); };
  const at = e => { const r = box.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 300, (e.clientY - r.top) / r.height * 300]; };
  const hit = ([x, y]) => { for (let i = 0; i < 9; i++) { const [cx, cy] = centre(i); if (Math.hypot(x - cx, y - cy) < 36 && !seq.includes(i)) return i; } return -1; };
  box.addEventListener("pointerdown", e => { if (locked) return; e.preventDefault(); box.setPointerCapture?.(e.pointerId); drawing = true; seq = []; box.classList.remove("bad"); const p = at(e), h = hit(p); if (h >= 0) seq.push(h); draw(p); });
  box.addEventListener("pointermove", e => { if (!drawing) return; const p = at(e), h = hit(p); if (h >= 0) seq.push(h); draw(p); });
  const end = () => { if (!drawing) return; drawing = false; draw(); if (seq.length >= 4) onDone(seq.join("-")); else if (seq.length) { box.classList.add("bad"); onShort && onShort(); setTimeout(() => api.reset(), 500); } };
  box.addEventListener("pointerup", end); box.addEventListener("pointercancel", end);
  const api = { reset() { seq = []; drawing = false; box.classList.remove("bad", "ok"); draw(); }, bad() { box.classList.add("bad"); setTimeout(() => api.reset(), 500); }, ok() { box.classList.add("ok"); }, lock(v) { locked = v; } };
  return api;
}

/* the change-lock form */
let lockMode = "pin", patCur = "", patNew = "", patFirst = "";
const pfForm = $("#pf-pin-form"), pfNote = $("#pf-pin-note");
const curPad = makePad($("#pf-pat-cur"), v => { patCur = v; pfNote.textContent = "Current pattern entered."; curPad.ok(); }, () => { pfNote.textContent = "Connect at least 4 dots."; });
const newPad = makePad($("#pf-pat-new"), v => {
  if (!patFirst) { patFirst = v; $("#pf-pat-label").textContent = "Draw it again to confirm"; newPad.reset(); return; }
  if (patFirst === v) { patNew = v; $("#pf-pat-label").textContent = "✓ Pattern set. Tap Save lock."; newPad.ok(); }
  else { patFirst = ""; patNew = ""; $("#pf-pat-label").textContent = "Those didn't match. Draw a new pattern (4+ dots)"; newPad.bad(); }
}, () => { $("#pf-pat-label").textContent = "Connect at least 4 dots."; });
function setLockMode(mode) {
  lockMode = mode; patFirst = ""; patNew = "";
  $$("#pf-pin-mode [data-mode]").forEach(b => b.classList.toggle("on", b.dataset.mode === mode));
  $("#pf-pin-fields").hidden = mode !== "pin"; $("#pf-pat-fields").hidden = mode !== "pattern";
  pfForm.elements.a.required = pfForm.elements.b.required = mode === "pin";
  $("#pf-pat-label").textContent = "Draw a new pattern (connect at least 4 dots)"; newPad.reset();
}
$("#pf-pin-mode").addEventListener("click", e => { const b = e.target.closest("[data-mode]"); if (b) setLockMode(b.dataset.mode); });
const currentLockOk = () => { const p = getPin(); return p.type === "pattern" ? pinOk(patCur) : pinOk(pfForm.elements.cur.value); };
function resetLockForm() { pfForm.reset(); patCur = ""; curPad.reset(); setLockMode("pin"); }
pfForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (getPin() && !(await currentLockOk())) { pfNote.textContent = getPin().type === "pattern" ? "Your current pattern isn't right." : "Your current PIN isn't right."; if (getPin().type === "pattern") curPad.bad(); return; }
  if (lockMode === "pattern") {
    if (!patNew) { pfNote.textContent = "Draw your new pattern twice first."; return; }
    await savePin(patNew, "pattern");
  } else {
    const a = pfForm.elements.a.value, b = pfForm.elements.b.value;
    if (!/^\d{6}$/.test(a)) { pfNote.textContent = "Use exactly 6 digits."; return; }
    if (a !== b) { pfNote.textContent = "The two PINs don't match."; return; }
    await savePin(a, "pin");
  }
  resetLockForm(); $("#pf-pin").hidden = true; renderProfile(); toast("App Lock is on for this phone. 🛡️");
});
$("#pf-pin-off").addEventListener("click", async () => {
  if (!(await currentLockOk())) { pfNote.textContent = getPin()?.type === "pattern" ? "Draw your current pattern above to remove it." : "Type your current PIN above to remove it."; return; }
  localStorage.removeItem(PIN_KEY); resetLockForm(); $("#pf-pin").hidden = true; renderProfile(); toast("App Lock turned off.");
});

/* leaving the app: with a lock, the hallway asks for it again; without one, you're signed out */
let lockEl = null, hiddenAt = 0, pickingUntil = 0;
const AWAY_KEY = "lulounge-away";
document.addEventListener("click", e => { if (e.target instanceof HTMLInputElement && e.target.type === "file") pickingUntil = Date.now() + 120000; }, true);   // the photo picker leaves the app for a moment
const picking = () => Date.now() < pickingUntil;
function showLock() {
  const pin = getPin(); if (!pin || lockEl) return;
  const isPat = pin.type === "pattern";
  lockEl = document.createElement("div"); lockEl.className = "pin-lock"; lockEl.setAttribute("role", "dialog"); lockEl.setAttribute("aria-label", isPat ? "Draw your pattern" : "Enter your PIN");
  lockEl.innerHTML = '<div class="pin-box"><div class="pin-crest">♛</div><h2>LU’S LOUNGE</h2><p>' + (isPat ? "Draw your pattern" : "Enter your PIN") + '</p>' +
    (isPat ? '<div class="pat-host" id="lock-pat"></div>' : '<div class="pin-dots">' + "<i></i>".repeat(pin.len) + '</div><div class="pin-pad">' +
    [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-k="${n}">${n}</button>`).join("") + '<span></span><button type="button" data-k="0">0</button><button type="button" data-k="x" aria-label="Delete">⌫</button></div>') +
    '<button type="button" class="pin-forgot">Forgot it? Sign in with your password</button></div>';
  document.body.append(lockEl);
  let buf = "", fails = 0;
  const unlock = () => { lockEl.remove(); lockEl = null; try { localStorage.removeItem(AWAY_KEY); } catch { /* ignore */ } };
  const tooMany = () => { localStorage.removeItem(PIN_KEY); lockEl.remove(); lockEl = null; $("#sign-out").click(); };   // too many tries: sign in with the password again
  const dots = () => [...lockEl.querySelectorAll(".pin-dots i")].forEach((d, i) => d.classList.toggle("on", i < buf.length));
  if (isPat) {
    const pad = makePad(lockEl.querySelector("#lock-pat"), async v => {
      if (await pinOk(v)) { unlock(); return; }
      fails++; pad.bad(); lockEl.querySelector(".pin-box").classList.add("shake"); setTimeout(() => lockEl?.querySelector(".pin-box")?.classList.remove("shake"), 400);
      if (fails >= 5) tooMany();
    });
  }
  lockEl.addEventListener("click", async e => {
    if (e.target.closest(".pin-forgot")) { localStorage.removeItem(PIN_KEY); lockEl.remove(); lockEl = null; $("#sign-out").click(); return; }
    const k = e.target.closest("[data-k]")?.dataset.k; if (k == null) return;
    if (k === "x") buf = buf.slice(0, -1); else if (buf.length < pin.len) buf += k;
    dots();
    if (buf.length === pin.len) {
      if (await pinOk(buf)) { unlock(); return; }
      fails++; buf = ""; lockEl.querySelector(".pin-box").classList.add("shake"); setTimeout(() => { lockEl?.querySelector(".pin-box")?.classList.remove("shake"); dots(); }, 400);
      if (fails >= 5) tooMany();
    }
  });
}
async function leaveSignOut() {
  if (isOwner) return;
  try { localStorage.removeItem(AWAY_KEY); sessionStorage.setItem("ns-idle", "left"); } catch { /* storage blocked */ }
  try { await supabase.auth.signOut(); } catch { /* ignore */ }
  location.reload();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (picking() || isOwner) return;
    hiddenAt = Date.now();
    if (getPin()) showLock(); else { try { localStorage.setItem(AWAY_KEY, "1"); } catch { /* ignore */ } }
  } else if (!getPin() && !picking() && hiddenAt) leaveSignOut();
});
showLock();
try {
  const navType = performance.getEntriesByType("navigation")[0]?.type;
  if (!isOwner && !getPin() && localStorage.getItem(AWAY_KEY)) { if (navType === "reload") localStorage.removeItem(AWAY_KEY); else leaveSignOut(); }   // opened again after being away (a plain refresh doesn't count)
} catch { /* ignore */ }

/* ---------- member: order history + replies ---------- */
const seenOrders = new Map();
let ordersLoaded = false, myOrders = [], myMessages = [];
let myTab = "active";
function setMyTab(tab) {
  myTab = tab;
  $$("#my-tabs [data-tab]").forEach(btn => btn.classList.toggle("on", btn.dataset.tab === tab));
  renderMyOrders();
}
$("#my-tabs").addEventListener("click", event => { const btn = event.target.closest("[data-tab]"); if (btn) setMyTab(btn.dataset.tab); });
function renderMyOrders() {
  const rows = myOrders.map(o => { const thread = threadFor(o.id, myMessages); return { o, thread, done: isDone(o, thread), finished: isFinished(o, thread) }; });
  const active = rows.filter(r => !r.finished), history = rows.filter(r => r.finished);
  $("#my-tabs-count-active").textContent = active.length;
  $("#my-tabs-count-history").textContent = history.length;
  const list = myTab === "history" ? history : active;
  patch($("#order-history"), list.map(({ o, thread, done }) => {
    const pill = done ? '<span class="status status-done">Done ✅</span>' : `<span class="status status-${cls(o.status)}">${statusLabel(o.status)}</span>`;
    const info = `<div><b>${safe(o.item)}</b><small>${safe(o.quantity)} · ${money(o.total_amount)} · ${when(o.created_at)}</small></div>${pill}`;
    if (myTab === "history") return `<div class="row-card" data-order-card="${safe(o.id)}">${info}</div>`;   // the conversation is closed and gone
    const last = [...thread].reverse().flatMap(m => replyLines(m.reply).reverse())[0];
    return `<div class="row-card" data-order-card="${safe(o.id)}">${info}${last ? `<div class="reply">🕴️ ${safe(last)}</div>` : ""}<button type="button" class="ghost open-thread" data-thread="${safe(o.id)}">💬 Conversation · add directions or changes</button>${cls(o.status) === "pending" ? `<button type="button" class="ghost cancel-order" data-cancel-order="${safe(o.id)}">✕ Cancel this order</button>` : ""}</div>`;
  }).join("") || (myTab === "history" ? "No past orders yet." : "No open orders."));
}
/* open an order from an alert: open orders open their chat, finished ones show in History */
function showOrder(id) {
  const order = myOrders.find(o => String(o.id) === String(id)); if (!order) return;
  openProfile();
  if (isFinished(order, threadFor(order.id, myMessages))) {
    closeThread(); setMyTab("history");
    setTimeout(() => flash($('#order-history [data-order-card="' + id + '"]')), 100);
  } else { setMyTab("active"); openThread(id); }
}
async function loadOrders() {
  const { data, error } = await supabase.from("orders").select("id,item,quantity,total_amount,status,created_at")
    .eq("customer_id", user.id).order("created_at", { ascending: false }).limit(60);
  if (error) { $("#order-history").textContent = "Could not load orders."; return; }
  myOrders = data || [];
  renderMyOrders();
  renderThread();
  myOrders.forEach(o => {
    if (ordersLoaded && seenOrders.has(o.id) && seenOrders.get(o.id) !== o.status && cls(o.status) !== "pending") {
      toast("Lu’s Lounge: your order — " + String(STATUS_LABEL[cls(o.status)] || o.status), "alert", () => showOrder(o.id));
    }
    seenOrders.set(o.id, o.status);
  });
  ordersLoaded = true;
}

const seenReplies = new Map();
let messagesLoaded = false;
function openBath() { bathSheet.hidden = true; openProfile("me", "msgs"); setTimeout(() => { const box = $("#pf-msg"); if (box) { box.hidden = false; const l = $("#pf-msg-list"); if (l) l.scrollTop = l.scrollHeight; } }, 200); }
let pfChatRows = [];
function updateMsgDot() {                                          // a reply you have not looked at yet
  if (isOwner) return false;
  const unread = myMessages.some(m => replyLines(m.reply).length && !hiddenIds.has(String(m.id)) && (!m.member_read_at || (m.replied_at && new Date(m.replied_at) > new Date(m.member_read_at))));
  $$("#open-profile, .spot-profile, #pf-nav [data-screen=\"msgs\"]").forEach(el => el.classList.toggle("has-msg", unread));
  return unread;
}
async function markMyRead() {
  if (isOwner || !updateMsgDot()) return;
  const stamp = new Date().toISOString();
  myMessages.forEach(m => { m.member_read_at = stamp; });
  updateMsgDot();
  const { error } = await supabase.rpc("member_mark_read"); if (error) console.error(error);
}
let disappearOn = false;
const expired = m => disappearOn && Date.now() - new Date(m.created_at) > 864e5 && (!m.replied_at || Date.now() - new Date(m.replied_at) > 864e5);
let lastExpire = 0;
async function expireNow() { if (!disappearOn || Date.now() - lastExpire < 60000) return; lastExpire = Date.now(); const { error } = await supabase.rpc("member_expire_messages"); if (error) console.error(error); }
if (!isOwner) supabase.from("profiles").select("disappear_24h").eq("id", user.id).maybeSingle().then(({ data }) => { disappearOn = Boolean(data?.disappear_24h); const box = $("#sh-vanish"); if (box) box.checked = disappearOn; if (disappearOn) { expireNow(); loadMessages().then(renderProfile); } });
setInterval(() => { if (disappearOn && !document.hidden) { expireNow(); loadMessages().then(renderProfile); } }, 120000);
async function loadMessages() {
  const { data, error } = await supabase.from("messages").select("*").eq("customer_id", user.id).order("created_at", { ascending: false }).limit(600);
  const box = $("#message-history");
  if (error) { box.textContent = "Could not load messages."; return; }
  myMessages = (data || []).filter(m => !m.member_hidden && !expired(m));
  expireNow();
  updateMsgDot();
  if (typeof pfScreen !== "undefined" && !profileSheet.hidden && pfScreen === "msgs") markMyRead();
  // order conversations live on the order; only plain messages show in the bathroom window
  const plain = myMessages.filter(m => !parseTagged(m) && !hiddenIds.has(String(m.id)) && !hasDone(m));   // a closed conversation disappears
  box.innerHTML = plain.slice(0, 20).map(m => `<div class="row-card msg" data-msg-row="${safe(m.id)}"><div>${isDM(m) ? "" : `<b>You</b><small>${bodyHtml(m)}</small>`}${replyLines(m.reply).length ? `<div class="reply">🕴️ ${safe(replyLines(m.reply).join("\n"))}</div>` : ""}</div><button type="button" class="mini-del" data-del="${safe(m.id)}" aria-label="Delete this message">🗑</button></div>`).join("");
  myMessages.forEach(m => {
    if (hiddenIds.has(String(m.id))) return;
    const key = m.id ?? m.created_at, t = parseTagged(m), lines = replyLines(m.reply).join("\n"), done = hasDone(m);
    const prev = seenReplies.get(key) || { lines: "", done: false };
    if (messagesLoaded) {
      if (lines && lines !== prev.lines && !(done && !t)) {
        if (t) toast("You have a reply about your order.", "alert", () => showOrder(t.orderId));
        else toast("You have a new reply.", "alert", () => openBath(m.id));
      }
      if (t && done && !prev.done) toast("Your order is complete ✅", "alert", () => showOrder(t.orderId));
    }
    seenReplies.set(key, { lines, done });
  });
  messagesLoaded = true;
  renderMyOrders();
  renderThread();
}
$("#pf-msg-form").addEventListener("submit", async event => {
  event.preventDefault();
  const input = $("#pf-msg-input"), typed = input.value.trim(); if (!typed) return;
  const message = withQuote(pfReplyTo, typed);
  const btn = event.submitter; if (btn) btn.disabled = true;
  const { error } = await supabase.from("messages").insert({ customer_id: user.id, message });
  if (btn) btn.disabled = false;
  if (error) { toast("Message could not be sent.", "alert"); return; }
  input.value = ""; setPfReply(""); await loadMessages(); renderProfile();
  const list = $("#pf-msg-list"); list.scrollTop = list.scrollHeight;
});
let photoFrom = "bath";
document.addEventListener("click", event => { const b = event.target.closest("[data-photo-pick]"); if (!b) return; photoFrom = "profile"; $("#photo-file").value = ""; $("#photo-file").click(); });
$("#photo-file").addEventListener("change", async event => {
  const file = event.target.files?.[0]; if (!file) return;
  const input = photoFrom === "profile" ? $("#pf-msg-input") : $("#member-message"), note = $("#message-note");
  if (photoFrom === "profile") toast("Sending the photo…"); else note.textContent = "Sending the photo…";
  try { await sendPhoto(file, input.value.trim()); input.value = ""; if (photoFrom === "profile") toast("Photo sent."); else note.textContent = "Photo sent privately."; await loadMessages(); renderProfile(); }
  catch (e) { if (photoFrom === "profile") toast(e.message, "alert"); else note.textContent = e.message; }
});
$("#message-form").addEventListener("submit", async event => {
  event.preventDefault();
  const input = $("#member-message"), note = $("#message-note"), message = input.value.trim();
  if (!message) return;
  note.textContent = "Sending…";
  const { error } = await supabase.from("messages").insert({ customer_id: user.id, message });
  note.textContent = error ? "Message could not be sent." : "Message sent privately.";
  if (!error) { input.value = ""; await loadMessages(); }
});

/* delete past conversations with the shadow (plain bathroom-window messages only; order chats are order records) */
async function deleteMessages(list) {
  const ids = list.map(m => m.id).filter(id => id != null);
  if (!ids.length) return;
  // deleting on a member's side only hides it for them; the owner keeps the message (and any picture)
  const { error } = await supabase.rpc("member_hide_messages", { p_ids: ids });
  if (error) { console.error(error); rememberHidden(ids); }
  toast("Deleted.");
  await loadMessages();
}
$("#message-history").addEventListener("click", event => {
  const button = event.target.closest("[data-del]"); if (!button) return;
  const message = myMessages.find(m => String(m.id) === button.dataset.del);
  if (message) deleteMessages([message]);
});
$("#clear-chat").addEventListener("click", async () => {
  const plain = myMessages.filter(m => !parseTagged(m) && !hiddenIds.has(String(m.id)) && !hasDone(m));
  if (plain.length && await ask("Delete your whole conversation with the shadow? This can't be undone.", "Delete")) deleteMessages(plain);
});
/* sign out after 12 hours without a tap, a key or a swipe (also when the app comes back from the background) */
const IDLE_MS = 12 * 60 * 60 * 1000;
let lastActive = Date.now(), idleOut = false;
["pointerdown", "pointermove", "keydown", "touchstart", "wheel", "input"].forEach(ev => addEventListener(ev, () => { lastActive = Date.now(); }, { passive: true, capture: true }));
const idleCheck = async () => {
  if (isOwner || idleOut || Date.now() - lastActive < IDLE_MS) return;
  idleOut = true;
  try { sessionStorage.setItem("ns-idle", "1"); } catch { /* storage blocked */ }
  try { await supabase.auth.signOut(); } catch { /* ignore */ }
  location.reload();
};
setInterval(idleCheck, 10000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) idleCheck(); });
$("#sign-out").addEventListener("click", async () => {
  try { await window.nightshopPwa?.release?.(supabase); } catch { /* alerts cleanup is best effort */ }
  try { localStorage.removeItem(AWAY_KEY); } catch { /* ignore */ }
  await supabase.auth.signOut(); location.reload();
});

/* ---------- owner tools ---------- */
let loadOwnerOrders = async () => {}, loadOwnerMessages = async () => {}, loadHelp = async () => {};
const ownerShow = { order() {}, message() {} };
if (isOwner) {
  const names = async ids => {
    const map = new Map();
    try {
      const unique = [...new Set(ids.filter(Boolean))];
      if (!unique.length) return map;
      const { data } = await supabase.from("profiles").select("id,display_name").in("id", unique);
      (data || []).forEach(p => map.set(p.id, p.display_name));
    } catch { /* names are optional */ }
    return map;
  };

  $("#toggle-shop").addEventListener("click", async () => {
    const button = $("#toggle-shop"); button.disabled = true;
    const { error } = await supabase.from("shop_status").update({ is_open: !shopOpen, updated_at: new Date().toISOString() }).eq("id", 1);
    button.disabled = false;
    if (error) { console.error(error); toast("Could not change the lights.", "alert"); return; }
    await refreshStatus();
  });


  /* ----- balances: what each member owes (the owner logs it; the member sees the same numbers in their profile) ----- */
  let balMembers = [], balRows = [], balOpen = null, balView = "members";
  let walkins = [], walkRows = [], walkOpen = null, walkError = false;
  const walkSum = id => walkRows.filter(r => r.walkin_id === id).reduce((t, r) => t + Number(r.amount), 0);
  const sumFor = id => balRows.filter(r => r.customer_id === id).reduce((t, r) => t + Number(r.amount), 0);
  async function loadBalances() {
    const [people, entries] = await Promise.all([
      supabase.from("profiles").select("id,display_name,username").eq("is_owner", false).order("display_name"),
      supabase.from("ledger").select("id,customer_id,amount,note,created_at").order("created_at", { ascending: false }).limit(2000)
    ]);
    if (people.error || entries.error) { $("#owner-balances").textContent = "Could not load balances."; return; }
    balMembers = people.data || []; balRows = entries.data || [];
    const [w, wl] = await Promise.all([
      supabase.from("walkins").select("id,name,created_at").order("name"),
      supabase.from("walkin_ledger").select("id,walkin_id,amount,note,created_at").order("created_at", { ascending: false }).limit(2000)
    ]);
    walkError = Boolean(w.error || wl.error);
    walkins = w.data || []; walkRows = wl.data || [];
    renderBalances();
  }
  const balViews = () => `<div class="tabs bal-views" id="bal-views"><button type="button" data-bv="members" class="${balView === "members" ? "on" : ""}">Members</button><button type="button" data-bv="walkins" class="${balView === "walkins" ? "on" : ""}">Walk-ins</button></div>`;
  function renderWalkins() {
    const box = $("#owner-balances");
    const total = walkins.reduce((t, p) => t + Math.max(0, walkSum(p.id)), 0);
    const rows = [...walkins].sort((x, y) => walkSum(y.id) - walkSum(x.id));
    box.innerHTML = balViews() + (walkError ? '<p class="muted small">Could not load walk-in balances.</p>' : `<div class="bal-total">OWED BY WALK-INS <b>${money(total)}</b></div>
      <form class="wal-add" id="wal-add" autocomplete="off"><input name="name" maxlength="60" placeholder="Name of someone without an account" required><button type="submit">➕ Add person</button></form>` + (rows.map(p => {
      const due = walkSum(p.id), open = walkOpen === p.id;
      const label = due > 0 ? money(due) + " owed" : due < 0 ? money(-due) + " credit" : "Settled";
      const entries = walkRows.filter(r => r.walkin_id === p.id);
      const detail = open ? `<div class="bal-detail">
        <form class="bal-form wal-form" data-walkin="${safe(p.id)}" autocomplete="off">
          <input name="amount" type="number" inputmode="decimal" step="0.01" min="0.01" max="99999" placeholder="Amount $" required>
          <input name="note" maxlength="200" placeholder="What for? (optional)">
          <div class="app-row"><button type="submit" data-kind="charge">➕ They owe this</button><button type="submit" class="ghost" data-kind="payment">💵 Payment received</button></div>
        </form>
        ${entries.map(r => `<div class="bal-entry"><span>${when(r.created_at)}</span><span>${safe(r.note || (Number(r.amount) > 0 ? "Charge" : "Payment"))}</span><b class="${Number(r.amount) > 0 ? "owes" : "paid"}">${Number(r.amount) > 0 ? "+" : "−"}${money(Math.abs(r.amount))}</b><button type="button" class="bal-x" data-wdel="${safe(r.id)}" aria-label="Delete entry">✕</button></div>`).join("")}
        <button type="button" class="ghost pf-danger-lite" data-wperson-del="${safe(p.id)}">Remove this person</button>
      </div>` : "";
      return `<div class="row-card bal-row ${open ? "open" : ""}"><div class="bal-head" data-wbal="${safe(p.id)}"><div><b>${safe(p.name)}</b><small>Walk-in · no account</small></div><span class="bal-amt ${due > 0 ? "owes" : "clear"}">${label}</span></div>${detail}</div>`;
    }).join("") || '<p class="muted small">No walk-ins yet. Add a name above.</p>'));
  }
  function renderBalances() {
    if (balView === "walkins") { renderWalkins(); return; }
    const box = $("#owner-balances");
    const total = balMembers.reduce((t, m) => t + Math.max(0, sumFor(m.id)), 0);
    const rows = [...balMembers].sort((x, y) => sumFor(y.id) - sumFor(x.id));
    box.innerHTML = balViews() + `<div class="bal-total">TOTAL OWED TO YOU <b>${money(total)}</b></div>` + (rows.map(m => {
      const due = sumFor(m.id), open = balOpen === m.id;
      const label = due > 0 ? money(due) + " owed" : due < 0 ? money(-due) + " credit" : "Settled";
      const entries = balRows.filter(r => r.customer_id === m.id);
      const detail = open ? `<div class="bal-detail">
        <button type="button" class="ghost" data-open-member="${safe(m.id)}">👤 Profile &amp; message</button>
        <form class="bal-form" data-member="${safe(m.id)}" autocomplete="off">
          <input name="amount" type="number" inputmode="decimal" step="0.01" min="0.01" max="99999" placeholder="Amount $" required>
          <input name="note" maxlength="200" placeholder="What for? (optional)">
          <div class="app-row"><button type="submit" data-kind="charge">➕ They owe this</button><button type="submit" class="ghost" data-kind="payment">💵 Payment received</button></div>
        </form>
        ${entries.map(r => `<div class="bal-entry"><span>${when(r.created_at)}</span><span>${safe(r.note || (Number(r.amount) > 0 ? "Charge" : "Payment"))}</span><b class="${Number(r.amount) > 0 ? "owes" : "paid"}">${Number(r.amount) > 0 ? "+" : "−"}${money(Math.abs(r.amount))}</b><button type="button" class="mini-del" data-bal-del="${safe(r.id)}" aria-label="Delete this entry">🗑</button></div>`).join("") || '<p class="muted small">Nothing logged yet.</p>'}
      </div>` : "";
      return `<div class="row-card bal-row ${open ? "open" : ""}"><div class="bal-head" data-bal="${safe(m.id)}"><div><b>${safe(m.display_name || m.username || "Member")}</b><small>${safe(m.username ? "@" + m.username : "")}</small></div><span class="bal-amt ${due > 0 ? "owes" : "clear"}">${label}</span></div>${detail}</div>`;
    }).join("") || '<p class="muted small">No members yet.</p>');
  }
  $("#owner-balances").addEventListener("click", async event => {
    const view = event.target.closest("[data-bv]");
    if (view) { balView = view.dataset.bv; renderBalances(); return; }
    const whead = event.target.closest("[data-wbal]");
    if (whead) { walkOpen = walkOpen === whead.dataset.wbal ? null : whead.dataset.wbal; renderBalances(); return; }
    const wdel = event.target.closest("[data-wdel]");
    if (wdel) {
      if (!(await ask("Delete this entry? Their balance changes right away.", "Delete"))) return;
      const { error } = await supabase.from("walkin_ledger").delete().eq("id", wdel.dataset.wdel);
      if (error) { console.error(error); toast("Could not delete it.", "alert"); return; }
      await loadBalances(); return;
    }
    const wperson = event.target.closest("[data-wperson-del]");
    if (wperson) {
      if (!(await ask("Remove this person and everything logged for them?", "Remove"))) return;
      const { error } = await supabase.from("walkins").delete().eq("id", wperson.dataset.wpersonDel);
      if (error) { console.error(error); toast("Could not remove them.", "alert"); return; }
      walkOpen = null; await loadBalances(); return;
    }
    const head = event.target.closest("[data-bal]");
    if (head) { balOpen = balOpen === head.dataset.bal ? null : head.dataset.bal; renderBalances(); return; }
    const del = event.target.closest("[data-bal-del]");
    if (del) {
      if (!(await ask("Delete this entry? The member's balance changes right away.", "Delete"))) return;
      const { error } = await supabase.from("ledger").delete().eq("id", del.dataset.balDel);
      if (error) { console.error(error); toast("Could not delete it.", "alert"); return; }
      await loadBalances();
    }
  });
  $("#owner-balances").addEventListener("submit", async event => {
    event.preventDefault();
    const add = event.target.closest("#wal-add");
    if (add) {
      const name = add.elements.name.value.trim().slice(0, 60); if (!name) return;
      const { data, error } = await supabase.from("walkins").insert({ name }).select("id").single();
      if (error) { console.error(error); toast("Could not add them.", "alert"); return; }
      walkOpen = data?.id || null; await loadBalances(); return;
    }
    const wform = event.target.closest(".wal-form");
    if (wform) {
      const kind = event.submitter?.dataset.kind || "charge", amount = Math.round(Number(wform.elements.amount.value) * 100) / 100;
      if (!(amount > 0)) { toast("Enter an amount above zero.", "alert"); return; }
      const { error } = await supabase.from("walkin_ledger").insert({ walkin_id: wform.dataset.walkin, amount: kind === "payment" ? -amount : amount, note: wform.elements.note.value.trim().slice(0, 200) });
      if (error) { console.error(error); toast("Could not save that.", "alert"); return; }
      toast(kind === "payment" ? "Payment recorded." : "Added to what they owe.");
      await loadBalances(); return;
    }
    const form = event.target.closest(".bal-form"); if (!form) return;
    const kind = event.submitter?.dataset.kind || "charge", amount = Math.round(Number(form.elements.amount.value) * 100) / 100;
    if (!(amount > 0)) { toast("Enter an amount above zero.", "alert"); return; }
    const { error } = await supabase.from("ledger").insert({ customer_id: form.dataset.member, amount: kind === "payment" ? -amount : amount, note: form.elements.note.value.trim().slice(0, 200) });
    if (error) { console.error(error); toast("Could not save that.", "alert"); return; }
    toast(kind === "payment" ? "Payment recorded." : "Added to what they owe.");
    await loadBalances();
  });

  /* ----- memo board + member list (owner only; members can never see each other) ----- */
  let memoRows = [], memberList = [], memberOwed = new Map(), openMemberId = null;
  async function loadMembersPane() {
    const [memos, people, ledger] = await Promise.all([
      supabase.from("memos").select("id,body,created_at").order("created_at", { ascending: false }).limit(30),
      supabase.from("profiles").select("id,display_name,username,access_enabled,created_at,avatar").eq("is_owner", false).order("display_name"),
      supabase.from("ledger").select("customer_id,amount").limit(5000)
    ]);
    if (!memos.error) memoRows = memos.data || [];
    $("#memo-list").innerHTML = memoRows.map(m => `<div class="row-card memo-row"><div><div class="memo-text">${safe(m.body)}</div><small>${safe(when(m.created_at))}</small></div><div class="decide"><button type="button" class="d-deny" data-memo-del="${safe(m.id)}">Delete</button></div></div>`).join("") || '<p class="muted small">No memos posted.</p>';
    if (people.error) { $("#mem-list").textContent = "Could not load members."; return; }
    const owed = new Map(); (ledger.data || []).forEach(r => owed.set(r.customer_id, (owed.get(r.customer_id) || 0) + Number(r.amount)));
    const list = people.data || [];
    memberList = list; memberOwed = owed;
    $("#mem-count").textContent = list.length;
    setTimeout(updateMemberBadges, 0);
    $("#mem-list").innerHTML = list.map(p => { const due = Math.round((owed.get(p.id) || 0) * 100) / 100;
      return `<div class="row-card member-row" data-member="${safe(p.id)}" role="button" tabindex="0"><div><b>${safe(p.display_name || p.username || "Member")}<span class="name-bubble" data-bc="${safe(p.id)}" hidden></span></b><small>${safe(p.username ? "@" + p.username : "")} · joined ${safe(new Date(p.created_at).toLocaleDateString())}</small></div><div class="member-meta"><span class="status ${p.access_enabled ? "status-confirmed" : "status-denied"}">${p.access_enabled ? "Active" : "No access"}</span><small class="${due > 0 ? "owes" : ""}">${due > 0 ? money(due) + " owed" : due < 0 ? money(-due) + " credit" : "Settled"}</small></div></div>`; }).join("") || '<p class="muted small">No members yet.</p>';
  }
  paneHooks.members = loadMembersPane;

  /* tap a member: their profile and a direct message box */
  const memberSheet = $("#member-sheet");
  function renderMemberSheet() {
    const p = memberList.find(x => x.id === openMemberId); if (!p) return;
    const due = Math.round((memberOwed.get(p.id) || 0) * 100) / 100;
    const avatar = typeof p.avatar === "string" && p.avatar.startsWith("data:image/jpeg;base64,") ? `<img src="${p.avatar}" alt="">` : SILHOUETTE;
    $("#ms-avatar").innerHTML = avatar;
    $("#ms-name").textContent = p.display_name || p.username || "Member";
    $("#ms-sub").textContent = [p.username ? "@" + p.username : "", p.created_at ? "joined " + new Date(p.created_at).toLocaleDateString() : "", p.access_enabled ? "" : "no access"].filter(Boolean).join(" · ");
    $("#ms-balance").innerHTML = `<b class="${due > 0 ? "owes" : ""}">${due > 0 ? money(due) + " owed" : due < 0 ? money(-due) + " credit" : "Settled"}</b>`;
    const orders = ownerOrders.filter(o => o.customer_id === p.id).slice(0, 5);
    $("#ms-orders").innerHTML = orders.map(o => `<div class="bal-entry"><span>${when(o.created_at)}</span><span>${safe(o.item)} · ${safe(o.quantity)}</span><b>${money(o.total_amount)}</b></div>`).join("") || '<p class="muted small">No orders yet.</p>';
    const rows = ownerPlain().filter(m => m.customer_id === p.id).sort((x, y) => String(x.created_at).localeCompare(String(y.created_at))).slice(-30);
    const bubbles = rows.map(m => '<div class="msg-grp">' + (isDM(m) ? "" : bub("them", m.id, m.message, `${bodyHtml(m)}<small>${when(m.created_at)}</small>`)) + replyLines(m.reply).map(l => bub("me", m.id, l, `<b>You</b>${lineHtml(l)}`)).join("") + (replyLines(m.reply).length && m.member_read_at && m.replied_at && new Date(m.member_read_at) >= new Date(m.replied_at) ? '<small class="seen">✓ Seen</small>' : "") + "</div>").join("");
    $("#ms-msg-count").textContent = rows.length;
    patch($("#ms-chat"), bubbles ? `<div class="chat">${bubbles}</div>` : '<p class="muted small">No messages with this member yet.</p>');
  }
  async function markMemberRead(cid) {                           // you opened the chat: those messages are read
    if (!cid || !ownerMsgs.some(m => m.customer_id === cid && !isDM(m) && !m.owner_read_at)) return;
    const stamp = new Date().toISOString();
    ownerMsgs.forEach(m => { if (m.customer_id === cid && !m.owner_read_at) m.owner_read_at = stamp; });
    refreshOwnerCounts();
    const { error } = await supabase.rpc("owner_mark_read", { p_customer: cid }); if (error) console.error(error);
  }
  const msChatOpen = () => !memberSheet.hidden && !$("#ms-pane-msgs").hidden && openMemberId;
  function setMsTab(tab) {
    $$("#ms-tabs [data-mstab]").forEach(b => b.classList.toggle("on", b.dataset.mstab === tab));
    $("#ms-pane-profile").hidden = tab !== "profile"; $("#ms-pane-msgs").hidden = tab !== "msgs"; $("#member-sheet .ms-foot").hidden = tab !== "msgs";
    const body = $("#member-sheet .ms-body"); if (body) body.scrollTop = tab === "msgs" ? body.scrollHeight : 0;
    if (tab === "msgs") markMemberRead(openMemberId);
  }
  async function openMemberById(id, tab) {
    if (!memberList.some(x => x.id === id)) await loadMembersPane();
    if (memberList.some(x => x.id === id)) openMember(id, tab); else toast("That member could not be found.", "alert");
  }
  /* Clear = tidy your own screen (hidden for you only, nothing lost). Delete = gone for both sides. */
  async function deleteMemberMessages(rows, label, tidy) {
    if (!rows.length) { toast("Nothing to " + (tidy ? "clear" : "delete") + "."); return; }
    const n = rows.length + " message" + (rows.length === 1 ? "" : "s");
    if (!await ask(label + " (" + n + ")." + (tidy ? " Only hidden on your side, so the member still has them." : " This deletes it for both of you and can't be undone."), tidy ? "CLEAR" : "DELETE")) return;
    const ids = rows.map(m => m.id).filter(id => id != null);
    if (tidy) {
      const { data, error } = await supabase.from("messages").update({ owner_hidden: true }).in("id", ids).select("id");
      if (error) { console.error(error); toast("Could not clear them.", "alert"); return; }
      toast("Cleared " + (data || []).length + ".");
    } else {
      const { data, error } = await supabase.from("messages").delete().in("id", ids).select("id");
      if (error) { console.error(error); toast("Could not delete them.", "alert"); return; }
      const paths = rows.map(photoOf).filter(Boolean).map(p => p.path);
      if (paths.length) { try { await supabase.storage.from("nightshop-photos").remove(paths); } catch { /* ignore */ } }
      toast("Deleted " + (data || []).length + ".");
    }
    await loadOwnerMessages(); renderMemberSheet();
  }
  $("#ms-pane-msgs").addEventListener("click", event => {
    const b = event.target.closest("[data-ms-act]"); if (!b || !openMemberId) return;
    if (b.dataset.msAct === "cleared") { showCleared = !showCleared; b.textContent = showCleared ? "🙈 Hide cleared" : "👁 Show cleared"; loadOwnerMessages().then(renderMemberSheet); return; }
    const mine = ownerPlain().filter(m => m.customer_id === openMemberId);
    if (b.dataset.msAct === "done") { const open = mine.filter(m => !hasDone(m)); if (!open.length) toast("Nothing open."); else setMessageDone(open.map(m => m.id).join(","), true).then(renderMemberSheet); }
    else if (b.dataset.msAct === "old") deleteMemberMessages(mine.filter(m => Date.now() - new Date(m.created_at) > 30 * 864e5), "Clear messages older than 30 days", true);
    else deleteMemberMessages(mine, "Clear every message", true);
  });
  $("#ms-call-voice").addEventListener("click", () => { if (openMemberId) calls.start(openMemberId, "voice", $("#ms-name").textContent); });
  $("#ms-call-video").addEventListener("click", () => { if (openMemberId) calls.start(openMemberId, "video", $("#ms-name").textContent); });
  $("#ms-tabs").addEventListener("click", event => { const b = event.target.closest("[data-mstab]"); if (b) setMsTab(b.dataset.mstab); });
  function openMember(id, tab = "profile") { if (showCleared) { showCleared = false; loadOwnerMessages(); } $("#ms-cleared").textContent = "👁 Show cleared"; openMemberId = id; $("#ms-status").textContent = ""; $("#ms-text").value = ""; renderMemberSheet(); memberSheet.hidden = false; setMsTab(tab); }
  $("#mem-list").addEventListener("click", event => { const row = event.target.closest("[data-member]"); if (row) openMember(row.dataset.member); });
  $("#mem-list").addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { const row = event.target.closest("[data-member]"); if (row) { event.preventDefault(); openMember(row.dataset.member); } } });
  document.addEventListener("click", async event => {            // names anywhere (orders, messages, balances) open the member profile + message box
    const el = event.target.closest("[data-open-member]"); if (!el) return;
    event.stopPropagation();
    openMemberById(el.dataset.openMember, el.dataset.openTab || "profile");
  });
  $("#ms-close").addEventListener("click", () => { memberSheet.hidden = true; });
  let msReplyTo = "";
  const setMsReply = q => { msReplyTo = q || ""; $("#ms-chip").hidden = !msReplyTo; $("#ms-chip span").textContent = "↩ " + msReplyTo; if (q) $("#ms-text").focus(); };
  $("#ms-chip button").addEventListener("click", () => setMsReply(""));
  enableSwipe($("#ms-chat"), async b => {
    const row = ownerMsgs.find(m => String(m.id) === b.dataset.mid); if (!row) return;
    if (b.classList.contains("me") && !isDM(row) && replyLines(row.reply).length > 0) {            // your own reply: take back just that line
      if (!await ask("Delete this reply?", "DELETE")) return;
      const lines = String(row.reply).split("\n"), at = lines.findIndex(l => l.trim() === b.dataset.line); if (at >= 0) lines.splice(at, 1);
      const { error } = await supabase.from("messages").update({ reply: lines.join("\n") || null }).eq("id", row.id);
      if (error) { toast("Could not delete it.", "alert"); return; }
      await loadOwnerMessages(); renderMemberSheet(); return;
    }
    deleteMemberMessages([row], isDM(row) ? "Delete this message" : "Delete this message and its reply");
  }, b => setMsReply(b.dataset.q));
  $("#ms-photo").addEventListener("click", () => { $("#ms-file").value = ""; $("#ms-file").click(); });
  $("#ms-file").addEventListener("change", async event => {
    const file = event.target.files?.[0]; if (!file || !openMemberId) return;
    $("#ms-status").textContent = "Sending the picture…";
    try {
      const path = await uploadPicture(file, openMemberId), cap = $("#ms-text").value.trim();
      const { error } = await supabase.from("messages").insert({ customer_id: openMemberId, message: "📣DM", reply: "📷|" + path + (cap ? "|" + cleanCaption(cap) : ""), replied_at: new Date().toISOString(), owner_read_at: new Date().toISOString() });
      if (error) { try { await supabase.storage.from("nightshop-photos").remove([path]); } catch { /* ignore */ } throw new Error("The picture could not be sent."); }
      $("#ms-text").value = ""; $("#ms-status").textContent = "Sent. They get an alert.";
      await loadOwnerMessages(); renderMemberSheet(); const body = $("#member-sheet .ms-body"); if (body) body.scrollTop = body.scrollHeight;
    } catch (e) { $("#ms-status").textContent = e.message; }
  });
  $("#ms-form").addEventListener("submit", async event => {
    event.preventDefault();
    const typed = $("#ms-text").value.trim(); if (!typed || !openMemberId) return;
    const text = withQuote(msReplyTo, typed);
    const btn = event.submitter; if (btn) btn.disabled = true;
    const { error } = await supabase.from("messages").insert({ customer_id: openMemberId, message: "📣DM", reply: text.slice(0, 1000), replied_at: new Date().toISOString(), owner_read_at: new Date().toISOString() });
    if (btn) btn.disabled = false;
    if (error) { console.error(error); $("#ms-status").textContent = "Could not send it. Try again."; return; }
    $("#ms-text").value = ""; setMsReply(""); $("#ms-status").textContent = "Sent. They get an alert.";
    await loadOwnerMessages(); renderMemberSheet(); const body = $("#member-sheet .ms-body"); if (body) body.scrollTop = body.scrollHeight;
  });
  $("#memo-form").addEventListener("submit", async event => {
    event.preventDefault();
    const body = $("#memo-body").value.trim(); if (!body) return;
    const btn = event.submitter; if (btn) btn.disabled = true;
    const { error } = await supabase.from("memos").insert({ body: body.slice(0, 600) });
    if (btn) btn.disabled = false;
    if (error) { console.error(error); $("#memo-status").textContent = "Could not post it. Try again."; return; }
    $("#memo-body").value = ""; $("#memo-status").textContent = "Posted. Members see it on their profile."; await loadMembersPane();
  });
  $("#memo-list").addEventListener("click", async event => {
    const del = event.target.closest("[data-memo-del]"); if (!del) return;
    if (!(await ask("Take this memo down for everyone?", "Delete"))) return;
    const { error } = await supabase.from("memos").delete().eq("id", del.dataset.memoDel);
    if (error) { toast("Could not delete it.", "alert"); return; }
    await loadMembersPane();
  });

  const knownPending = new Set();
  let ownerOrdersLoaded = false, ownerOrders = [], ownerMsgs = [], showCleared = false;   // showCleared: owner-only peek at messages you tidied away
  const ownerNames = new Map();
  const learnNames = async ids => { (await names(ids)).forEach((value, key) => ownerNames.set(key, value)); };

  const ownerBubbles = (thread, name) => thread.map(m => {
    const t = parseTagged(m), out = [];
    const theirs = t.kind === "delivery" ? "📦 Delivery" + (t.body ? "\n" + t.body : "") : t.kind === "meetup" ? "🤝 Meet up requested" + (t.body ? "\n" + t.body : "") : t.kind === "note" ? t.body : "";
    if (theirs) out.push(`<div class="bubble them">${safe(theirs)}<small>${safe(name)} · ${when(m.created_at)}</small></div>`);
    replyLines(m.reply).forEach(line => out.push(`<div class="bubble me"><b>You</b>${lineHtml(line)}</div>`));
    return out.join("");
  }).join("");

  let ownerFreshMsgs = false;
  let ownerTab = "active", msgTab = "active";
  const ownerRows = () => ownerOrders.map(o => { const thread = threadFor(o.id, ownerMsgs, o.customer_id); return { o, thread, done: isDone(o, thread), finished: isFinished(o, thread) }; });
  // order chats show on their order card; show a message on its own only if no matching order is loaded
  const ownerPlain = () => ownerMsgs.filter(m => { const t = parseTagged(m); return !t || !ownerOrders.some(o => String(o.id) === t.orderId && o.customer_id === m.customer_id); });
  function updateMemberBadges() {                                  // red bubble on a member's name when they have a message you haven't answered
    const waiting = new Map();
    ownerPlain().forEach(m => { if (m.customer_id && !isDM(m) && !m.owner_read_at) waiting.set(m.customer_id, (waiting.get(m.customer_id) || 0) + 1); });
    $$("[data-bc]").forEach(el => { const n = waiting.get(el.dataset.bc) || 0; el.textContent = n > 9 ? "9+" : String(n); el.hidden = !n; });
  }
  function refreshOwnerCounts() {
    updateMemberBadges();
    const rows = ownerRows(), plain = ownerPlain();
    $("#owner-tabs-count-active").textContent = rows.filter(r => !r.finished).length;
    $("#owner-tabs-count-history").textContent = rows.filter(r => r.finished).length;
    const convos = list => new Set(list.map(m => m.customer_id)).size;           // one conversation per member
    $("#msg-tabs-count-active").textContent = convos(plain.filter(m => !hasDone(m))) + helpRows.length;
    $("#msg-tabs-count-history").textContent = convos(plain.filter(hasDone));
    const fresh = plain.some(m => !isDM(m) && !m.owner_read_at) || helpRows.length > 0;     // a message you have not opened yet
    const mb = $("#msg-pane-btn"); if (mb) mb.classList.toggle("has-new", fresh);
    ownerFreshMsgs = fresh;
    $$("#open-profile, .spot-profile").forEach(el => el.classList.toggle("has-new", fresh));
  }
  function setOwnerTab(tab) {
    ownerTab = tab;
    $$("#owner-tabs [data-tab]").forEach(btn => btn.classList.toggle("on", btn.dataset.tab === tab));
    const onBalances = tab === "balances";
    ["#owner-orders-title", "#owner-orders"].forEach(sel => { $(sel).hidden = onBalances; });
    if (onBalances) $("#owner-hist-tools").hidden = true;
    $("#owner-balances").hidden = !onBalances;
    if (onBalances) { loadBalances(); return; }
    $("#owner-orders-title").textContent = tab === "history" ? "PAST ORDERS" : "INCOMING ORDERS";
    $("#owner-hist-tools").hidden = tab !== "history";
    renderOwnerOrders();
  }
  function setMsgTab(tab) {
    msgTab = tab;
    $$("#msg-tabs [data-tab]").forEach(btn => btn.classList.toggle("on", btn.dataset.tab === tab));
    $("#owner-messages-title").textContent = tab === "history" ? "OLD MESSAGES" : "CUSTOMER MESSAGES";
    ownerHelpRender(); renderOwnerMessages();
  }
  $("#msg-tabs").addEventListener("click", event => { const btn = event.target.closest("[data-tab]"); if (btn) setMsgTab(btn.dataset.tab); });
  $("#owner-tabs").addEventListener("click", event => { const btn = event.target.closest("[data-tab]"); if (btn) setOwnerTab(btn.dataset.tab); });

  $("#owner-hist-tools").addEventListener("click", async event => {
    const b = event.target.closest("[data-oh]"); if (!b) return;
    let rows = ownerRows().filter(r => r.finished);
    if (b.dataset.oh === "old") rows = rows.filter(r => Date.now() - new Date(r.o.created_at) > 30 * 864e5);
    if (!rows.length) { toast("Nothing to delete."); return; }
    if (!await ask((b.dataset.oh === "old" ? "Delete past orders older than 30 days" : "Clear all past orders") + " (" + rows.length + ") and their chats? Members' balances are NOT changed. This can't be undone.", "DELETE")) return;
    const oids = rows.map(r => r.o.id), mids = rows.flatMap(r => r.thread.map(m => m.id)).filter(id => id != null);
    const photos = rows.flatMap(r => r.thread).map(photoOf).filter(Boolean).map(p => p.path);
    if (mids.length) { const m = await supabase.from("messages").delete().in("id", mids); if (m.error) { console.error(m.error); toast("Could not delete the chats.", "alert"); return; } }
    const o = await supabase.from("orders").delete().in("id", oids).select("id");
    if (o.error) { console.error(o.error); toast("Could not delete the orders.", "alert"); return; }
    if (photos.length) { try { await supabase.storage.from("nightshop-photos").remove(photos); } catch { /* ignore */ } }
    toast("Deleted " + (o.data || []).length + " past orders.");
    await loadOwnerOrders?.(); await loadOwnerMessages();
  });

  function renderOwnerOrders() {
    const all = ownerRows();
    const rows = all.filter(r => ownerTab === "history" ? r.finished : !r.finished);
    const rank = r => cls(r.o.status) === "pending" ? 0 : 1;
    if (ownerTab === "active") rows.sort((x, y) => rank(x) - rank(y));
    refreshOwnerCounts();
    patch($("#owner-orders"), rows.map(({ o, thread, done }) => {
      const name = ownerNames.get(o.customer_id) || "Member";
      const target = [...thread].reverse().find(m => parseTagged(m).kind !== "order") || thread[thread.length - 1];
      const chat = thread.length
        ? `<div class="thread-box"><span class="fulfil-tag">CONVERSATION</span><div class="chat">${ownerBubbles(thread, name)}</div>${done ? '<div class="bubble sys">✅ Done</div>' : `<form class="msg-bar small-bar" data-msg="${safe(target.id ?? "")}" data-append="1"><input data-draft="r:${safe(target.id ?? "")}" name="reply" maxlength="500" placeholder="Reply to ${safe(name)}…" autocomplete="off" required><button type="submit" aria-label="Send reply">➤</button></form>`}</div>`
        : '<small class="pending-note">No conversation yet (older order)</small>';
      const pill = done ? '<span class="status status-done">Done ✅</span>' : `<span class="status status-${cls(o.status)}">${statusLabel(o.status)}</span>`;
      return `<div class="row-card order-card ${!done && cls(o.status) === "pending" ? "is-new" : ""} ${done ? "is-done" : ""}" data-order-card="${safe(o.id)}"><div><span class="o-name" data-open-member="${safe(o.customer_id)}" role="button" tabindex="0">${safe(name)} 👤</span><b>${safe(o.item)}</b><small>${safe(o.quantity)} · ${money(o.total_amount)} · ${when(o.created_at)}</small></div>${pill}<div class="decide">${cls(o.status) === "cancelled" ? "<small>Cancelled by the member</small>" : done ? `<button type="button" class="d-wait" data-reopen="${safe(o.id)}">↩ Reopen</button>` : `<button type="button" class="d-confirm" data-order="${safe(o.id)}" data-status="confirmed">Confirm</button><button type="button" class="d-deny" data-order="${safe(o.id)}" data-status="denied" ${cls(o.status) === "denied" ? "disabled" : ""}>Deny</button><button type="button" class="d-wait" data-order="${safe(o.id)}" data-status="waitlisted">Waitlist</button><button type="button" class="d-done" data-done="${safe(o.id)}">Done</button>`}</div>${cls(o.status) === "denied" ? "" : `<button type="button" class="bal-add ${ownerCharged.has(o.id) ? "on" : ""}" data-charge="${safe(o.id)}">${ownerCharged.has(o.id) ? "✓ On their balance · tap to remove" : "💵 Add to balance · " + money(o.total_amount)}</button>`}${chat}</div>`;
    }).join("") || (ownerTab === "history" ? "No past orders yet." : "No open orders."));
  }
  const orderCard = id => $('#owner-orders [data-order-card="' + id + '"]');

  /* notes left through the shadowman window outside (people locked out or with questions) */
  let helpRows = [];
  function ownerHelpRender() {
    const show = helpRows.length > 0 && msgTab !== "history";
    $("#owner-help-title").hidden = !show; $("#owner-help").hidden = !show;
    $("#owner-help").innerHTML = helpRows.map(r => `<div class="row-card"><div><b>${safe(r.name)}</b> · <small>${safe(r.contact)}</small><small>${safe(when(r.created_at))}</small><div class="reply">${safe(r.message)}</div></div><div class="decide"><button type="button" class="d-done" data-help-del="${safe(r.id)}">Done</button></div></div>`).join("");
  }
  loadHelp = async () => {};                                  // help notes arrive with the messages (see loadOwnerMessages)
  $("#owner-help").addEventListener("click", async event => {
    const btn = event.target.closest("[data-help-del]"); if (!btn) return;
    btn.disabled = true;
    const { error } = await supabase.from("messages").update({ reply: DONE, replied_at: new Date().toISOString() }).eq("id", btn.dataset.helpDel);
    if (error) { btn.disabled = false; return; }
    helpRows = helpRows.filter(r => String(r.id) !== btn.dataset.helpDel); ownerHelpRender();
    $$("#open-profile, .spot-profile").forEach(el => { if (!helpRows.length && !ownerFreshMsgs) el.classList.remove("has-new"); }); refreshOwnerCounts();
  });

  let ownerCharged = new Set();                                 // orders already added to a member's balance
  loadOwnerOrders = async () => {
    const { data, error } = await supabase.from("orders").select("id,customer_id,item,quantity,total_amount,status,created_at").order("created_at", { ascending: false }).limit(100);
    if (error) { $("#owner-orders").textContent = "Could not load orders."; return; }
    ownerOrders = data || [];
    const charged = await supabase.from("ledger").select("order_id").not("order_id", "is", null);
    if (!charged.error) ownerCharged = new Set((charged.data || []).map(r => r.order_id));
    const waiting = helpRows.length > 0 || ownerFreshMsgs || ownerOrders.some(o => cls(o.status) === "pending" && !isDone(o, threadFor(o.id, ownerMsgs, o.customer_id)));
    $$("#open-profile, .spot-profile").forEach(el => el.classList.toggle("has-new", waiting));   // a dot on the profile buttons: something needs you
    await learnNames(ownerOrders.map(o => o.customer_id));
    renderOwnerOrders();
    ownerOrders.forEach(o => {
      if (cls(o.status) === "pending" && !knownPending.has(o.id)) {
        if (ownerOrdersLoaded) toast("New order: " + o.item + " · " + money(o.total_amount), "alert", () => ownerShow.order(o.id));
        knownPending.add(o.id);
      }
    });
    ownerOrdersLoaded = true;
  };
  $("#owner-orders").addEventListener("click", async event => {
    const chargeButton = event.target.closest("[data-charge]");
    if (chargeButton) {
      const id = chargeButton.dataset.charge, o = ownerOrders.find(x => String(x.id) === id); if (!o) return;
      chargeButton.disabled = true;
      if (ownerCharged.has(o.id)) {
        if (!(await ask("Take this order off their balance?", "Remove"))) { chargeButton.disabled = false; return; }
        const { error } = await supabase.from("ledger").delete().eq("order_id", o.id);
        if (error) { console.error(error); toast("Could not remove it.", "alert"); chargeButton.disabled = false; return; }
        toast("Removed from their balance.");
      } else {
        const { error } = await supabase.from("ledger").insert({ customer_id: o.customer_id, amount: Number(o.total_amount), note: ("Order: " + o.item + " x" + o.quantity).slice(0, 190), order_id: o.id });
        if (error) { console.error(error); toast(Number(o.total_amount) > 0 ? "Could not add it. It may already be on their balance." : "That order has no amount to add.", "alert"); chargeButton.disabled = false; await loadOwnerOrders(); return; }
        toast(money(o.total_amount) + " added to " + (ownerNames.get(o.customer_id) ? ownerNames.get(o.customer_id) + "’s" : "their") + " balance.");
      }
      await loadOwnerOrders(); return;
    }
    const doneButton = event.target.closest("[data-done]");
    if (doneButton) { await markDone(doneButton.dataset.done); return; }
    const reopenButton = event.target.closest("[data-reopen]");
    if (reopenButton) { await reopenOrder(reopenButton.dataset.reopen); return; }
    const button = event.target.closest("[data-order]"); if (!button) return;
    button.disabled = true;
    const { error } = await supabase.from("orders").update({ status: button.dataset.status }).eq("id", button.dataset.order);
    if (error) { console.error(error); toast("Could not update that order.", "alert"); } else { toast("Order marked " + button.dataset.status + "."); }
    await loadOwnerOrders();
  });
  async function markDone(orderId) {
    const order = ownerOrders.find(o => String(o.id) === String(orderId)); if (!order) return;
    if (!(await ask("Mark this order done? The customer's chat for it will close.", "Mark done"))) return;
    const thread = threadFor(order.id, ownerMsgs, order.customer_id), last = thread[thread.length - 1];
    const result = last
      ? await supabase.from("messages").update({ reply: (last.reply ? last.reply + "\n" : "") + DONE }).eq("id", last.id).select("id")
      : await supabase.from("orders").update({ status: "done" }).eq("id", order.id).select("id");   // older order with no conversation
    if (result.error || !(result.data || []).length) { console.error(result.error); toast("Could not mark it done.", "alert"); return; }
    toast("Order marked done.");
    await Promise.all([loadOwnerMessages(), loadOwnerOrders()]);
  }

  async function reopenOrder(orderId) {
    const order = ownerOrders.find(o => String(o.id) === String(orderId)); if (!order) return;
    const marked = threadFor(order.id, ownerMsgs, order.customer_id).filter(hasDone);
    const results = marked.length
      ? await Promise.all(marked.map(m => supabase.from("messages").update({ reply: stripDone(m.reply) || null }).eq("id", m.id).select("id")))
      : [await supabase.from("orders").update({ status: "confirmed" }).eq("id", order.id).select("id")];
    if (results.some(r => r.error || !(r.data || []).length)) { toast("Could not reopen it.", "alert"); return; }
    toast("Order reopened.");
    await Promise.all([loadOwnerMessages(), loadOwnerOrders()]);
  }
  async function setMessageDone(idList, done) {
    const rows = String(idList).split(",").map(id => ownerMsgs.find(x => String(x.id) === id)).filter(Boolean); if (!rows.length) return;
    const results = await Promise.all(rows.map(m => supabase.from("messages").update({ reply: done ? (m.reply ? m.reply + "\n" : "") + DONE : (stripDone(m.reply) || null) }).eq("id", m.id).select("id")));
    if (results.some(x => x.error || !(x.data || []).length)) { console.error(results); toast("Could not update that conversation.", "alert"); return; }
    toast(done ? "Moved to History." : "Message reopened.");
    await loadOwnerMessages();
  }
  $("#owner-messages").addEventListener("click", event => {
    const d = event.target.closest("[data-msg-done]"), r = event.target.closest("[data-msg-reopen]");
    if (d) setMessageDone(d.dataset.msgDone, true);
    if (r) setMessageDone(r.dataset.msgReopen, false);
  });

  const knownMessages = new Set();
  let ownerMessagesLoaded = false;
  loadOwnerMessages = async () => {
    const { data, error } = await supabase.from("messages").select("*").order("created_at", { ascending: false }).limit(600);
    const box = $("#owner-messages");
    if (error) { box.textContent = "Could not load messages."; return; }
    const all = data || [], isHelpRow = m => m.customer_id == null && String(m.message).startsWith("🆘HELP|");
    helpRows = all.filter(m => isHelpRow(m) && !hasDone(m)).map(m => { const [, name = "", contact = "", ...rest] = String(m.message).split("|"); return { id: m.id, name, contact, message: rest.join("|"), created_at: m.created_at }; });
    ownerHelpRender();
    refreshOwnerCounts();
    if (helpRows.length || ownerFreshMsgs) $$("#open-profile, .spot-profile").forEach(el => el.classList.add("has-new"));
    ownerMsgs = all.filter(m => !isHelpRow(m) && (showCleared || !m.owner_hidden));
    if (msChatOpen()) { const stamp = new Date().toISOString(); ownerMsgs.forEach(m => { if (m.customer_id === openMemberId && !m.owner_read_at) m.owner_read_at = stamp; }); supabase.rpc("owner_mark_read", { p_customer: openMemberId }); }
    await learnNames(ownerMsgs.map(m => m.customer_id));
    renderOwnerMessages();
    ownerMsgs.forEach(m => {
      const key = m.id ?? m.created_at;
      if (knownMessages.has(key)) return;
      knownMessages.add(key);
      if (!ownerMessagesLoaded || m.reply) return;
      const t = parseTagged(m), name = ownerNames.get(m.customer_id) || "Member";
      if (t && t.kind === "order") return;                      // the order alert already covers this one
      if (t) toast(name + " · " + kindLabel(t.kind) + (t.body ? ": " + t.body.slice(0, 50) : ""), "alert", () => ownerShow.order(t.orderId));
      else toast("New message from " + name + ": " + previewText(m), "alert", () => ownerShow.message(m.id));
    });
    ownerMessagesLoaded = true;
    renderOwnerOrders();
  };
  function renderOwnerMessages() {
    const box = $("#owner-messages");
    const plain = ownerPlain().filter(m => msgTab === "history" ? hasDone(m) : !hasDone(m));
    refreshOwnerCounts();
    // one card per member: the whole back-and-forth in one place, with one box to keep replying in
    const groups = new Map();
    plain.forEach(m => { const k = m.customer_id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); });
    const cards = [...groups.entries()].map(([cid, rows]) => {
      rows.sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)));
      const name = safe(ownerNames.get(cid) || "Member"), latest = rows[rows.length - 1];
      const ids = rows.map(m => m.id ?? "").join(" "), idList = rows.map(m => m.id ?? "").join(",");
      const bubbles = rows.map(m => {
        const out = isDM(m) ? [] : [`<div class="bubble them">${photoOf(m) ? bodyHtml(m) : safe(String(m.message).replace(TAG, ""))}<small>${when(m.created_at)}</small></div>`];
        replyLines(m.reply).forEach(line => out.push(`<div class="bubble me"><b>You</b>${lineHtml(line)}</div>`));
        return out.join("");
      }).join("");
      const head = `<span class="o-name" data-open-member="${safe(cid)}" data-open-tab="msgs" role="button" tabindex="0">${name} 👤</span><div class="chat">${bubbles}</div>`;
      if (msgTab === "history") return { at: latest.created_at, html: `<div class="row-card msg is-done" data-msg="${safe(latest.id ?? "")}" data-msg-ids="${safe(ids)}"><div>${head}</div><div class="decide"><button type="button" class="d-wait" data-msg-reopen="${safe(idList)}">↩ Reopen</button></div></div>` };
      const answered = rows.some(m => replyLines(m.reply).length);
      return { at: latest.created_at, html: `<form class="row-card msg reply-form" data-msg="${safe(latest.id ?? "")}" data-msg-ids="${safe(ids)}" data-append="1"><div>${head}<div class="msg-bar small-bar"><input data-draft="m:${safe(cid)}" name="reply" maxlength="1000" placeholder="${answered ? "Send another reply…" : "Reply as the shadow…"}" autocomplete="off" required><button type="submit" aria-label="Send reply">➤</button></div><div class="decide"><button type="button" class="d-done" data-msg-done="${safe(idList)}">✅ Done · move to history</button></div></div></form>` };
    });
    cards.sort((x, y) => String(y.at).localeCompare(String(x.at)));
    patch(box, cards.slice(0, 40).map(c => c.html).join("") || (msgTab === "history" ? "No old messages yet." : "No messages."));
  }
  ownerShow.order = id => {
    openProfile("orders");
    const row = ownerRows().find(r => String(r.o.id) === String(id));
    setOwnerTab(row && row.finished ? "history" : "active");
    setTimeout(() => flash(orderCard(id)), 100);
  };
  ownerShow.message = id => {
    const m = ownerMsgs.find(x => String(x.id) === String(id));
    openProfile("members");
    if (m && m.customer_id) openMemberById(m.customer_id, "msgs");
  };
  async function sendOwnerReply(event) {
    event.preventDefault();
    const formEl = event.target.closest("[data-msg]"); if (!formEl || !formEl.dataset.msg) { toast("This message has no id, so it can't be answered.", "alert"); return; }
    let text = formEl.elements.reply.value.trim(); if (!text) return;
    if (formEl.dataset.append) {                                // order chat: add to earlier replies instead of replacing them
      const current = ownerMsgs.find(m => String(m.id) === formEl.dataset.msg);
      if (current?.reply) text = current.reply + "\n" + text;
    }
    const { data, error } = await supabase.from("messages").update({ reply: text }).eq("id", formEl.dataset.msg).select("id");
    if (error || !(data || []).length) { console.error(error); toast("Could not send the reply.", "alert"); return; }
    formEl.elements.reply.value = "";
    toast("Reply sent.");
    await loadOwnerMessages();
  }
  $("#owner-messages").addEventListener("submit", sendOwnerReply);
  $("#owner-orders").addEventListener("submit", sendOwnerReply);

  const inviteUrl = () => location.origin + location.pathname.replace(/index\.html$/, "") + "?invite=1";
  $("#invite-share").addEventListener("click", async () => {
    try {
      if (navigator.share) await navigator.share({ title: "Lu’s Lounge", text: "You're invited. Tap to enter Lu’s Lounge.", url: inviteUrl() });
      else throw new Error("no share");
    } catch (e) { if (e?.name !== "AbortError") $("#invite-note").textContent = "Sharing isn't available here. Tap Copy link instead."; }
  });
  $("#invite-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(inviteUrl()); $("#invite-note").textContent = "Link copied."; }
    catch { $("#invite-note").textContent = "Couldn't copy. Use the QR code or Share instead."; }
  });

  const artworkInput = $("#exterior-upload");
  const artworkStatus = $("#exterior-upload-status");
  artworkInput?.addEventListener("change", async () => {
    const file = artworkInput.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 15 * 1024 * 1024) {
      artworkStatus.textContent = "Choose a JPG, PNG, or WebP image under 15 MB.";
      artworkInput.value = "";
      return;
    }
    artworkInput.disabled = true;
    artworkStatus.textContent = "Uploading exterior artwork…";
    try {
      const { error } = await supabase.storage.from("nightshop-artwork").upload("exterior/current", file, {
        upsert: true, contentType: file.type, cacheControl: "0"
      });
      if (error) throw error;
      const { data } = supabase.storage.from("nightshop-artwork").getPublicUrl("exterior/current");
      const image = document.querySelector("#exterior-artwork");
      if (image) image.src = data.publicUrl + "?v=" + Date.now();
      artworkStatus.textContent = "Exterior artwork is live. Sign out to see it on the storefront.";
    } catch (error) {
      console.error("Exterior artwork upload failed:", error);
      artworkStatus.textContent = "Upload failed: " + (error?.message || "Please try again.");
    } finally {
      artworkInput.disabled = false;
    }
  });


  /* add a member: a one-time invite code + PIN, or an account made right here */
  const callMembers = async payload => {
    const { data: { session } } = await supabase.auth.getSession();
    const response = await fetch(SUPABASE_URL + "/functions/v1/owner-members", {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": SUPABASE_ANON_KEY, "Authorization": "Bearer " + (session?.access_token || "") },
      body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) throw new Error(result.error || "That didn’t work. Please try again.");
    return result;
  };
  $("#mem-invite").addEventListener("click", async () => {
    const btn = $("#mem-invite"), box = $("#mem-code"), status = $("#mem-status");
    btn.disabled = true; status.textContent = "Making a code…";
    try {
      const { code, pin } = await callMembers({ action: "invite" });
      const text = "Join Lu’s Lounge: " + inviteUrl() + "  Code: " + code + "  PIN: " + pin;
      box.hidden = false;
      box.innerHTML = `<div><span>CODE</span><b>${safe(code)}</b></div><div><span>PIN</span><b>${safe(pin)}</b></div><div class="app-row"><button type="button" data-mem-copy>Copy</button><button type="button" class="ghost" data-mem-share>📤 Share</button></div>`;
      box.dataset.text = text;
      status.textContent = "Shown once. Give it to one person. It stops working after 7 days or one use.";
    } catch (e) { status.textContent = e.message; }
    finally { btn.disabled = false; }
  });
  $("#mem-code").addEventListener("click", async event => {
    const text = $("#mem-code").dataset.text || "";
    if (event.target.closest("[data-mem-copy]")) { try { await navigator.clipboard.writeText(text); $("#mem-status").textContent = "Copied."; } catch { $("#mem-status").textContent = "Couldn’t copy. Read it off the screen instead."; } }
    if (event.target.closest("[data-mem-share]")) { try { if (navigator.share) await navigator.share({ title: "Lu’s Lounge", text }); else $("#mem-status").textContent = "Sharing isn’t available here. Tap Copy instead."; } catch { /* cancelled */ } }
  });
  $("#mem-create").addEventListener("click", async () => {
    const user = $("#mem-user"), pass = $("#mem-pass"), status = $("#mem-status"), btn = $("#mem-create");
    btn.disabled = true; status.textContent = "Creating…";
    try {
      const result = await callMembers({ action: "create", username: user.value.trim(), password: pass.value });
      status.textContent = result.message + " Password: " + pass.value;
      user.value = ""; pass.value = "";
    } catch (e) { status.textContent = e.message; }
    finally { btn.disabled = false; }
  });


  /* auto-close schedule: days + time, applied by the server */
  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], ORDER = [1, 2, 3, 4, 5, 6, 0];
  const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York"; } catch { return "America/New_York"; } })();
  let schedule = { enabled: false, tz, days: Object.fromEntries(DAYS.map((_, i) => [i, { on: true, time: "22:00" }])) };
  const drawSchedule = () => {
    $("#sch-enabled").checked = schedule.enabled;
    $("#sch-days").innerHTML = ORDER.map(i => `<div class="sch-row"><label><input type="checkbox" data-sch-on="${i}" ${schedule.days[i].on ? "checked" : ""}> ${DAYS[i]}</label><input type="time" data-sch-time="${i}" value="${schedule.days[i].time}" ${schedule.days[i].on ? "" : "disabled"}></div>`).join("");
  };
  const readSchedule = () => {
    schedule.enabled = $("#sch-enabled").checked;
    ORDER.forEach(i => { schedule.days[i] = { on: $(`[data-sch-on="${i}"]`).checked, time: $(`[data-sch-time="${i}"]`).value || "22:00" }; });
  };
  const callClock = async payload => {
    const { data: { session } } = await supabase.auth.getSession();
    const response = await fetch(SUPABASE_URL + "/functions/v1/shop-clock", { method: "POST", headers: { "Content-Type": "application/json", "apikey": SUPABASE_ANON_KEY, "Authorization": "Bearer " + (session?.access_token || "") }, body: JSON.stringify(payload) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) throw new Error(result.error || "That didn’t work. Please try again.");
    return result;
  };
  drawSchedule();
  callClock({ action: "get" }).then(r => { if (r.schedule) { schedule = r.schedule; drawSchedule(); } }).catch(() => {});
  $("#sch-days").addEventListener("change", event => {
    const on = event.target.closest("[data-sch-on]");
    if (on) $(`[data-sch-time="${on.dataset.schOn}"]`).disabled = !on.checked;
  });
  $("#sch-all").addEventListener("click", () => {
    const first = $$("[data-sch-time]").find(el => !el.disabled)?.value || "22:00";
    $$("[data-sch-time]").forEach(el => { el.value = first; });
    $("#sch-status").textContent = "Every day now uses " + first + ". Tap Save to keep it.";
  });
  $("#sch-save").addEventListener("click", async () => {
    const btn = $("#sch-save"), status = $("#sch-status");
    readSchedule(); schedule.tz = tz;
    btn.disabled = true; status.textContent = "Saving…";
    try {
      const r = await callClock({ action: "save", schedule });
      schedule = r.schedule; drawSchedule();
      const days = ORDER.filter(i => schedule.days[i].on);
      status.textContent = !schedule.enabled ? "Saved. Auto-close is off." : !days.length ? "Saved, but no days are picked, so nothing will close." : "Saved. The shop will close by itself on the days you picked (" + tz.replace(/_/g, " ") + " time)." + (r.closed_by_schedule ? " It is past a closing time, so it just closed." : "");
      if (r.closed_by_schedule) refreshStatus();
    } catch (e) { status.textContent = e.message; }
    finally { btn.disabled = false; }
  });


  /* inventory: In stock / Low / Out for each hologram, shared with everyone */
  const drawInventory = () => $$("#inv-rows [data-inv]").forEach(row => row.querySelectorAll("[data-level]").forEach(b => b.classList.toggle("on", b.dataset.level === levelOfKey(row.dataset.inv))));
  drawInventory();
  callClock({ action: "get" }).then(r => { if (r.inventory) { setInventory(r.inventory); drawInventory(); } }).catch(() => {});
  $("#inv-rows").addEventListener("click", async event => {
    const b = event.target.closest("[data-level]"); if (!b) return;
    const id = b.closest("[data-inv]").dataset.inv, before = { ...inventory }, next = { ...inventory, [id]: b.dataset.level };
    setInventory(next); drawInventory();
    const status = $("#inv-status"); status.textContent = "Saving…";
    try {
      const r = await callClock({ action: "inventory", inventory: next });
      setInventory(r.inventory); drawInventory();
      const row = STOCK.find(x => x.key === id), level = r.inventory[id], gone = itemLevel(row.item) === "out";
      status.textContent = row.label + ": " + (level === "out" ? (gone ? "out of stock. The hologram is gone." : "out of stock. It can't be ordered; the hologram blinks red.") : level === "low" ? "low. It blinks red but can still be ordered." : "back in stock.");
    } catch (e) { setInventory(before); drawInventory(); status.textContent = e.message; }
  });

  /* owner: pick a picture, it is cropped to the frame's shape (cover) and shared with everyone */
  const paintingInput = $("#painting-upload"), paintingStatus = $("#painting-status");
  const cropToFrame = file => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const W = 864, H = 1000, c = document.createElement("canvas"); c.width = W; c.height = H;
      const k = Math.max(W / img.naturalWidth, H / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
      c.getContext("2d").drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      URL.revokeObjectURL(url);
      c.toBlob(blob => blob ? resolve(blob) : reject(new Error("Could not read that picture.")), "image/jpeg", 0.9);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not read that picture.")); };
    img.src = url;
  });
  paintingInput.addEventListener("change", async () => {
    const file = paintingInput.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 15 * 1024 * 1024) { paintingStatus.textContent = "Choose a JPG, PNG, or WebP image under 15 MB."; paintingInput.value = ""; return; }
    paintingInput.disabled = true; paintingStatus.textContent = "Fitting and uploading…";
    try {
      const blob = await cropToFrame(file);
      const { error } = await supabase.storage.from("nightshop-artwork").upload(PAINTING, blob, { upsert: true, contentType: "image/jpeg", cacheControl: "0" });
      if (error) throw error;
      const { data } = supabase.storage.from("nightshop-artwork").getPublicUrl(PAINTING);
      showPainting(data.publicUrl + "?v=" + Date.now());
      paintingStatus.textContent = "Your picture is in the frame.";
    } catch (error) {
      console.error("Painting upload failed:", error);
      paintingStatus.textContent = "Upload failed: " + (error?.message || "Please try again.");
    } finally { paintingInput.disabled = false; paintingInput.value = ""; }
  });
  $("#painting-reset").addEventListener("click", async () => {
    paintingStatus.textContent = "Putting the gator back…";
    const { error } = await supabase.storage.from("nightshop-artwork").remove([PAINTING]);
    if (error) { paintingStatus.textContent = "Could not reset: " + error.message; return; }
    showPainting(null); paintingStatus.textContent = "The gator is back.";
  });
}

/* ---------- the Florida painting in the lounge: the owner's picture (if any) goes in the frame for everyone ---------- */
const PAINTING = "lounge/painting";
function showPainting(url) {
  $$(".lounge-painting").forEach(img => { if (url) { img.src = url; img.hidden = false; } else { img.removeAttribute("src"); img.hidden = true; } });
}
function loadPainting() {
  const { data } = supabase.storage.from("nightshop-artwork").getPublicUrl(PAINTING);
  const url = data.publicUrl + "?v=" + Math.floor(Date.now() / 60000);
  const probe = new Image();
  probe.onload = () => showPainting(url);
  probe.src = url;                                           // a 404 just keeps the built-in gator
}
loadPainting();

/* ---------- first-visit tutorial + the ? help table ---------- */
const TOUR = [
  { t: "Welcome to Lu’s Lounge", p: "I’m the shadow. I run the place. Let me show you around. It takes about a minute." },
  { t: "Look around", p: "Drag or swipe the room left and right to look around, or use the ‹ › arrows. Everything you can touch glows." },
  { t: "Order from the bar", p: "The three floating holograms on the bar are the menu: Honeydrippers, herbal teas and herbal shots. Tap one, choose what you want, and tap ORDER NOW. A hologram blinking red means it’s running low, but you can still order it. If a hologram is gone or a size is crossed off, it’s sold out." },
  { t: "Blue lights, red lights", p: "Blue outside means the lounge is open. Red means it’s closed. When it’s closed you can still sign in to check your profile and message me, but you can’t order." },
  { t: "What happens to your order", p: "I get an alert. I’ll mark it Confirmed, Declined or Waitlisted, and Done when it’s finished. You can chat with me about the order the whole time, to add directions or changes. Find your orders under My Orders in your profile." },
  { t: "The bathroom door", p: "Tap the BATHROOM door to send me a private message. Ask a question, or tell me about a delivery or meet-up." },
  { t: "Your profile", p: "Tap the floating profile icon. You’ll see your balance, the memo board with notices from the owner, your photo, and your orders. A red dot on it means something’s new." },
  { t: "Make signing in easier", p: "Set an App Lock: a 6-digit PIN or a swipe pattern. Without one, leaving the app signs you out and you’ll need your password each time. With one, you just enter your PIN or draw your pattern.", extra: "🛡️ Set it up now" },
  { t: "Questions? Find the ?", p: "Any time you’re stuck, tap the gold ? floating over the round table at the bottom left. Ask the shadow, and I’ll explain. Enjoy the lounge." }
];
const FAQ = [
  ["What do the blue and red lights mean?", "Blue lights outside and a blue crown mean the lounge is open. Red means it’s closed. When it’s closed you can still sign in and use your profile and the bathroom door, but you can’t order."],
  ["How do I order?", "Tap a floating hologram on the bar, pick a size and amount, then tap ORDER NOW. You’ll see it under My Orders in your profile."],
  ["What does a blinking red hologram mean? Or a missing one?", "Blinking red: it’s running low, but you can still order it. Gone: it’s sold out. In the order screen, a size marked OUT can’t be picked."],
  ["What do Confirmed, Declined, Waitlisted and Done mean?", "Confirmed: it’s accepted. Declined: it can’t be filled. Waitlisted: you’re in line, and I’ll tell you when it opens up. Done: it’s finished and moves to your History."],
  ["How do I change or add to my order?", "Open your profile, find the order under My Orders, and tap Conversation. Chat with me there until it’s marked Done."],
  ["How do I message you?", "Open your profile and tap Messages. You can write to me, send pictures and GIFs, and see my replies there."],
  ["Where do I see what I owe?", "In your profile, under Balance. It lists every charge and payment I’ve logged for you."],
  ["What is the memo board?", "Notices from the owner for everyone, like holiday hours. It’s in your profile, and a red dot shows when there’s a new one."],
  ["What is App Lock?", "A 6-digit PIN or swipe pattern that stays on your phone. With it, leaving the app locks it and you just enter your PIN to get back in. Without it, leaving the app signs you out. Set it in your profile under App Lock PIN."],
  ["I forgot my PIN or password.", "On the PIN screen, tap “Forgot it?” to sign in with your password. If you forgot your password, tap the shadowman in the outside window and leave a note with how to reach you."],
  ["How do I get alerts on my lock screen?", "In your profile, open App & Alerts and turn alerts on. On an iPhone, add the app to your Home Screen first. Alerts just say “Go to the lounge.”"],
  ["Why was I signed out?", "You get signed out if you leave the app without an App Lock set, or after 12 hours of not using it. Sign in again, and set an App Lock to make it easier."]
];
const tourSheet = $("#tour-sheet"), helpSheet = $("#help-sheet");
let tourStep = 0;
const tourKey = "ns-tour-v1-" + user.id;
function paintTour() {
  const step = TOUR[tourStep];
  $("#tour-title").textContent = step.t; $("#tour-text").textContent = step.p;
  $("#tour-dots").innerHTML = TOUR.map((_, i) => `<i class="${i === tourStep ? "on" : ""}"></i>`).join("");
  $("#tour-back").hidden = tourStep === 0;
  $("#tour-next").textContent = tourStep === TOUR.length - 1 ? "Got it" : "Next";
  const extra = $("#tour-extra"); extra.hidden = !step.extra; extra.textContent = step.extra || "";
}
function openTour() { tourStep = 0; helpSheet.hidden = true; paintTour(); tourSheet.hidden = false; }
function closeTour() { tourSheet.hidden = true; try { localStorage.setItem(tourKey, "1"); } catch { /* storage blocked */ } }
function closeHelp() { helpSheet.hidden = true; }
$("#tour-next").addEventListener("click", () => { if (tourStep >= TOUR.length - 1) closeTour(); else { tourStep++; paintTour(); } });
$("#tour-back").addEventListener("click", () => { if (tourStep > 0) { tourStep--; paintTour(); } });
$("#tour-close").addEventListener("click", closeTour);
$("#tour-extra").addEventListener("click", () => { closeTour(); openProfile(); const row = $('[data-pf="pin"]'); if (row) row.click(); });
$("#help-close").addEventListener("click", closeHelp);
$("#help-replay").addEventListener("click", openTour);
$("#help-list").innerHTML = FAQ.map(([q, a]) => `<details class="faq-item"><summary>${safe(q)}</summary><p>${safe(a)}</p></details>`).join("");
document.addEventListener("click", event => { if (event.target.closest("[data-help]")) { helpSheet.hidden = false; } });
document.addEventListener("keydown", event => { if (event.key === "Escape") { closeHelp(); if (!tourSheet.hidden) closeTour(); } });
{                                                              // everyone, owner included, sees the tour once on this phone (the ? replays it any time)
  let seen = false; try { seen = Boolean(localStorage.getItem(tourKey)); } catch { /* ignore */ }
  if (!seen) setTimeout(openTour, 900);
}

/* ---------- first load, then check for news every 15 seconds ---------- */
const keepAlerts = () => window.nightshopPwa?.keepOn?.(supabase);
keepAlerts();                                                  // alerts stay on once turned on: re-register quietly every time the app opens
document.addEventListener("visibilitychange", () => { if (!document.hidden) keepAlerts(); });
setInterval(keepAlerts, 30 * 60 * 1000);
await Promise.all([refreshStatus(), loadOrders(), loadMessages(), loadOwnerOrders(), loadOwnerMessages(), loadHelp(), isOwner ? 0 : loadMemos()]);
const poll = () => {
  if (document.hidden) return;
  Promise.allSettled([refreshStatus(), loadOrders(), loadMessages(), loadOwnerOrders(), loadOwnerMessages(), loadHelp(), isOwner ? 0 : loadMemos()]);
};
setInterval(poll, 15000);
document.addEventListener("visibilitychange", poll);

/* ---------- deep links: from a lock-screen notification or an in-app alert ---------- */
function handleGo(go) {
  const [kind, ...rest] = String(go || "").split(":"), id = rest.join(":");
  if (!kind || !id) return;
  if (kind === "o-order" && isOwner) ownerShow.order(id);
  else if (kind === "o-msg" && isOwner) ownerShow.message(id);
  else if (kind === "order" || kind === "history") showOrder(id);
  else if (kind === "msg") openBath(id);
  else if (kind === "memo" && !isOwner) openProfile();
}
try {
  const go = new URLSearchParams(location.search).get("go");
  if (go) { handleGo(go); history.replaceState(null, "", location.pathname); }
} catch { /* ignore */ }
navigator.serviceWorker?.addEventListener("message", event => { if (event.data?.type === "nightshop-go") handleGo(event.data.go); });
