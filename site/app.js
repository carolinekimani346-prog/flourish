// Flourish — reminders, notes, groups. Firebase Auth + Firestore; free Web Push via a Cloudflare relay.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, updateProfile, sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, orderBy, limit,
  onSnapshot, arrayUnion, arrayRemove, deleteField, getDocs, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const fbApp = initializeApp({
  apiKey: "AIzaSyByXituKM2Q7j0ENlIb1VWO0TKOD6o-rFU",
  authDomain: "flourish-app-a0feb.firebaseapp.com",
  projectId: "flourish-app-a0feb",
  storageBucket: "flourish-app-a0feb.firebasestorage.app",
  messagingSenderId: "1090964939563",
  appId: "1:1090964939563:web:5385da81388bb6ac615b6e",
});
const auth = getAuth(fbApp);
let db;
try { db = initializeFirestore(fbApp, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch { db = initializeFirestore(fbApp, {}); }

const PUSH_RELAY = "https://stan-and-carol-push.carolinekimani346.workers.dev/";
const RELAY = PUSH_RELAY.replace(/\/$/, "");

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const pad = (n) => String(n).padStart(2, "0");
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localInput = (ms) => { const d = new Date(ms); return `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function fmtDay(ms) {
  const d = new Date(ms), t = new Date();
  const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 864e5);
  if (diff === 0) return "Today"; if (diff === 1) return "Tomorrow"; if (diff === -1) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
}
const fmtWhen = (ms) => `${fmtDay(ms)}, ${fmtTime(ms)}`;
const initials = (n) => (n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const COLORS = ["#3B2A4A", "#8A4F7D", "#2F6F73", "#A0522D", "#4E6E3A", "#5B5FA8", "#B0446A"];
const colorFor = (id) => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) | 0; return COLORS[Math.abs(h) % COLORS.length]; };
const rid = (n = 10) => { const a = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let s = ""; for (const b of crypto.getRandomValues(new Uint8Array(n))) s += a[b % a.length]; return s; };
let toastTimer;
function toast(t, ms = 3500) { const x = $("toast"); x.textContent = t; x.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (x.hidden = true), ms); }
window.__flOK = true;
let PREFS = {}; try { PREFS = JSON.parse(localStorage.getItem("fl-prefs") || "{}") || {}; } catch {}
const CUR = () => PREFS.cur || "KSh";
function fail(e, what) { console.error(e); toast(`${what}. Check your connection and try again.`); }
function show(id) { for (const s of document.querySelectorAll(".screen")) s.hidden = s.id !== id; }
const repeatLabel = { daily: "Every day", weekly: "Every week", monthly: "Every month", yearly: "Every year" };
const isDataImg = (s) => typeof s === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);

// ---------- state ----------
let uid = null, me = null, myEmail = "";
let reminders = [], notes = [], groups = [], goals = [], goalPrefs = {}, glist = "bday";
let view = "today", gid = null, group = null, gtab = "chat";
let gMsgs = [], gRems = [], gNotes = [];
const unsubMain = [], unsubGroup = [];
const people = new Map();          // uid -> {name, photo, push}
const imgCache = new Map();
const params = new URLSearchParams(location.search);
// Groups were removed: old invite / group links just open the app.
let pendingShare = params.get("r"), pendingJoin = null, pendingGroup = null;
if (params.get("join") || params.get("g")) history.replaceState(null, "", location.pathname + (pendingShare ? `?r=${pendingShare}` : ""));
let firstChat = true, started = false;

function clearParams() { history.replaceState(null, "", "/"); }
const myName = () => me?.name || auth.currentUser?.displayName || "Someone";

// ---------- avatars ----------
function paintAvatar(span, id, name, photo) {
  span.textContent = ""; span.style.background = colorFor(id || name);
  span.classList.toggle("has-photo", isDataImg(photo));
  if (!span.dataset.nav) span.onclick = isDataImg(photo) ? (e) => { e.stopPropagation(); openViewer(photo); } : null;
  if (isDataImg(photo)) { const i = el("img"); i.alt = name || ""; i.src = photo; span.append(i); }
  else span.textContent = initials(name);
}
async function person(id) {
  if (people.has(id)) return people.get(id);
  try { const s = await getDoc(doc(db, "users", id)); const p = s.exists() ? s.data() : {}; people.set(id, p); return p; }
  catch { return {}; }
}

// ---------- images ----------
function loadImg(file) {
  return new Promise((res, rej) => { const u = URL.createObjectURL(file), i = new Image();
    i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = () => { URL.revokeObjectURL(u); rej(new Error("bad image")); }; i.src = u; });
}
async function compress(file, maxLen = 235000, start = 1280) {
  const img = await loadImg(file); let max = start, q = 0.78;
  const cv = document.createElement("canvas"), ctx = cv.getContext("2d");
  for (let i = 0; i < 10; i++) {
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    cv.width = Math.round(img.naturalWidth * s); cv.height = Math.round(img.naturalHeight * s);
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    const out = cv.toDataURL("image/jpeg", q); if (out.length < maxLen) return out;
    max = Math.round(max * 0.82); q = Math.max(0.5, q - 0.06);
  }
  throw new Error("too big");
}
async function squareAvatar(file) {
  const img = await loadImg(file), side = Math.min(img.naturalWidth, img.naturalHeight);
  const cv = document.createElement("canvas"); cv.width = cv.height = 512;
  cv.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 512, 512);
  for (const q of [0.82, 0.7, 0.6]) { const out = cv.toDataURL("image/jpeg", q); if (out.length < 150000) return out; }
  return cv.toDataURL("image/jpeg", 0.5);
}
const imgCol = (scope) => scope === "me" ? collection(db, "users", uid, "images") : collection(db, "groups", gid, "images");
async function setImg(img, scope, id) {
  const key = `${scope}/${id}`;
  if (imgCache.has(key)) { img.src = imgCache.get(key); return; }
  try {
    const ref = scope === "me" ? doc(db, "users", uid, "images", id) : doc(db, "groups", gid, "images", id);
    const s = await getDoc(ref); const d = s.exists() && s.data().data;
    if (isDataImg(d)) { imgCache.set(key, d); img.src = d; }
  } catch (e) { console.error(e); }
}
function openViewer(src) { $("viewer-img").src = src; $("viewer").hidden = false; }
$("viewer-close").onclick = () => ($("viewer").hidden = true);
$("viewer").onclick = (e) => { if (e.target.id === "viewer") $("viewer").hidden = true; };

// ---------- calendar ----------
const gStamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const RR = { daily: "DAILY", weekly: "WEEKLY", monthly: "MONTHLY", yearly: "YEARLY" };
function gcalUrl(r) {
  const u = new URL("https://calendar.google.com/calendar/render");
  u.searchParams.set("action", "TEMPLATE"); u.searchParams.set("text", r.text);
  u.searchParams.set("dates", `${gStamp(r.at)}/${gStamp(r.at + 15 * 60000)}`);
  u.searchParams.set("details", (r.notes ? r.notes + "\n\n" : "") + "From Flourish");
  if (RR[r.repeat]) u.searchParams.set("recur", `RRULE:FREQ=${RR[r.repeat]}`);
  return u.toString();
}
function icsUrl(r) {
  const esc = (s) => String(s || "").replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Flourish//EN", "BEGIN:VEVENT",
    `UID:${rid(16)}@flourish`, `DTSTAMP:${gStamp(Date.now())}`, `DTSTART:${gStamp(r.at)}`, `DTEND:${gStamp(r.at + 15 * 60000)}`,
    `SUMMARY:${esc(r.text)}`, `DESCRIPTION:${esc(r.notes)}`];
  if (RR[r.repeat]) lines.push(`RRULE:FREQ=${RR[r.repeat]}`);
  lines.push("BEGIN:VALARM", "TRIGGER:PT0M", "ACTION:DISPLAY", `DESCRIPTION:${esc(r.text)}`, "END:VALARM", "END:VEVENT", "END:VCALENDAR");
  return URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar" }));
}
function calButton(r) { const a = el("a", "btn", "📅 Calendar"); a.href = gcalUrl(r); a.target = "_blank"; a.rel = "noopener"; return a; }
function nextAt(at, rep) {
  const step = (x) => { const d = new Date(x);
    if (rep === "daily") d.setDate(d.getDate() + 1); else if (rep === "weekly") d.setDate(d.getDate() + 7);
    else if (rep === "monthly") d.setMonth(d.getMonth() + 1); else if (rep === "yearly") d.setFullYear(d.getFullYear() + 1); else return null;
    return d.getTime(); };
  let t = at; const now = Date.now();
  do { t = step(t); if (t == null) return null; } while (t <= now);
  return t;
}

// ---------- shared reminder page ----------
async function showShare(id) {
  show("screen-share");
  try {
    const s = await getDoc(doc(db, "shares", id));
    if (!s.exists()) throw new Error("missing");
    const r = s.data();
    $("share-from").textContent = r.byName ? `Reminder from ${r.byName}` : "A reminder for you";
    $("share-title").textContent = r.text;
    $("share-when").textContent = fmtWhen(r.at) + (RR[r.repeat] ? ` · ${repeatLabel[r.repeat]}` : "");
    $("share-notes").textContent = r.notes || ""; $("share-notes").hidden = !r.notes;
    $("share-gcal").href = gcalUrl(r);
    $("share-ics").href = icsUrl(r);
    $("share-save").onclick = async () => {
      if (!uid) { sessionStorage.setItem("flourish-save", id); $("auth-lead").textContent = "Sign in or create an account to save this reminder."; show("screen-auth"); return; }
      await saveSharedReminder(r);
    };
  } catch {
    $("share-title").textContent = "This reminder isn't available";
    $("share-when").textContent = ""; $("share-notes").textContent = "The person who sent it may have deleted it.";
    for (const x of ["share-gcal", "share-ics", "share-save"]) $(x).hidden = true;
  }
}
async function saveSharedReminder(r) {
  try {
    await addDoc(collection(db, "users", uid, "reminders"), { text: r.text, at: r.at, repeat: r.repeat || "none", notes: r.notes || "", done: false, from: r.byName || "", ts: Date.now() });
    toast("Saved to your reminders"); pendingShare = null; clearParams(); enterMain();
  } catch (e) { fail(e, "Couldn't save it"); }
}
$("share-home").onclick = (e) => { e.preventDefault(); pendingShare = null; clearParams(); uid ? enterMain() : show("screen-auth"); };

// ---------- auth ----------
let mode = "signin";
function setMode(m) {
  mode = m;
  $("tab-signin").classList.toggle("on", m === "signin"); $("tab-signup").classList.toggle("on", m === "signup");
  $("name-wrap").hidden = m !== "signup"; $("auth-name").required = m === "signup";
  $("auth-pass").autocomplete = m === "signup" ? "new-password" : "current-password";
  $("auth-submit").textContent = m === "signup" ? "Create account" : "Sign in";
  $("auth-reset").hidden = m === "signup"; $("auth-error").hidden = true;
  $("gender-wrap").hidden = m !== "signup";
}
$("tab-signin").onclick = () => setMode("signin");
$("tab-signup").onclick = () => setMode("signup");
const authMsg = {
  "auth/invalid-credential": "Wrong email or password.", "auth/invalid-login-credentials": "Wrong email or password.",
  "auth/wrong-password": "Wrong email or password.", "auth/user-not-found": "No account with that email. Create one instead.",
  "auth/email-already-in-use": "That email already has an account. Sign in instead.",
  "auth/weak-password": "Use a password with at least 6 characters.", "auth/invalid-email": "That email address doesn't look right.",
  "auth/network-request-failed": "No internet connection. Try again when you're online.", "auth/too-many-requests": "Too many tries. Wait a minute and try again.",
};
let pendingName = "";
$("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("auth-email").value.trim(), pass = $("auth-pass").value;
  $("auth-submit").disabled = true; $("auth-error").hidden = true;
  try {
    if (mode === "signup") {
      if (!pendingGender) { $("auth-error").textContent = "Pick Woman or Man so we can set your style."; $("auth-error").hidden = false; return; }
      pendingName = $("auth-name").value.trim();
      const c = await createUserWithEmailAndPassword(auth, email, pass);
      await updateProfile(c.user, { displayName: pendingName });
    } else await signInWithEmailAndPassword(auth, email, pass);
    unlocked = true; try { sessionStorage.setItem("fl-unlocked", "1"); } catch {}
  } catch (err) { $("auth-error").textContent = authMsg[err.code] || "Something went wrong. Try again."; $("auth-error").hidden = false; }
  finally { $("auth-submit").disabled = false; }
});
$("auth-reset").onclick = async () => {
  const email = $("auth-email").value.trim();
  if (!email) { $("auth-error").textContent = "Type your email above first."; $("auth-error").hidden = false; return; }
  try { await sendPasswordResetEmail(auth, email); toast("Check your email for a link to reset your password.", 6000); }
  catch (err) { $("auth-error").textContent = authMsg[err.code] || "Couldn't send the reset email."; $("auth-error").hidden = false; }
};

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    uid = null; me = null;
    if (pendingShare) return showShare(pendingShare);
    if (pendingList) return showList(pendingList);
    if (pendingJoin) $("auth-lead").textContent = "Sign in or create an account to join the group.";
    show("screen-auth"); return;
  }
  uid = user.uid; myEmail = user.email || "";
  try {
    const ref = doc(db, "users", uid), s = await getDoc(ref);
    if (!s.exists()) {
      await setDoc(ref, { name: pendingName || user.displayName || myEmail.split("@")[0], ...(pendingGender ? { gender: pendingGender } : {}), ts: Date.now() });
      if (pendingGender) LOOK.set(GSTYLE[pendingGender]);   // a new account starts in their style
    }
  } catch (e) { console.error(e); }
  syncLook();
  onSnapshot(doc(db, "users", uid), (s) => {
    me = s.data() || {}; people.set(uid, me);
    paintAvatar($("me-av"), uid, me.name, me.photo); renderMe();
  });
  const saveId = sessionStorage.getItem("flourish-save");
  if (saveId) {
    sessionStorage.removeItem("flourish-save");
    try { const s = await getDoc(doc(db, "shares", saveId)); if (s.exists()) { await saveSharedReminder(s.data()); return; } } catch {}
  }
  if (pendingShare) return showShare(pendingShare);
  if (pendingList) return showList(pendingList);
  if (pendingJoin) return showJoin(pendingJoin);
  enterMain();
});

// ---------- join a group ----------
async function showJoin(token) {
  const [g, code] = String(token).split(".");
  show("screen-join"); $("join-error").hidden = true;
  const done = () => { pendingJoin = null; clearParams(); };
  try {
    const mine = await getDoc(doc(db, "groups", g)).catch(() => null);
    if (mine && mine.exists()) { done(); enterMain(); openGroup(g); return; }
    const inv = await getDoc(doc(db, "groups", g, "invites", code));
    if (!inv.exists()) throw new Error("gone");
    const d = inv.data();
    $("join-name").textContent = d.groupName || "Group";
    $("join-by").textContent = d.ownerName ? `${d.ownerName} invited you to join.` : "";
    $("join-go").hidden = false;
    $("join-go").onclick = async () => {
      $("join-go").disabled = true;
      try {
        await updateDoc(doc(db, "groups", g), { members: arrayUnion(uid), [`names.${uid}`]: myName(), joinCode: code });
        done(); toast(`You joined ${d.groupName || "the group"}`); enterMain(); openGroup(g);
        notifyGroupFromInvite(g, `${myName()} joined ${d.groupName || "the group"}`);
      } catch (e) { console.error(e); $("join-error").textContent = "Couldn't join. The link may be old — ask for a new one."; $("join-error").hidden = false; }
      finally { $("join-go").disabled = false; }
    };
  } catch {
    $("join-name").textContent = "This invite doesn't work";
    $("join-by").textContent = "The link may be old or the group was deleted. Ask for a new link.";
    $("join-go").hidden = true;
  }
  $("join-skip").onclick = () => { done(); enterMain(); };
}
async function notifyGroupFromInvite(g, body) {
  try { const s = await getDoc(doc(db, "groups", g)); if (s.exists()) pushTo(s.data().members.filter((m) => m !== uid), { type: "group", title: s.data().name, body, url: `/?g=${g}`, tag: `g-${g}` }); } catch {}
}

// ---------- main shell ----------
function enterMain() {
  show("screen-main");
  if (!started) {
    started = true;
    unsubMain.push(onSnapshot(collection(db, "users", uid, "reminders"), (s) => { reminders = s.docs.map((d) => ({ id: d.id, ...d.data() })); renderReminders(); }, (e) => console.error(e)));
    unsubMain.push(onSnapshot(collection(db, "users", uid, "notes"), (s) => { notes = s.docs.map((d) => ({ id: d.id, ...d.data() })); renderNotes(); }, (e) => console.error(e)));
    unsubMain.push(onSnapshot(collection(db, "users", uid, "goals"), (s) => { goals = s.docs.map((d) => ({ id: d.id, ...d.data() })); renderGoals(); }, (e) => console.error(e)));
    unsubMain.push(onSnapshot(doc(db, "users", uid, "settings", "goals"), (s) => { goalPrefs = s.exists() ? s.data() : {}; renderGoals(); if (view === "today") renderToday(); }, (e) => console.error(e)));
    setInterval(() => { renderReminders(); if (view === "goals") renderGoals(); }, 30000);
    watchPrefs(); if (view === "today" && PREFS.start && tabOn(PREFS.start)) view = PREFS.start;
    refreshPush(); watchLock(); startExtras(); $("ai-fab").hidden = false; $("qa-fab").hidden = false; maybeTour();
    if (wantRecap) { wantRecap = false; clearParams(); setTimeout(weekRecap, 1500); }
    if (wantHabits) { wantHabits = false; clearParams(); lifeTab = "habits"; view = "life"; }
  }
  if (pendingGroup) { const g = pendingGroup; pendingGroup = null; clearParams(); openGroup(g); }
  else setView(view);
}
for (const b of document.querySelectorAll(".tabs button[data-view]")) b.onclick = () => { if (gid) closeGroup(); setView(b.dataset.view); };
$("me-av").dataset.nav = "1";
$("me-av").onclick = () => { if (gid) closeGroup(); setView("me"); };
let finTab = "accounts";
for (const b of document.querySelectorAll("[data-fin]")) b.onclick = () => { finTab = b.dataset.fin; renderFinances(); };
function renderFinances() {
  for (const b of document.querySelectorAll("[data-fin]")) b.classList.toggle("on", b.dataset.fin === finTab);
  for (const t of ["accounts", "spent", "budget", "summary", "shopping", "chama", "owed", "subs"]) $("fin-" + t).hidden = t !== finTab;
  document.querySelector(`[data-fin="${finTab}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (finTab === "accounts") watchMoney();
  else if (finTab === "spent") watchSpent();
  else if (finTab === "summary") renderSummary();
  else if (finTab === "shopping") renderShopping();
  else if (finTab === "chama") renderChama();
  else if (finTab === "owed") { watchMoney(); renderOwed(); }
  else if (finTab === "subs") renderSubs();
  else watchBudget();
}
function setView(v) {
  if (v === "groups" || v === "group") v = "reminders";
  if (v === "money" || v === "spent" || v === "budget") { finTab = v === "money" ? "accounts" : v; v = "finances"; }
  view = v;
  for (const b of document.querySelectorAll(".tabs button")) b.classList.toggle("on", b.dataset.view === v);
  for (const n of ["today", "reminders", "notes", "goals", "finances", "life", "groups", "me", "group"]) $("view-" + n).hidden = n !== v;
  $("back").hidden = v !== "group"; $("group-people").hidden = v !== "group";
  const titles = { life: "Life", today: "Today", reminders: "Reminders", notes: "Notes", goals: "Goals", finances: "Finances", groups: "Groups", me: "Me" };
  if (v === "goals") renderGoals();
  if (v === "finances") renderFinances();
  if (v === "today") renderToday();
  if (v === "life") renderLife();
  if (v !== "group") { $("top-title").textContent = titles[v]; $("top-sub").textContent = v === "reminders" ? fmtDay(Date.now()) + ", " + new Date().toLocaleDateString([], { day: "numeric", month: "long" }) : ""; }
}

// ---------- sheets ----------
function openSheet(id) { $("scrim").hidden = false; $(id).hidden = false; }
function closeSheets() { $("scrim").hidden = true; for (const s of document.querySelectorAll(".sheet")) s.hidden = true; }
$("scrim").onclick = closeSheets;
for (const b of document.querySelectorAll("[data-close]")) b.onclick = closeSheets;
function confirmBox(title, body, label, fn) {
  $("confirm-title").textContent = title; $("confirm-body").textContent = body; $("confirm-go").textContent = label;
  $("confirm-go").onclick = async () => { closeSheets(); await fn(); };
  closeSheets(); openSheet("confirm-sheet");
}

// ---------- personal reminders ----------
let remScope = "me", editRem = null;
function openRemSheet(scope, r = null) {
  remScope = scope; editRem = r; $("rem-sheet").reset();
  $("rem-sheet-title").textContent = r ? "Edit reminder" : scope === "me" ? "New reminder" : "New group reminder";
  const t = new Date(Date.now() + 36e5); t.setMinutes(0, 0, 0);
  $("rem-text").value = r?.text || ""; $("rem-when").value = localInput(r?.at || t.getTime());
  $("rem-repeat").value = r?.repeat || "none"; $("rem-notes").value = r?.notes || "";
  openSheet("rem-sheet");
}
$("new-rem").onclick = () => openRemSheet("me");
$("new-grem").onclick = () => openRemSheet("group");
$("rem-sheet").addEventListener("submit", async (e) => {
  e.preventDefault();
  const at = new Date($("rem-when").value).getTime();
  if (!editRem && at < Date.now() - 60000) { toast("Pick a time in the future."); return; }
  const data = { text: $("rem-text").value.trim(), at, repeat: $("rem-repeat").value, notes: $("rem-notes").value.trim() };
  closeSheets();
  try {
    if (remScope === "me") {
      if (editRem) { await updateDoc(doc(db, "users", uid, "reminders", editRem.id), { ...data, done: false }); schedRem({ id: editRem.id, ...data }); }
      else { const ref = await addDoc(collection(db, "users", uid, "reminders"), { ...data, done: false, ts: Date.now() }); schedRem({ id: ref.id, ...data }); }
      toast(editRem ? "Reminder updated" : "Reminder set");
    } else {
      if (editRem) await updateDoc(doc(db, "groups", gid, "reminders", editRem.id), data);
      else {
        await addDoc(collection(db, "groups", gid, "reminders"), { ...data, by: uid, doneBy: {}, ts: Date.now() });
        pushTo(otherMembers(), { type: "group", title: `${group.name}: new reminder`, body: `${data.text} · ${fmtWhen(at)}`, url: `/?g=${gid}`, tag: `g-${gid}-r` });
      }
      toast(editRem ? "Reminder updated" : "Group reminder added");
    }
  } catch (err) { fail(err, "Couldn't save the reminder"); }
});
const shownDue = new Set();
function renderReminders() {
  const list = $("rem-list"), done = $("rem-done"); list.textContent = ""; done.textContent = "";
  const now = Date.now();
  const active = reminders.filter((r) => !r.done).sort((a, b) => a.at - b.at);
  const finished = reminders.filter((r) => r.done).sort((a, b) => b.at - a.at).slice(0, 30);
  for (const r of active) list.append(remItem(r, r.at <= now));
  for (const r of finished) done.append(remItem(r, false));
  $("rem-empty").hidden = reminders.length > 0;
  $("rem-done-wrap").hidden = finished.length === 0;
  const due = active.filter((r) => r.at <= now);
  $("rem-badge").hidden = !due.length; $("rem-badge").textContent = due.length;
  const top = due[0];
  $("due-banner").hidden = !top || view === "group";
  if (top) {
    $("due-text").textContent = `⏰ ${top.text}` + (due.length > 1 ? ` (+${due.length - 1} more)` : "");
    $("due-done").onclick = () => completeRem(top);
    const k = top.id + ":" + top.at;
    if (!shownDue.has(k)) { shownDue.add(k); toast(`Reminder: ${top.text}`, 5000); }
  }
  if (view === "today") renderToday();
}
function remItem(r, due) {
  const li = el("li", "item" + (r.done ? " done" : "") + (due ? " due" : ""));
  const c = el("button", "check", r.done ? "✓" : ""); c.type = "button"; c.setAttribute("aria-label", r.done ? "Mark not done" : "Mark done");
  c.onclick = () => r.done ? updateDoc(doc(db, "users", uid, "reminders", r.id), { done: false }).catch((e) => fail(e, "Couldn't update")) : completeRem(r);
  const g = el("div", "grow"); g.append(el("div", "what", r.text));
  const meta = el("div", "meta");
  if (due) meta.append(el("span", "chip gold", "Due now"));
  meta.append(el("span", null, fmtWhen(r.at)));
  if (RR[r.repeat]) meta.append(el("span", "chip", repeatLabel[r.repeat]));
  if (r.from) meta.append(el("span", "chip", `From ${r.from}`));
  g.append(meta);
  if (r.notes) g.append(el("div", "meta", r.notes));
  if (!r.done) {
    const acts = el("div", "actions");
    const share = el("button", "btn", "🔗 Send"); share.type = "button"; share.onclick = () => shareReminder(r);
    const edit = el("button", "btn", "Edit"); edit.type = "button"; edit.onclick = () => openRemSheet("me", r);
    acts.append(calButton(r), share, edit); g.append(acts);
  }
  const del = el("button", "del", "×"); del.type = "button"; del.setAttribute("aria-label", "Delete reminder");
  del.onclick = () => { unsched([`rem-${r.id}`]); deleteDoc(doc(db, "users", uid, "reminders", r.id)).catch((e) => fail(e, "Couldn't delete")); };
  li.append(c, g, del); return li;
}
function completeRem(r) {
  const n = nextAt(r.at, r.repeat);
  if (n) schedRem({ ...r, at: n }); else unsched([`rem-${r.id}`]);
  return updateDoc(doc(db, "users", uid, "reminders", r.id), n ? { at: n } : { done: true }).catch((e) => fail(e, "Couldn't update"));
}
async function shareReminder(r) {
  try {
    const ref = await addDoc(collection(db, "shares"), { text: r.text, at: r.at, repeat: r.repeat || "none", notes: r.notes || "", by: uid, byName: myName(), ts: Date.now() });
    const link = `${location.origin}/?r=${ref.id}`;
    const msg = `⏰ Reminder: ${r.text} — ${fmtWhen(r.at)}\n${link}`;
    $("share-link").textContent = link;
    $("share-wa").href = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    $("share-copy").onclick = async () => { try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch { toast(link, 7000); } };
    $("share-more").hidden = !navigator.share;
    $("share-more").onclick = () => navigator.share({ title: "Reminder", text: `⏰ ${r.text} — ${fmtWhen(r.at)}`, url: link }).catch(() => {});
    openSheet("share-sheet");
  } catch (e) { fail(e, "Couldn't make the link"); }
}

// ---------- goals: things to do before my birthday, and in 2027 ----------
const DAY = 864e5;
const today0 = () => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate()); };
function nextBirthday(md) {
  const [m, d] = md.split("-").map(Number), t = today0();
  let b = new Date(t.getFullYear(), m - 1, d);
  if (b < t) b = new Date(t.getFullYear() + 1, m - 1, d);
  return b;
}
const monthKey = () => { const t = new Date(); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}`; };
// Monthly items count as done only for the month they were ticked, so they reset on the 1st.
const gDone = (g) => g.list === "monthly" ? g.doneMonth === monthKey() : !!g.done;
for (const b of document.querySelectorAll("[data-glist]")) b.onclick = () => { glist = b.dataset.glist; renderGoals(); };
function renderGoals() {
  for (const b of document.querySelectorAll("[data-glist]")) b.classList.toggle("on", b.dataset.glist === glist);
  if (["habits", "people", "journal"].includes(glist)) glist = "bday";   // these moved to Life
  $("vision-box").hidden = glist !== "vision"; $("life-wish").hidden = glist !== "wish"; $("proj-box").hidden = glist !== "projects";
  if (["vision", "wish", "projects"].includes(glist)) {
    for (const id of ["goal-hero", "goal-add", "goal-list", "goal-empty", "goal-done-wrap"]) $(id).hidden = true;
    if (glist === "vision") watchVision(); else if (glist === "projects") renderProjects(); else renderWish();
    return;
  }
  if (glist === "budget") glist = "bday";
  for (const id of ["goal-hero", "goal-add", "goal-list"]) $(id).hidden = false;
  const mine = goals.filter((g) => g.list === glist);
  const open = mine.filter((g) => !gDone(g)).sort((a, b) => a.ts - b.ts);
  const done = mine.filter((g) => gDone(g)).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  const bday = goalPrefs.birthday;
  // header card
  let big = "", label = "";
  const needBday = glist === "bday" && !bday;
  if (glist === "bday") {
    if (bday) {
      const b = nextBirthday(bday), n = Math.round((b - today0()) / DAY);
      big = n === 0 ? "🎉" : String(n);
      label = n === 0 ? "Happy birthday! Today's the day." : `${n === 1 ? "day" : "days"} to your birthday · ${b.toLocaleDateString([], { weekday: "short", day: "numeric", month: "long" })}`;
    } else { big = "🎂"; label = "When's your birthday? Add it to see the countdown."; }
  } else if (glist === "monthly") {
    const t = today0(), e = new Date(t.getFullYear(), t.getMonth() + 1, 1), n = Math.round((e - t) / DAY);
    big = String(n); label = `${n === 1 ? "day" : "days"} left in ${t.toLocaleDateString([], { month: "long" })} · ticks reset on the 1st`;
  } else {
    const t = today0(), s = new Date(2027, 0, 1), e = new Date(2028, 0, 1);
    if (t < s) { const n = Math.round((s - t) / DAY); big = String(n); label = `${n === 1 ? "day" : "days"} until 2027 starts`; }
    else if (t < e) { const n = Math.round((e - t) / DAY); big = String(n); label = `${n === 1 ? "day" : "days"} left in 2027`; }
    else { big = "2027"; label = "That year is done. Look how far you came."; }
  }
  $("gh-big").textContent = big; $("gh-label").textContent = label;
  $("goal-hero").classList.toggle("y", glist === "y2027"); $("goal-hero").classList.toggle("m", glist === "monthly");
  const total = mine.length, pct = total ? Math.round((done.length / total) * 100) : 0;
  $("gh-fill").style.width = pct + "%";
  $("gh-count").textContent = total ? `${done.length} of ${total} done` : "Nothing on the list yet";
  $("bday-change").hidden = glist !== "bday" || !bday;
  if (needBday || glist !== "bday") $("bday-set").hidden = !needBday;
  if (bday && document.activeElement !== $("bday-input")) $("bday-input").value = `${new Date().getFullYear()}-${bday}`;
  // lists
  const list = $("goal-list"), dl = $("goal-done"); list.textContent = ""; dl.textContent = "";
  for (const g of open) list.append(goalItem(g));
  for (const g of done) dl.append(goalItem(g));
  $("goal-done-wrap").hidden = !done.length; $("goal-done-sum").textContent = glist === "monthly" ? `Done this month (${done.length})` : `Done (${done.length})`;
  const em = $("goal-empty"); em.textContent = "";
  em.hidden = open.length > 0;
  if (!open.length) {
    const T = { bday: ["What do you want to do first?", "Places to visit, things to learn, people to see. Add them above."],
      monthly: ["What do you do every month?", "Bills, savings, a self-care day, calling family. Add them above."],
      y2027: ["What will 2027 hold?", "Big goals, small wins, places, habits. Add them above."] }[glist];
    em.append(el("strong", null, done.length ? (glist === "monthly" ? "All done this month 🎉" : "All done 🎉") : T[0]),
      done.length ? (glist === "monthly" ? "Everything's ticked off. It all comes back on the 1st." : "You ticked off everything. Add more if you like.") : T[1]);
  }
  $("goal-text").placeholder = { bday: "Something to do before my birthday…", monthly: "Something to do every month…", y2027: "Something to do in 2027…" }[glist];
}
function goalItem(g) {
  const isDone = gDone(g);
  const li = el("li", "item" + (isDone ? " done" : ""));
  const c = el("button", "check", isDone ? "✓" : ""); c.type = "button"; c.setAttribute("aria-label", isDone ? "Mark not done" : "Mark done");
  const upd = g.list === "monthly"
    ? (isDone ? { doneMonth: deleteField(), doneAt: deleteField() } : { doneMonth: monthKey(), doneAt: Date.now() })
    : (isDone ? { done: false, doneAt: deleteField() } : { done: true, doneAt: Date.now() });
  c.onclick = () => updateDoc(doc(db, "users", uid, "goals", g.id), upd)
    .then(() => { if (!isDone) toast("Ticked off ✓"); }).catch((e) => fail(e, "Couldn't update"));
  const w = el("div", "grow"); w.append(el("div", "what", g.text));
  if (isDone && g.doneAt) w.append(el("div", "meta", `Done ${fmtDay(g.doneAt)}`));
  if (!isDone) {
    w.classList.add("clickable"); w.title = "Tap to edit";
    w.onclick = () => {
      const t = prompt("Edit", g.text); if (t == null || !t.trim() || t.trim() === g.text) return;
      updateDoc(doc(db, "users", uid, "goals", g.id), { text: t.trim().slice(0, 200) }).catch((e) => fail(e, "Couldn't save"));
    };
  }
  const del = el("button", "del", "×"); del.type = "button"; del.setAttribute("aria-label", "Delete");
  del.onclick = () => deleteDoc(doc(db, "users", uid, "goals", g.id)).catch((e) => fail(e, "Couldn't delete"));
  li.append(c, w, del); return li;
}
$("goal-add").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("goal-text").value.trim(); if (!text) return;
  $("goal-text").value = "";
  try { await addDoc(collection(db, "users", uid, "goals"), { text, list: glist, done: false, ts: Date.now() }); }
  catch (err) { $("goal-text").value = text; fail(err, "Couldn't add it"); }
});
$("bday-change").onclick = () => { $("bday-set").hidden = !$("bday-set").hidden; if (!$("bday-set").hidden) $("bday-input").focus(); };
$("bday-save").onclick = async () => {
  const v = $("bday-input").value; if (!v) { toast("Pick your birthday first."); return; }
  try { await setDoc(doc(db, "users", uid, "settings", "goals"), { birthday: v.slice(5) }, { merge: true }); $("bday-set").hidden = true; toast("Birthday saved 🎂"); }
  catch (e) { fail(e, "Couldn't save your birthday"); }
};

// ---------- vision board: pictures of what you're working towards ----------
let vision = null, visWritten = [], visUnsub = null;
const visRef = () => doc(db, "users", uid, "settings", "vision");
function watchVision() {
  if (visUnsub) return renderVision();
  visUnsub = onSnapshot(visRef(), (s) => { vision = s.exists() ? (s.data().items || []) : []; visWritten = s.exists() ? (s.data().written || []) : []; renderVision(); renderWritten(); }, (e) => console.error(e));
}
function renderVision() {
  const list = $("vis-list"); if (!list) return; list.textContent = "";
  const items = vision || [];
  $("vis-empty").hidden = !vision || items.length > 0;
  $("vis-add-btn").hidden = !items.length;
  items.forEach((it, i) => {
    const card = el("figure", "vis-card");
    const img = el("img"); img.alt = it.caption || "Vision board"; setImg(img, "me", it.id);
    img.onclick = () => img.src && openViewer(img.src);
    const cap = el("figcaption");
    const txt = el("div", "vis-cap" + (it.caption ? "" : " empty"), it.caption || "Add a caption — what does this mean to you?");
    txt.onclick = () => {
      const v = prompt("Caption", it.caption || ""); if (v == null) return;
      saveVision(items.map((x, k) => k === i ? { ...x, caption: v.trim().slice(0, 200) } : x));
    };
    const acts = el("div", "vis-acts");
    const mk = (label, fn, cls) => { const b = el("button", "chip-btn" + (cls ? " " + cls : ""), label); b.type = "button"; b.onclick = fn; return b; };
    const rep = el("label", "chip-btn"); rep.append("🔁 Replace"); const rin = el("input"); rin.type = "file"; rin.accept = "image/*"; rin.hidden = true; rep.append(rin);
    rin.onchange = async () => { const f = rin.files[0]; rin.value = ""; if (!f) return; const id = await uploadVision(f); if (id) { saveVision(items.map((x, k) => k === i ? { ...x, id, ts: Date.now() } : x)); deleteDoc(doc(imgCol("me"), it.id)).catch(() => {}); } };
    acts.append(
      mk("🔍 Full screen", () => img.src && openViewer(img.src)),
      ...(i > 0 ? [mk("⬆ Move up", () => { const a = [...items]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; saveVision(a); })] : []),
      rep,
      mk("🗑 Delete", () => confirmBox("Delete this picture?", "It's removed from your vision board.", "Delete", () => {
        saveVision(items.filter((_, k) => k !== i)); deleteDoc(doc(imgCol("me"), it.id)).catch(() => {});
      }), "danger"),
    );
    cap.append(txt, acts); card.append(img, cap); list.append(card);
  });
}
// written visions, each with the action next to it
function saveWritten(list) { visWritten = list; $("vw-status").textContent = "Saving…"; return setDoc(visRef(), { written: list }, { merge: true }).then(() => { $("vw-status").textContent = "Saved ✓"; }).catch((e) => { $("vw-status").textContent = "Not saved"; fail(e, "Couldn't save"); }); }
function saveWrittenNow(quiet) {   // read every box on screen and save them all
  const rows = [...$("vw-list").children];
  const list = visWritten.map((w, i) => { const ta = rows[i]?.querySelectorAll("textarea"); return ta?.length === 2 ? { ...w, vision: ta[0].value.trim(), action: ta[1].value.trim() } : w; });
  return saveWritten(list).then(() => { if (!quiet) { toast("Visions saved 🌟"); document.activeElement?.blur(); renderWritten(); } });
}
$("vw-save").onclick = () => saveWrittenNow(false);
function renderWritten() {
  const ul = $("vw-list"); if (!ul) return;
  if (ul.contains(document.activeElement)) return;   // don't redraw while you're typing
  ul.textContent = "";
  const done = visWritten.filter((w) => w.done).length;
  $("vw-count").textContent = visWritten.length ? `${done} of ${visWritten.length} actions done` : "";
  visWritten.forEach((w, i) => {
    const li = el("li", "vw-row" + (w.done ? " done" : ""));
    const box = (key, ph) => {
      const t = el("textarea"); t.rows = 2; t.value = w[key] || ""; t.placeholder = ph; t.maxLength = 400;
      t.setAttribute("aria-label", key === "vision" ? "Vision" : "Action");
      const grow = () => { t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; };
      t.oninput = grow; setTimeout(grow, 0);
      t.onchange = () => saveWritten(visWritten.map((x, k) => k === i ? { ...x, [key]: t.value.trim() } : x));
      t.addEventListener("input", () => { $("vw-status").textContent = "Typing…"; clearTimeout(t._tm); t._tm = setTimeout(() => saveWrittenNow(true), 1500); });
      t.onblur = () => setTimeout(() => { if (!ul.contains(document.activeElement)) renderWritten(); }, 50);
      return t;
    };
    const v = el("div", "vw-vision"); v.append(el("span", "vw-tag", "🌟 Vision"), box("vision", "e.g. Own a home by 2028"));
    const a = el("div", "vw-action");
    const chk = el("button", "check" + (w.done ? " on" : ""), w.done ? "✓" : ""); chk.type = "button";
    chk.setAttribute("aria-label", w.done ? "Action not done" : "Action done");
    chk.onclick = () => { saveWritten(visWritten.map((x, k) => k === i ? { ...x, done: !x.done, doneAt: !x.done ? Date.now() : null } : x)); if (!w.done) toast("Action done ✓ — keep going 🌟"); };
    const at = el("div", "vw-action-in"); at.append(el("span", "vw-tag", "➡️ Action"), box("action", "e.g. Save KSh 10,000 every month"));
    const del = el("button", "del", "×"); del.type = "button"; del.setAttribute("aria-label", "Delete this vision");
    del.onclick = () => confirmBox("Delete this vision?", w.vision ? `"${w.vision}"` : "It will be removed.", "Delete", () => saveWritten(visWritten.filter((_, k) => k !== i)));
    a.append(chk, at, del);
    li.append(v, a); ul.append(li);
  });
}
$("vw-add").onclick = async () => {
  await saveWritten([...visWritten, { id: Math.random().toString(36).slice(2, 10), vision: "", action: "", done: false, ts: Date.now() }]);
  setTimeout(() => { const all = $("vw-list").querySelectorAll(".vw-vision textarea"); all[all.length - 1]?.focus(); }, 250);
};
function saveVision(items) { return setDoc(visRef(), { items }, { merge: true }).catch((e) => fail(e, "Couldn't save")); }
async function uploadVision(f) {
  try {
    toast("Adding your picture…", 8000);
    const data = await compress(f, 850000, 2200);   // keep it sharp: vision boards have small text
    const ref = await addDoc(imgCol("me"), { data, by: uid, ts: Date.now(), kind: "vision" }); imgCache.set(`me/${ref.id}`, data);
    toast("Added to your vision board 🌟"); return ref.id;
  } catch (e) { fail(e, "Couldn't add that picture"); return null; }
}
async function addVisionFiles(input) {
  const fs = [...input.files]; input.value = ""; if (!fs.length) return;
  const added = [];
  for (const f of fs.slice(0, 6)) { const id = await uploadVision(f); if (id) added.push({ id, caption: "", ts: Date.now() }); }
  if (added.length) saveVision([...(vision || []), ...added]);
}
$("vis-file").onchange = (e) => addVisionFiles(e.target);
$("vis-file2").onchange = (e) => addVisionFiles(e.target);

// ---------- money: my accounts and what goes in / out ----------
const MN_ICONS = { bank: "🏦", mmf: "📈", emergency: "🛟", mpesa: "📱", other: "💼" };
const MN_START = [["bank", "Bank"], ["mmf", "MMF"], ["emergency", "Emergency"], ["mpesa", "M-Pesa"]];
let accounts = null, moneyTx = [], mnUnsub = null, mnOpen = null, mnForm = null;
const accCol = () => collection(db, "users", uid, "accounts");
const txCol = () => collection(db, "users", uid, "moneytx");
function watchMoney() {
  if (mnUnsub) return renderMoney();
  mnUnsub = true;
  onSnapshot(accCol(), async (s) => {
    if (s.empty && !s.metadata.fromCache && accounts === null) {   // first time: set up the four accounts
      accounts = [];
      const b = writeBatch(db); MN_START.forEach(([k, label], i) => b.set(doc(accCol()), { kind: k, label, place: "", opening: 0, order: i, ts: Date.now() }));
      await b.commit().catch(() => {}); return;
    }
    accounts = s.docs.map((d) => ({ id: d.id, ...d.data() })); renderMoney(); if (finTab === "budget") renderBudget(); if (view === "today") renderToday();
  }, (e) => console.error(e));
  onSnapshot(txCol(), (s) => { moneyTx = s.docs.map((d) => ({ id: d.id, ...d.data() })); renderMoney(); if (finTab === "budget") renderBudget(); if (view === "today") renderToday(); }, (e) => console.error(e));
}
// pay-back: money taken out that you mean to put back
const paidBackOf = (t) => moneyTx.filter((x) => x.backOf === t.id).reduce((s, x) => s + (+x.amount || 0), 0);
const owedOf = (t) => t.type === "out" && t.payback ? Math.max(0, (+t.amount || 0) - paidBackOf(t)) : 0;
const owingIn = (accId) => moneyTx.filter((t) => t.acc === accId && owedOf(t) > 0).sort((x, y) => (x.day || "").localeCompare(y.day || "") || x.ts - y.ts);
const balOf = (a) => (+a.opening || 0) + moneyTx.filter((t) => t.acc === a.id).reduce((x, t) => x + (t.type === "out" ? -1 : 1) * (+t.amount || 0), 0);
function renderMoney() {
  const list = $("mn-list"); if (!list || !accounts) return;
  const ae = document.activeElement;
  if (ae && list.contains(ae) && ae.matches("input, textarea, select")) return;   // don't redraw while typing
  list.textContent = "";
  const accs = [...accounts].sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.ts - b.ts);
  const total = accs.reduce((x, a) => x + balOf(a), 0);
  $("mn-total").textContent = KSH(total);
  const mk = monthKey(), inM = moneyTx.filter((t) => (t.day || "").startsWith(mk));
  const pin = inM.filter((t) => t.type !== "out").reduce((x, t) => x + (+t.amount || 0), 0), pout = inM.filter((t) => t.type === "out").reduce((x, t) => x + (+t.amount || 0), 0);
  const owedAll = moneyTx.reduce((s, t) => s + owedOf(t), 0);
  $("mn-month").textContent = `This month: +${KSH(pin)} put in · −${KSH(pout)} taken out` + (owedAll ? ` · ↩ ${KSH(owedAll)} to pay back` : "");
  for (const a of accs) {
    const bal = balOf(a), card = el("div", "mn-card");
    const top = el("div", "mn-top");
    const ic = el("span", "sav-ic", MN_ICONS[a.kind] || "💼");
    const mid = el("div", "grow");
    mid.append(el("div", "what", a.label || "Account"));
    const pl = el("button", "sav-where" + (a.place ? "" : " empty"), a.place ? `📍 ${a.place}` : "📍 Add bank / where it's kept"); pl.type = "button";
    pl.onclick = () => { mnForm = { acc: a.id, type: "edit" }; document.activeElement?.blur(); renderMoney(); focusMnForm(); };
    mid.append(pl);
    const amt = el("div", "mn-bal" + (bal < 0 ? " neg" : ""), (bal < 0 ? "−" : "") + KSH(Math.abs(bal)));
    top.append(ic, mid, amt);
    const acts = el("div", "vis-acts");
    const btn = (label, fn, cls) => { const b = el("button", "chip-btn" + (cls ? " " + cls : ""), label); b.type = "button"; b.onclick = fn; return b; };
    acts.append(
      btn("＋ Put in", () => { mnForm = { acc: a.id, type: "in" }; mnOpen = a.id; document.activeElement?.blur(); renderMoney(); focusMnForm(); }, "in"),
      btn("− Take out", () => { mnForm = { acc: a.id, type: "out" }; mnOpen = a.id; document.activeElement?.blur(); renderMoney(); focusMnForm(); }, "out"),
      btn(mnOpen === a.id ? "▴ Hide history" : "▾ History", () => { mnOpen = mnOpen === a.id ? null : a.id; mnForm = null; document.activeElement?.blur(); renderMoney(); }),
      btn("✏️ Edit", () => { mnForm = { acc: a.id, type: "edit" }; document.activeElement?.blur(); renderMoney(); focusMnForm(); }),
      btn("🗑", () => deleteAccount(a), "danger"),
    );
    card.append(top);
    if (+a.goal > 0) card.append(goalBar(a, bal));
    const owing = owingIn(a.id), owed = owing.reduce((s, t) => s + owedOf(t), 0);
    if (owed) {
      const ob = el("div", "mn-owe-bar");
      const ot = el("div", "grow"); ot.append(el("b", "", `↩ To pay back: ${KSH(owed)}`), el("div", "meta", owing.map((t) => `${t.note || "Taken out"} ${KSH(owedOf(t))}`).join(" · ")));
      const pb = el("button", "btn small primary", "Pay back"); pb.type = "button";
      pb.onclick = () => { mnForm = { acc: a.id, type: "back", of: owing[0].id }; document.activeElement?.blur(); renderMoney(); focusMnForm(); };
      ob.append(ot, pb); card.append(ob);
    }
    card.append(acts);
    if (mnForm?.acc === a.id) card.append(mnFormEl(a));
    if (mnOpen === a.id) {
      const tx = moneyTx.filter((t) => t.acc === a.id).sort((x, y) => (y.day || "").localeCompare(x.day || "") || y.ts - x.ts);
      const ul = el("ul", "mn-hist");
      if (+a.opening) ul.append(Object.assign(el("li", "mn-tx muted"), { textContent: `Starting balance: ${KSH(a.opening)}` }));
      if (!tx.length) ul.append(Object.assign(el("li", "mn-tx muted"), { textContent: "Nothing put in or taken out yet." }));
      for (const t of tx.slice(0, 50)) {
        const li = el("li", "mn-tx");
        const g = el("div", "grow"); g.append(el("div", "what", t.note || (t.type === "out" ? "Taken out" : "Put in")), el("div", "meta", fmtDay(new Date(t.day + "T12:00").getTime())));
        if (t.type === "out") {
          const ow = owedOf(t), meta = g.lastChild;
          if (t.payback) meta.textContent += ow ? ` · ↩ owe ${KSH(ow)}` : " · ✓ paid back";
          const pbtn = el("button", "chip-btn small", t.payback ? (ow ? "↩ Pay back" : "") : "↩ I'll pay back"); pbtn.type = "button";
          pbtn.onclick = () => {
            if (!t.payback) { updateDoc(doc(txCol(), t.id), { payback: true }).then(() => toast("Added to pay back")).catch((e) => fail(e, "Couldn't save")); return; }
            mnForm = { acc: a.id, type: "back", of: t.id }; document.activeElement?.blur(); renderMoney(); focusMnForm();
          };
          if (pbtn.textContent) g.append(pbtn);
        }
        const v = el("b", t.type === "out" ? "out" : "in", `${t.type === "out" ? "−" : "+"}${KSH(t.amount)}`);
        const x = el("button", "del", "×"); x.type = "button"; x.setAttribute("aria-label", "Delete this entry");
        x.onclick = () => confirmBox("Delete this entry?", `${t.type === "out" ? "−" : "+"}${KSH(t.amount)} ${t.note ? "· " + t.note : ""}`, "Delete", () => deleteDoc(doc(txCol(), t.id)).catch((e) => fail(e, "Couldn't delete")));
        li.append(g, v, x); ul.append(li);
      }
      card.append(ul);
    }
    list.append(card);
  }
}
function focusMnForm() { setTimeout(() => $("mn-list").querySelector(".mn-form input")?.focus(), 30); }
function mnEditEl(a) {
  const f = el("form", "mn-form");
  const lab = (t, inp) => { const w = el("label", "mn-fld"); w.append(el("span", "", t), inp); return w; };
  const name = el("input"); name.value = a.label || ""; name.maxLength = 40; name.required = true;
  const place = el("input"); place.value = a.place || ""; place.maxLength = 60; place.placeholder = "e.g. Equity Bank, CIC MMF";
  const op = el("input"); op.type = "number"; op.inputMode = "decimal"; op.step = "any"; op.value = +a.opening || 0;
  const goal = el("input"); goal.type = "number"; goal.inputMode = "decimal"; goal.min = "0"; goal.step = "any"; goal.placeholder = "e.g. 100000 (optional)"; goal.value = +a.goal || "";
  const by = el("input"); by.type = "month"; by.value = a.goalBy || "";
  const ok = el("button", "btn primary", "Save"); ok.type = "submit";
  const no = el("button", "btn", "Cancel"); no.type = "button"; no.onclick = () => { mnForm = null; document.activeElement?.blur(); renderMoney(); };
  f.append(el("div", "mn-form-l", `✏️ Edit ${a.label}`), lab("Name", name), lab("Bank / where it's kept", place), lab("Amount already there (KSh)", op), lab("🎯 Savings goal (KSh)", goal), lab("Reach it by (month)", by), ok, no);
  f.onsubmit = async (e) => {
    e.preventDefault(); mnForm = null; document.activeElement?.blur();
    try { await updateDoc(doc(accCol(), a.id), { label: name.value.trim().slice(0, 40) || a.label, place: place.value.trim().slice(0, 60), opening: parseFloat(op.value) || 0, goal: parseFloat(goal.value) || 0, goalBy: by.value || "" }); toast("Saved"); }
    catch (err) { fail(err, "Couldn't save"); }
    renderMoney();
  };
  return f;
}
function mnFormEl(a) {
  if (mnForm.type === "edit") return mnEditEl(a);
  if (mnForm.type === "back") return mnBackEl(a);
  const f = el("form", "mn-form " + mnForm.type);
  const amt = el("input"); amt.type = "number"; amt.inputMode = "decimal"; amt.min = "0"; amt.step = "any"; amt.placeholder = "KSh"; amt.required = true;
  const note = el("input"); note.placeholder = mnForm.type === "out" ? "What for? e.g. Rent" : "From? e.g. Salary"; note.maxLength = 80;
  const day = el("input"); day.type = "date"; day.value = isoDay();
  const ok = el("button", "btn primary", mnForm.type === "out" ? "Take out" : "Put in"); ok.type = "submit";
  const no = el("button", "btn", "Cancel"); no.type = "button"; no.onclick = () => { mnForm = null; document.activeElement?.blur(); renderMoney(); };
  const owe = el("label", "check-row mn-owe"); const oweBox = el("input"); oweBox.type = "checkbox"; oweBox.checked = a.kind !== "mpesa";
  owe.append(oweBox, el("span", "", "I'll pay this back"));
  f.append(el("div", "mn-form-l", `${mnForm.type === "out" ? "− Take out of" : "＋ Put into"} ${a.label}`), amt, note, day, ...(mnForm.type === "out" ? [owe] : []), ok, no);
  f.onsubmit = async (e) => {
    e.preventDefault(); const v = parseFloat(amt.value); if (!(v > 0)) return;
    const type = mnForm.type; mnForm = null; document.activeElement?.blur();
    try { await addDoc(txCol(), { acc: a.id, type, amount: v, note: note.value.trim(), day: day.value || isoDay(), ts: Date.now(), ...(type === "out" && oweBox.checked ? { payback: true } : {}) }); toast(`${type === "out" ? "−" : "+"}${KSH(v)} ${type === "out" ? "from" : "to"} ${a.label}`); }
    catch (err) { fail(err, "Couldn't save"); }
    renderMoney();
  };
  return f;
}
function mnBackEl(a) {
  const owing = owingIn(a.id), f = el("form", "mn-form in");
  let t = owing.find((x) => x.id === mnForm.of) || owing[0];
  if (!t) { mnForm = null; return el("div"); }
  const which = el("select"); which.setAttribute("aria-label", "What you're paying back");
  for (const x of owing) which.append(Object.assign(el("option", "", `${x.note || "Taken out"} · ${fmtDay(new Date(x.day + "T12:00").getTime())} · owe ${KSH(owedOf(x))}`), { value: x.id, selected: x.id === t.id }));
  const amt = el("input"); amt.type = "number"; amt.inputMode = "decimal"; amt.min = "0"; amt.step = "any"; amt.required = true; amt.value = owedOf(t);
  which.onchange = () => { t = owing.find((x) => x.id === which.value); mnForm.of = t.id; amt.value = owedOf(t); };
  const from = el("select"); from.setAttribute("aria-label", "Paid from");
  from.append(Object.assign(el("option", "", "Paid from: salary / cash (not one of my accounts)"), { value: "" }));
  for (const x of (accounts || []).filter((x) => x.id !== a.id)) from.append(Object.assign(el("option", "", `Paid from: ${x.label}`), { value: x.id }));
  const day = el("input"); day.type = "date"; day.value = isoDay();
  const ok = el("button", "btn primary", "Pay back"); ok.type = "submit";
  const no = el("button", "btn", "Cancel"); no.type = "button"; no.onclick = () => { mnForm = null; document.activeElement?.blur(); renderMoney(); };
  const lab = (txt, inp) => { const w = el("label", "mn-fld"); w.append(el("span", "", txt), inp); return w; };
  f.append(el("div", "mn-form-l", `↩ Pay back to ${a.label}`), lab("What for", which), lab("Amount (KSh) — pay part or all", amt), lab("Money came from", from), lab("Date", day), ok, no);
  f.onsubmit = async (e) => {
    e.preventDefault(); const v = parseFloat(amt.value); if (!(v > 0)) return;
    const src = (accounts || []).find((x) => x.id === from.value), d = day.value || isoDay(), what = t.note || "withdrawal";
    mnForm = null; document.activeElement?.blur();
    try {
      const b = writeBatch(db);
      b.set(doc(txCol()), { acc: a.id, type: "in", amount: v, note: `Paid back · ${what}`, day: d, backOf: t.id, ts: Date.now() });
      if (src) b.set(doc(txCol()), { acc: src.id, type: "out", amount: v, note: `Paid back to ${a.label} · ${what}`, day: d, ts: Date.now() });
      await b.commit();
      const left = owedOf(t) - v; toast(left > 0 ? `+${KSH(v)} back · ${KSH(left)} still to pay` : `✓ ${what} fully paid back`);
    } catch (err) { fail(err, "Couldn't save"); }
    renderMoney();
  };
  return f;
}
function editAccount(a) {
  const label = prompt("Account name (e.g. Bank, MMF, Emergency, M-Pesa, Sacco)", a.label || ""); if (label == null) return;
  const place = prompt("Where is it kept? (e.g. Equity Bank, CIC MMF)", a.place || ""); if (place == null) return;
  const op = prompt("Starting balance — what was already there before you started tracking (KSh)", a.opening || 0); if (op == null) return;
  const n = parseFloat(String(op).replace(/[^0-9.\-]/g, "")) || 0;
  updateDoc(doc(accCol(), a.id), { label: label.trim().slice(0, 40) || a.label, place: place.trim().slice(0, 60), opening: n })
    .then(() => toast("Saved")).catch((e) => fail(e, "Couldn't save"));
}
function deleteAccount(a) {
  confirmBox(`Delete ${a.label}?`, "The account and its history are removed. This can't be undone.", "Delete", async () => {
    try { for (const t of moneyTx.filter((t) => t.acc === a.id)) await deleteDoc(doc(txCol(), t.id)); await deleteDoc(doc(accCol(), a.id)); toast("Account deleted"); }
    catch (e) { fail(e, "Couldn't delete"); }
  });
}
$("mn-add").onclick = () => {
  const label = prompt("Name of the account (e.g. Sacco, Savings, Chama)"); if (!label || !label.trim()) return;
  const place = prompt("Where is it kept? (optional)") || "";
  addDoc(accCol(), { kind: "other", label: label.trim().slice(0, 40), place: place.trim().slice(0, 60), opening: 0, order: (accounts || []).length, ts: Date.now() })
    .then(() => toast("Account added")).catch((e) => fail(e, "Couldn't add"));
};

// ---------- monthly budget ----------
const KSH = (n) => CUR() + " " + Math.round(n || 0).toLocaleString("en-KE");
const curWeek = () => Math.ceil(new Date().getDate() / 7);   // Week 5 = 29th to month end
let budWeek = curWeek();
let budMonth = monthKey(), budget = null, budUnsub = null, budWatching = null, budEdit = null;
const shiftMonth = (k, d) => { const [y, m] = k.split("-").map(Number), t = new Date(y, m - 1 + d, 1); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}`; };
const budRef = (k = budMonth) => doc(db, "users", uid, "budget", k);
function watchBudget() {
  if (budWatching === budMonth) return renderBudget();
  if (budUnsub) budUnsub();
  budWatching = budMonth; budget = null; renderBudget();
  budUnsub = onSnapshot(budRef(), (s) => { budget = s.exists() ? s.data() : { income: 0, items: [] }; renderBudget(); ensureRecurring(); }, (e) => console.error(e));
}
// items marked 🔁 come back every month (this month onwards), unticked
let recurring = null;
function watchRecurring() { watchSetting("recurring", (d) => { recurring = d.items || []; ensureRecurring(); renderBudget(); }); }
let recBusy = false;
async function ensureRecurring() {
  if (!budget || !recurring || recBusy || budMonth < monthKey()) return;
  const have = new Set((budget.items || []).flatMap((i) => [i.rec, i.id]).filter(Boolean)), skip = new Set(budget.skip || []);
  const add = recurring.filter((t) => (t.from || "0") <= budMonth && !have.has(t.rec) && !skip.has(t.rec));
  if (!add.length) return;
  recBusy = true;
  const items = [...(budget.items || []), ...add.map((t) => ({ id: rid(8), rec: t.rec, name: t.name, amount: +t.amount || 0, due: t.due || null, paid: false, ts: Date.now(), ...(t.week ? { week: t.week } : {}) }))];
  try { await setDoc(budRef(), { items }, { merge: true }); } catch (e) { console.error(e); }
  recBusy = false;
}
function saveRecurring(items) { recurring = items; return setDoc(settingsRef("recurring"), { items }, { merge: true }).catch((e) => fail(e, "Couldn't save")); }
function toggleRecurring(it) {
  if (!recurring) return;
  const rec = it.rec || it.id, on = recurring.some((t) => t.rec === rec);
  if (on) {
    saveRecurring(recurring.filter((t) => t.rec !== rec));
    saveItems(budget.items.map((x) => x.id === it.id ? { ...x, rec: null } : x)).then(() => toast(`${it.name} won't repeat any more`));
  } else {
    const items = budget.items.map((x) => x.id === it.id ? { ...x, rec } : x); budget = { ...budget, items };   // mark it here first so it isn't added twice
    saveItems(items).then(() => toast(`🔁 ${it.name} will be added every month`));
    saveRecurring([...recurring, { rec, name: it.name, amount: +it.amount || 0, due: it.due || null, week: it.week || null, from: budMonth }]);
  }
}
// a ticked budget item counts as spent; unticked, it doesn't
const budSpendId = (m, id) => `bi-${m}-${id}`;
function budSpendDay(m) { return m === monthKey() ? isoDay() : `${m}-01`; }
function syncBudSpend(m, it, paid) {
  const ref = doc(db, "users", uid, "spend", budSpendId(m, it.id));
  if (!paid) return deleteDoc(ref).catch(() => {});
  const cat = guessCat(it.name);
  return setDoc(ref, { what: it.name, amount: +it.amount || 0, day: budSpendDay(m), month: m, cat: cat === "other" ? "bills" : cat, src: "budget", ts: Date.now() }).catch((e) => console.error(e));
}
const SAV = [["put", "📥", "Put aside"], ["invest", "📈", "Invest"], ["save", "🐖", "Save"], ["emergency", "🛟", "Emergency"]];
let allBudgets = {}, allBudUnsub = null;
function watchAllBudgets() {
  if (allBudUnsub) return;
  allBudUnsub = onSnapshot(collection(db, "users", uid, "budget"), (s) => { allBudgets = {}; s.docs.forEach((d) => (allBudgets[d.id] = d.data())); renderBudget(); if (view === "finances" && finTab === "summary") renderSummary(); }, (e) => console.error(e));
}
// where each savings account is kept (bank, SACCO, MMF...) — same for every month
let savWhere = {}, savTo = {}, savWhereUnsub = null;
function watchSavWhere() {
  if (savWhereUnsub) return;
  savWhereUnsub = onSnapshot(doc(db, "users", uid, "settings", "savings"), (s) => { savWhere = s.exists() ? (s.data().where || {}) : {}; savTo = s.exists() ? (s.data().to || {}) : {}; renderBudget(); }, (e) => console.error(e));
}
function editSavWhere(k, name) {
  const v = prompt(`Where is your ${name} money kept?\n(e.g. Equity Bank, KCB, M-Shwari, Stima SACCO, CIC Money Market Fund)`, savWhere[k] || "");
  if (v == null) return;
  setDoc(doc(db, "users", uid, "settings", "savings"), { where: { [k]: v.trim().slice(0, 60) } }, { merge: true })
    .then(() => toast(v.trim() ? `Saved: ${name} at ${v.trim()}` : "Removed")).catch((e) => fail(e, "Couldn't save"));
}
const savSum = (b) => SAV.reduce((t, [k]) => t + (+b?.savings?.[k] || 0), 0);
// a savings line only counts in Accounts once it's ticked as deposited
const SAV_TO = { put: "bank", save: "bank", invest: "mmf", emergency: "emergency" };
const savTxId = (k, m = budMonth) => `bud-${m}-${k}`;
function savAcc(k) {
  const accs = accounts || [], low = (s) => String(s || "").toLowerCase();
  if (savTo[k]) { const a = accs.find((x) => x.id === savTo[k]); if (a) return a; }
  const w = low(savWhere[k]);
  if (w) { const a = accs.find((x) => (x.place && w.includes(low(x.place))) || (x.label && w.includes(low(x.label)))); if (a) return a; }
  return accs.find((x) => x.kind === SAV_TO[k]) || accs.find((x) => low(x.label).includes(SAV_TO[k]));
}
const savTx = (k) => moneyTx.find((t) => t.id === savTxId(k));
async function toggleSavDeposit(k, name, amt) {
  const ref = doc(txCol(), savTxId(k));
  if (savTx(k)) { try { await deleteDoc(ref); toast(`${name}: not deposited`); } catch (e) { fail(e, "Couldn't save"); } return; }
  if (!amt) { toast(`Put an amount for ${name} first`); return; }
  const acc = savAcc(k); if (!acc) { toast(`Add a ${SAV_TO[k] === "mmf" ? "MMF" : SAV_TO[k]} account in Accounts first`); return; }
  const day = budMonth === monthKey() ? isoDay() : `${budMonth}-01`;
  try { await setDoc(ref, { acc: acc.id, type: "in", amount: amt, note: `${name} · ${monthName(budMonth)} budget`, day, src: "budget", ts: Date.now() }); toast(`+${KSH(amt)} to ${acc.label} ✓`); }
  catch (e) { fail(e, "Couldn't save"); }
}
function renderSavings(b) {
  watchSavWhere(); watchMoney();
  const list = $("sav-list"); list.textContent = "";
  const monthTotal = savSum(b);
  for (const [k, icon, name] of SAV) {
    const amt = +b?.savings?.[k] || 0;
    const sofar = Object.entries(allBudgets).filter(([m]) => m <= budMonth).reduce((t, [, x]) => t + (+x?.savings?.[k] || 0), 0);
    const li = el("li", "sav-row"); li.tabIndex = 0; li.setAttribute("role", "button");
    const ic = el("span", "sav-ic", icon);
    const mid = el("div", "grow"); mid.append(el("div", "what", name), el("div", "meta", `${KSH(sofar)} so far`));
    const wh = el("button", "sav-where" + (savWhere[k] ? "" : " empty"), savWhere[k] ? `🏦 ${savWhere[k]}` : "🏦 Add bank or institution");
    wh.type = "button"; wh.title = "Where this money is kept";
    wh.onclick = (e) => { e.stopPropagation(); editSavWhere(k, name); };
    wh.onkeydown = (e) => e.stopPropagation();
    mid.append(wh);
    const r = el("div", "sav-amt" + (amt ? "" : " zero"), amt ? KSH(amt) : "+ Add");
    const tx = savTx(k), acc = savAcc(k), dep = !!tx;
    const depRow = el("div", "meta sav-dep" + (dep ? " on" : ""), dep ? "✓ Deposited to " : "Not deposited · goes to ");
    const sel = el("select", "sav-to"); sel.setAttribute("aria-label", `Which account ${name} goes to`);
    if (!acc) sel.append(Object.assign(el("option", "", "pick account"), { value: "" }));
    for (const x of [...(accounts || [])].sort((p, q) => (p.order ?? 99) - (q.order ?? 99))) sel.append(Object.assign(el("option", "", x.label + (x.place ? ` (${x.place})` : "")), { value: x.id, selected: acc?.id === x.id }));
    sel.onclick = sel.onkeydown = (e) => e.stopPropagation();
    sel.onchange = async (e) => {
      e.stopPropagation(); const id = sel.value; if (!id) return;
      await setDoc(doc(db, "users", uid, "settings", "savings"), { to: { [k]: id } }, { merge: true }).catch((err) => fail(err, "Couldn't save"));
      if (tx) updateDoc(doc(txCol(), tx.id), { acc: id }).catch(() => {});
    };
    depRow.append(sel); mid.append(depRow);
    const c = el("button", "check" + (dep ? " on" : ""), dep ? "✓" : ""); c.type = "button";
    c.setAttribute("aria-label", dep ? "Mark not deposited" : "Mark deposited");
    c.onclick = (e) => { e.stopPropagation(); toggleSavDeposit(k, name, amt); };
    c.onkeydown = (e) => e.stopPropagation();
    if (tx && +tx.amount !== amt && amt) updateDoc(doc(txCol(), tx.id), { amount: amt }).catch(() => {});
    li.append(c, ic, mid, r);
    li.onclick = li.onkeydown = (e) => {
      if (e.type === "keydown" && e.key !== "Enter") return;
      const v = prompt(`${name}: amount for this month (KSh)`, amt || ""); if (v == null) return;
      const n = v.trim() === "" ? 0 : parseFloat(String(v).replace(/[^0-9.]/g, ""));
      if (isNaN(n)) { toast("Type a number, like 5000"); return; }
      setDoc(budRef(), { savings: { [k]: n } }, { merge: true }).then(() => toast(`${name} saved`)).catch((err) => fail(err, "Couldn't save"));
    };
    list.append(li);
  }
  $("sav-month-total").textContent = `This month: ${KSH(monthTotal)}`;
  const all = Object.entries(allBudgets).filter(([m]) => m <= budMonth).reduce((t, [, x]) => t + savSum(x), 0);
  $("sav-all").textContent = KSH(all);
  return monthTotal;
}
// ---------- every few months (gas etc.): put a bit aside each month ----------
let funds = null, fundsUnsub = null;
const fundRef = () => doc(db, "users", uid, "settings", "funds");
const monthsBetween = (a, b) => { const [ay, am] = a.split("-").map(Number), [by, bm] = b.split("-").map(Number); return (by - ay) * 12 + (bm - am); };
const monthName = (k) => { const [y, m] = k.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString([], { month: "long", year: "numeric" }); };
function watchFunds() {
  if (fundsUnsub) return;
  fundsUnsub = onSnapshot(fundRef(), (s) => {
    if (!s.exists()) { setDoc(fundRef(), { items: [{ id: rid(8), name: "Gas", icon: "🔥", amount: 3000, every: 3, since: monthKey() }] }).catch(() => {}); return; }
    funds = s.data().items || []; renderBudget();
  }, (e) => console.error(e));
}
const perMonth = (f) => Math.round((+f.amount || 0) / Math.max(1, +f.every || 1));
function renderFunds(b) {
  const list = $("fund-list"); list.textContent = "";
  let planned = 0;
  for (const f of funds || []) {
    const pm = perMonth(f); planned += pm;
    const next = shiftMonth(f.since, +f.every || 1);
    const saved = Object.entries(allBudgets).filter(([m, x]) => m >= f.since && m <= budMonth && x?.funds?.[f.id]).length * pm;
    const doneNow = !!b?.funds?.[f.id];
    const li = el("li", "fund-row");
    const top = el("div", "fund-top");
    const c = el("button", "check" + (doneNow ? " on" : ""), doneNow ? "✓" : ""); c.type = "button";
    c.setAttribute("aria-label", doneNow ? "Not put aside yet" : "Mark put aside");
    c.onclick = () => setDoc(budRef(), { funds: { [f.id]: !doneNow } }, { merge: true }).then(() => { if (!doneNow) toast(`${KSH(pm)} put aside for ${f.name}`); }).catch((e) => fail(e, "Couldn't save"));
    const mid = el("div", "grow");
    mid.append(el("div", "what", `${f.icon || "📦"} ${f.name}`), el("div", "meta", `${KSH(f.amount)} every ${f.every} months · next: ${monthName(next)}`));
    const amt = el("div", "sav-amt", `${KSH(pm)}/mo`);
    top.append(c, mid, amt);
    const pct = Math.min(100, Math.round((saved / Math.max(1, +f.amount)) * 100));
    const bar = el("div", "fund-bar"); const fill = el("span"); fill.style.width = pct + "%"; bar.append(fill);
    const foot = el("div", "fund-foot");
    foot.append(el("span", null, `${KSH(saved)} of ${KSH(f.amount)} set aside`));
    const acts = el("span", "fund-acts");
    const bought = el("button", "link", "Bought ✓"); bought.type = "button";
    bought.onclick = () => confirmBox(`Bought ${f.name}?`, `This starts the next ${f.every} months from ${monthName(budMonth)}.`, "Yes, bought", () =>
      setDoc(fundRef(), { items: funds.map((x) => x.id === f.id ? { ...x, since: budMonth } : x) }).then(() => toast("Started again")).catch((e) => fail(e, "Couldn't save")));
    const ed = el("button", "link", "Edit"); ed.type = "button";
    ed.onclick = () => {
      const name = prompt("Name", f.name); if (name == null || !name.trim()) return;
      const amount = parseFloat(String(prompt("How much it costs (KSh)", f.amount) || "").replace(/[^0-9.]/g, ""));
      const every = parseInt(prompt("Every how many months?", f.every), 10);
      if (!(amount > 0) || !(every > 0)) { toast("Use numbers, like 3000 and 3"); return; }
      setDoc(fundRef(), { items: funds.map((x) => x.id === f.id ? { ...x, name: name.trim().slice(0, 40), amount, every } : x) }).catch((e) => fail(e, "Couldn't save"));
    };
    const del = el("button", "link danger", "Delete"); del.type = "button";
    del.onclick = () => confirmBox(`Delete ${f.name}?`, "It stops showing here. Past months stay as they were.", "Delete", () =>
      setDoc(fundRef(), { items: funds.filter((x) => x.id !== f.id) }).catch((e) => fail(e, "Couldn't delete")));
    acts.append(bought, ed, del); foot.append(acts);
    li.append(top, bar, foot); list.append(li);
  }
  if (!(funds || []).length) list.append(el("li", "muted small", "Nothing yet. Tap + Add."));
  return planned;
}
$("fund-add").onclick = () => {
  const name = prompt("What is it? (e.g. Gas, Insurance)"); if (!name || !name.trim()) return;
  const amount = parseFloat(String(prompt("How much does it cost? (KSh)") || "").replace(/[^0-9.]/g, ""));
  const every = parseInt(prompt("Every how many months?", "3"), 10);
  if (!(amount > 0) || !(every > 0)) { toast("Use numbers, like 3000 and 3"); return; }
  setDoc(fundRef(), { items: [...(funds || []), { id: rid(8), name: name.trim().slice(0, 40), icon: "📦", amount, every, since: budMonth }] }).then(() => toast("Added")).catch((e) => fail(e, "Couldn't add"));
};
// ---------- health cover: monthly, editable each month, carries forward ----------
function healthFor(k) {
  // this month's own amount, or the latest earlier month's (carried forward)
  if (allBudgets[k]?.health?.amount != null) return { ...allBudgets[k].health, own: true };
  const prev = Object.keys(allBudgets).filter((m) => m < k && allBudgets[m]?.health?.amount != null).sort().pop();
  return prev ? { amount: allBudgets[prev].health.amount, name: allBudgets[prev].health.name, own: false, from: prev } : null;
}
function renderHealth(b) {
  const hc = b?.health?.amount != null ? { ...b.health, own: true } : healthFor(budMonth);
  const amt = +hc?.amount || 0, paid = !!b?.health?.paid;
  $("hc-month").textContent = monthName(budMonth);
  $("hc-name").textContent = hc?.name || "Health cover";
  $("hc-amt").textContent = hc ? KSH(amt) : "+ Add";
  $("hc-amt").classList.toggle("zero", !hc);
  $("hc-meta").textContent = !hc ? "Not set yet" : paid ? "Paid this month" : "Not paid yet";
  $("hc-note").textContent = !hc ? "Tap Edit to add your monthly amount" : hc.own ? "Set for this month" : `Same as ${monthName(hc.from)} — tap Edit to change`;
  const c = $("hc-paid"); c.classList.toggle("on", paid); c.textContent = paid ? "✓" : ""; c.disabled = !hc;
  c.setAttribute("aria-label", paid ? "Mark not paid" : "Mark paid");
  return amt;
}
$("hc-paid").onclick = () => {
  const b = budget || {}, hc = b.health?.amount != null ? b.health : healthFor(budMonth); if (!hc) return;
  const paid = !b.health?.paid, m = budMonth;
  setDoc(budRef(), { health: { amount: +hc.amount || 0, name: hc.name || "Health cover", paid } }, { merge: true })
    .then(() => {
      const ref = doc(db, "users", uid, "spend", `bh-${m}`);
      if (paid) setDoc(ref, { what: hc.name || "Health cover", amount: +hc.amount || 0, day: budSpendDay(m), month: m, cat: "health", src: "budget", ts: Date.now() }).catch(() => {}); else deleteDoc(ref).catch(() => {});
      toast(paid ? "Health cover paid ✓ added to Spent" : "Unticked. Removed from Spent");
    }).catch((e) => fail(e, "Couldn't save"));
};
const editHealth = () => {
  const b = budget || {}, cur = b.health?.amount != null ? b.health : healthFor(budMonth);
  const name = prompt("Name (e.g. NHIF, SHA, insurance)", cur?.name || "Health cover"); if (name == null) return;
  const v = prompt(`Amount for ${monthName(budMonth)} (KSh)`, cur?.amount ?? ""); if (v == null) return;
  const n = parseFloat(String(v).replace(/[^0-9.]/g, "")); if (isNaN(n)) { toast("Type a number, like 2000"); return; }
  setDoc(budRef(), { health: { amount: n, name: name.trim().slice(0, 40) || "Health cover", paid: !!b.health?.paid } }, { merge: true })
    .then(() => toast("Health cover saved")).catch((e) => fail(e, "Couldn't save"));
};
$("hc-edit").onclick = editHealth;
$("hc-amt").onclick = editHealth;
function renderBudget() {
  watchAllBudgets(); watchFunds(); watchRecurring();
  const [y, m] = budMonth.split("-").map(Number);
  $("bud-label").textContent = new Date(y, m - 1, 1).toLocaleDateString([], { month: "long", year: "numeric" }) + (budMonth === monthKey() ? " · this month" : "");
  const b = budget || { income: 0, items: [] }, all = b.items || [];
  const sum = (arr) => arr.reduce((t, i) => t + (+i.amount || 0), 0);
  // week tabs + date range
  for (const x of document.querySelectorAll("#bud-weeks button")) x.classList.toggle("on", +x.dataset.bw === budWeek);
  const last = new Date(y, m, 0).getDate(), mon = new Date(y, m - 1, 1).toLocaleDateString([], { month: "short" });
  const rng = (w) => `${(w - 1) * 7 + 1}–${Math.min(last, w * 7)} ${mon}`;
  document.querySelector('#bud-weeks [data-bw="5"]').hidden = last <= 28;
  if (budWeek === 5 && last <= 28) budWeek = 4;
  $("bud-range").textContent = budWeek ? `Week ${budWeek} · ${rng(budWeek)}` : "Whole month · all weeks together";
  const items = budWeek ? all.filter((i) => i.week === budWeek) : all;
  const total = sum(items), paid = sum(items.filter((i) => i.paid)), monthTotal = sum(all);
  $("bud-total-l").textContent = budWeek ? `Week ${budWeek} budget` : "Month budget";
  $("bud-monthsum").textContent = budWeek ? `Whole month: ${KSH(monthTotal)}` : "";
  const savedOnly = renderSavings(b), savedNow = savedOnly + renderFunds(b) + renderHealth(b);
  const income = +b.income || 0, bal = income - monthTotal - savedNow;
  $("bud-income").textContent = income ? KSH(income) : "+ Add income";
  $("bud-total").textContent = KSH(total); $("bud-paid").textContent = KSH(paid); $("bud-left").textContent = KSH(total - paid);
  $("bud-bal").textContent = income ? (bal < 0 ? "−" + KSH(-bal) : KSH(bal)) : "—";
  $("bud-bal-l").textContent = income && bal < 0 ? "Over your income" : savedNow ? "Left after savings & cover" : "Left from income";
  $("bud-bal").classList.toggle("neg", income > 0 && bal < 0);
  $("bud-fill").style.width = (total ? Math.round((paid / total) * 100) : 0) + "%";
  $("bud-count").textContent = items.length ? `${items.filter((i) => i.paid).length} of ${items.length} paid` : "";
  const list = $("bud-list"); list.textContent = "";
  const order = (arr) => [...arr].sort((a, b) => (a.paid - b.paid) || (a.ts - b.ts));
  if (budWeek) order(items).forEach((it) => list.append(budItem(it)));
  else {
    const groups = [[null, "Whole month"], [1, "Week 1"], [2, "Week 2"], [3, "Week 3"], [4, "Week 4"], [5, "Week 5"]];
    for (const [w, label] of groups) {
      const g = all.filter((i) => (i.week || null) === w); if (!g.length) continue;
      const hd = el("li", "bud-group"); hd.append(el("span", null, w ? `${label} · ${rng(w)}` : label), el("b", null, KSH(sum(g))));
      if (w) { hd.classList.add("clickable"); hd.title = `Open ${label}`; hd.onclick = () => { budWeek = w; resetBudForm(); renderBudget(); }; }
      list.append(hd); order(g).forEach((it) => list.append(budItem(it)));
    }
  }
  const em = $("bud-empty");
  em.hidden = items.length > 0 || !budget || (!budWeek && savedOnly > 0);
  em.innerHTML = budWeek ? `<strong>Nothing in Week ${budWeek} yet</strong>Add what you'll spend this week: food, transport, airtime.` : `<strong>No budget for this month yet</strong>Pick a week above and add what you'll spend, or add your income first.`;
  $("bud-copy").hidden = !budget || all.length > 0;
  const prevW = budWeek > 1 ? all.filter((i) => i.week === budWeek - 1) : [];
  $("bud-copyw").hidden = !budget || !budWeek || items.length > 0 || !prevW.length;
  $("bud-copyw").textContent = `Copy Week ${budWeek - 1}'s items`;
  $("bud-name").placeholder = budWeek ? `Week ${budWeek} item, e.g. Food` : "Whole-month item, e.g. Rent";
}
for (const x of document.querySelectorAll("#bud-weeks button")) x.onclick = () => { budWeek = +x.dataset.bw; resetBudForm(); renderBudget(); };
$("bud-copyw").onclick = () => {
  const prev = (budget?.items || []).filter((i) => i.week === budWeek - 1); if (!prev.length) return;
  saveItems([...budget.items, ...prev.map((i) => ({ ...i, id: rid(8), week: budWeek, paid: false, ts: Date.now() }))]).then(() => toast(`Copied into Week ${budWeek}`));
};
function budItem(it) {
  const li = el("li", "item" + (it.paid ? " done" : ""));
  const c = el("button", "check", it.paid ? "✓" : ""); c.type = "button"; c.setAttribute("aria-label", it.paid ? "Mark not paid" : "Mark paid");
  c.onclick = () => { const m = budMonth, paid = !it.paid; saveItems(budget.items.map((x) => x.id === it.id ? { ...x, paid } : x)).then(() => { syncBudSpend(m, it, paid); toast(paid ? `Paid ✓ ${KSH(it.amount)} added to Spent` : "Unticked. Removed from Spent"); }); };
  const w = el("div", "grow clickable"); w.title = "Tap to edit";
  const isRec = !!(recurring || []).find((t) => t.rec === (it.rec || it.id));
  w.append(el("div", "what", it.name), el("div", "meta", (it.paid ? "Paid ✓ in Spent" : "Not paid yet") + (it.due ? ` · due on the ${ordinal(it.due)}` : "") + (!budWeek && it.week ? ` · Week ${it.week}` : "")));
  w.onclick = () => { budEdit = it.id; $("bud-name").value = it.name; $("bud-amt").value = it.amount; $("bud-due").value = it.due || ""; $("bud-submit").textContent = "Save"; $("bud-cancel").hidden = false; $("bud-name").focus(); };
  const amt = el("div", "bud-amt", KSH(it.amount));
  const rb = el("button", "rec-btn" + (isRec ? " on" : ""), isRec ? "🔁 Every month" : "🔁 Repeat monthly"); rb.type = "button";
  rb.title = isRec ? "Repeats every month. Tap to stop." : "Repeat every month"; rb.setAttribute("aria-label", rb.title);
  rb.onclick = (e) => { e.stopPropagation(); toggleRecurring(it); };
  const del = el("button", "del", "×"); del.type = "button"; del.setAttribute("aria-label", "Delete");
  del.onclick = () => {
    const m = budMonth; if (it.paid) syncBudSpend(m, it, false);
    if (it.rec && isRec) setDoc(budRef(), { skip: [...new Set([...(budget.skip || []), it.rec])] }, { merge: true }).catch(() => {});
    saveItems(budget.items.filter((x) => x.id !== it.id)).then(() => { if (isRec) toast("Removed from this month. It still repeats; tap 🔁 on it next month to stop."); });
  };
  w.append(rb); li.append(c, w, amt, del); return li;
}
function saveItems(items) { const m = budMonth; return setDoc(budRef(), { items }, { merge: true }).then(() => { if (m === monthKey()) schedBills(items); }).catch((e) => fail(e, "Couldn't save the budget")); }
function resetBudForm() { budEdit = null; $("bud-add").reset(); $("bud-submit").textContent = "Add"; $("bud-cancel").hidden = true; }
$("bud-cancel").onclick = resetBudForm;
$("bud-add").addEventListener("submit", (e) => {
  e.preventDefault(); if (!budget) return;
  const name = $("bud-name").value.trim(), amount = Math.max(0, parseFloat($("bud-amt").value) || 0); if (!name) return;
  const dueN = Math.round(parseFloat($("bud-due").value)), due = dueN >= 1 && dueN <= 31 ? dueN : null;
  const items = budEdit ? budget.items.map((x) => x.id === budEdit ? { ...x, name, amount, due } : x) : [...(budget.items || []), { id: rid(8), name, amount, due, paid: false, ts: Date.now(), ...(budWeek ? { week: budWeek } : {}) }];
  if (budEdit) {
    const old = budget.items.find((x) => x.id === budEdit), m = budMonth;
    if (old?.paid) syncBudSpend(m, { ...old, name, amount }, true);
    const rec = old?.rec || old?.id;
    if (recurring?.some((t) => t.rec === rec)) saveRecurring(recurring.map((t) => t.rec === rec ? { ...t, name, amount, due } : t));
  }
  resetBudForm(); saveItems(items); $("bud-name").focus();
});
$("bud-income").onclick = () => {
  const v = prompt("Your income for this month (KSh)", budget?.income || ""); if (v == null) return;
  const n = parseFloat(String(v).replace(/[^0-9.]/g, "")); if (isNaN(n)) { toast("Type a number, like 50000"); return; }
  setDoc(budRef(), { income: n }, { merge: true }).catch((e) => fail(e, "Couldn't save income"));
};
$("bud-prev").onclick = () => { budMonth = shiftMonth(budMonth, -1); budWeek = budMonth === monthKey() ? curWeek() : 1; resetBudForm(); watchBudget(); };
$("bud-next").onclick = () => { budMonth = shiftMonth(budMonth, 1); budWeek = budMonth === monthKey() ? curWeek() : 1; resetBudForm(); watchBudget(); };
$("bud-copy").onclick = async () => {
  try {
    const s = await getDoc(budRef(shiftMonth(budMonth, -1)));
    const prev = s.exists() ? s.data() : null;
    if (!prev?.items?.length) { toast("Last month has no budget to copy."); return; }
    await setDoc(budRef(), { items: prev.items.map((i) => ({ ...i, id: rid(8), paid: false, ts: Date.now() })), ...(budget?.income ? {} : { income: prev.income || 0 }) }, { merge: true });
    toast("Copied. Tick things off as you pay them.");
  } catch (e) { fail(e, "Couldn't copy"); }
};

// ---------- spent: what I actually spent, added up as I go ----------
let spRecent = [];
let spMonth = monthKey(), spent = [], spUnsub = null, spBud = null, spBudUnsub = null, spWatching = null, spEdit = null;
const isoDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const weekOf = (iso) => Math.ceil(+iso.slice(8, 10) / 7);
let spWeek = curWeek();
function watchSpent() {
  if (spWatching === spMonth) return renderSpent();
  spUnsub?.(); spBudUnsub?.(); spWatching = spMonth; spent = []; spBud = null; renderSpent();
  spUnsub = onSnapshot(query(collection(db, "users", uid, "spend"), where("month", "==", spMonth)), (s) => { spent = s.docs.map((d) => ({ id: d.id, ...d.data() })); renderSpent(); }, (e) => console.error(e));
  spBudUnsub = onSnapshot(budRef(spMonth), (s) => { spBud = s.exists() ? s.data() : null; renderSpent(); }, (e) => console.error(e));
  getDocs(query(collection(db, "users", uid, "spend"), where("month", "==", shiftMonth(spMonth, -1)))).then((s) => { spRecent = s.docs.map((d) => d.data()); renderSpent(); }).catch(() => {});
}
const CATS = [["food", "🍲", "Food"], ["transport", "🚌", "Transport"], ["airtime", "📱", "Airtime & data"], ["bills", "💡", "Bills"],
  ["shopping", "🛍️", "Shopping"], ["health", "🩺", "Health"], ["fun", "🎉", "Fun"], ["other", "📦", "Other"]];
const CAT_WORDS = {
  food: /lunch|breakfast|supper|dinner|food|snack|tea|coffee|chips|chapati|githeri|ugali|meat|nyama|milk|bread|eggs|fruit|grocer|market|sukuma|restaurant|cafe|kfc|java|pizza|water ?bottle|soda|juice|naivas|carrefour|quickmart/i,
  transport: /matatu|fare|bus|uber|bolt|little|taxi|boda|fuel|petrol|diesel|parking|train|sgr|flight|transport|car wash/i,
  airtime: /airtime|bundle|data|safaricom|airtel|wifi|internet|zuku|faiba|credit|okoa/i,
  bills: /rent|tokens|kplc|electric|power|water bill|nairobi water|gas|dstv|gotv|netflix|showmax|spotify|subscription|chama|loan|fees|school|sacco|insurance|bill/i,
  health: /pharma|chemist|medic|hospital|clinic|doctor|dentist|sha|nhif|vitamin|panadol/i,
  shopping: /clothes|shoes|dress|salon|hair|nails|makeup|cosmetic|soap|detergent|toiletr|shop|jumia|kilimall|gift/i,
  fun: /movie|cinema|club|party|drinks|outing|trip|game|concert|event|date/i,
};
const guessCat = (t) => { for (const [k, re] of Object.entries(CAT_WORDS)) if (re.test(t || "")) return k; return "other"; };
const catOf = (x) => x.cat || guessCat(x.what);
const catInfo = (k) => CATS.find((c) => c[0] === k) || CATS[CATS.length - 1];
$("sp-cat").append(...CATS.map(([k, i, n]) => { const o = el("option", null, `${i} ${n}`); o.value = k; return o; }));
let spCatTouched = false;
$("sp-cat").onchange = () => (spCatTouched = true);
$("sp-what").addEventListener("input", () => { if (!spCatTouched) $("sp-cat").value = guessCat($("sp-what").value); });
function renderSpent() {
  const [y, m] = spMonth.split("-").map(Number), isNow = spMonth === monthKey();
  $("sp-label").textContent = monthName(spMonth) + (isNow ? " · this month" : "");
  const sum = (arr) => arr.reduce((t, x) => t + (+x.amount || 0), 0);
  const today = isoDay(), last = new Date(y, m, 0).getDate(), mon = new Date(y, m - 1, 1).toLocaleDateString([], { month: "short" });
  document.querySelector('#sp-weeks [data-sw="5"]').hidden = last <= 28;
  if (spWeek === 5 && last <= 28) spWeek = 4;
  for (const x of document.querySelectorAll("#sp-weeks button")) x.classList.toggle("on", +x.dataset.sw === spWeek);
  $("sp-range").textContent = spWeek ? `Week ${spWeek} · ${(spWeek - 1) * 7 + 1}–${Math.min(last, spWeek * 7)} ${mon}` : "Whole month";
  const shown = spWeek ? spent.filter((x) => weekOf(x.day) === spWeek) : spent;
  const month = sum(spent), shownT = sum(shown), todayT = isNow ? sum(spent.filter((x) => x.day === today)) : 0;
  const items = spBud?.items || [];
  const budget = spWeek ? sum(items.filter((i) => i.week === spWeek)) : sum(items);
  $("sp-cap").textContent = spWeek ? `Spent in Week ${spWeek}` : "Spent this month";
  $("sp-month").textContent = KSH(shownT);
  $("sp-today").textContent = isNow ? KSH(todayT) : "—";
  $("sp-week-l").textContent = spWeek ? "Whole month" : (isNow ? `This week (Week ${weekOf(today)})` : "This week");
  $("sp-week").textContent = spWeek ? KSH(month) : (isNow ? KSH(sum(spent.filter((x) => weekOf(x.day) === weekOf(today)))) : "—");
  $("sp-budget-l").textContent = spWeek ? `Week ${spWeek} budget` : "Month budget";
  $("sp-budget").textContent = budget ? KSH(budget) : "Not set";
  const left = budget - shownT;
  $("sp-left-l").textContent = budget && left < 0 ? "Over budget" : "Left in budget";
  $("sp-left").textContent = budget ? (left < 0 ? "−" + KSH(-left) : KSH(left)) : "—";
  $("sp-left").classList.toggle("neg", budget > 0 && left < 0);
  $("sp-fill").style.width = (budget ? Math.min(100, Math.round((shownT / budget) * 100)) : 0) + "%";
  $("sp-count").textContent = shown.length ? `${shown.length} ${shown.length === 1 ? "thing" : "things"} bought` : "";
  $("sp-wk-budget").textContent = budget ? `${Math.round((shownT / budget) * 100)}% of budget used` : "";
  // where the money went (for the week or month on screen)
  const byCat = {}; for (const x of shown) byCat[catOf(x)] = (byCat[catOf(x)] || 0) + (+x.amount || 0);
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]), top = cats[0]?.[1] || 1;
  $("sp-break").hidden = !cats.length; $("sp-break-l").textContent = spWeek ? `Week ${spWeek}` : "This month";
  const bars = $("sp-bars"); bars.textContent = "";
  for (const [k, v] of cats) {
    const [, icon, name] = catInfo(k);
    const li = el("li", "sp-bar");
    const row = el("div", "sp-bar-row"); row.append(el("span", null, `${icon} ${name}`), el("b", null, `${KSH(v)} · ${Math.round((v / shownT) * 100)}%`));
    const tr = el("div", "sp-bar-track"); const f = el("span"); f.style.width = Math.max(4, Math.round((v / top) * 100)) + "%"; tr.append(f);
    li.append(row, tr); bars.append(li);
  }
  // quick add: your recent buys, one tap to fill in
  const q = $("sp-quick"); q.textContent = "";
  const seen = new Set(), recent = [];
  for (const x of [...spent, ...(spRecent || [])].sort((a, b) => b.ts - a.ts)) { const key = x.what.toLowerCase() + "|" + x.amount; if (seen.has(key)) continue; seen.add(key); recent.push(x); if (recent.length >= 6) break; }
  if (recent.length) q.append(el("span", "sp-quick-l", "Quick add:"));
  for (const x of recent) {
    const b = el("button", "chip", `${catInfo(catOf(x))[1]} ${x.what} · ${KSH(x.amount)}`); b.type = "button";
    b.onclick = () => { resetSpForm(); $("sp-what").value = x.what; $("sp-amt").value = x.amount; $("sp-cat").value = catOf(x); spCatTouched = true; $("sp-amt").focus(); toast("Check the amount and date, then tap Add"); };
    q.append(b);
  }
  // list grouped by day, newest first
  const list = $("sp-list"); list.textContent = "";
  const days = [...new Set(shown.map((x) => x.day))].sort().reverse();
  for (const d of days) {
    const rows = shown.filter((x) => x.day === d).sort((a, b) => b.ts - a.ts);
    const dt = new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    const hd = el("li", "bud-group");
    hd.append(el("span", null, `${d === today ? "Today" : dt.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} · Week ${weekOf(d)}`), el("b", null, KSH(sum(rows))));
    list.append(hd);
    for (const x of rows) {
      const li = el("li", "item sp-item");
      const w = el("div", "grow clickable"); w.title = "Tap to edit";
      const [, ci, cn] = catInfo(catOf(x));
      w.append(el("div", "what", `${ci} ${x.what}`), el("div", "meta", cn));
      w.onclick = () => { spEdit = x.id; $("sp-what").value = x.what; $("sp-amt").value = x.amount; $("sp-date").value = x.day; $("sp-cat").value = catOf(x); spCatTouched = true; $("sp-submit").textContent = "Save"; $("sp-cancel").hidden = false; $("sp-what").focus(); };
      const del = el("button", "del", "×"); del.type = "button"; del.setAttribute("aria-label", "Delete");
      del.onclick = () => deleteDoc(doc(db, "users", uid, "spend", x.id)).catch((e) => fail(e, "Couldn't delete"));
      li.append(w, el("div", "bud-amt", KSH(x.amount)), del); list.append(li);
    }
  }
  $("sp-empty").hidden = shown.length > 0;
  $("sp-empty").innerHTML = spWeek ? `<strong>Nothing spent in Week ${spWeek}</strong>Add what you spend and it shows up here, added up.` : `<strong>Nothing spent yet this month</strong>Every time you spend, add it here: what it was and how much. The totals add up as you go.`;
  // default the date to today (or the 1st when looking at another month), but keep a date you picked
  // default date: today if it's in the week you're looking at, otherwise that week's first day
  const key = `${spMonth}/${spWeek}`;
  if (!spEdit && ($("sp-date").dataset.key !== key || !$("sp-date").value)) {
    const inWeek = isNow && (!spWeek || weekOf(today) === spWeek);
    $("sp-date").value = inWeek ? today : `${spMonth}-${pad(spWeek ? (spWeek - 1) * 7 + 1 : 1)}`; $("sp-date").dataset.key = key;
  }
  renderSpAlerts();
}
function resetSpForm() { spEdit = null; spCatTouched = false; $("sp-cat").value = "food"; $("sp-what").value = ""; $("sp-amt").value = ""; $("sp-submit").textContent = "Add"; $("sp-cancel").hidden = true; }
$("sp-cancel").onclick = () => { resetSpForm(); renderSpent(); };
$("sp-add").addEventListener("submit", async (e) => {
  e.preventDefault();
  const what = $("sp-what").value.trim(), amount = Math.max(0, parseFloat($("sp-amt").value) || 0);
  const day = $("sp-date").value || isoDay(); if (!what || !amount) return;
  const data = { what: what.slice(0, 80), amount, day, month: day.slice(0, 7), cat: $("sp-cat").value || guessCat(what) };
  const editing = spEdit; resetSpForm(); $("sp-what").focus();
  try {
    if (editing) await updateDoc(doc(db, "users", uid, "spend", editing), data);
    else { await addDoc(collection(db, "users", uid, "spend"), { ...data, ts: Date.now() }); toast(`Added ${KSH(amount)}`); setTimeout(() => spendAlert(data.cat), 1500); }
    if (data.month !== spMonth) toast(`Saved under ${monthName(data.month)}`);
  } catch (err) { fail(err, "Couldn't save"); }
});
$("sp-prev").onclick = () => { spMonth = shiftMonth(spMonth, -1); spWeek = spMonth === monthKey() ? curWeek() : 0; resetSpForm(); $("sp-date").value = ""; watchSpent(); };
$("sp-next").onclick = () => { spMonth = shiftMonth(spMonth, 1); spWeek = spMonth === monthKey() ? curWeek() : 0; resetSpForm(); $("sp-date").value = ""; watchSpent(); };
for (const x of document.querySelectorAll("#sp-weeks button")) x.onclick = () => { spWeek = +x.dataset.sw; resetSpForm(); renderSpent(); };

// ---------- notes (personal + group board) ----------
let noteScope = "me", editNote = null, noteImgs = [];   // noteImgs: [{id?, data}]
function renderNoteCard(n, scope, onOpen) {
  const card = el("button", "note-card"); card.type = "button";
  if (n.imageIds?.length) { const i = el("img"); i.alt = ""; i.loading = "lazy"; setImg(i, scope, n.imageIds[0]); card.append(i); }
  if (n.title) card.append(el("div", "nt", n.title));
  if (n.text) card.append(el("div", "nb", n.text));
  const by = scope === "group" && n.by ? (n.by === uid ? "You" : group?.names?.[n.by] || "Member") + " · " : "";
  card.append(el("div", "by", by + fmtDay(n.updated || n.ts) + (n.imageIds?.length > 1 ? ` · ${n.imageIds.length} photos` : "")));
  card.onclick = onOpen; return card;
}
// Read a whole note, top to bottom, without editing
function viewNote(n, opts) {
  let sh = document.getElementById("note-view");
  if (!sh) { sh = el("div", "sheet note-view"); sh.id = "note-view"; sh.hidden = true; document.body.append(sh); }
  sh.textContent = "";
  const head = el("div", "nv-head");
  const x = el("button", "icon", "✕"); x.type = "button"; x.setAttribute("aria-label", "Close"); x.onclick = closeSheets;
  head.append(el("div", "nv-title", n.title || "Note"), x);
  sh.append(head, el("div", "nv-meta", opts.meta));
  if (n.text) { const t = el("div", "nv-text"); if (opts.linkify) t.append(opts.linkify(n.text)); else t.textContent = n.text; sh.append(t); }
  if (opts.links?.length) {
    const lk = el("div", "nc-links");
    for (const u of opts.links) { const a = el("a", null, "🔗 " + u.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")); a.href = u; a.target = "_blank"; a.rel = "noopener"; lk.append(a); }
    sh.append(lk);
  }
  for (const id of n.imageIds || []) {
    const i = el("img", "nv-img"); i.alt = ""; i.loading = "lazy"; opts.setImg(i, id);
    i.onclick = () => i.src && openViewer(i.src); sh.append(i);
  }
  const foot = el("div", "row end");
  const ed = el("button", "btn primary", "✏️ Edit"); ed.type = "button"; ed.onclick = () => { closeSheets(); opts.edit(); };
  const cl = el("button", "btn", "Close"); cl.type = "button"; cl.onclick = closeSheets;
  foot.append(cl, ed); sh.append(foot);
  closeSheets(); openSheet("note-view"); sh.scrollTop = 0;
}
function railBtn(icon, label, cls) { const b = el("button", cls || null); b.type = "button"; b.append(el("span", "ic", icon), label); return b; }
const notesCol = () => collection(db, "users", uid, "notes");
function noteCardV2(n) {
  const card = el("article", "nc");
  const body = el("div", "nc-body"); body.title = "Tap to read";
  if (n.title) body.append(el("div", "nc-title", n.title));
  if (n.text) body.append(el("div", "nc-text", n.text));
  if (n.imageIds?.length) {
    const ph = el("div", "nc-photos");
    for (const id of n.imageIds.slice(0, 6)) {
      const i = el("img"); i.alt = ""; i.loading = "lazy"; setImg(i, "me", id);
      i.onclick = (e) => { e.stopPropagation(); if (i.src) openViewer(i.src); }; ph.append(i);
    }
    body.append(ph);
  }
  body.append(el("div", "nc-meta", fmtDay(n.updated || n.ts) + (n.imageIds?.length ? ` · 📷 ${n.imageIds.length}` : "")));
  const view = () => viewNote(n, { meta: fmtDay(n.updated || n.ts), setImg: (i, id) => setImg(i, "me", id), edit: () => openNote("me", n) });
  body.onclick = view;
  const rail = el("div", "nc-rail");
  const vw = railBtn("👁️", "View"); vw.onclick = view;
  const ed = railBtn("✏️", "Edit"); ed.onclick = () => openNote("me", n);
  const pic = el("label"); pic.append(el("span", "ic", "🖼️"), "Picture");
  const inp = el("input"); inp.type = "file"; inp.accept = "image/*"; inp.multiple = true; inp.hidden = true; pic.append(inp);
  inp.onchange = async () => {
    const fs = [...inp.files]; inp.value = ""; if (!fs.length) return;
    card.classList.add("busy"); toast("Adding picture…", 8000);
    try {
      const ids = [];
      for (const f of fs.slice(0, 6)) {
        const data = await compress(f);
        const ref = await addDoc(imgCol("me"), { data, by: uid, ts: Date.now() }); imgCache.set(`me/${ref.id}`, data); ids.push(ref.id);
      }
      await updateDoc(doc(notesCol(), n.id), { imageIds: [...(n.imageIds || []), ...ids], updated: Date.now() });
      toast(ids.length > 1 ? "Pictures added" : "Picture added");
    } catch (e) { fail(e, "Couldn't add the picture"); }
    finally { card.classList.remove("busy"); }
  };
  const del = railBtn("🗑️", "Delete", "danger");
  del.onclick = () => confirmBox("Delete this note?", "Its photos will be deleted too. This can't be undone.", "Delete", async () => {
    try { await deleteDoc(doc(notesCol(), n.id)); for (const id of n.imageIds || []) deleteDoc(doc(imgCol("me"), id)).catch(() => {}); toast("Note deleted"); }
    catch (e) { fail(e, "Couldn't delete"); }
  });
  rail.append(vw, ed, pic, del);
  card.append(body, rail); return card;
}
function renderNotes() {
  const grid = $("note-grid"); grid.textContent = "";
  [...notes].sort((a, b) => (b.updated || b.ts) - (a.updated || a.ts)).forEach((n) => grid.append(noteCardV2(n)));
  $("note-empty").hidden = notes.length > 0;
}
function openNote(scope, n = null) {
  noteScope = scope; editNote = n;
  $("note-sheet-title").textContent = n ? "Edit note" : scope === "me" ? "New note" : "Add to board";
  $("note-title").value = n?.title || ""; $("note-text").value = n?.text || "";
  noteImgs = (n?.imageIds || []).map((id) => ({ id }));
  const canDelete = n && (scope === "me" || n.by === uid || group?.owner === uid);
  $("note-delete").hidden = !canDelete;
  renderThumbs(); openSheet("note-sheet");
}
function renderThumbs() {
  const box = $("note-thumbs"); box.textContent = "";
  noteImgs.forEach((im, i) => {
    const w = el("div", "thumb"), img = el("img"); img.alt = "";
    if (im.data) img.src = im.data; else setImg(img, noteScope, im.id);
    img.onclick = () => img.src && openViewer(img.src);
    const x = el("button", null, "✕"); x.type = "button"; x.setAttribute("aria-label", "Remove photo");
    x.onclick = () => { noteImgs.splice(i, 1); renderThumbs(); };
    w.append(img, x); box.append(w);
  });
}
$("new-note").onclick = () => openNote("me");
$("new-gnote").onclick = () => openNote("group");
$("note-photo").addEventListener("change", async (e) => {
  const files = [...e.target.files]; e.target.value = "";
  for (const f of files.slice(0, 6)) { try { noteImgs.push({ data: await compress(f) }); } catch { toast("One photo couldn't be opened."); } }
  renderThumbs();
});
$("note-sheet").addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = $("note-title").value.trim(), text = $("note-text").value.trim();
  if (!title && !text && !noteImgs.length) { toast("Write something or add a photo first."); return; }
  const btn = $("note-save"); btn.disabled = true;
  const scope = noteScope, n = editNote;
  try {
    const ids = [];
    for (const im of noteImgs) {
      if (im.id) { ids.push(im.id); continue; }
      const ref = await addDoc(imgCol(scope), { data: im.data, by: uid, ts: Date.now() });
      imgCache.set(`${scope}/${ref.id}`, im.data); ids.push(ref.id);
    }
    const removed = (n?.imageIds || []).filter((id) => !ids.includes(id));
    const col = scope === "me" ? collection(db, "users", uid, "notes") : collection(db, "groups", gid, "notes");
    if (n) await updateDoc(doc(col, n.id), { title, text, imageIds: ids, updated: Date.now() });
    else {
      await addDoc(col, { title, text, imageIds: ids, by: uid, ts: Date.now(), updated: Date.now() });
      if (scope === "group") pushTo(otherMembers(), { type: "group", title: `${group.name}: new on the board`, body: `${myName()}: ${title || text.slice(0, 80) || "📷 Photo"}`, url: `/?g=${gid}`, tag: `g-${gid}-b` });
    }
    for (const id of removed) deleteDoc(doc(imgCol(scope), id)).catch(() => {});
    closeSheets(); toast("Saved");
  } catch (err) { fail(err, "Couldn't save the note"); }
  finally { btn.disabled = false; }
});
$("note-delete").onclick = () => {
  const scope = noteScope, n = editNote;
  confirmBox("Delete this note?", "Its photos will be deleted too. This can't be undone.", "Delete", async () => {
    try {
      const col = scope === "me" ? collection(db, "users", uid, "notes") : collection(db, "groups", gid, "notes");
      await deleteDoc(doc(col, n.id));
      for (const id of n.imageIds || []) deleteDoc(doc(imgCol(scope), id)).catch(() => {});
      toast("Note deleted");
    } catch (e) { fail(e, "Couldn't delete"); }
  });
};

// ---------- groups ----------
function renderGroups() {
  const list = $("group-list"); list.textContent = "";
  [...groups].sort((a, b) => (b.last || b.ts) - (a.last || a.ts)).forEach((g) => {
    const li = el("li", "item clickable"); li.tabIndex = 0;
    const av = el("span", "av"); paintAvatar(av, g.id, g.name);
    const t = el("div", "grow"); t.append(el("div", "what", g.name));
    const m = el("div", "meta"); m.append(el("span", null, `${g.members.length} ${g.members.length === 1 ? "member" : "members"}`));
    if (g.owner === uid) m.append(el("span", "chip", "Admin"));
    if (g.lastText) m.append(el("span", null, `· ${g.lastText}`));
    t.append(m); li.append(av, t);
    li.onclick = () => openGroup(g.id); li.onkeydown = (e) => { if (e.key === "Enter") openGroup(g.id); };
    list.append(li);
  });
  $("group-empty").hidden = groups.length > 0;
}
$("new-group").onclick = () => { $("group-sheet").reset(); openSheet("group-sheet"); };
$("group-sheet").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("group-name").value.trim(); closeSheets();
  try {
    const ref = await addDoc(collection(db, "groups"), { name, owner: uid, members: [uid], names: { [uid]: myName() }, ts: Date.now() });
    openGroup(ref.id); setTimeout(() => { openMembers(); makeInvite(); }, 600);
  } catch (err) { fail(err, "Couldn't create the group"); }
});

function closeGroup() {
  unsubGroup.splice(0).forEach((u) => u());
  gid = null; group = null; gMsgs = []; gRems = []; gNotes = [];
  setView("groups");
}
$("back").onclick = closeGroup;
function openGroup(id) {
  if (gid === id) return;
  unsubGroup.splice(0).forEach((u) => u());
  gid = id; group = groups.find((g) => g.id === id) || null; firstChat = true; gMsgs = []; gRems = []; gNotes = [];
  view = "group";
  for (const b of document.querySelectorAll(".tabs button")) b.classList.toggle("on", b.dataset.view === "groups");
  setView("group"); setGtab("chat"); renderGroupHeader();
  $("thread").textContent = "";
  unsubGroup.push(onSnapshot(doc(db, "groups", id), (s) => {
    if (!s.exists()) { closeGroup(); toast("This group was deleted."); return; }
    group = { id: s.id, ...s.data() }; renderGroupHeader();
    group.members.forEach((m) => person(m));
    if (!$("members-sheet").hidden) renderMembers();
  }, () => { closeGroup(); toast("You're no longer in that group."); }));
  unsubGroup.push(onSnapshot(query(collection(db, "groups", id, "messages"), orderBy("ts", "desc"), limit(300)), (s) => {
    gMsgs = s.docs.map((d) => ({ id: d.id, pending: d.metadata.hasPendingWrites, ...d.data() })).reverse(); renderChat();
  }, (e) => console.error(e)));
  unsubGroup.push(onSnapshot(collection(db, "groups", id, "reminders"), (s) => { gRems = s.docs.map((d) => ({ id: d.id, ...d.data() })); renderGRems(); }, (e) => console.error(e)));
  unsubGroup.push(onSnapshot(collection(db, "groups", id, "notes"), (s) => { gNotes = s.docs.map((d) => ({ id: d.id, ...d.data() })); renderBoard(); }, (e) => console.error(e)));
}
function renderGroupHeader() {
  $("top-title").textContent = group?.name || "Group";
  $("top-sub").textContent = group ? `${group.members.length} ${group.members.length === 1 ? "member" : "members"}${group.owner === uid ? " · you're admin" : ""}` : "";
  $("due-banner").hidden = true;
}
const otherMembers = () => (group?.members || []).filter((m) => m !== uid);
for (const b of document.querySelectorAll("[data-gtab]")) b.onclick = () => setGtab(b.dataset.gtab);
function setGtab(t) {
  gtab = t;
  for (const b of document.querySelectorAll("[data-gtab]")) b.classList.toggle("on", b.dataset.gtab === t);
  for (const n of ["chat", "greminders", "board"]) $("gpane-" + n).hidden = n !== t;
  if (t === "chat") requestAnimationFrame(() => ($("thread").scrollTop = $("thread").scrollHeight));
}

// group chat
const thread = $("thread"), msgBox = $("msg"), sendBtn = $("send");
const nearBottom = () => thread.scrollHeight - thread.scrollTop - thread.clientHeight < 120;
// share location
$("loc-btn").onclick = () => { $("loc-sheet").reset(); $("loc-status").textContent = "Your phone will ask to use your location. Only this group sees it."; openSheet("loc-sheet"); };
function getPosition() {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error("unsupported"));
    navigator.geolocation.getCurrentPosition((p) => res(p.coords), rej, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
  });
}
$("loc-sheet").addEventListener("submit", async (e) => {
  e.preventDefault();
  const place = $("loc-note").value.trim(), withPin = $("loc-pin").checked;
  if (!place && !withPin) { toast("Say where you are or include your map location."); return; }
  const btn = $("loc-send"); btn.disabled = true;
  try {
    let loc = null;
    if (withPin) {
      $("loc-status").textContent = "Finding you…";
      try { const c = await getPosition(); loc = { lat: c.latitude, lng: c.longitude, acc: c.accuracy }; }
      catch (err) {
        $("loc-status").textContent = err.code === 1 ? "Location is blocked. Allow it for Flourish in your phone's settings, or untick the map option." : "Couldn't find your location. Go outside or turn on GPS, then try again.";
        return;
      }
    }
    closeSheets();
    await postMessage({ loc, place }, `📍 ${place || "Shared their location"}`);
  } catch (err) { fail(err, "Couldn't share your location"); }
  finally { btn.disabled = false; }
});
function renderChat() {
  const stick = firstChat || nearBottom() || gMsgs[gMsgs.length - 1]?.from === uid;
  thread.textContent = "";
  if (!gMsgs.length) { const e = el("div", "empty"); e.innerHTML = "<strong>Say hello</strong>Messages and photos here are seen by everyone in the group."; thread.append(e); }
  let lastDay = "", lastFrom = null;
  for (const m of gMsgs) {
    const d = fmtDay(m.ts);
    if (d !== lastDay) { thread.append(el("div", "day", d)); lastDay = d; lastFrom = null; }
    const mine = m.from === uid, first = m.from !== lastFrom;
    const row = el("div", "msg-row" + (mine ? " mine" : ""));
    const w = el("div", "msg" + (mine ? " mine" : "") + (first ? " first" : ""));
    if (!mine) {
      if (first) { const av = el("span", "av sm"); const p = people.get(m.from) || {}; paintAvatar(av, m.from, group?.names?.[m.from] || p.name, p.photo); row.append(av); if (!people.has(m.from)) person(m.from).then(() => renderChat()); }
      else row.append(el("span", "av-gap"));
    }
    if (first && !mine) w.append(el("div", "who", group?.names?.[m.from] || "Member"));
    const b = el("div", "b" + (m.imageId ? " photo" : "") + (m.pending ? " pending" : ""));
    if (m.imageId) { const img = el("img"); img.alt = "Photo"; img.loading = "lazy"; img.onclick = () => img.src && openViewer(img.src); setImg(img, "group", m.imageId); b.append(img); }
    if (m.loc || m.place) {
      const card = el("div", "loc-card");
      card.append(el("div", "lt", "📍 " + (typeof m.place === "string" && m.place ? m.place : "My location")));
      const lat = Number(m.loc?.lat), lng = Number(m.loc?.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        const a = el("a", null, "Open in Maps"); a.href = `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`; a.target = "_blank"; a.rel = "noopener";
        card.append(a);
        if (m.loc.acc) card.append(el("div", "meta", `Accurate to about ${Math.round(m.loc.acc)} m`));
      }
      b.append(card);
    } else if (typeof m.text === "string" && m.text) b.append(document.createTextNode(m.text));
    b.append(el("time", null, fmtTime(m.ts))); w.append(b); row.append(w); thread.append(row); lastFrom = m.from;
  }
  if (stick) requestAnimationFrame(() => (thread.scrollTop = thread.scrollHeight));
  firstChat = false;
}
function autosize() { msgBox.style.height = "auto"; msgBox.style.height = Math.min(msgBox.scrollHeight, 130) + "px"; }
msgBox.addEventListener("input", () => { autosize(); sendBtn.disabled = !msgBox.value.trim(); });
msgBox.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !matchMedia("(pointer: coarse)").matches) { e.preventDefault(); $("composer").requestSubmit(); }
});
async function postMessage(data, preview) {
  await addDoc(collection(db, "groups", gid, "messages"), { from: uid, ts: Date.now(), ...data });
  updateDoc(doc(db, "groups", gid), { last: Date.now(), lastText: `${myName()}: ${preview}`.slice(0, 60) }).catch(() => {});
  pushTo(otherMembers(), { type: "message", title: group.name, body: `${myName()}: ${preview}`.slice(0, 160), url: `/?g=${gid}`, tag: `g-${gid}` });
}
$("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = msgBox.value.trim(); if (!text || !gid) return;
  msgBox.value = ""; autosize(); sendBtn.disabled = true;
  try { await postMessage({ text }, text); } catch (err) { msgBox.value = text; autosize(); sendBtn.disabled = false; fail(err, "Message didn't send"); }
});
$("chat-photo").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f || !gid) return;
  toast("Sending photo…", 15000);
  try {
    const data = await compress(f);
    const ref = await addDoc(imgCol("group"), { data, by: uid, ts: Date.now() });
    imgCache.set(`group/${ref.id}`, data);
    await postMessage({ imageId: ref.id }, "📷 Photo"); $("toast").hidden = true;
  } catch (err) { fail(err, "Photo didn't send"); }
});

// group reminders
function renderGRems() {
  const list = $("grem-list"); list.textContent = "";
  const now = Date.now();
  [...gRems].sort((a, b) => a.at - b.at).forEach((r) => {
    const doneMe = !!r.doneBy?.[uid], due = !doneMe && r.at <= now;
    const li = el("li", "item" + (doneMe ? " done" : "") + (due ? " due" : ""));
    const c = el("button", "check", doneMe ? "✓" : ""); c.type = "button"; c.setAttribute("aria-label", doneMe ? "Mark not done" : "Mark done for me");
    c.onclick = () => {
      const n = !doneMe && nextAt(r.at, r.repeat);
      const upd = n ? { at: n, doneBy: {} } : { [`doneBy.${uid}`]: doneMe ? deleteField() : true };
      updateDoc(doc(db, "groups", gid, "reminders", r.id), upd).catch((e) => fail(e, "Couldn't update"));
    };
    const g = el("div", "grow"); g.append(el("div", "what", r.text));
    const meta = el("div", "meta");
    if (due) meta.append(el("span", "chip gold", "Due now"));
    meta.append(el("span", null, fmtWhen(r.at)));
    if (RR[r.repeat]) meta.append(el("span", "chip", repeatLabel[r.repeat]));
    meta.append(el("span", null, `· by ${r.by === uid ? "you" : group?.names?.[r.by] || "member"}`));
    const doneCount = Object.keys(r.doneBy || {}).length;
    if (doneCount) meta.append(el("span", "chip", `${doneCount} done`));
    g.append(meta); if (r.notes) g.append(el("div", "meta", r.notes));
    const acts = el("div", "actions"); acts.append(calButton(r));
    const share = el("button", "btn", "🔗 Send"); share.type = "button"; share.onclick = () => shareReminder(r); acts.append(share);
    if (r.by === uid || group?.owner === uid) { const ed = el("button", "btn", "Edit"); ed.type = "button"; ed.onclick = () => openRemSheet("group", r); acts.append(ed); }
    g.append(acts); li.append(c, g);
    if (r.by === uid || group?.owner === uid) {
      const del = el("button", "del", "×"); del.type = "button"; del.setAttribute("aria-label", "Delete reminder");
      del.onclick = () => deleteDoc(doc(db, "groups", gid, "reminders", r.id)).catch((e) => fail(e, "Couldn't delete"));
      li.append(del);
    }
    list.append(li);
  });
  $("grem-empty").hidden = gRems.length > 0;
}
function renderBoard() {
  const grid = $("board-grid"); grid.textContent = "";
  [...gNotes].sort((a, b) => (b.updated || b.ts) - (a.updated || a.ts)).forEach((n) => grid.append(renderNoteCard(n, "group", () => {
    if (n.by === uid || group?.owner === uid) openNote("group", n);
    else if (n.imageIds?.length) { const i = new Image(); setImg(i, "group", n.imageIds[0]).then(() => i.src && openViewer(i.src)); }
    else toast(n.title || n.text.slice(0, 120), 5000);
  })));
  $("board-empty").hidden = gNotes.length > 0;
}

// members, invites, leave, delete
$("group-people").onclick = () => openMembers();
function openMembers() {
  if (!group) return;
  const owner = group.owner === uid;
  $("members-title").textContent = `${group.name} · members`;
  $("owner-tools").hidden = !owner; $("delete-group").hidden = !owner; $("leave-group").hidden = owner;
  $("rename-group").value = group.name;
  $("invite-box").hidden = true;
  if (owner && group.inviteCode) showInvite(group.inviteCode);
  renderMembers(); openSheet("members-sheet");
}
async function renderMembers() {
  const list = $("member-list"); list.textContent = "";
  for (const m of group.members) {
    const p = await person(m);
    const li = el("li", "member");
    const av = el("span", "av sm"); paintAvatar(av, m, group.names?.[m] || p.name, p.photo);
    const n = el("div", "grow"); n.append(el("div", "what", (group.names?.[m] || p.name || "Member") + (m === uid ? " (you)" : "")));
    if (m === group.owner) n.append(el("div", "meta", "Admin"));
    li.append(av, n);
    if (group.owner === uid && m !== uid) {
      const x = el("button", "btn small danger", "Remove"); x.type = "button";
      x.onclick = () => confirmBox(`Remove ${group.names?.[m] || "this member"}?`, "They'll lose access to the group's chat, reminders and board.", "Remove", async () => {
        try { await updateDoc(doc(db, "groups", gid), { members: arrayRemove(m), [`names.${m}`]: deleteField() }); toast("Removed"); openMembers(); }
        catch (e) { fail(e, "Couldn't remove them"); }
      });
      li.append(x);
    }
    list.append(li);
  }
}
$("rename-go").onclick = async () => {
  const name = $("rename-group").value.trim(); if (!name) return;
  try { await updateDoc(doc(db, "groups", gid), { name }); toast("Group renamed"); } catch (e) { fail(e, "Couldn't rename"); }
};
function showInvite(code) {
  const link = `${location.origin}/?join=${gid}.${code}`;
  $("invite-link").textContent = link; $("invite-box").hidden = false;
  $("invite-wa").href = `https://wa.me/?text=${encodeURIComponent(`Join my group "${group.name}" on Flourish: ${link}`)}`;
  $("invite-copy").onclick = async () => { try { await navigator.clipboard.writeText(link); toast("Invite link copied"); } catch { toast(link, 7000); } };
}
async function makeInvite(replace = false) {
  try {
    if (group.inviteCode && !replace) { showInvite(group.inviteCode); return; }
    const old = group.inviteCode, code = rid(12);
    await setDoc(doc(db, "groups", gid, "invites", code), { groupName: group.name, ownerName: myName(), ts: Date.now() });
    await updateDoc(doc(db, "groups", gid), { inviteCode: code });
    if (old) deleteDoc(doc(db, "groups", gid, "invites", old)).catch(() => {});
    group.inviteCode = code; showInvite(code);
    if (replace) toast("New link made. The old one no longer works.");
  } catch (e) { fail(e, "Couldn't make an invite link"); }
}
$("invite-go").onclick = () => makeInvite(false);
$("invite-new").onclick = () => makeInvite(true);
$("leave-group").onclick = () => confirmBox(`Leave ${group.name}?`, "You'll need a new invite link to come back.", "Leave", async () => {
  try { const g = gid; await updateDoc(doc(db, "groups", g), { members: arrayRemove(uid), [`names.${uid}`]: deleteField() }); closeGroup(); toast("You left the group"); }
  catch (e) { fail(e, "Couldn't leave"); }
});
$("delete-group").onclick = () => confirmBox(`Delete ${group.name}?`, "This deletes the group's chat, reminders, board and photos for everyone. It can't be undone.", "Delete group", async () => {
  const g = gid;
  try {
    for (const sub of ["messages", "reminders", "notes", "images", "invites"]) {
      const s = await getDocs(collection(db, "groups", g, sub));
      for (let i = 0; i < s.docs.length; i += 400) { const b = writeBatch(db); s.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref)); await b.commit(); }
    }
    await deleteDoc(doc(db, "groups", g)); closeGroup(); toast("Group deleted");
  } catch (e) { fail(e, "Couldn't delete the group"); }
});

// ---------- colours & font ----------
const lookFontsLoaded = new Set();
function renderLook() {
  const l = LOOK.get(), color = l.color || "plum", mode = l.mode || "auto", font = l.font || "classic";
  const cs = $("look-colors"); cs.textContent = "";
  for (const [k, v] of Object.entries(LOOK.colors)) {
    const b = el("button", "swatch" + (k === color ? " on" : ""), k === color ? "✓" : ""); b.type = "button";
    b.style.background = v[0]; b.title = v[2]; b.setAttribute("aria-label", v[2]); b.setAttribute("aria-checked", k === color);
    b.onclick = () => saveLook({ color: k }); cs.append(b);
  }
  for (const b of document.querySelectorAll("#look-mode button")) { b.classList.toggle("on", b.dataset.mode === mode); b.onclick = () => saveLook({ mode: b.dataset.mode }); }
  const fs = $("look-fonts"); fs.textContent = "";
  for (const [k, v] of Object.entries(LOOK.fonts)) {
    if (v[3] && !lookFontsLoaded.has(k) && !document.getElementById("font-" + k)) {   // load each font once so the samples show in it
      lookFontsLoaded.add(k); const x = document.createElement("link"); x.rel = "stylesheet"; x.id = "font-" + k;
      x.href = `https://fonts.googleapis.com/css2?family=${v[3]}&display=swap`; document.head.append(x);
    }
    const b = el("button", "font-opt" + (k === font ? " on" : "")); b.type = "button"; b.setAttribute("aria-checked", k === font);
    const t = el("b", null, v[0]); t.style.fontFamily = `"${v[1]}"`;
    const sub = el("span", null, "Aa Bb 123"); sub.style.fontFamily = `"${v[2]}"`;
    b.append(t, sub); b.onclick = () => saveLook({ font: k }); fs.append(b);
  }
}
function saveLook(part) {
  const l = LOOK.set(part); renderLook();
  if (uid) setDoc(doc(db, "users", uid, "settings", "look"), l, { merge: true }).catch(() => {});
}
let lookSynced = false;
function syncLook() {
  if (lookSynced || !uid) return; lookSynced = true;
  onSnapshot(doc(db, "users", uid, "settings", "look"), (s) => {
    if (!s.exists()) { const l = LOOK.get(); if (Object.keys(l).length) setDoc(s.ref, l).catch(() => {}); return; }
    const d = s.data(), cur = LOOK.get();
    if (d.color !== cur.color || d.mode !== cur.mode || d.font !== cur.font || d.custom !== cur.custom) { LOOK.set({ color: d.color, mode: d.mode, font: d.font, custom: d.custom }); renderLook(); }
  }, () => {});
}

// ---------- me ----------
function renderMe() {
  if (!me) return;
  for (const b of document.querySelectorAll("#me-gender button")) b.classList.toggle("on", b.dataset.g === me.gender);
  $("lock").querySelector(".lock-logo").textContent = gEmoji();
  if (!me.gender && !askedGender && view !== "group") { askedGender = true; setTimeout(() => { if (!me.gender) openSheet("gender-sheet"); }, 1500); }
  renderLook();
  paintAvatar($("set-avatar"), uid, me.name, me.photo);
  if (document.activeElement !== $("set-name")) $("set-name").value = me.name || "";
  $("remove-avatar").hidden = !isDataImg(me.photo);
  $("me-email").textContent = myEmail ? `Signed in as ${myEmail}` : "";
  updatePushStatus();
}
$("save-name").onclick = async () => {
  const name = $("set-name").value.trim(); if (!name) return;
  try {
    await updateDoc(doc(db, "users", uid), { name });
    for (const g of groups) updateDoc(doc(db, "groups", g.id), { [`names.${uid}`]: name }).catch(() => {});
    toast("Name saved");
  } catch (e) { fail(e, "Couldn't save your name"); }
};
$("avatar-input").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try { await updateDoc(doc(db, "users", uid), { photo: await squareAvatar(f) }); toast("Photo updated"); } catch (err) { fail(err, "Couldn't update your photo"); }
});
$("set-avatar").onkeydown = (e) => { if (e.key === "Enter" && isDataImg(me?.photo)) openViewer(me.photo); };
$("remove-avatar").onclick = () => updateDoc(doc(db, "users", uid), { photo: deleteField() }).catch((e) => fail(e, "Couldn't remove it"));
$("signout").onclick = async () => {
  try { if (pushOn) await updateDoc(doc(db, "users", uid), { push: deleteField() }); } catch {}
  await signOut(auth); location.href = "/";
};

// ---------- notifications (free Web Push through the Cloudflare relay) ----------
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
let swReg = null, pushOn = false, vapid = null, tipShown = false;
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").then((r) => (swReg = r)).catch((e) => console.error(e));
const te = new TextEncoder();
const b64u = {
  enc: (buf) => { let s = ""; new Uint8Array(buf).forEach((b) => (s += String.fromCharCode(b))); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); },
  dec: (s) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); },
};
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
async function getVapid() {
  if (vapid) return vapid;
  const ref = doc(db, "meta", "vapid"), s = await getDoc(ref);
  if (s.exists()) return (vapid = s.data());
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const v = { pub: b64u.enc(await crypto.subtle.exportKey("raw", kp.publicKey)), priv: await crypto.subtle.exportKey("jwk", kp.privateKey) };
  try { await setDoc(ref, v); return (vapid = v); } catch { const again = await getDoc(ref); return (vapid = again.data()); }
}
let relayPub = null, mySub = null;
async function subscribePush() {
  if (!relayPub) { const r = await fetch(RELAY + "/vapid"); relayPub = (await r.json()).pub; }
  const v = { pub: relayPub };
  const reg = swReg || (await navigator.serviceWorker.ready);
  let sub = await reg.pushManager.getSubscription();
  if (sub) { const k = sub.options && sub.options.applicationServerKey; if (k && b64u.enc(k) !== v.pub) { await sub.unsubscribe(); sub = null; } }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u.dec(v.pub) });
  const j = sub.toJSON(), mine = { endpoint: j.endpoint, keys: j.keys };
  if (JSON.stringify(me?.push) !== JSON.stringify(mine)) await updateDoc(doc(db, "users", uid), { push: mine });
  const fresh = JSON.stringify(mySub) !== JSON.stringify(mine); mySub = mine;
  pushOn = true; updatePushStatus();
  if (fresh) syncAllJobs();
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
async function encryptPush(sub, text) {
  const uaPub = b64u.dec(sub.keys.p256dh), authS = b64u.dec(sub.keys.auth);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authS, secret, cat(te.encode("WebPush: info\0"), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(te.encode(text), new Uint8Array([2]))));
  const head = new Uint8Array(21 + asPub.length);
  head.set(salt, 0); new DataView(head.buffer).setUint32(16, 4096); head[20] = asPub.length; head.set(asPub, 21);
  return cat(head, ct);
}
async function vapidJwt(aud, v) {
  const h = b64u.enc(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const c = b64u.enc(te.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://flourish.app" })));
  const key = await crypto.subtle.importKey("jwk", v.priv, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(h + "." + c));
  return h + "." + c + "." + b64u.enc(sig);
}
async function pushTo(ids, data) {
  const subs = [];
  for (const id of ids || []) { try { const s = await getDoc(doc(db, "users", id)); const sub = s.exists() && s.data().push; if (sub?.endpoint) subs.push(sub); } catch {} }
  if (subs.length) relay("/send", { subs, payload: data }).catch((e) => console.error("push", e));
}
async function pushToOld(ids, data) {
  const v = await getVapid().catch(() => null); if (!v) return;
  for (const id of ids || []) {
    try {
      const s = await getDoc(doc(db, "users", id)); const sub = s.exists() && s.data().push;
      if (!sub?.endpoint || !sub?.keys) continue;
      const body = await encryptPush(sub, JSON.stringify(data));
      const jwt = await vapidJwt(new URL(sub.endpoint).origin, v);
      let bin = ""; body.forEach((b) => (bin += String.fromCharCode(b)));
      await fetch(PUSH_RELAY, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint, body: btoa(bin), headers: { Authorization: `vapid t=${jwt}, k=${v.pub}`, TTL: "86400", "Content-Encoding": "aes128gcm", Urgency: "high" } }) });
    } catch (e) { console.error("push", e); }
  }
}
function updatePushStatus() {
  const s = $("push-status"), b = $("enable-push"); b.hidden = false;
  if (isIOS && !standalone) { b.disabled = true; s.textContent = "On iPhone/iPad: tap Share → Add to Home Screen, open Flourish from your Home Screen, then turn notifications on here."; return; }
  if (!pushSupported()) { b.disabled = true; s.textContent = "This browser can't get notifications. Use Chrome or Samsung Internet on Android, or Safari on iPhone."; return; }
  if (Notification.permission === "denied") { b.disabled = true; s.textContent = "Notifications are blocked. Allow them for Flourish in your phone's settings."; return; }
  if (Notification.permission === "granted" && pushOn) { b.disabled = true; b.textContent = "Notifications are on"; s.textContent = "Your reminders, bills due, birthdays and morning check-in reach this device even when Flourish is closed."; return; }
  b.disabled = false; b.textContent = "Turn on notifications"; s.textContent = "Get group messages and reminders even when Flourish is closed.";
}
$("enable-push").onclick = async () => {
  try { const p = await Notification.requestPermission(); if (p === "granted") { await subscribePush(); toast("Notifications are on"); } }
  catch (e) { console.error(e); toast("Couldn't turn on notifications. Try again in a moment."); }
  updatePushStatus();
};
async function refreshPush() {
  if (!pushSupported()) return;
  if (Notification.permission === "granted") { try { await subscribePush(); } catch (e) { console.error(e); } }
  else if (Notification.permission === "default" && !tipShown) { tipShown = true; setTimeout(() => toast("Tip: go to Me → Turn on notifications so reminders reach you.", 7000), 3000); }
}

// open a group when a notification is tapped while the app is open
navigator.serviceWorker?.addEventListener("message", (e) => { const g = e.data?.openGroup; if (g && uid) openGroup(g); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && uid) renderReminders(); });

// first paint
if (pendingShare) showShare(pendingShare);

// ---------- scheduled notifications (through the Cloudflare relay, works when Flourish is closed) ----------
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
async function relay(path, body) {
  const r = await fetch(RELAY + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`relay ${r.status}`); return r.json().catch(() => ({}));
}
function sched(id, at, repeat, payload) {
  if (!mySub || !uid || !(at > Date.now())) return Promise.resolve();
  if (!/^(rem-|fo)/.test(id)) at = quietShift(at);
  return relay("/schedule", { id: `fl-${uid}-${id}`, at, repeat: repeat || "none", subs: [mySub], payload: { url: "/", ...payload } }).catch((e) => console.error("schedule", e));
}
function unsched(ids) { if (!uid || !ids.length) return; relay("/unschedule", { ids: ids.map((i) => `fl-${uid}-${i}`) }).catch(() => {}); }
function schedRem(r) {
  let at = r.at; const rep = RR[r.repeat] ? r.repeat : "none";
  if (at <= Date.now()) { if (rep === "none") return; at = nextAt(at, rep); }
  sched(`rem-${r.id}`, at, rep, { title: "⏰ Reminder", body: r.text + (r.notes ? ` — ${r.notes}` : ""), tag: `rem-${r.id}` });
}
const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "bill";
async function schedBills(items) {
  if (!mySub) return;
  const now = new Date(), Y = now.getFullYear(), M = now.getMonth();
  const bills = (items || []).filter((i) => +i.due >= 1);
  const ids = [];
  for (const b of bills) {
    const due = Math.min(31, +b.due), sameDay = due === 1, day = sameDay ? 1 : Math.min(28, due - 1), hour = sameDay ? 8 : 9;
    let t = new Date(Y, M, day, hour, 0).getTime();
    if (b.paid || t <= Date.now()) t = new Date(Y, M + 1, day, hour, 0).getTime();
    const id = `bill-${slug(b.name)}`; ids.push(id);
    sched(id, t, "monthly", { title: sameDay ? "💡 Bill due today" : "💡 Bill due tomorrow", body: `${b.name} — ${KSH(b.amount)} is due on the ${ordinal(due)}. Tick it in Budget once paid.`, tag: id });
  }
  try {
    const ref = doc(db, "users", uid, "settings", "jobs"), s = await getDoc(ref);
    const old = (s.exists() && s.data().bills) || [];
    unsched(old.filter((x) => !ids.includes(x)));
    if (JSON.stringify(old) !== JSON.stringify(ids)) await setDoc(ref, { bills: ids }, { merge: true });
  } catch (e) { console.error(e); }
}
function nextBday(date, from = new Date()) {   // date: "YYYY-MM-DD" or "MM-DD"
  const md = date.length > 5 ? date.slice(5) : date, [m, d] = md.split("-").map(Number);
  const t0 = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  let b = new Date(from.getFullYear(), m - 1, d); if (b < t0) b = new Date(from.getFullYear() + 1, m - 1, d);
  return b;
}
const daysTo = (d) => Math.round((d - new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())) / 864e5);
function schedPerson(p) {
  const b = nextBday(p.date);
  let early = new Date(b.getFullYear(), b.getMonth(), b.getDate() - 3, 9, 0).getTime();
  if (early <= Date.now()) { const n = nextBday(p.date, new Date(b.getFullYear(), b.getMonth(), b.getDate() + 1)); early = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 3, 9, 0).getTime(); }
  let onDay = new Date(b.getFullYear(), b.getMonth(), b.getDate(), 8, 0).getTime();
  if (onDay <= Date.now()) { const n = nextBday(p.date, new Date(b.getFullYear(), b.getMonth(), b.getDate() + 1)); onDay = new Date(n.getFullYear(), n.getMonth(), n.getDate(), 8, 0).getTime(); }
  sched(`bd-${p.id}`, early, "yearly", { title: "🎁 Birthday in 3 days", body: `${p.name}'s birthday is on ${b.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}.`, tag: `bd-${p.id}` });
  sched(`bd-${p.id}-day`, onDay, "yearly", { title: "🎉 Birthday today", body: `It's ${p.name}'s birthday today. Send some love!`, tag: `bd-${p.id}` });
}
function schedMorning() {
  if (checkPrefs.nudge === false) { unsched(["morning"]); return; }
  const n = new Date(); const [mh, mm] = (PREFS.morning || "07:30").split(":").map(Number); let t = new Date(n.getFullYear(), n.getMonth(), n.getDate(), mh || 7, mm || 0).getTime(); if (t <= Date.now()) t += 864e5;
  sched("morning", t, "daily", { title: "☀️ Good morning", body: "What are your 3 things for today? Tap to set them.", tag: "morning" });
}
let synced = false;
async function syncAllJobs() {
  if (!mySub || !uid) return; synced = true;
  await new Promise((r) => setTimeout(r, 4000));
  try {
    for (const r of reminders.filter((r) => !r.done).slice(0, 40)) schedRem(r);
    const s = await getDoc(budRef(monthKey())); if (s.exists()) schedBills(s.data().items);
    startExtras();
    const p = await getDoc(doc(db, "users", uid, "settings", "people")); for (const x of (p.exists() && p.data().items) || []) schedPerson(x);
    const c = await getDoc(doc(db, "users", uid, "settings", "checkin")); checkPrefs = c.exists() ? c.data() : {}; schedMorning();
    syncMoreJobs();
    const hs = await getDoc(habRef()); for (const h of (hs.exists() && hs.data().items) || []) if ((h.remind || []).length && !h.archived) schedHabit(h);
  } catch (e) { console.error("sync", e); }
}

// ---------- shared data for Today, habits, ppl ----------
let habits = null, ppl = null, checkPrefs = {}, checkin = null, tdDay = null, tdBud = null, tdSpend = [], extrasOn = false, ckUnsub = null;
const habRef = () => doc(db, "users", uid, "settings", "habits");
const pplRef = () => doc(db, "users", uid, "settings", "people");
const ckRef = (d = isoDay()) => doc(db, "users", uid, "checkin", d);
function refreshExtras() { $("wk-on").checked = !!checkPrefs.weekly; if (view === "today") renderToday(); if (view === "life" && lifeTab === "habits") renderHabits(); if (view === "life" && lifeTab === "people") renderPeople(); }
function startExtras() {
  if (tdDay !== isoDay() && uid) {   // new day: follow today's check-in
    tdDay = isoDay(); ckUnsub?.(); checkin = null;
    ckUnsub = onSnapshot(ckRef(tdDay), (s) => { checkin = s.exists() ? s.data() : {}; refreshExtras(); }, (e) => console.error(e));
  }
  if (extrasOn || !uid) return; extrasOn = true;
  onSnapshot(habRef(), (s) => { habits = s.exists() ? (s.data().items || []) : []; refreshExtras(); }, (e) => console.error(e));
  onSnapshot(pplRef(), (s) => { ppl = s.exists() ? (s.data().items || []) : []; refreshExtras(); }, (e) => console.error(e));
  onSnapshot(doc(db, "users", uid, "settings", "checkin"), (s) => { checkPrefs = s.exists() ? s.data() : {}; refreshExtras(); }, (e) => console.error(e));
  const mk = monthKey();
  onSnapshot(budRef(mk), (s) => { tdBud = s.exists() ? s.data() : { items: [] }; refreshExtras(); }, (e) => console.error(e));
  onSnapshot(query(collection(db, "users", uid, "spend"), where("month", "==", mk)), (s) => { tdSpend = s.docs.map((d) => d.data()); refreshExtras(); }, (e) => console.error(e));
}

// ---------- Today ----------
const MOODS = [["great", "😄", "Great"], ["good", "🙂", "Good"], ["okay", "😐", "Okay"], ["low", "😔", "Low"], ["tired", "😫", "Tired"]];
for (const b of document.querySelectorAll("[data-go]")) b.onclick = () => {
  const g = b.dataset.go;
  if (g === "reminders") setView("reminders");
  else if (g === "budget") { finTab = "budget"; budMonth = monthKey(); budWeek = curWeek(); setView("finances"); }
  else if (g === "habits" || g === "people" || g === "journal") { lifeTab = g; setView("life"); }
  else if (g === "projects") { glist = "projects"; setView("goals"); }
};
function saveThree(quiet) {   // save all 3 boxes as they are on screen
  const ins = [...$("td-three").querySelectorAll("input")], old = (checkin?.three) || [];
  const three = ins.map((inp, i) => ({ done: false, ...old[i], t: inp.value.trim() }));
  $("td3-status").textContent = "Saving…";
  return saveCheckin({ three }).then(() => { $("td3-status").textContent = "Saved ✓"; if (!quiet) { toast("Your 3 things are saved ☀️"); document.activeElement?.blur(); } });
}
$("td3-save").onclick = () => saveThree(false);
function saveCheckin(patch) { return setDoc(ckRef(tdDay || isoDay()), { ...patch, ts: Date.now() }, { merge: true }).catch((e) => fail(e, "Couldn't save")); }
function renderToday() {
  startExtras(); watchMoney();
  const h = new Date().getHours(), first = (myName() || "").split(" ")[0];
  $("td-hi").textContent = greetLine(); void h; void first; renderQuote();
  $("td-date").textContent = new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  // stat tiles
  const st = $("td-stats"); st.textContent = "";
  const tile = (icon, label, value, go, cls) => { const t = el("button", "td-stat" + (cls ? " " + cls : "")); t.type = "button"; t.append(el("span", "ic", icon), el("b", "", value), el("span", "", label)); t.onclick = go; st.append(t); };
  const wk = curWeek(), sum = (a) => a.reduce((t, x) => t + (+x.amount || 0), 0);
  const weekBud = sum((tdBud?.items || []).filter((i) => i.week === wk));
  const weekSpent = sum(tdSpend.filter((x) => x.day && weekOf(x.day) === wk));
  const goFin = (t) => () => { finTab = t; if (t === "budget") { budMonth = monthKey(); budWeek = wk; } setView("finances"); };
  if (weekBud) { const left = weekBud - weekSpent; tile("👛", `Left this week (Wk ${wk})`, (left < 0 ? "−" : "") + KSH(Math.abs(left)), goFin("spent"), left < 0 ? "neg" : ""); }
  else tile("🧾", `Spent this week (Wk ${wk})`, KSH(weekSpent), goFin("spent"));
  if (accounts) tile("🏦", "In my accounts", KSH(accounts.reduce((t, a) => t + balOf(a), 0)), goFin("accounts"));
  if (me?.gender === "f") {
    watchSetting("cycle", (d) => { cycle = d; if (view === "today") renderToday(); if (view === "life" && lifeTab === "cycle") renderCycle(); });
    const cs = cycle && cycStats();
    if (cs?.next) { const n = daysUntil(cs.next), no = daysUntil(nextOvulation(cs)); tile("🌸", `Days to period · ${no === 0 ? "ovulation today" : no + " to ovulation"}`, n === 0 ? "Today" : String(n), () => { lifeTab = "cycle"; setView("life"); }); }
  }
  if (goalPrefs.birthday) { const n = daysTo(nextBday(goalPrefs.birthday)); tile("🎂", n === 0 ? "It's your birthday!" : "Days to my birthday", n === 0 ? "🎉" : String(n), () => { glist = "bday"; setView("goals"); }); }
  const owed = moneyTx.reduce((t, x) => t + owedOf(x), 0);
  if (owed) tile("↩", "To pay back", KSH(owed), goFin("accounts"), "neg");
  // check-in
  const ck = checkin || {}, mood = ck.mood;
  const mo = $("td-moods"); mo.textContent = "";
  for (const [k, e, l] of MOODS) { const b = el("button", "td-mood" + (mood === k ? " on" : ""), e); b.type = "button"; b.title = l; b.setAttribute("aria-label", l); b.onclick = () => saveCheckin({ mood: mood === k ? null : k }); mo.append(b); }
  $("td-mood-l").textContent = mood ? `Feeling ${MOODS.find((m) => m[0] === mood)?.[2].toLowerCase()}` : "How do you feel?";
  const three = $("td-three");
  if (!three.contains(document.activeElement) || !three.children.length) {
    three.textContent = "";
    const list = [0, 1, 2].map((i) => ({ t: "", done: false, ...(ck.three || [])[i] }));
    list.forEach((x, i) => {
      const li = el("li", "td-row" + (x.done ? " done" : ""));
      const c = el("button", "check" + (x.done ? " on" : ""), x.done ? "✓" : ""); c.type = "button"; c.setAttribute("aria-label", "Done");
      c.onclick = () => { const l = list.map((y, j) => j === i ? { ...y, done: !y.done } : y); saveCheckin({ three: l }); if (!x.done && l.every((y) => y.done && y.t)) toast("All 3 done! 🎉"); };
      const inp = el("input"); inp.value = x.t; inp.maxLength = 120; inp.placeholder = ["Most important thing today…", "Second thing…", "Third thing…"][i];
      inp.onchange = () => saveThree(true);
      inp.addEventListener("input", () => { $("td3-status").textContent = "Typing…"; clearTimeout(inp._tm); inp._tm = setTimeout(() => saveThree(true), 1500); });
      inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); inp.blur(); three.querySelectorAll("input")[i + 1]?.focus(); } };
      li.append(c, inp); three.append(li);
    });
  }
  const nd = $("td-nudge"); nd.checked = checkPrefs.nudge !== false;
  nd.onchange = async () => {
    await setDoc(doc(db, "users", uid, "settings", "checkin"), { nudge: nd.checked }, { merge: true }).catch((e) => fail(e, "Couldn't save"));
    checkPrefs.nudge = nd.checked; schedMorning();
    toast(nd.checked ? (mySub ? "Morning reminder on ☀️" : "Turn on notifications in Me to get it") : "Morning reminder off");
  };
  // today's reminders
  const end = new Date(); end.setHours(23, 59, 59, 999);
  const rl = $("td-rems"); rl.textContent = "";
  const todays = reminders.filter((r) => !r.done && r.at <= end.getTime()).sort((a, b) => a.at - b.at);
  for (const r of todays.slice(0, 8)) {
    const li = el("li", "item" + (r.at <= Date.now() ? " due" : ""));
    const c = el("button", "check"); c.type = "button"; c.setAttribute("aria-label", "Mark done"); c.onclick = () => completeRem(r);
    const g = el("div", "grow"); g.append(el("div", "what", r.text), el("div", "meta", r.at < new Date().setHours(0, 0, 0, 0) ? `Overdue · ${fmtWhen(r.at)}` : new Date(r.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })));
    li.append(c, g); rl.append(li);
  }
  if (!todays.length) rl.append(el("li", "muted small td-none", "Nothing else due today 🎉"));
  // bills coming up (next 7 days, not paid)
  const today = new Date().getDate(), bills = (tdBud?.items || []).filter((i) => +i.due && !i.paid && +i.due - today <= 7).sort((a, b) => a.due - b.due);
  $("td-bills-card").hidden = !bills.length;
  const bl = $("td-bills"); bl.textContent = "";
  for (const b of bills) {
    const n = +b.due - today, li = el("li", "item" + (n <= 0 ? " due" : ""));
    const c = el("button", "check"); c.type = "button"; c.setAttribute("aria-label", "Mark paid");
    c.onclick = () => { const items = tdBud.items.map((x) => x.id === b.id ? { ...x, paid: true } : x); setDoc(budRef(monthKey()), { items }, { merge: true }).then(() => { toast(`${b.name} paid ✓`); schedBills(items); }).catch((e) => fail(e, "Couldn't save")); };
    const g = el("div", "grow"); g.append(el("div", "what", b.name), el("div", "meta", n < 0 ? `Was due on the ${ordinal(+b.due)}` : n === 0 ? "Due today" : n === 1 ? "Due tomorrow" : `Due in ${n} days · the ${ordinal(+b.due)}`));
    li.append(c, g, el("div", "bud-amt", KSH(b.amount))); bl.append(li);
  }
  // habits
  const hl = $("td-habits"); hl.textContent = "";
  const dueH = (habits || []).filter((h) => !h.archived && dueToday(h));
  for (const hb of dueH) hl.append(habitRow(hb, true));
  if (habits && !dueH.length) hl.append(el("li", "muted small td-none", habits.some((h) => !h.archived) ? "No habits due today. Enjoy the rest 🌿" : "No habits yet. Tap Manage to add one."));
  // birthdays in the next 14 days
  const soon = (ppl || []).map((p) => ({ ...p, n: daysTo(nextBday(p.date)) })).filter((p) => p.n <= 14).sort((a, b) => a.n - b.n);
  $("td-bdays-card").hidden = !soon.length;
  const bd = $("td-bdays"); bd.textContent = "";
  renderTodayMore(); renderTodayProjects(); renderAlerts();
  for (const p of soon) { const li = el("li", "item"); li.append(el("span", "sav-ic", p.n === 0 ? "🎉" : "🎁"), Object.assign(el("div", "grow"), {}), el("div", "bud-amt", p.n === 0 ? "Today!" : p.n === 1 ? "Tomorrow" : `in ${p.n} days`)); li.children[1].append(el("div", "what", p.name), el("div", "meta", nextBday(p.date).toLocaleDateString([], { weekday: "short", day: "numeric", month: "long" }) + ageText(p))); bd.append(li); }
}

// ---------- habits: schedules, reminders, stats, year map, colours, archive, order ----------
const lastDays = (n) => Array.from({ length: n }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - (n - 1 - i)); return isoDay(d); });
const HB_COLORS = ["#7B3F8C", "#D9607A", "#E08A2E", "#2E9E6B", "#2E7BC4", "#5B5BD6", "#C2410C", "#0F766E"];
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const hbSched = (hb) => hb.sched || { type: "daily" };
const weekStart = (iso) => { const d = new Date(iso + "T12:00"); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return isoDay(d); };   // Monday
const doneInWeek = (hb, iso) => { const ws = weekStart(iso), we = addDays(ws, 6); return (hb.days || []).filter((d) => d >= ws && d <= we).length; };
function isDueOn(hb, iso) {   // does this habit count on that day?
  const s = hbSched(hb);
  if (s.type === "days") return (s.days || []).includes(new Date(iso + "T12:00").getDay());
  return true;   // daily, and "times a week" can be done any day
}
function dueToday(hb) {
  const s = hbSched(hb), t = isoDay();
  if (s.type === "times") return (hb.days || []).includes(t) || doneInWeek(hb, t) < (+s.times || 1);
  return isDueOn(hb, t);
}
function streakOf(hb) {   // current streak in days (or weeks for "times a week")
  const set = new Set(hb.days || []), s = hbSched(hb), today = isoDay();
  if (s.type === "times") {
    const need = +s.times || 1; let n = 0, w = weekStart(today);
    if (doneInWeek(hb, w) < need) w = addDays(w, -7);   // this week isn't over yet
    while (doneInWeek(hb, w) >= need && n < 520) { n++; w = addDays(w, -7); }
    return n;
  }
  let n = 0, d = today;
  if (!set.has(d)) d = addDays(d, -1);   // today isn't over yet
  for (let i = 0; i < 1500; i++, d = addDays(d, -1)) {
    if (!isDueOn(hb, d)) continue;
    if (set.has(d)) n++; else break;
  }
  return n;
}
function bestStreak(hb) {
  const s = hbSched(hb), days = [...(hb.days || [])].sort(); if (!days.length) return 0;
  let best = 0, cur = 0;
  if (s.type === "times") {
    const need = +s.times || 1;
    for (let w = weekStart(days[0]); w <= weekStart(isoDay()); w = addDays(w, 7)) { if (doneInWeek(hb, w) >= need) best = Math.max(best, ++cur); else cur = 0; }
    return best;
  }
  const set = new Set(days);
  for (let d = days[0]; d <= isoDay(); d = addDays(d, 1)) { if (!isDueOn(hb, d)) continue; if (set.has(d)) best = Math.max(best, ++cur); else if (d !== isoDay()) cur = 0; }
  return best;
}
function rateOver(hb, weeks) {   // % of what was planned that got done
  const s = hbSched(hb), from = addDays(isoDay(), -(weeks * 7 - 1)), start = (hb.since || hb.days?.[0] || isoDay()) > from ? (hb.since || hb.days?.[0] || isoDay()) : from;
  const set = new Set(hb.days || []);
  if (s.type === "times") {
    let planned = 0, done = 0;
    for (let w = weekStart(start); w <= weekStart(isoDay()); w = addDays(w, 7)) { planned += +s.times || 1; done += Math.min(doneInWeek(hb, w), +s.times || 1); }
    return planned ? Math.round((done / planned) * 100) : 0;
  }
  let planned = 0, done = 0;
  for (let d = start; d <= isoDay(); d = addDays(d, 1)) { if (!isDueOn(hb, d)) continue; planned++; if (set.has(d)) done++; }
  return planned ? Math.round((done / planned) * 100) : 0;
}
const unitOf = (hb) => hbSched(hb).type === "times" ? "week" : hbSched(hb).type === "days" ? "time" : "day";
const streakText = (hb, s) => !s ? "No streak yet" : hbSched(hb).type === "days" ? `🔥 ${s} in a row` : `🔥 ${s}-${unitOf(hb)} streak`;
const schedLabel = (hb) => { const s = hbSched(hb); return s.type === "days" ? (s.days || []).map((d) => WD[d]).join(", ") : s.type === "times" ? `${s.times}× a week` : "Every day"; };

function saveHabits(items) { habits = items; refreshExtras(); return setDoc(habRef(), { items }, { merge: true }).catch((e) => fail(e, "Couldn't save")); }
function toggleHabitDay(hb, day) {
  const has = (hb.days || []).includes(day);
  const days = has ? hb.days.filter((x) => x !== day) : [...(hb.days || []), day].sort().slice(-800);
  const nx = { ...hb, days };
  saveHabits(habits.map((x) => x.id === hb.id ? nx : x));
  if (day === isoDay()) schedHabit(nx);
  if (!has && day === isoDay()) { const s = streakOf(nx), u = unitOf(nx); toast(s > 1 ? `${streakText(nx, s)}!` : hbSched(nx).type === "times" ? `${doneInWeek(nx, day)} of ${hbSched(nx).times} this week ✓` : "Done for today ✓"); }
}

// reminders: only on days it's due, and skipped once it's ticked
function schedHabit(hb) {
  const times = hb.archived ? [] : (hb.remind || []).filter((t) => /^\d\d:\d\d$/.test(t));
  const s = hbSched(hb), ids = [];
  for (let k = 0; k < 2; k++) for (let wd = 0; wd < 7; wd++) ids.push(`hb-${hb.id}-${k}-${wd}`);
  unsched(ids);
  if (!times.length) return;
  const today = isoDay(), tickedToday = (hb.days || []).includes(today);
  const weekMet = s.type === "times" && doneInWeek(hb, today) >= (+s.times || 1);
  times.forEach((t, k) => {
    const [h, m] = t.split(":").map(Number);
    for (let wd = 0; wd < 7; wd++) {
      if (s.type === "days" && !(s.days || []).includes(wd)) continue;
      // next date with this weekday, from today
      let d = new Date(); d.setHours(h, m, 0, 0); d.setDate(d.getDate() + ((wd - d.getDay() + 7) % 7));
      const iso = isoDay(d);
      if (d.getTime() <= Date.now() || (iso === today && tickedToday) || (weekMet && weekStart(iso) === weekStart(today))) d.setDate(d.getDate() + 7);
      sched(`hb-${hb.id}-${k}-${wd}`, d.getTime(), "weekly", { title: `🔁 ${hb.name}`, body: "Have you done it today? Tap to tick it off.", tag: `hb-${hb.id}`, url: "/?go=habits" });
    }
  });
}

// the year map: one square per day
function yearMap(hb) {
  const box = el("div", "hb-year"), set = new Set(hb.days || []);
  const end = isoDay(), start = weekStart(addDays(end, -364));
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const sq = el("i", set.has(d) ? "on" : isDueOn(hb, d) ? "" : "off"); sq.title = fmtDay(new Date(d + "T12:00").getTime()) + ", " + new Date(d + "T12:00").toLocaleDateString([], { day: "numeric", month: "short" }); box.append(sq);
  }
  box.style.setProperty("--hb", hb.color || HB_COLORS[0]);
  return box;
}

let hbOpen = null, hbEdit = null;
function habitRow(hb, compact) {
  const today = isoDay(), done = (hb.days || []).includes(today), s = streakOf(hb), u = unitOf(hb), sc = hbSched(hb);
  const li = el("li", "item hb-row" + (done ? " done" : "") + (hb.archived ? " hb-arch" : ""));
  li.style.setProperty("--hb", hb.color || HB_COLORS[0]);
  const c = el("button", "check hb-check" + (done ? " on" : ""), done ? "✓" : ""); c.type = "button"; c.setAttribute("aria-label", done ? "Not done today" : "Done today");
  c.onclick = () => toggleHabitDay(hb, today);
  const g = el("div", "grow");
  const name = el("div", "what", hb.name); g.append(name);
  const progress = sc.type === "times" ? ` · ${doneInWeek(hb, today)}/${sc.times} this week` : "";
  g.append(el("div", "meta", streakText(hb, s) + progress + (compact ? "" : ` · ${schedLabel(hb)}${(hb.remind || []).length ? " · ⏰ " + hb.remind.join(", ") : ""}`)));
  if (!compact && !hb.archived) {
    const dots = el("div", "hb-dots");
    for (const d of lastDays(7)) {
      const due = isDueOn(hb, d), b = el("button", "hb-dot" + ((hb.days || []).includes(d) ? " on" : "") + (due ? "" : " rest"), new Date(d + "T12:00").toLocaleDateString([], { weekday: "narrow" }));
      b.type = "button"; b.title = fmtDay(new Date(d + "T12:00").getTime()) + (due ? "" : " (rest day)"); b.onclick = () => toggleHabitDay(hb, d); dots.append(b);
    }
    g.append(dots);
    const links = el("div", "hb-links");
    const st = el("button", "link", hbOpen === hb.id ? "Hide stats" : "📊 Stats"); st.type = "button"; st.onclick = () => { hbOpen = hbOpen === hb.id ? null : hb.id; hbEdit = null; renderHabits(); };
    const ed = el("button", "link", "✏️ Edit"); ed.type = "button"; ed.onclick = () => { hbEdit = hbEdit === hb.id ? null : hb.id; hbOpen = null; renderHabits(); };
    links.append(st, ed); g.append(links);
  }
  if (!compact && hbOpen === hb.id) {
    const box = el("div", "hb-stats");
    const tiles = el("div", "hb-tiles");
    for (const [l, v] of [["Now", `${s} ${u}${s === 1 ? "" : "s"}`], ["Best", `${bestStreak(hb)} ${u}s`], ["4 weeks", rateOver(hb, 4) + "%"], ["12 weeks", rateOver(hb, 12) + "%"], ["6 months", rateOver(hb, 26) + "%"]]) { const t = el("div"); t.append(el("b", "", v), el("span", "", l)); tiles.append(t); }
    box.append(tiles, el("div", "meta", "Last 12 months"), yearMap(hb)); g.append(box);
  }
  if (!compact && hbEdit === hb.id) g.append(habitForm(hb));
  li.append(c, g);
  if (!compact && hb.archived) {
    const back = el("button", "chip-btn", "Bring back"); back.type = "button";
    back.onclick = () => { const nx = { ...hb, archived: false }; saveHabits(habits.map((x) => x.id === hb.id ? nx : x)); schedHabit(nx); toast("Back in your habits"); };
    li.append(back);
  }
  return li;
}
function habitForm(hb) {
  const f = el("form", "mn-form hb-form"); const sc = hbSched(hb);
  const lab = (t, inp) => { const w = el("label", "mn-fld"); w.append(el("span", "", t), inp); return w; };
  const name = el("input"); name.value = hb.name; name.maxLength = 60; name.required = true;
  let color = hb.color || HB_COLORS[0];
  const cols = el("div", "hb-colors");
  for (const c of HB_COLORS) { const b = el("button", "hb-col" + (c === color ? " on" : "")); b.type = "button"; b.style.background = c; b.setAttribute("aria-label", "Colour"); b.onclick = () => { color = c; cols.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); }; cols.append(b); }
  const type = el("select");
  for (const [v, l] of [["daily", "Every day"], ["days", "Only on certain days"], ["times", "A number of times a week"]]) type.append(Object.assign(el("option", "", l), { value: v, selected: sc.type === v }));
  const dayBox = el("div", "hb-days"); let picked = new Set(sc.days || [1, 2, 3, 4, 5]);
  [1, 2, 3, 4, 5, 6, 0].forEach((d) => { const b = el("button", "hb-day" + (picked.has(d) ? " on" : ""), WD[d]); b.type = "button"; b.onclick = () => { picked.has(d) ? picked.delete(d) : picked.add(d); b.classList.toggle("on"); }; dayBox.append(b); });
  const times = el("input"); times.type = "number"; times.min = "1"; times.max = "7"; times.value = sc.times || 3;
  const dayW = lab("Which days", dayBox), timesW = lab("Times a week", times);
  const showS = () => { dayW.hidden = type.value !== "days"; timesW.hidden = type.value !== "times"; }; type.onchange = showS; showS();
  const r1 = el("input"); r1.type = "time"; r1.value = (hb.remind || [])[0] || "";
  const r2 = el("input"); r2.type = "time"; r2.value = (hb.remind || [])[1] || "";
  const rem = el("div", "row"); rem.append(r1, r2);
  const idx = habits.findIndex((x) => x.id === hb.id);
  const mv = (dir) => { const a = [...habits], j = idx + dir; if (j < 0 || j >= a.length) return; [a[idx], a[j]] = [a[j], a[idx]]; saveHabits(a); };
  const up = el("button", "btn small", "↑ Move up"); up.type = "button"; up.onclick = () => mv(-1); up.disabled = idx <= 0;
  const dn = el("button", "btn small", "↓ Move down"); dn.type = "button"; dn.onclick = () => mv(1); dn.disabled = idx >= habits.length - 1;
  const arch = el("button", "btn small", "📦 Archive"); arch.type = "button";
  arch.onclick = () => { hbEdit = null; const nx = { ...hb, archived: true }; saveHabits(habits.map((x) => x.id === hb.id ? nx : x)); schedHabit(nx); toast("Archived. Its history is kept."); };
  const del = el("button", "btn small danger", "🗑 Delete"); del.type = "button";
  del.onclick = () => confirmBox(`Delete "${hb.name}"?`, "Its streak and history go too. Archive it instead to keep the history.", "Delete", () => { hbEdit = null; schedHabit({ ...hb, archived: true }); return saveHabits(habits.filter((x) => x.id !== hb.id)); });
  const ok = el("button", "btn primary", "Save"); ok.type = "submit";
  const no = el("button", "btn", "Cancel"); no.type = "button"; no.onclick = () => { hbEdit = null; document.activeElement?.blur(); renderHabits(); };
  const order = el("div", "row wrap"); order.append(up, dn, arch, del);
  f.append(lab("Name", name), lab("Colour", cols), lab("How often", type), dayW, timesW, lab("⏰ Remind me at (optional, up to 2)", rem), order, ok, no);
  f.onsubmit = (e) => {
    e.preventDefault(); document.activeElement?.blur();
    const t = type.value, s = t === "days" ? { type: t, days: [...picked].sort() } : t === "times" ? { type: t, times: Math.min(7, Math.max(1, +times.value || 1)) } : { type: "daily" };
    if (t === "days" && !s.days.length) { toast("Pick at least one day"); return; }
    const remind = [r1.value, r2.value].filter(Boolean);
    const nx = { ...hb, name: name.value.trim().slice(0, 60) || hb.name, color, sched: s, remind };
    hbEdit = null; saveHabits(habits.map((x) => x.id === hb.id ? nx : x)); schedHabit(nx);
    toast(remind.length && !mySub ? "Saved. Turn on notifications in Me to get reminders." : "Saved ✓");
  };
  return f;
}
function renderHabits() {
  startExtras();
  const ul = $("hb-list");
  if (ul.contains(document.activeElement) && document.activeElement.matches("input, select")) return;
  ul.textContent = "";
  const live = (habits || []).filter((h) => !h.archived), old = (habits || []).filter((h) => h.archived);
  for (const hb of live) ul.append(habitRow(hb, false));
  if (old.length) {
    const d = el("details", "hb-archived"); d.append(el("summary", "", `📦 Archived (${old.length})`));
    const u2 = el("ul", "list"); for (const hb of old) u2.append(habitRow(hb, false)); d.append(u2);
    const li = el("li", "hb-arch-wrap"); li.append(d); ul.append(li);
  }
  $("hb-empty").hidden = !habits || habits.length > 0;
}
$("hb-add").addEventListener("submit", (e) => {
  e.preventDefault(); const name = $("hb-name").value.trim(); if (!name || !habits) return;
  const id = rid(8);
  saveHabits([...habits, { id, name: name.slice(0, 60), days: [], color: HB_COLORS[habits.length % HB_COLORS.length], sched: { type: "daily" }, remind: [], since: isoDay(), ts: Date.now() }])
    .then(() => { hbEdit = id; renderHabits(); toast("Habit added. Set how often and a reminder below 🔁"); });
  $("hb-add").reset();
});

// ---------- ppl's birthdays ----------
let ppEdit = null;
const ageText = (p) => { const y = +String(p.date).slice(0, 4); const b = nextBday(p.date); return y > 1900 && y < b.getFullYear() ? ` · turns ${b.getFullYear() - y}` : ""; };
function savePeople(items) { return setDoc(pplRef(), { items }, { merge: true }).catch((e) => fail(e, "Couldn't save")); }
function renderPeople() {
  startExtras();
  const ul = $("pp-list"); ul.textContent = "";
  const list = (ppl || []).map((p) => ({ ...p, n: daysTo(nextBday(p.date)) })).sort((a, b) => a.n - b.n);
  for (const p of list) {
    const li = el("li", "item");
    const g = el("div", "grow clickable"); g.title = "Tap to edit";
    g.append(el("div", "what", p.name), el("div", "meta", nextBday(p.date).toLocaleDateString([], { day: "numeric", month: "long" }) + ageText(p)));
    g.onclick = () => { ppEdit = p.id; $("pp-name").value = p.name; $("pp-date").value = p.date.length > 5 ? p.date : `2000-${p.date}`; $("pp-submit").textContent = "Save"; $("pp-cancel").hidden = false; $("pp-name").focus(); };
    const when = el("div", "bud-amt" + (p.n <= 7 ? " soon" : ""), p.n === 0 ? "🎉 Today" : p.n === 1 ? "Tomorrow" : `${p.n} days`);
    const del = el("button", "del", "×"); del.type = "button"; del.setAttribute("aria-label", "Delete");
    del.onclick = () => confirmBox(`Remove ${p.name}?`, "Their birthday reminders stop too.", "Remove", async () => { unsched([`bd-${p.id}`, `bd-${p.id}-day`]); await savePeople(ppl.filter((x) => x.id !== p.id)); });
    li.append(el("span", "sav-ic", "🎁"), g, when, del); ul.append(li);
  }
  $("pp-empty").hidden = !ppl || ppl.length > 0;
}
function resetPp() { ppEdit = null; $("pp-add").reset(); $("pp-submit").textContent = "Add"; $("pp-cancel").hidden = true; }
$("pp-cancel").onclick = resetPp;
$("pp-add").addEventListener("submit", async (e) => {
  e.preventDefault(); if (!ppl) return;
  const name = $("pp-name").value.trim().slice(0, 50), date = $("pp-date").value; if (!name || !date) return;
  const p = ppEdit ? { ...ppl.find((x) => x.id === ppEdit), name, date } : { id: rid(8), name, date, ts: Date.now() };
  const items = ppEdit ? ppl.map((x) => x.id === ppEdit ? p : x) : [...ppl, p];
  resetPp(); await savePeople(items); schedPerson(p);
  toast(mySub ? `Saved. You'll be reminded before ${name}'s birthday 🎁` : "Saved. Turn on notifications in Me to get reminded.");
});

// ---------- savings goal on an account ----------
function goalBar(a, bal) {
  const goal = +a.goal, pct = Math.max(0, Math.min(100, Math.round((bal / goal) * 100)));
  const w = el("div", "mn-goal");
  const top = el("div", "mn-goal-t"); top.append(el("span", "", `🎯 ${KSH(bal)} of ${KSH(goal)}`), el("b", "", `${pct}%`));
  const bar = el("div", "sum-bar"); const f = el("span"); f.style.width = pct + "%"; bar.append(f);
  let note = "";
  if (bal >= goal) note = "🎉 Goal reached!";
  else if (a.goalBy) {
    const left = monthsBetween(monthKey(), a.goalBy) + 1;
    note = left > 0 ? `Put about ${KSH(Math.ceil((goal - bal) / left))} a month to reach it by ${monthName(a.goalBy)}` : `Target month passed · ${KSH(goal - bal)} to go`;
  } else note = `${KSH(goal - bal)} to go`;
  w.append(top, bar, el("div", "meta", note)); return w;
}

// ---------- monthly summary ----------
let sumMonth = monthKey();
const spendCache = new Map();
async function spendFor(m) {
  if (spendCache.has(m) && m !== monthKey()) return spendCache.get(m);
  const s = await getDocs(query(collection(db, "users", uid, "spend"), where("month", "==", m)));
  const v = s.docs.map((d) => d.data()); spendCache.set(m, v); return v;
}
function monthFigures(m, sp) {
  const b = allBudgets[m] || {}, sum = (a) => a.reduce((t, x) => t + (+x.amount || 0), 0);
  const tx = moneyTx.filter((t) => (t.day || "").startsWith(m));
  const deposited = sum(moneyTx.filter((t) => t.id.startsWith(`bud-${m}-`)));
  return {
    income: +b.income || 0, planned: sum(b.items || []), spent: sum(sp), savedPlan: savSum(b), deposited,
    moneyIn: sum(tx.filter((t) => t.type !== "out")), moneyOut: sum(tx.filter((t) => t.type === "out")),
    tookToRepay: sum(tx.filter((t) => t.type === "out" && t.payback)), repaid: sum(tx.filter((t) => t.backOf)),
  };
}
async function renderSummary() {
  watchAllBudgets(); watchMoney();
  const m = sumMonth, pm = shiftMonth(m, -1);
  $("sum-label").textContent = monthName(m) + (m === monthKey() ? " · so far" : "");
  const body = $("sum-body");
  if (!body.children.length) body.append(el("p", "muted", "Adding it up…"));
  let sp, psp; try { [sp, psp] = await Promise.all([spendFor(m), spendFor(pm)]); } catch (e) { console.error(e); return; }
  if (m !== sumMonth) return;
  const f = monthFigures(m, sp), p = monthFigures(pm, psp), owedNow = moneyTx.reduce((t, x) => t + owedOf(x), 0);
  body.textContent = "";
  const grid = el("div", "sum-grid");
  const tile = (icon, label, v, pv, goodUp) => {
    const t = el("div", "sum-tile"); t.append(el("span", "ic", icon), el("span", "l", label), el("b", v < 0 ? "neg" : "", (v < 0 ? "−" : "") + KSH(Math.abs(v))));
    if (pv || v) { const d = v - pv, up = d > 0; t.append(el("span", "cmp " + (d === 0 ? "" : (up === goodUp ? "good" : "bad")), d === 0 ? "same as last month" : `${up ? "▲" : "▼"} ${KSH(Math.abs(d))} vs ${monthName(pm).split(" ")[0]}`)); }
    grid.append(t);
  };
  tile("💰", "Income", f.income, p.income, true);
  tile("🧾", "Spent", f.spent, p.spent, false);
  tile("🏦", "Saved (deposited)", f.deposited, p.deposited, true);
  const left = f.income - f.spent - f.deposited, pleft = p.income - p.spent - p.deposited;
  tile("👛", "Left over", left, pleft, true);
  body.append(grid);
  const rows = el("div", "sav-card sum-rows");
  const row = (l, v, cls) => { const r = el("div", "sum-row" + (cls ? " " + cls : "")); r.append(el("span", "", l), el("b", "", v)); rows.append(r); };
  rows.append(el("h2", "h2", "📋 The details"));
  row("Budget planned", KSH(f.planned));
  row("Actually spent", KSH(f.spent), f.planned && f.spent > f.planned ? "bad" : "");
  row(f.planned >= f.spent ? "Under budget by" : "Over budget by", KSH(Math.abs(f.planned - f.spent)), f.planned >= f.spent ? "good" : "bad");
  row("Savings planned", KSH(f.savedPlan));
  row("Savings actually deposited", KSH(f.deposited), f.deposited < f.savedPlan ? "bad" : "good");
  row("Money put into accounts", KSH(f.moneyIn));
  row("Money taken out of accounts", KSH(f.moneyOut));
  if (f.tookToRepay || f.repaid) { row("Taken out to pay back", KSH(f.tookToRepay)); row("Paid back this month", KSH(f.repaid), "good"); }
  row("Still to pay back (all accounts)", KSH(owedNow), owedNow ? "bad" : "good");
  body.append(rows);
  // where the money went
  if (sp.length) {
    const cats = {}; for (const x of sp) { const k = catOf(x); cats[k] = (cats[k] || 0) + (+x.amount || 0); }
    const pc = {}; for (const x of psp) { const k = catOf(x); pc[k] = (pc[k] || 0) + (+x.amount || 0); }
    const top = Object.entries(cats).sort((a, b) => b[1] - a[1]), max = top[0][1];
    const card = el("div", "sav-card"); card.append(el("h2", "h2", "🍲 Where the money went"));
    const ul = el("ul", "sum-bars");
    for (const [k, v] of top) {
      const [, ic, name] = catInfo(k), li = el("li");
      const d = v - (pc[k] || 0);
      li.append(el("span", "", `${ic} ${name}`), el("div", "sum-bar"), el("b", "", KSH(v)));
      const s = el("span"); s.style.width = Math.round((v / max) * 100) + "%"; li.children[1].append(s);
      if (pc[k] !== undefined || psp.length) li.title = d === 0 ? "Same as last month" : `${d > 0 ? "+" : "−"}${KSH(Math.abs(d))} vs last month`;
      ul.append(li);
    }
    card.append(ul); body.append(card);
  }
}
$("sum-prev").onclick = () => { sumMonth = shiftMonth(sumMonth, -1); $("sum-body").textContent = ""; renderSummary(); };
$("sum-next").onclick = () => { sumMonth = shiftMonth(sumMonth, 1); $("sum-body").textContent = ""; renderSummary(); };

// ---------- export: Excel (everything) and PDF (one month) ----------
function loadScript(src) { return new Promise((ok, no) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s); }); }
$("exp-xlsx").onclick = async () => {
  try {
    toast("Making your Excel file…", 6000);
    await loadScript("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js");
    const X = window.XLSX, wb = X.utils.book_new();
    const add = (name, rows) => { const ws = X.utils.json_to_sheet(rows.length ? rows : [{ "": "Nothing yet" }]); ws["!cols"] = Object.keys(rows[0] || { a: 1 }).map(() => ({ wch: 20 })); X.utils.book_append_sheet(wb, ws, name); };
    const accName = (id) => accounts?.find((a) => a.id === id)?.label || "";
    add("Accounts", (accounts || []).map((a) => ({ Account: a.label, "Kept at": a.place || "", "Balance (KSh)": balOf(a), "Goal (KSh)": +a.goal || "", "Goal by": a.goalBy || "", "To pay back (KSh)": owingIn(a.id).reduce((t, x) => t + owedOf(x), 0) })));
    add("Money in & out", [...moneyTx].sort((a, b) => (a.day || "").localeCompare(b.day || "")).map((t) => ({ Date: t.day, Account: accName(t.acc), Type: t.type === "out" ? "Taken out" : "Put in", "Amount (KSh)": +t.amount, Note: t.note || "", "Pay back?": t.type === "out" && t.payback ? (owedOf(t) ? `Owe ${owedOf(t)}` : "Paid back") : "" })));
    const months = Object.keys(allBudgets).sort();
    add("Budget", months.flatMap((m) => (allBudgets[m].items || []).map((i) => ({ Month: monthName(m), Item: i.name, Week: i.week ? `Week ${i.week}` : "Whole month", "Amount (KSh)": +i.amount, "Due day": i.due || "", Paid: i.paid ? "Yes" : "No" }))));
    const sp = (await getDocs(collection(db, "users", uid, "spend"))).docs.map((d) => d.data()).sort((a, b) => (a.day || "").localeCompare(b.day || ""));
    add("Spent", sp.map((x) => ({ Date: x.day, What: x.what, Category: catInfo(catOf(x))[2], "Amount (KSh)": +x.amount })));
    const allM = [...new Set([...months, ...sp.map((x) => x.month)])].filter(Boolean).sort();
    add("Monthly summary", allM.map((m) => { const f = monthFigures(m, sp.filter((x) => x.month === m)); return { Month: monthName(m), "Income": f.income, "Budget planned": f.planned, "Spent": f.spent, "Savings planned": f.savedPlan, "Savings deposited": f.deposited, "Left over": f.income - f.spent - f.deposited }; }));
    X.writeFile(wb, `Flourish finances ${isoDay()}.xlsx`);
    toast("Excel file downloaded ✓");
  } catch (e) { console.error(e); toast("Couldn't make the Excel file. Check your internet and try again."); }
};
$("exp-pdf").onclick = async () => {
  const w = window.open("", "_blank"); if (!w) { toast("Allow pop-ups to make the PDF"); return; }
  w.document.write("<p style='font-family:sans-serif'>Preparing…</p>");
  const m = sumMonth, sp = await spendFor(m).catch(() => []), f = monthFigures(m, sp), b = allBudgets[m] || {};
  const esc = (x) => String(x ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const tbl = (head, rows) => `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${head.length}">Nothing yet</td></tr>`}</tbody></table>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Flourish · ${monthName(m)}</title><style>
    body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#222;margin:28px;font-size:13px}h1{margin:0 0 4px;font-size:22px}h2{font-size:15px;margin:22px 0 8px}
    .muted{color:#777}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:14px}.t{border:1px solid #ddd;border-radius:10px;padding:10px}.t b{display:block;font-size:17px;margin-top:4px}
    table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #e5e5e5;padding:6px 8px;text-align:left}th{background:#f6f6f6}td:last-child,th:last-child{text-align:right}</style></head><body>
    <h1>${gEmoji()} Flourish · ${monthName(m)}</h1><div class="muted">Made ${new Date().toLocaleString()}</div>
    <div class="grid"><div class="t">Income<b>${KSH(f.income)}</b></div><div class="t">Spent<b>${KSH(f.spent)}</b></div><div class="t">Saved (deposited)<b>${KSH(f.deposited)}</b></div><div class="t">Left over<b>${KSH(f.income - f.spent - f.deposited)}</b></div></div>
    <h2>Accounts</h2>${tbl(["Account", "Kept at", "Balance"], (accounts || []).map((a) => [a.label, a.place || "", KSH(balOf(a))]))}
    <h2>Budget</h2>${tbl(["Item", "Week", "Paid", "Amount"], (b.items || []).map((i) => [i.name, i.week ? `Week ${i.week}` : "Whole month", i.paid ? "Yes" : "No", KSH(i.amount)]))}
    <h2>Spent</h2>${tbl(["Date", "What", "Category", "Amount"], [...sp].sort((a, c) => (a.day || "").localeCompare(c.day || "")).map((x) => [x.day, x.what, catInfo(catOf(x))[2], KSH(x.amount)]))}
    <script>setTimeout(()=>print(),400)<\/script></body></html>`;
  w.document.open(); w.document.write(html); w.document.close();
};

// ---------- small shared helpers for the newer features ----------
const settingsRef = (name) => doc(db, "users", uid, "settings", name);
const watched = {};
function watchSetting(name, cb) {   // live copy of users/uid/settings/<name>
  if (watched[name] || !uid) return; watched[name] = true;
  onSnapshot(settingsRef(name), (s) => { cb(s.exists() ? s.data() : {}); }, (e) => console.error(e));
}
const esc = (x) => String(x ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function openInfo(title, html, mail) {
  $("info-title").textContent = title; $("info-body").innerHTML = html;
  const m = $("info-mail"); m.hidden = !mail;
  if (mail) m.href = `mailto:${encodeURIComponent(myEmail || "")}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`;
  closeSheets(); openSheet("info-sheet");
}
const addDays = (iso, n) => { const d = new Date(iso + "T12:00"); d.setDate(d.getDate() + n); return isoDay(d); };
const fmtShort = (iso) => new Date(iso + "T12:00").toLocaleDateString([], { day: "numeric", month: "short" });

// ---------- shopping list ----------
let shop = null;
function renderShopping() {
  watchSetting("shopping", (d) => { shop = d.items || []; if (finTab === "shopping") renderShopping(); });
  const ul = $("sh-list"); if (!shop) return;
  if (ul.contains(document.activeElement) && document.activeElement.matches("input")) return;
  ul.textContent = "";
  const order = [...shop].sort((a, b) => (a.done - b.done) || a.ts - b.ts);
  for (const it of order) {
    const li = el("li", "item" + (it.done ? " done" : "")); li.dataset.id = it.id;
    const c = el("button", "check" + (it.done ? " on" : ""), it.done ? "✓" : ""); c.type = "button"; c.setAttribute("aria-label", it.done ? "Not bought" : "Bought");
    c.onclick = () => saveShop(shop.map((x) => x.id === it.id ? { ...x, done: !x.done } : x));
    const g = el("div", "grow"); g.append(el("div", "what", it.name));
    const price = el("input", "sh-price"); price.type = "number"; price.inputMode = "decimal"; price.min = "0"; price.placeholder = "KSh"; price.value = it.price || ""; price.setAttribute("aria-label", `Price of ${it.name}`);
    price.onchange = () => saveShop(shop.map((x) => x.id === it.id ? { ...x, price: parseFloat(price.value) || 0 } : x));
    price.addEventListener("input", () => { clearTimeout(price._tm); price._tm = setTimeout(() => { if (shop.find((x) => x.id === it.id)) { const s = shop.map((x) => x.id === it.id ? { ...x, price: parseFloat(price.value) || 0 } : x); shop = s; setDoc(settingsRef("shopping"), { items: s }, { merge: true }).catch(() => {}); } }, 1200); });
    const del = el("button", "del", "×"); del.type = "button"; del.setAttribute("aria-label", "Remove");
    del.onclick = () => saveShop(shop.filter((x) => x.id !== it.id));
    li.append(c, g, price, del); ul.append(li);
  }
  $("sh-empty").hidden = shop.length > 0;
  const ticked = shop.filter((x) => x.done), cost = ticked.reduce((t, x) => t + (+x.price || 0), 0);
  const b = $("sh-tospent"); b.hidden = !ticked.length;
  b.textContent = cost ? `🧾 Add ${ticked.length} bought to Spent (${KSH(cost)})` : `🧾 Add ${ticked.length} bought to Spent`;
  $("sh-clear").hidden = !ticked.length; $("sh-share").hidden = !shop.some((x) => !x.done);
}
function saveShop(items) { shop = items; renderShopping(); return setDoc(settingsRef("shopping"), { items }, { merge: true }).catch((e) => fail(e, "Couldn't save")); }
$("sh-add").addEventListener("submit", (e) => {
  e.preventDefault(); if (!shop) return;
  const name = $("sh-name").value.trim().slice(0, 60); if (!name) return;
  saveShop([...shop, { id: rid(8), name, price: parseFloat($("sh-price").value) || 0, done: false, ts: Date.now() }]);
  $("sh-add").reset(); $("sh-name").focus();
});
$("sh-clear").onclick = () => saveShop(shop.filter((x) => !x.done));
$("sh-done").onclick = () => {
  if (!shop) return;
  const prices = {}; for (const inp of $("sh-list").querySelectorAll(".sh-price")) prices[inp.closest("li").dataset.id] = parseFloat(inp.value) || 0;
  document.activeElement?.blur();
  saveShop(shop.map((x) => x.id in prices ? { ...x, price: prices[x.id] } : x)).then(() => toast("Shopping list saved 🛒"));
};
$("sh-tospent").onclick = async () => {
  const ticked = shop.filter((x) => x.done);
  const noPrice = ticked.filter((x) => !(+x.price > 0));
  if (noPrice.length) {
    const v = prompt(`How much did you pay in total for: ${noPrice.map((x) => x.name).join(", ")}? (KSh)`); if (v == null) return;
    const n = parseFloat(String(v).replace(/[^0-9.]/g, "")) || 0;
    if (n) ticked.push({ name: noPrice.map((x) => x.name).join(", "), price: n, merged: true });
  }
  const day = isoDay(), month = monthKey();
  try {
    const b = writeBatch(db);
    for (const x of ticked.filter((x) => +x.price > 0 && (x.merged || !noPrice.includes(x)))) b.set(doc(collection(db, "users", uid, "spend")), { what: x.name, amount: +x.price, day, month, cat: guessCat(x.name) === "other" ? "shopping" : guessCat(x.name), ts: Date.now() });
    await b.commit();
    await saveShop(shop.filter((x) => !x.done));
    toast("Added to Spent ✓ and cleared from the list");
  } catch (e) { fail(e, "Couldn't add to Spent"); }
};
$("sh-share").onclick = async () => {
  try {
    const items = shop.filter((x) => !x.done).map((x) => ({ name: x.name, price: +x.price || 0 }));
    const ref = await addDoc(collection(db, "shares"), { kind: "list", title: "Shopping list", items, by: uid, byName: myName(), ts: Date.now() });
    const link = `${location.origin}/?l=${ref.id}`;
    const msg = `🛒 Shopping list\n${items.map((x) => "• " + x.name).join("\n")}\n\nTick it off here: ${link}`;
    $("share-link").textContent = link;
    $("share-wa").href = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    $("share-copy").onclick = async () => { try { await navigator.clipboard.writeText(msg); toast("List copied"); } catch { toast(link, 7000); } };
    $("share-more").hidden = !navigator.share;
    $("share-more").onclick = () => navigator.share({ title: "Shopping list", text: msg }).catch(() => {});
    openSheet("share-sheet");
  } catch (e) { fail(e, "Couldn't make the link"); }
};
let pendingList = params.get("l");
async function showList(id) {
  show("screen-list");
  let ticks = {}; try { ticks = JSON.parse(localStorage.getItem("fl-list-" + id) || "{}"); } catch {}
  try {
    const s = await getDoc(doc(db, "shares", id)); if (!s.exists()) throw 0;
    const L = s.data();
    $("sl-from").textContent = L.byName ? `From ${L.byName}` : "A shopping list for you";
    const ul = $("sl-items"); ul.textContent = "";
    (L.items || []).forEach((x, i) => {
      const li = el("li", "item" + (ticks[i] ? " done" : ""));
      const c = el("button", "check" + (ticks[i] ? " on" : ""), ticks[i] ? "✓" : ""); c.type = "button";
      c.onclick = () => { ticks[i] = !ticks[i]; try { localStorage.setItem("fl-list-" + id, JSON.stringify(ticks)); } catch {} li.classList.toggle("done", ticks[i]); c.classList.toggle("on", ticks[i]); c.textContent = ticks[i] ? "✓" : ""; };
      const g = el("div", "grow"); g.append(el("div", "what", x.name));
      li.append(c, g); if (x.price) li.append(el("div", "bud-amt", KSH(x.price))); ul.append(li);
    });
  } catch { $("sl-title").textContent = "This list isn't available"; $("sl-items").textContent = ""; }
}
$("sl-home").onclick = (e) => { e.preventDefault(); pendingList = null; clearParams(); uid ? enterMain() : show("screen-auth"); };

// ---------- chama ----------
let chamas = null;
function chamaTurn(c, mk = monthKey()) {
  const n = (c.members || []).length; if (!n) return null;
  const i = ((monthsBetween(c.start, mk) % n) + n) % n; return { i, name: c.members[i] };
}
function myChamaMonth(c) {
  const me = (c.members || []).findIndex((m) => /^me$/i.test(m.trim())); if (me < 0) return null;
  for (let k = 0; k < c.members.length + 1; k++) { const m = shiftMonth(monthKey(), k); if (chamaTurn(c, m)?.i === me && monthsBetween(c.start, m) >= 0) return m; }
  return null;
}
function renderChama() {
  watchSetting("chama", (d) => { chamas = d.items || []; if (finTab === "chama") renderChama(); });
  const box = $("ch-list"); if (!chamas) return; box.textContent = "";
  const mk = monthKey();
  for (const c of chamas) {
    const card = el("div", "mn-card");
    const n = c.members.length, pot = (+c.amount || 0) * n, turn = chamaTurn(c), mine = myChamaMonth(c);
    const paidMonths = Object.keys(c.paid || {}).filter((m) => c.paid[m]);
    const top = el("div", "mn-top"); const mid = el("div", "grow");
    mid.append(el("div", "what", c.name), el("div", "meta", `${KSH(c.amount)} each month · ${n} members · pot ${KSH(pot)}`));
    top.append(el("span", "sav-ic", "🤝"), mid); card.append(top);
    const info = el("div", "ch-info");
    const tl = el("div"); tl.innerHTML = `This month (${esc(monthName(mk))}): ${monthsBetween(c.start, mk) < 0 ? "not started yet" : `<b>${esc(turn.name)}</b> receives`}`; info.append(tl);
    if (mine) { const k = monthsBetween(mk, mine); info.append(el("div", "ch-mine", k === 0 ? `🎉 It's your turn this month: you receive ${KSH(pot)}` : `🎯 Your turn: ${monthName(mine)} (in ${k} month${k > 1 ? "s" : ""}) · you receive ${KSH(pot)}`)); }
    else info.append(el("div", "meta", "Add \"Me\" to the members list to see when you receive."));
    info.append(el("div", "meta", `You've put in ${KSH(paidMonths.length * (+c.amount || 0))} so far (${paidMonths.length} month${paidMonths.length === 1 ? "" : "s"})`));
    card.append(info);
    const paid = !!c.paid?.[mk];
    const pr = el("div", "ch-pay" + (paid ? " on" : ""));
    const chk = el("button", "check" + (paid ? " on" : ""), paid ? "✓" : ""); chk.type = "button";
    chk.onclick = async () => {
      const now = !paid; await saveChamas(chamas.map((x) => x.id === c.id ? { ...x, paid: { ...(x.paid || {}), [mk]: now } } : x));
      if (now && confirm(`Add ${KSH(c.amount)} for ${c.name} to Spent?`)) addDoc(collection(db, "users", uid, "spend"), { what: `Chama: ${c.name}`, amount: +c.amount, day: isoDay(), month: mk, cat: "bills", ts: Date.now() }).then(() => toast("Added to Spent")).catch(() => {});
    };
    pr.append(chk, el("span", "", paid ? `Paid my ${KSH(c.amount)} for ${monthName(mk)}` : `Not paid my ${KSH(c.amount)} for ${monthName(mk)} yet`)); card.append(pr);
    const rot = el("details", "ch-rot"); rot.append(el("summary", "", "Rotation order"));
    const ol = el("ol");
    c.members.forEach((m, i) => { const li = el("li", turn && i === turn.i ? "on" : "", `${m} — ${monthName(shiftMonth(c.start, i + Math.floor(Math.max(0, monthsBetween(c.start, mk)) / n) * n))}`); ol.append(li); });
    rot.append(ol); card.append(rot);
    const acts = el("div", "vis-acts");
    const e1 = el("button", "chip-btn", "✏️ Edit"); e1.type = "button"; e1.onclick = () => editChama(c);
    const e2 = el("button", "chip-btn danger", "🗑"); e2.type = "button"; e2.onclick = () => confirmBox(`Delete ${c.name}?`, "Its record goes too.", "Delete", () => saveChamas(chamas.filter((x) => x.id !== c.id)));
    acts.append(e1, e2); card.append(acts);
    box.append(card);
  }
  $("ch-empty").hidden = chamas.length > 0;
}
function saveChamas(items) { chamas = items; renderChama(); return setDoc(settingsRef("chama"), { items }, { merge: true }).catch((e) => fail(e, "Couldn't save")); }
function editChama(c) {
  const name = prompt("Chama name", c?.name || ""); if (!name?.trim()) return;
  const amt = prompt("How much does each person put in every month? (KSh)", c?.amount || ""); if (amt == null) return;
  const members = prompt("Members in the order they receive, separated by commas.\nWrite Me for yourself.\ne.g. Jane, Me, Wanjiru, Akinyi", (c?.members || []).join(", ")); if (members == null) return;
  const start = prompt("Which month did the first person receive? (YYYY-MM)", c?.start || monthKey()); if (start == null) return;
  const list = members.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 40);
  if (!list.length) { toast("Add at least one member"); return; }
  const st = /^\d{4}-\d{2}$/.test(start.trim()) ? start.trim() : monthKey();
  const x = { ...(c || { id: rid(8), paid: {}, ts: Date.now() }), name: name.trim().slice(0, 40), amount: parseFloat(String(amt).replace(/[^0-9.]/g, "")) || 0, members: list, start: st };
  saveChamas(c ? chamas.map((y) => y.id === c.id ? x : y) : [...chamas, x]).then(() => toast("Chama saved 🤝"));
}
$("ch-add").onclick = () => { if (chamas) editChama(null); };

// ---------- money people owe me ----------
let owed = null, owUnsub = null, owForm = null;
const owCol = () => collection(db, "users", uid, "owed");
const owLeft = (o) => Math.max(0, (+o.amount || 0) - (o.paid || []).reduce((t, p) => t + (+p.amount || 0), 0));
function renderOwed() {
  if (!owUnsub && uid) owUnsub = onSnapshot(owCol(), (s) => { owed = s.docs.map((d) => ({ id: d.id, ...d.data() })); if (finTab === "owed") renderOwed(); if (view === "today") renderToday(); }, (e) => console.error(e));
  const box = $("ow-list"); if (!owed) return;
  if (box.contains(document.activeElement) && document.activeElement.matches("input")) return;
  box.textContent = "";
  const open = owed.filter((o) => owLeft(o) > 0).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const closed = owed.filter((o) => owLeft(o) <= 0).sort((a, b) => b.ts - a.ts).slice(0, 10);
  const total = open.reduce((t, o) => t + owLeft(o), 0);
  $("ow-total").textContent = KSH(total); $("ow-count").textContent = open.length ? `${open.length} ${open.length === 1 ? "person" : "people"}` : "All paid up 🎉";
  for (const o of [...open, ...closed]) {
    const left = owLeft(o), card = el("div", "mn-card" + (left ? "" : " ow-done"));
    const top = el("div", "mn-top"), mid = el("div", "grow");
    const days = Math.round((Date.now() - new Date((o.date || isoDay()) + "T12:00")) / 864e5);
    mid.append(el("div", "what", o.name), el("div", "meta", `${o.what ? o.what + " · " : ""}lent ${fmtShort(o.date || isoDay())}${left && days > 0 ? ` · ${days} day${days > 1 ? "s" : ""} ago` : ""}${o.remind ? ` · reminder ${fmtShort(o.remind)}` : ""}`));
    top.append(el("span", "sav-ic", left ? "💸" : "✅"), mid, el("div", "mn-bal" + (left ? " neg" : ""), left ? KSH(left) : "Paid"));
    card.append(top);
    if ((o.paid || []).length) card.append(el("div", "meta ow-paid", `Paid back: ${o.paid.map((p) => `${KSH(p.amount)} on ${fmtShort(p.day)}`).join(" · ")} · of ${KSH(o.amount)}`));
    if (left) {
      const acts = el("div", "vis-acts");
      const btn = (t, f, cls) => { const b = el("button", "chip-btn" + (cls ? " " + cls : ""), t); b.type = "button"; b.onclick = f; return b; };
      const msg = `Hi ${o.name.split(" ")[0]} 😊 just a gentle reminder about the KSh ${Math.round(left).toLocaleString("en-KE")}${o.what ? ` for ${o.what}` : ""}. When do you think you can send it? Thank you!`;
      const wa = el("a", "chip-btn in", "💬 Nudge"); wa.href = o.phone ? `https://wa.me/${o.phone.replace(/\D/g, "").replace(/^0/, "254")}?text=${encodeURIComponent(msg)}` : `https://wa.me/?text=${encodeURIComponent(msg)}`; wa.target = "_blank"; wa.rel = "noopener";
      acts.append(wa,
        btn("✓ They paid", () => { owForm = o.id; renderOwed(); setTimeout(() => box.querySelector(".mn-form input")?.focus(), 30); }),
        btn("⏰ Remind me", () => {
          const v = prompt("Remind me to follow up on (YYYY-MM-DD)", o.remind || addDays(isoDay(), 7)); if (!v) return;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { toast("Use a date like " + addDays(isoDay(), 7)); return; }
          updateDoc(doc(owCol(), o.id), { remind: v }).then(() => { schedOwed({ ...o, remind: v }); toast(mySub ? "I'll remind you ⏰" : "Saved. Turn on notifications in Me to get it."); }).catch((e) => fail(e, "Couldn't save"));
        }),
        btn("✏️", () => editOwed(o)),
        btn("🗑", () => confirmBox(`Delete ${o.name}'s record?`, "", "Delete", () => { unsched([`ow-${o.id}`]); return deleteDoc(doc(owCol(), o.id)); }), "danger"));
      card.append(acts);
      if (owForm === o.id) {
        const f = el("form", "mn-form in"), amt = el("input"); amt.type = "number"; amt.inputMode = "decimal"; amt.min = "0"; amt.step = "any"; amt.value = left; amt.required = true;
        const to = el("select"); to.append(Object.assign(el("option", "", "Received as cash / not into an account"), { value: "" }));
        for (const a of accounts || []) to.append(Object.assign(el("option", "", `Received into ${a.label}`), { value: a.id }));
        const ok = el("button", "btn primary", "Save"); ok.type = "submit";
        const no = el("button", "btn", "Cancel"); no.type = "button"; no.onclick = () => { owForm = null; document.activeElement?.blur(); renderOwed(); };
        f.append(el("div", "mn-form-l", `How much did ${o.name} pay back?`), amt, to, ok, no);
        f.onsubmit = async (e) => {
          e.preventDefault(); const v = parseFloat(amt.value); if (!(v > 0)) return; owForm = null; document.activeElement?.blur();
          try {
            await updateDoc(doc(owCol(), o.id), { paid: [...(o.paid || []), { amount: v, day: isoDay() }] });
            if (to.value) await addDoc(txCol(), { acc: to.value, type: "in", amount: v, note: `${o.name} paid back`, day: isoDay(), ts: Date.now() });
            if (v >= left) unsched([`ow-${o.id}`]);
            toast(v >= left ? `${o.name} has paid it all 🎉` : `${KSH(left - v)} still to come`);
          } catch (err) { fail(err, "Couldn't save"); }
        };
        card.append(f);
      }
    }
    box.append(card);
  }
  $("ow-empty").hidden = owed.length > 0;
}
function editOwed(o) {
  const name = prompt("Who owes you?", o?.name || ""); if (!name?.trim()) return;
  const amt = prompt("How much? (KSh)", o?.amount || ""); if (amt == null) return;
  const what = prompt("What for? (optional)", o?.what || ""); if (what == null) return;
  const phone = prompt("Their phone number for WhatsApp nudges (optional), e.g. 0712345678", o?.phone || ""); if (phone == null) return;
  const data = { name: name.trim().slice(0, 50), amount: parseFloat(String(amt).replace(/[^0-9.]/g, "")) || 0, what: what.trim().slice(0, 80), phone: phone.trim().slice(0, 20) };
  if (!data.amount) { toast("Type an amount, like 2000"); return; }
  (o ? updateDoc(doc(owCol(), o.id), data) : addDoc(owCol(), { ...data, date: isoDay(), paid: [], ts: Date.now() })).then(() => toast(o ? "Saved" : "Added. Tap ⏰ to get a follow-up reminder.")).catch((e) => fail(e, "Couldn't save"));
}
$("ow-add").onclick = () => { if (owed) { watchMoney(); editOwed(null); } };
function schedOwed(o) {
  if (!o.remind) return; const t = new Date(o.remind + "T09:00").getTime();
  sched(`ow-${o.id}`, t, "none", { title: "💸 Follow up on money owed", body: `${o.name} still owes you ${KSH(owLeft(o))}${o.what ? ` (${o.what})` : ""}. Open Flourish to send a nudge.`, tag: `ow-${o.id}` });
}

// ---------- subscriptions ----------
let subsList = null;
const SB_EVERY = { weekly: ["Every week", 52 / 12], monthly: ["Every month", 1], yearly: ["Every year", 1 / 12] };
function nextRenew(s) {   // roll the saved date forward to the next renewal from today
  let d = s.next || isoDay(); const step = (x) => { const t = new Date(x + "T12:00"); if (s.every === "weekly") t.setDate(t.getDate() + 7); else if (s.every === "yearly") t.setFullYear(t.getFullYear() + 1); else t.setMonth(t.getMonth() + 1); return isoDay(t); };
  let guard = 0; while (d < isoDay() && guard++ < 500) d = step(d); return d;
}
function renderSubs() {
  watchSetting("subs", (d) => { subsList = d.items || []; if (finTab === "subs") renderSubs(); });
  const ul = $("sb-list"); if (!subsList) return; ul.textContent = "";
  const list = subsList.map((s) => ({ ...s, n: nextRenew(s) })).sort((a, b) => a.n.localeCompare(b.n));
  const month = list.reduce((t, s) => t + (+s.amount || 0) * (SB_EVERY[s.every] || SB_EVERY.monthly)[1], 0);
  $("sb-total").textContent = `${KSH(month)} / month`; $("sb-year").textContent = list.length ? `About ${KSH(month * 12)} a year · ${list.length} subscription${list.length > 1 ? "s" : ""}` : "";
  for (const s of list) {
    const li = el("li", "item"), days = daysTo(new Date(s.n + "T00:00"));
    const g = el("div", "grow clickable"); g.title = "Tap to edit"; g.onclick = () => editSub(s);
    g.append(el("div", "what", s.name), el("div", "meta", `${(SB_EVERY[s.every] || SB_EVERY.monthly)[0]} · renews ${days === 0 ? "today" : days === 1 ? "tomorrow" : `${fmtShort(s.n)} (in ${days} days)`}`));
    const del = el("button", "del", "×"); del.type = "button"; del.setAttribute("aria-label", "Delete");
    del.onclick = () => confirmBox(`Remove ${s.name}?`, "Its renewal reminder stops too.", "Remove", () => { unsched([`sb-${s.id}`]); return saveSubs(subsList.filter((x) => x.id !== s.id)); });
    li.append(el("span", "sav-ic", "📺"), g, el("div", "bud-amt" + (days <= 3 ? " soon" : ""), KSH(s.amount)), del); ul.append(li);
  }
  $("sb-empty").hidden = subsList.length > 0;
}
function saveSubs(items) { subsList = items; renderSubs(); return setDoc(settingsRef("subs"), { items }, { merge: true }).catch((e) => fail(e, "Couldn't save")); }
function editSub(s) {
  const name = prompt("Subscription name, e.g. Netflix, Safaricom data, Gym", s?.name || ""); if (!name?.trim()) return;
  const amt = prompt("How much each time? (KSh)", s?.amount || ""); if (amt == null) return;
  const ev = prompt("How often? Type: month, week or year", s ? { weekly: "week", monthly: "month", yearly: "year" }[s.every] : "month"); if (ev == null) return;
  const nx = prompt("Next renewal date (YYYY-MM-DD)", s ? nextRenew(s) : addDays(isoDay(), 30)); if (nx == null) return;
  const every = /week/i.test(ev) ? "weekly" : /year/i.test(ev) ? "yearly" : "monthly";
  const x = { ...(s || { id: rid(8), ts: Date.now() }), name: name.trim().slice(0, 40), amount: parseFloat(String(amt).replace(/[^0-9.]/g, "")) || 0, every, next: /^\d{4}-\d{2}-\d{2}$/.test(nx.trim()) ? nx.trim() : isoDay() };
  delete x.n;
  saveSubs(s ? subsList.map((y) => y.id === s.id ? x : y) : [...subsList, x]).then(() => { schedSub(x); toast(mySub ? "Saved. You'll get a reminder the day before it renews." : "Saved"); });
}
$("sb-add").onclick = () => { if (subsList) editSub(null); };
function schedSub(s) {
  const n = nextRenew(s); let t = new Date(addDays(n, -1) + "T09:00").getTime();
  if (t <= Date.now()) { const s2 = { ...s, next: addDays(n, 1) }; t = new Date(addDays(nextRenew(s2), -1) + "T09:00").getTime(); }
  sched(`sb-${s.id}`, t, s.every, { title: "📺 Renews tomorrow", body: `${s.name} — ${KSH(s.amount)} renews tomorrow. Cancel today if you don't need it.`, tag: `sb-${s.id}` });
}

// ---------- journal ----------
let jrToday = null, jrUnsub = null, jrList = null, jrLook = null, jrDay = null, jrTimer = null;
const jrRef = (d = isoDay()) => doc(db, "users", uid, "journal", d);
function startJournal() {
  if (!uid || (jrUnsub && jrDay === isoDay())) return;
  jrUnsub?.(); jrDay = isoDay(); jrToday = null;   // a new day gets a fresh page
  jrUnsub = onSnapshot(jrRef(jrDay), (s) => { jrToday = s.exists() ? s.data().text || "" : ""; paintJournal(); }, (e) => console.error(e));
  const d = new Date(); d.setMonth(d.getMonth() - 1); const lm = isoDay(d); const ly = new Date(); ly.setFullYear(ly.getFullYear() - 1);
  Promise.all([getDoc(jrRef(lm)), getDoc(jrRef(isoDay(ly)))]).then(([a, b]) => { jrLook = { month: a.exists() ? a.data().text : "", year: b.exists() ? b.data().text : "" }; paintJournal(); }).catch(() => {});
}
function jrStatus(t) { document.querySelectorAll(".jr-status").forEach((s) => (s.textContent = t)); }
function saveJournal(text, quiet) {
  clearTimeout(jrTimer); startJournal();
  const v = String(text || "").trim().slice(0, 500); jrToday = v;
  jrStatus("Saving…");
  for (const id of ["td-journal", "jr-today"]) if ($(id).value.trim() !== v && document.activeElement !== $(id)) $(id).value = v;
  return setDoc(jrRef(jrDay || isoDay()), { text: v, ts: Date.now() }, { merge: true })
    .then(() => { jrStatus("Saved ✓"); if (!quiet) toast("Saved to your journal 📓"); if (lifeTab === "journal" && view === "life") renderJournal(); })
    .catch((e) => { jrStatus("Not saved"); fail(e, "Couldn't save"); });
}
function paintJournal() {
  for (const id of ["td-journal", "jr-today"]) { const t = $(id); if (document.activeElement !== t && !t.dataset.dictating && jrToday != null) t.value = jrToday; }
  const lk = $("td-look");
  const parts = [];
  if (jrLook?.month) parts.push(`<b>A month ago you wrote:</b> ${esc(jrLook.month)}`);
  if (jrLook?.year) parts.push(`<b>A year ago today:</b> ${esc(jrLook.year)}`);
  lk.hidden = !parts.length; lk.innerHTML = parts.join("<br>");
}
for (const id of ["td-journal", "jr-today"]) {
  const t = $(id);
  t.addEventListener("input", () => { jrStatus("Typing…"); clearTimeout(jrTimer); jrTimer = setTimeout(() => saveJournal(t.value, true), 1500); });   // saves on its own as you type
  t.addEventListener("blur", () => { if (t.value.trim() !== (jrToday || "")) saveJournal(t.value, true); });
}
for (const b of document.querySelectorAll(".jr-save")) b.onclick = () => { const t = $(b.dataset.for); saveJournal(t.value); t.blur(); };
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && jrTimer) { const t = ["td-journal", "jr-today"].map($).find((x) => x.value.trim() !== (jrToday || "")); if (t) saveJournal(t.value, true); } });
async function renderJournal() {
  startJournal(); paintJournal();
  try {
    const s = await getDocs(collection(db, "users", uid, "journal"));
    jrList = s.docs.map((d) => ({ day: d.id, ...d.data() })).filter((x) => x.text).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 120);
  } catch (e) { console.error(e); return; }
  const ul = $("jr-list"); ul.textContent = "";
  for (const j of jrList.filter((j) => j.day !== isoDay())) {
    const li = el("li", "item jr-item"); const g = el("div", "grow");
    g.append(el("div", "meta", new Date(j.day + "T12:00").toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" })), el("div", "jr-text", j.text));
    li.append(g); ul.append(li);
  }
  $("jr-empty").hidden = jrList.length > 0;
}

// ---------- year in review ----------
async function showYearReview(Y = (new Date().getMonth() === 0 && new Date().getDate() <= 15) ? new Date().getFullYear() - 1 : new Date().getFullYear()) {
  openInfo(`✨ My ${Y} in review`, "<p class='muted'>Adding up your year…</p>");
  watchAllBudgets(); watchMoney(); startExtras();
  try {
    const sp = (await getDocs(query(collection(db, "users", uid, "spend"), where("month", ">=", `${Y}-01`), where("month", "<=", `${Y}-12`)))).docs.map((d) => d.data());
    const jr = (await getDocs(collection(db, "users", uid, "journal"))).docs.filter((d) => d.id.startsWith(`${Y}-`)).length;
    const months = Object.keys(allBudgets).filter((m) => m.startsWith(`${Y}-`));
    const income = months.reduce((t, m) => t + (+allBudgets[m].income || 0), 0);
    const spent = sp.reduce((t, x) => t + (+x.amount || 0), 0);
    const saved = moneyTx.filter((t) => t.id.startsWith(`bud-${Y}-`)).reduce((t, x) => t + (+x.amount || 0), 0);
    const cats = {}; for (const x of sp) { const k = catOf(x); cats[k] = (cats[k] || 0) + (+x.amount || 0); }
    const topCat = Object.entries(cats).sort((a, b) => b[1] - a[1])[0];
    const byMonth = {}; for (const x of sp) byMonth[x.month] = (byMonth[x.month] || 0) + (+x.amount || 0);
    const bigM = Object.entries(byMonth).sort((a, b) => b[1] - a[1])[0];
    const habitDays = (habits || []).reduce((t, h) => t + (h.days || []).filter((d) => d.startsWith(`${Y}-`)).length, 0);
    const best = (habits || []).map((h) => { const s = new Set(h.days || []); let best = 0, cur = 0; for (let d = new Date(Y, 0, 1); d.getFullYear() === Y; d.setDate(d.getDate() + 1)) { if (s.has(isoDay(d))) { cur++; best = Math.max(best, cur); } else cur = 0; } return { name: h.name, best }; }).sort((a, b) => b.best - a.best)[0];
    const goalsDone = goals.filter((g) => g.doneAt && new Date(g.doneAt).getFullYear() === Y).length;
    const remsDone = reminders.filter((r) => r.done && new Date(r.at).getFullYear() === Y).length;
    const tiles = [["💰", "Income", KSH(income)], ["🧾", "Spent", KSH(spent)], ["🏦", "Saved (deposited)", KSH(saved)], ["✅", "Goals done", goalsDone], ["🔁", "Habit ticks", habitDays], ["📓", "Journal days", jr]];
    const lines = [
      topCat && `🍲 Most of your spending went to <b>${esc(catInfo(topCat[0])[2])}</b> (${KSH(topCat[1])}).`,
      bigM && `📅 Your biggest spending month was <b>${esc(monthName(bigM[0]))}</b> (${KSH(bigM[1])}).`,
      best?.best && `🔥 Longest habit streak: <b>${best.best} days</b> of ${esc(best.name)}.`,
      remsDone && `⏰ You ticked off <b>${remsDone}</b> reminders.`,
      income && `👛 You kept <b>${Math.max(0, Math.round(((income - spent) / income) * 100))}%</b> of your income after spending.`,
    ].filter(Boolean);
    $("info-body").innerHTML = `<div class="sum-grid yr-grid">${tiles.map(([i, l, v]) => `<div class="sum-tile"><span class="ic">${i}</span><span class="l">${l}</span><b>${v}</b></div>`).join("")}</div><ul class="yr-lines">${lines.map((l) => `<li>${l}</li>`).join("")}</ul><p class="muted small">Here's to an even better ${Y + 1} ${gEmoji()}</p>`;
  } catch (e) { console.error(e); $("info-body").innerHTML = "<p class='muted'>Couldn't add it up right now. Try again in a moment.</p>"; }
}
$("sum-year").onclick = () => showYearReview(new Date(sumMonth + "-01T12:00").getFullYear());

// ---------- weekly recap ----------
async function weekRecap() {
  startExtras(); watchMoney();
  const end = new Date(), start = new Date(); start.setDate(start.getDate() - 6);
  const days = lastDays(7), from = days[0];
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  const sp = (await Promise.all(months.map((m) => spendFor(m)))).flat().filter((x) => x.day >= from);
  const spent = sp.reduce((t, x) => t + (+x.amount || 0), 0);
  const cats = {}; for (const x of sp) { const k = catOf(x); cats[k] = (cats[k] || 0) + (+x.amount || 0); }
  const top = Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const hab = (habits || []).map((h) => ({ name: h.name, n: days.filter((d) => (h.days || []).includes(d)).length }));
  let three = 0, threeDone = 0;
  try { const cks = await Promise.all(days.map((d) => getDoc(ckRef(d)))); for (const c of cks) if (c.exists()) for (const t of c.data().three || []) if (t.t) { three++; if (t.done) threeDone++; } } catch {}
  const owedBack = moneyTx.reduce((t, x) => t + owedOf(x), 0);
  const range = `${fmtShort(from)} – ${fmtShort(isoDay())}`;
  const textLines = [`Flourish weekly recap (${range})`, "", `Spent: ${KSH(spent)}`, ...top.map(([k, v]) => `  ${catInfo(k)[2]}: ${KSH(v)}`), "", "Habits:", ...(hab.length ? hab.map((h) => `  ${h.name}: ${h.n}/7 days`) : ["  (none yet)"]), "", `My 3 things: ${threeDone} of ${three} done`, owedBack ? `Still to pay back: ${KSH(owedBack)}` : "", accounts ? `In my accounts: ${KSH(accounts.reduce((t, a) => t + balOf(a), 0))}` : ""].filter((x) => x !== "");
  const html = `<p class="muted">${range}</p>
    <div class="sum-grid"><div class="sum-tile"><span class="ic">🧾</span><span class="l">Spent this week</span><b>${KSH(spent)}</b></div><div class="sum-tile"><span class="ic">☀️</span><span class="l">3 things done</span><b>${threeDone} / ${three}</b></div></div>
    ${top.length ? `<h3 class="yr-h">Where it went</h3><ul class="yr-lines">${top.map(([k, v]) => `<li>${catInfo(k)[1]} ${esc(catInfo(k)[2])}: <b>${KSH(v)}</b></li>`).join("")}</ul>` : ""}
    <h3 class="yr-h">Habits</h3><ul class="yr-lines">${hab.length ? hab.map((h) => `<li>${esc(h.name)}: <b>${h.n}/7</b> days ${h.n === 7 ? "🔥" : ""}</li>`).join("") : "<li>No habits yet</li>"}</ul>
    ${owedBack ? `<p>↩ Still to pay back: <b>${KSH(owedBack)}</b></p>` : ""}`;
  openInfo("📊 My week", html, { subject: `My Flourish week · ${range}`, body: textLines.join("\n") });
}
$("wk-now").onclick = () => weekRecap();
function schedWeekly() {
  if (!checkPrefs.weekly) { unsched(["weekly"]); return; }
  const d = new Date(); d.setHours(18, 0, 0, 0); d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 7);
  sched("weekly", d.getTime(), "weekly", { title: "📊 Your week in Flourish", body: "Your weekly recap is ready: spending, habits and your 3 things. Tap to see it.", tag: "weekly", url: "/?recap=1" });
}
$("wk-on").onchange = async (e) => {
  checkPrefs.weekly = e.target.checked;
  await setDoc(doc(db, "users", uid, "settings", "checkin"), { weekly: e.target.checked }, { merge: true }).catch((err) => fail(err, "Couldn't save"));
  schedWeekly(); toast(e.target.checked ? (mySub ? "Weekly recap on: Sundays at 6pm 📊" : "Saved. Turn on notifications below to get it.") : "Weekly recap off");
};
let wantRecap = params.get("recap") === "1", wantHabits = params.get("go") === "habits";
navigator.serviceWorker?.addEventListener("message", (e) => { const u = String(e.data?.openUrl || ""); if (!uid) return; if (u.includes("recap=1")) weekRecap(); else if (u.includes("go=habits")) { lifeTab = "habits"; setView("life"); } });

// ---------- app lock (4-digit PIN) ----------
let lockCfg = null, unlocked = false, pinBuf = "", pinMode = "enter", pinFirst = "", hiddenAt = 0;
try { unlocked = sessionStorage.getItem("fl-unlocked") === "1"; } catch {}
async function pinHash(pin, salt) { const b = await crypto.subtle.digest("SHA-256", te.encode(salt + ":" + pin + ":flourish")); return b64u.enc(b); }
function watchLock() { watchSetting("lock", (d) => { lockCfg = d.hash ? d : null; paintLockStatus(); maybeLock(); }); }
function paintLockStatus() { $("lk-status").textContent = lockCfg ? "🔒 On. Flourish asks for your PIN when you open it, and after 3 minutes away." : "Lock Flourish with a 4-digit PIN so nobody can open your finances."; $("lk-set").textContent = lockCfg ? "Change PIN" : "Set a PIN"; $("lk-off").hidden = !lockCfg; }
function maybeLock() { if (lockCfg && !unlocked && uid) openLock("enter"); }
function openLock(mode) {
  pinMode = mode; pinBuf = ""; pinFirst = "";
  $("lock-title").textContent = { enter: "Enter your PIN", new: "Choose a 4-digit PIN", confirm: "Type it again" }[mode];
  $("lock-forgot").hidden = mode !== "enter";
  $("lock").classList.toggle("setting", mode !== "enter");
  $("lock").hidden = false; paintDots();
}
function paintDots(bad) { const dots = $("lock-dots").children; for (let i = 0; i < 4; i++) dots[i].classList.toggle("on", i < pinBuf.length); $("lock-dots").classList.toggle("bad", !!bad); }
async function pinKey(k) {
  if (k === "del") { pinBuf = pinBuf.slice(0, -1); return paintDots(); }
  if (k === "x") { if (pinMode !== "enter") { $("lock").hidden = true; } return; }
  if (pinBuf.length >= 4) return; pinBuf += k; paintDots();
  if (pinBuf.length < 4) return;
  if (pinMode === "enter") {
    if (await pinHash(pinBuf, lockCfg.salt) === lockCfg.hash) { unlocked = true; try { sessionStorage.setItem("fl-unlocked", "1"); } catch {} $("lock").hidden = true; }
    else { paintDots(true); navigator.vibrate?.(150); setTimeout(() => { pinBuf = ""; paintDots(); }, 450); }
  } else if (pinMode === "new") { pinFirst = pinBuf; pinBuf = ""; pinMode = "confirm"; $("lock-title").textContent = "Type it again"; setTimeout(paintDots, 150); }
  else if (pinMode === "confirm") {
    if (pinBuf !== pinFirst) { paintDots(true); toast("The PINs didn't match. Try again."); setTimeout(() => openLock("new"), 450); return; }
    const salt = rid(12), hash = await pinHash(pinBuf, salt);
    await setDoc(settingsRef("lock"), { hash, salt, ts: Date.now() }).catch((e) => fail(e, "Couldn't save"));
    unlocked = true; try { sessionStorage.setItem("fl-unlocked", "1"); } catch {}
    $("lock").hidden = true; toast("App lock is on 🔒");
  }
}
(function buildPad() {
  const pad = $("lock-pad");
  for (const k of ["1", "2", "3", "4", "5", "6", "7", "8", "9", "x", "0", "del"]) {
    const b = el("button", "lock-key" + (k === "x" || k === "del" ? " fn" : ""), k === "del" ? "⌫" : k === "x" ? "Cancel" : k); b.type = "button";
    if (k === "x") b.classList.add("only-set");
    b.onclick = () => pinKey(k); pad.append(b);
  }
  document.addEventListener("keydown", (e) => { if ($("lock").hidden) return; if (/^\d$/.test(e.key)) pinKey(e.key); else if (e.key === "Backspace") pinKey("del"); });
})();
$("lk-set").onclick = () => openLock("new");
$("lk-off").onclick = () => confirmBox("Turn off the app lock?", "Anyone with your phone could open Flourish.", "Turn off", async () => { await deleteDoc(settingsRef("lock")).catch((e) => fail(e, "Couldn't turn it off")); toast("App lock off"); });
$("lock-forgot").onclick = () => confirmBox("Forgot your PIN?", "Sign out, then sign in again with your email and password. That unlocks Flourish, and you can set a new PIN in Me.", "Sign out", async () => { try { sessionStorage.setItem("fl-unlocked", "1"); } catch {} await signOut(auth); location.href = "/"; });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") hiddenAt = Date.now();
  else if (lockCfg && hiddenAt && Date.now() - hiddenAt > 3 * 60e3) { unlocked = false; try { sessionStorage.removeItem("fl-unlocked"); } catch {} maybeLock(); }
});

// hook the newer features into Today and the schedule
function renderTodayMore() {
  startJournal(); paintJournal();
  const now = new Date(), m = now.getMonth(), d = now.getDate();
  const showRev = (m === 11 && d >= 15) || (m === 0 && d <= 15);
  const rb = $("td-review"); rb.hidden = !showRev;
  if (showRev) { const Y = m === 11 ? now.getFullYear() : now.getFullYear() - 1; rb.textContent = `✨ Your ${Y} in review is ready — tap to see it`; rb.onclick = () => showYearReview(Y); }
}
async function syncMoreJobs() {
  try {
    const s = await getDoc(settingsRef("subs")); for (const x of (s.exists() && s.data().items) || []) schedSub(x);
    const o = await getDocs(owCol()); for (const d of o.docs) { const x = { id: d.id, ...d.data() }; if (owLeft(x) > 0 && x.remind && x.remind >= isoDay()) schedOwed(x); }
    schedWeekly(); syncLifeJobs(); syncProjectJobs();
  } catch (e) { console.error(e); }
}

if (pendingList) showList(pendingList);

// ---------- woman / man style, and inviting friends ----------
const GSTYLE = { f: { color: "rose", font: "soft", mode: "auto" }, m: { color: "navy", font: "modern", mode: "auto" } };
const gEmoji = () => (me?.gender || pendingGender) === "m" ? "🌿" : "🌸";
let pendingGender = null, askedGender = false;
for (const b of document.querySelectorAll("#gender-wrap [data-g]")) b.onclick = () => {
  pendingGender = b.dataset.g;
  document.querySelectorAll("#gender-wrap [data-g]").forEach((x) => x.classList.toggle("on", x === b));
  LOOK.apply({ ...LOOK.get(), ...GSTYLE[pendingGender] });   // preview the style right away
};
async function setGender(g, restyle) {
  if (!uid) return;
  await updateDoc(doc(db, "users", uid), { gender: g }).catch((e) => fail(e, "Couldn't save"));
  if (restyle) saveLook(GSTYLE[g]);
  if (view === "today") renderToday();
}
for (const b of document.querySelectorAll("[data-pickg]")) b.onclick = () => { closeSheets(); setGender(b.dataset.pickg, false); toast("Saved. Change colours and font any time in Me."); };
for (const b of document.querySelectorAll("#me-gender [data-g]")) b.onclick = () => { setGender(b.dataset.g, true); toast(b.dataset.g === "m" ? "Man's style on 🌿" : "Woman's style on 🌸"); };
$("invite-btn").onclick = async () => {
  const link = "https://myflourish.pages.dev", who = (myName() || "").split(" ")[0];
  const msg = `Hi! I use Flourish to keep my money, budget, habits, reminders and notes in one place. It's free 🙂\n\nGet your own here: ${link}\nTap "Create account". Your data is private, only you can see it.${who && who !== "Someone" ? `\n\n— ${who}` : ""}`;
  if (navigator.share) { try { await navigator.share({ title: "Flourish", text: msg }); return; } catch (e) { if (e.name === "AbortError") return; } }
  window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank", "noopener");
};

// ---------- hide / show amounts (privacy blur) ----------
const EYE_OPEN = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_SHUT = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 3l18 18M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a9.9 9.9 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
const eyePref = () => { try { return localStorage.getItem("fl-hide-open") !== "0"; } catch { return true; } };
function setHidden(on) {
  document.documentElement.classList.toggle("hide-money", on);
  const b = $("eye"); b.innerHTML = on ? EYE_SHUT : EYE_OPEN;
  b.setAttribute("aria-label", on ? "Show amounts" : "Hide amounts"); b.classList.toggle("on", on);
}
setHidden(eyePref());
$("eye").onclick = () => setHidden(!document.documentElement.classList.contains("hide-money"));
$("eye-open").checked = eyePref();
$("eye-open").onchange = (e) => { try { localStorage.setItem("fl-hide-open", e.target.checked ? "1" : "0"); } catch {} toast(e.target.checked ? "Amounts will be hidden each time you open Flourish" : "Amounts will show when you open Flourish"); };
// tapping a blurred amount shows them all
document.addEventListener("click", (e) => {
  if (!document.documentElement.classList.contains("hide-money")) return;
  if (e.target.closest?.(".money")) { e.preventDefault(); e.stopPropagation(); setHidden(false); }
}, true);
// hide again after 3 minutes away
let eyeAway = 0;
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") eyeAway = Date.now(); else if (eyeAway && Date.now() - eyeAway > 3 * 60e3 && eyePref()) setHidden(true); });
// wrap every "KSh 1,234" on screen in <span class="money"> so it can be blurred
const MONEY_RE = /[−-]?\s?(?:KSh|USh|TSh|RWF|ZAR|GH₵|₦|£|€|\$)\s?[−-]?\d[\d,]*(?:\.\d+)?(?:\s?\/\s?month)?/g;
const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "OPTION", "SELECT", "TITLE"]);
function wrapMoney(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => {
    const p = n.parentElement; if (!p || SKIP.has(p.tagName) || p.closest(".money")) return NodeFilter.FILTER_REJECT;
    MONEY_RE.lastIndex = 0; return MONEY_RE.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
  } });
  const hits = []; while (w.nextNode()) hits.push(w.currentNode);
  for (const n of hits) {
    const t = n.nodeValue, f = document.createDocumentFragment(); let last = 0; MONEY_RE.lastIndex = 0; let m;
    while ((m = MONEY_RE.exec(t))) { if (m.index > last) f.append(t.slice(last, m.index)); const s = document.createElement("span"); s.className = "money"; s.textContent = m[0]; f.append(s); last = m.index + m[0].length; }
    if (last < t.length) f.append(t.slice(last));
    if (f.childNodes.length > 1) { const box = document.createElement("span"); box.className = "mtxt"; box.append(f); n.replaceWith(box); }   // keep the line together inside flex rows
    else n.replaceWith(f);
  }
}
wrapMoney(document.body);
new MutationObserver((muts) => {
  for (const m of muts) {
    if (m.type === "characterData") { if (m.target.parentElement && !m.target.parentElement.closest(".money")) wrapMoney(m.target.parentElement); continue; }
    for (const n of m.addedNodes) if (n.nodeType === 1 ? !n.classList?.contains("money") : n.nodeType === 3) wrapMoney(n.nodeType === 3 ? (n.parentElement || document.body) : n);
  }
}).observe(document.body, { childList: true, subtree: true, characterData: true });

// ---------- side panel on / off ----------
function setSide(show) {
  $("screen-main").classList.toggle("no-side", !show); $("side-show").hidden = show;
  try { localStorage.setItem("fl-side", show ? "1" : "0"); } catch {}
}
try { setSide(localStorage.getItem("fl-side") !== "0"); } catch { setSide(true); }
$("side-hide").onclick = () => setSide(false);
$("side-hide").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSide(false); } };
$("side-show").onclick = () => setSide(true);

// ---------- Life tab: documents, wishlist, focus timer, cycle ----------
let lifeTab = "habits";
const LIFE_BOX = { habits: "habit-box", journal: "journal-box", people: "people-box", focus: "life-focus", cycle: "life-cycle", docs: "life-docs" };
for (const b of document.querySelectorAll("[data-life]")) b.onclick = () => { lifeTab = b.dataset.life; renderLife(); };
function renderLife() {
  const isF = me?.gender === "f";
  $("life-cycle-btn").hidden = !isF;
  if (!LIFE_BOX[lifeTab] || (lifeTab === "cycle" && !isF)) lifeTab = "habits";
  for (const b of document.querySelectorAll("[data-life]")) b.classList.toggle("on", b.dataset.life === lifeTab);
  for (const [t, id] of Object.entries(LIFE_BOX)) $(id).hidden = t !== lifeTab;
  document.querySelector(`[data-life="${lifeTab}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  ({ habits: renderHabits, journal: renderJournal, people: renderPeople, focus: renderFocus, cycle: renderCycle, docs: renderDocs })[lifeTab]();
}
const lifeLab = (t, inp) => { const w = el("label", "mn-fld"); w.append(el("span", "", t), inp); return w; };
const daysUntil = (iso) => daysTo(new Date(iso + "T00:00"));

// ---- documents & renewals ----
let docsList = null, dcEdit = null;
const DC_KINDS = [["🪪", "ID"], ["🛂", "Passport"], ["🚗", "Driving licence"], ["🛡️", "Insurance"], ["🔧", "Car service"], ["🧾", "KRA / tax"], ["🏥", "Health cover"], ["📄", "Other"]];
function renderDocs() {
  watchSetting("docs", (d) => { docsList = d.items || []; if (view === "life" && lifeTab === "docs") renderDocs(); });
  if (!docsList) return;
  const wrap = $("dc-form-wrap"); if (wrap.contains(document.activeElement) && document.activeElement.matches("input, select")) return;
  const ul = $("dc-list"); ul.textContent = "";
  for (const d of [...docsList].sort((a, b) => (a.expires || "9").localeCompare(b.expires || "9"))) {
    const n = daysUntil(d.expires), li = el("li", "item dc-row" + (n < 0 ? " dc-bad" : n <= 30 ? " dc-soon" : ""));
    const g = el("div", "grow clickable"); g.title = "Tap to edit"; g.onclick = () => { dcEdit = d.id; renderDocs(); };
    const st = el("span", "dc-st", n < 0 ? `Expired ${-n} day${n === -1 ? "" : "s"} ago` : n === 0 ? "Expires today" : n <= 60 ? `${n} days left` : n < 730 ? `${Math.round(n / 30)} months left` : `${(n / 365).toFixed(1)} years left`);
    const meta = el("div", "meta"); meta.append(st, ` · ${new Date(d.expires + "T12:00").toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}${d.note ? " · " + d.note : ""}`);
    g.append(el("div", "what", d.name), meta);
    li.append(el("span", "sav-ic", d.icon || "📄"), g); ul.append(li);
  }
  $("dc-empty").hidden = docsList.length > 0;
  wrap.textContent = "";
  if (dcEdit) wrap.append(docForm(dcEdit === "new" ? null : docsList.find((x) => x.id === dcEdit)));
  $("dc-add").hidden = !!dcEdit;
}
function docForm(d) {
  const f = el("form", "mn-form dc-form");
  const kind = el("select"); for (const [i, l] of DC_KINDS) kind.append(Object.assign(el("option", "", `${i} ${l}`), { value: i, selected: (d?.icon || "🪪") === i }));
  const name = el("input"); name.value = d?.name || ""; name.placeholder = "e.g. My passport, Car insurance (KDA 123)"; name.maxLength = 60; name.required = true;
  kind.onchange = () => { if (!name.value || DC_KINDS.some(([, l]) => l === name.value)) name.value = DC_KINDS.find(([i]) => i === kind.value)[1]; };
  const exp = el("input"); exp.type = "date"; exp.required = true; exp.value = d?.expires || "";
  const note = el("input"); note.value = d?.note || ""; note.maxLength = 80; note.placeholder = "e.g. renew at eCitizen (optional)";
  const ok = el("button", "btn primary", "Save"); ok.type = "submit";
  const no = el("button", "btn", "Cancel"); no.type = "button"; no.onclick = () => { dcEdit = null; document.activeElement?.blur(); renderDocs(); };
  f.append(el("div", "mn-form-l", d ? "✏️ Edit" : "📄 New document or renewal"), lifeLab("Type", kind), lifeLab("Name", name), lifeLab("Expires / due on", exp), lifeLab("Note", note), ok, no);
  if (d) { const del = el("button", "btn danger", "🗑 Delete"); del.type = "button"; del.onclick = () => confirmBox(`Delete ${d.name}?`, "Its reminders stop too.", "Delete", async () => { dcEdit = null; unsched([`doc-${d.id}-30`, `doc-${d.id}-7`]); await setDoc(settingsRef("docs"), { items: docsList.filter((x) => x.id !== d.id) }, { merge: true }); }); f.append(del); }
  f.onsubmit = async (e) => {
    e.preventDefault(); document.activeElement?.blur();
    const x = { ...(d || { id: rid(8), ts: Date.now() }), icon: kind.value, name: name.value.trim().slice(0, 60), expires: exp.value, note: note.value.trim().slice(0, 80) };
    const items = d ? docsList.map((y) => y.id === d.id ? x : y) : [...docsList, x];
    dcEdit = null; docsList = items; renderDocs();
    await setDoc(settingsRef("docs"), { items }, { merge: true }).catch((err) => fail(err, "Couldn't save"));
    schedDoc(x); toast(mySub ? "Saved. You'll get reminders a month and a week before 📄" : "Saved");
  };
  setTimeout(() => name.focus(), 30);
  return f;
}
$("dc-add").onclick = () => { if (docsList) { dcEdit = "new"; renderDocs(); } };
function schedDoc(d) {
  for (const k of [30, 7]) {
    const t = new Date(addDays(d.expires, -k) + "T09:00").getTime();
    if (t > Date.now()) sched(`doc-${d.id}-${k}`, t, "none", { title: `${d.icon || "📄"} ${d.name} expires in ${k === 30 ? "a month" : "a week"}`, body: `It expires on ${new Date(d.expires + "T12:00").toLocaleDateString([], { day: "numeric", month: "long" })}. Start the renewal now.${d.note ? " " + d.note : ""}`, tag: `doc-${d.id}` });
    else unsched([`doc-${d.id}-${k}`]);
  }
}

// ---- wishlist ----
let wishList = null, wsEdit = null, wsAdd = null;
function renderWish() {
  watchSetting("wish", (d) => { wishList = d.items || []; if (view === "goals" && glist === "wish") renderWish(); });
  if (!wishList) return;
  const box = $("ws-list"); if (box.contains(document.activeElement) && document.activeElement.matches("input")) return;
  if ($("ws-form-wrap").contains(document.activeElement) && document.activeElement.matches("input")) return;
  box.textContent = "";
  const list = [...wishList].sort((a, b) => (!!a.bought - !!b.bought) || a.ts - b.ts);
  for (const w of list) {
    const price = +w.price || 0, saved = Math.min(+w.saved || 0, price || Infinity), left = Math.max(0, price - saved), pct = price ? Math.round((saved / price) * 100) : 0;
    const card = el("div", "mn-card ws-card" + (w.bought ? " ws-bought" : ""));
    const top = el("div", "mn-top"), mid = el("div", "grow"); mid.append(el("div", "what", w.name), el("div", "meta", w.bought ? `🎉 Bought ${w.bought !== true ? fmtShort(w.bought) : ""}` : `${KSH(saved)} saved of ${KSH(price)}`));
    top.append(el("span", "sav-ic", w.bought ? "🎉" : "🎁"), mid, el("div", "mn-bal", KSH(price))); card.append(top);
    if (!w.bought) {
      const bar = el("div", "sum-bar"); const fs = el("span"); fs.style.width = pct + "%"; bar.append(fs); card.append(bar);
      let when = "";
      if (!left) when = "✅ You have enough — go get it!";
      else if (+w.monthly > 0) { const m = Math.ceil(left / w.monthly), by = shiftMonth(monthKey(), m); when = `Putting aside ${KSH(w.monthly)} a month, you'll have it by ${monthName(by)} (${m} month${m > 1 ? "s" : ""})`; }
      else when = `${KSH(left)} to go · set a monthly amount to see when you'll have it`;
      card.append(el("div", "meta", `${pct}% · ${when}`));
      const acts = el("div", "vis-acts");
      const btn = (t, f, cls) => { const b = el("button", "chip-btn" + (cls ? " " + cls : ""), t); b.type = "button"; b.onclick = f; return b; };
      acts.append(btn("＋ Put aside", () => { wsAdd = w.id; wsEdit = null; renderWish(); setTimeout(() => box.querySelector(".ws-addf input")?.focus(), 30); }, "in"),
        btn("✏️ Edit", () => { wsEdit = w.id; wsAdd = null; renderWish(); }),
        btn("🎉 Bought it", () => confirmBox(`Bought ${w.name}?`, "Nice! It moves to the bottom of your list.", "Yes, bought", async () => {
          await saveWish(wishList.map((x) => x.id === w.id ? { ...x, bought: isoDay() } : x));
          if (confirm(`Add ${KSH(price)} for ${w.name} to Spent?`)) addDoc(collection(db, "users", uid, "spend"), { what: w.name, amount: price, day: isoDay(), month: monthKey(), cat: guessCat(w.name) === "other" ? "shopping" : guessCat(w.name), ts: Date.now() }).then(() => toast("Added to Spent")).catch(() => {});
        })),
        btn("🗑", () => confirmBox(`Remove ${w.name}?`, "", "Remove", () => saveWish(wishList.filter((x) => x.id !== w.id))), "danger"));
      card.append(acts);
      if (wsAdd === w.id) {
        const f = el("form", "mn-form in ws-addf"), amt = el("input"); amt.type = "number"; amt.inputMode = "decimal"; amt.min = "0"; amt.step = "any"; amt.placeholder = "KSh"; amt.required = true;
        const ok = el("button", "btn primary", "Add"); ok.type = "submit";
        const no = el("button", "btn", "Cancel"); no.type = "button"; no.onclick = () => { wsAdd = null; document.activeElement?.blur(); renderWish(); };
        f.append(el("div", "mn-form-l", `How much did you put aside for ${w.name}?`), amt, ok, no);
        f.onsubmit = (e) => { e.preventDefault(); const v = parseFloat(amt.value); if (!(v > 0)) return; wsAdd = null; document.activeElement?.blur(); saveWish(wishList.map((x) => x.id === w.id ? { ...x, saved: (+x.saved || 0) + v } : x)).then(() => toast(saved + v >= price ? "🎉 You have enough for it!" : `+${KSH(v)} towards ${w.name}`)); };
        card.append(f);
      }
    } else {
      const acts = el("div", "vis-acts"); const del = el("button", "chip-btn danger", "🗑 Remove"); del.type = "button"; del.onclick = () => saveWish(wishList.filter((x) => x.id !== w.id)); acts.append(del); card.append(acts);
    }
    if (wsEdit === w.id) card.append(wishForm(w));
    box.append(card);
  }
  $("ws-empty").hidden = wishList.length > 0;
  $("ws-form-wrap").textContent = ""; if (wsEdit === "new") $("ws-form-wrap").append(wishForm(null));
  $("ws-add").hidden = wsEdit === "new";
}
function saveWish(items) { wishList = items; renderWish(); return setDoc(settingsRef("wish"), { items }, { merge: true }).catch((e) => fail(e, "Couldn't save")); }
function wishForm(w) {
  const f = el("form", "mn-form");
  const num = (v, ph) => { const i = el("input"); i.type = "number"; i.inputMode = "decimal"; i.min = "0"; i.step = "any"; i.value = v || ""; i.placeholder = ph; return i; };
  const name = el("input"); name.value = w?.name || ""; name.maxLength = 60; name.required = true; name.placeholder = "e.g. New phone";
  const price = num(w?.price, "e.g. 45000"); price.required = true;
  const saved = num(w?.saved, "0"), monthly = num(w?.monthly, "e.g. 5000");
  const ok = el("button", "btn primary", "Save"); ok.type = "submit";
  const no = el("button", "btn", "Cancel"); no.type = "button"; no.onclick = () => { wsEdit = null; document.activeElement?.blur(); renderWish(); };
  f.append(el("div", "mn-form-l", w ? "✏️ Edit" : "🎁 Something I'm saving for"), lifeLab("What", name), lifeLab("Price (KSh)", price), lifeLab("Already saved (KSh)", saved), lifeLab("I'll put aside each month (KSh)", monthly), ok, no);
  f.onsubmit = (e) => {
    e.preventDefault(); document.activeElement?.blur();
    const x = { ...(w || { id: rid(8), ts: Date.now() }), name: name.value.trim().slice(0, 60), price: parseFloat(price.value) || 0, saved: parseFloat(saved.value) || 0, monthly: parseFloat(monthly.value) || 0 };
    wsEdit = null; saveWish(w ? wishList.map((y) => y.id === w.id ? x : y) : [...wishList, x]).then(() => toast("Saved 🎁"));
  };
  setTimeout(() => name.focus(), 30);
  return f;
}
$("ws-add").onclick = () => { if (wishList) { wsEdit = "new"; wsAdd = null; renderWish(); } };

// ---- focus timer ----
let fcState = null, fcTick = null, fcDays = {};
try { fcState = JSON.parse(localStorage.getItem("fl-focus") || "null"); } catch {}
const fcSave = () => { try { localStorage.setItem("fl-focus", JSON.stringify(fcState)); } catch {} };
const fcRef = (d) => doc(db, "users", uid, "focus", d);
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
function fcChime() { try { const c = new (window.AudioContext || window.webkitAudioContext)(); [0, .25, .5].forEach((t, i) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = [660, 880, 990][i]; g.gain.setValueAtTime(.18, c.currentTime + t); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + t + .4); o.connect(g).connect(c.destination); o.start(c.currentTime + t); o.stop(c.currentTime + t + .45); }); } catch {} }
async function fcNotify(title, body) {
  fcChime(); toast(`${title} ${body}`, 6000);
  try { if (Notification.permission === "granted") (await navigator.serviceWorker.ready).showNotification(title, { body, tag: "focus", icon: "/icon-192.png" }); } catch {}
}
async function fcLog(mins, what) {
  const d = isoDay();
  try {
    const s = await getDoc(fcRef(d)), cur = s.exists() ? s.data() : { mins: 0, sessions: [] };
    const sessions = [...(cur.sessions || []), { at: Date.now(), mins, what: what || "" }].slice(-40);
    await setDoc(fcRef(d), { mins: (+cur.mins || 0) + mins, sessions });
    fcDays[d] = { mins: (+cur.mins || 0) + mins, sessions };
  } catch (e) { console.error(e); }
}
function fcStart(mode) {
  const len = mode === "focus" ? +$("fc-len").value : +$("fc-brk").value;
  fcState = { mode, len, end: Date.now() + len * 60e3, what: $("fc-what").value.trim().slice(0, 60) }; fcSave();
  sched("focus", fcState.end, "none", mode === "focus" ? { title: "⏱ Focus done!", body: `${len} minutes done. Take a ${$("fc-brk").value}-minute break.`, tag: "focus" } : { title: "☕ Break over", body: "Ready for another focus round?", tag: "focus" });
  fcRun();
}
function fcStop() { fcState = null; fcSave(); unsched(["focus"]); clearInterval(fcTick); fcTick = null; fcPaint(); }
async function fcCheck() {
  if (!fcState || Date.now() < fcState.end) return;
  const s = fcState; fcState = null; fcSave(); clearInterval(fcTick); fcTick = null;
  if (s.mode === "focus") {
    await fcLog(s.len, s.what);
    if (Date.now() - s.end < 2 * 60e3) { fcNotify("⏱ Focus done!", `Great work. ${$("fc-brk").value}-minute break now.`); fcStart("break"); return; }
  } else if (Date.now() - s.end < 2 * 60e3) fcNotify("☕ Break over", "Ready for another round?");
  if (view === "life" && lifeTab === "focus") renderFocus();
}
function fcRun() { clearInterval(fcTick); fcTick = setInterval(() => { fcCheck(); fcPaint(); }, 1000); fcPaint(); }
function fcPaint() {
  const on = !!fcState;
  $("fc-time").textContent = on ? mmss(fcState.end - Date.now()) : `${$("fc-len").value}:00`;
  $("fc-mode").textContent = on ? (fcState.mode === "focus" ? `Focusing${fcState.what ? ": " + fcState.what : ""}` : "☕ Break") : "Ready to focus";
  $("fc-start").hidden = on; $("fc-stop").hidden = !on;
  $("fc-what").hidden = on; document.querySelector(".fc-lens").hidden = on;
  document.querySelector(".fc-card").classList.toggle("brk", on && fcState.mode === "break");
  document.querySelector(".fc-card").classList.toggle("run", on);
}
$("fc-start").onclick = () => fcStart("focus");
$("fc-stop").onclick = () => confirmBox("Stop the timer?", fcState?.mode === "focus" ? "This round won't be counted." : "", "Stop", fcStop);
$("fc-len").onchange = fcPaint;
async function renderFocus() {
  fcPaint(); if (fcState) fcRun();
  const days = lastDays(7);
  try { const snaps = await Promise.all(days.map((d) => getDoc(fcRef(d)))); snaps.forEach((s, i) => (fcDays[days[i]] = s.exists() ? s.data() : { mins: 0, sessions: [] })); } catch (e) { console.error(e); return; }
  const today = fcDays[isoDay()] || { mins: 0, sessions: [] }, week = days.reduce((t, d) => t + (+fcDays[d]?.mins || 0), 0);
  const hm = (m) => m >= 60 ? `${Math.floor(m / 60)}h ${m % 60 ? (m % 60) + "m" : ""}`.trim() : `${m}m`;
  $("fc-stats").innerHTML = `<div class="sum-tile"><span class="l">Today</span><b>${hm(+today.mins || 0)}</b><span class="cmp">${(today.sessions || []).length} round${(today.sessions || []).length === 1 ? "" : "s"}</span></div><div class="sum-tile"><span class="l">Last 7 days</span><b>${hm(week)}</b><span class="cmp">about ${hm(Math.round(week / 7))} a day</span></div>`;
  const max = Math.max(25, ...days.map((d) => +fcDays[d]?.mins || 0)), wk = $("fc-week"); wk.textContent = "";
  for (const d of days) { const m = +fcDays[d]?.mins || 0, c = el("div", "fc-col"); const bar = el("i"); bar.style.height = Math.round((m / max) * 100) + "%"; bar.title = `${m} min`; c.append(el("span", "", m ? String(m) : ""), bar, el("b", "", new Date(d + "T12:00").toLocaleDateString([], { weekday: "narrow" }))); wk.append(c); }
  const ul = $("fc-log"); ul.textContent = "";
  for (const s of [...(today.sessions || [])].reverse()) { const li = el("li", "item"); const g = el("div", "grow"); g.append(el("div", "what", s.what || "Focus round"), el("div", "meta", new Date(s.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))); li.append(el("span", "sav-ic", "⏱"), g, el("div", "bud-amt", `${s.mins} min`)); ul.append(li); }
}
if (fcState) setTimeout(() => { if (uid) fcCheck().then(() => { if (fcState) fcRun(); }); }, 3000);

// ---- cycle tracker (women only) ----
let cycle = null, cyMonth = monthKey();
function cycStats() {
  const starts = [...(cycle?.starts || [])].sort(), ends = cycle?.ends || {};
  const lens = starts.filter((s) => ends[s]).map((s) => Math.round((new Date(ends[s] + "T12:00") - new Date(s + "T12:00")) / 864e5) + 1).filter((n) => n >= 1 && n <= 12).slice(-6);
  const autoP = lens.length ? Math.round(lens.reduce((a, b) => a + b, 0) / lens.length) : 5, plen = +cycle?.plen || autoP;
  const gaps = []; for (let i = 1; i < starts.length; i++) { const g = Math.round((new Date(starts[i] + "T12:00") - new Date(starts[i - 1] + "T12:00")) / 864e5); if (g >= 18 && g <= 45) gaps.push(g); }
  const recent = gaps.slice(-6), auto = recent.length ? Math.round(recent.reduce((a, b) => a + b, 0) / recent.length) : 28;
  const clen = +cycle?.clen || auto, last = starts[starts.length - 1] || null;
  let next = null; if (last) { next = addDays(last, clen); while (next < isoDay()) next = addDays(next, clen); }
  return { starts, ends, plen, autoP, lens, clen, auto, gaps: recent, last, next };
}
function nextOvulation(st) {   // ovulation is about 14 days before the next period
  if (!st.next) return null;
  let ov = addDays(st.next, -14); if (ov < isoDay()) ov = addDays(ov, st.clen);
  return ov;
}
function dayKind(iso, st) {
  for (const s of st.starts) { if (iso >= s && iso <= (st.ends[s] || addDays(s, st.plen - 1))) return "p"; }
  if (!st.next) return "";
  for (let k = 0; k < 4; k++) {
    const ns = addDays(st.next, k * st.clen);
    if (iso >= ns && iso <= addDays(ns, st.plen - 1)) return "n";
    const ov = addDays(ns, -14); if (iso === ov) return "o"; if (iso >= addDays(ov, -5) && iso <= addDays(ov, 1)) return "f";
  }
  return "";
}
function renderCycle() {
  watchSetting("cycle", (d) => { cycle = d; if (view === "life" && lifeTab === "cycle") renderCycle(); });
  if (!cycle) return;
  const st = cycStats();
  $("cy-date").value ||= isoDay();
  const hero = $("cy-hero");
  if (!st.last) hero.innerHTML = `<b>Log your last period to start</b><span>Pick the day it started and tap the button. Flourish learns your cycle from there.</span>`;
  else {
    const day = Math.round((new Date(isoDay() + "T12:00") - new Date(st.last + "T12:00")) / 864e5) + 1, n = daysUntil(st.next);
    const ended = st.ends[st.last], inPeriod = !ended && day <= st.plen + 3 && day <= 12;
    const ov = nextOvulation(st), no = daysUntil(ov), fertileNow = no >= -1 && no <= 5;
    const cnt = (num, label, when, cls) => `<div class="cy-cnt ${cls}"><b>${num}</b><span>${label}</span><em>${when}</em></div>`;
    const dShort = (iso) => new Date(iso + "T12:00").toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
    hero.innerHTML = `<span class="cy-day">Day ${day} of your cycle</span><b>${inPeriod ? "On your period" : no === 0 ? "Ovulation day (estimate)" : fertileNow ? "Fertile days now (estimate)" : n === 0 ? "Period expected today" : "Your cycle"}</b>${inPeriod ? `<span>Expected to end around ${fmtShort(addDays(st.last, st.plen - 1))}. Tap "My period ended" when it does.</span>` : ""}
      <div class="cy-cnts">${cnt(n === 0 ? "Today" : n, n === 0 ? "period expected" : `day${n === 1 ? "" : "s"} to period`, dShort(st.next), "c-p")}${cnt(no === 0 ? "Today" : no, no === 0 ? "ovulation" : `day${no === 1 ? "" : "s"} to ovulation`, dShort(ov), "c-o")}</div>`;
  }
  // calendar
  $("cy-label").textContent = monthName(cyMonth);
  const cal = $("cy-cal"); cal.textContent = "";
  for (const w of ["M", "T", "W", "T", "F", "S", "S"]) cal.append(el("b", "", w));
  const first = new Date(cyMonth + "-01T12:00"), pad = (first.getDay() + 6) % 7, dim = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  for (let i = 0; i < pad; i++) cal.append(el("span"));
  for (let d = 1; d <= dim; d++) {
    const iso = `${cyMonth}-${String(d).padStart(2, "0")}`, k = dayKind(iso, st);
    const c = el("button", "cy-d" + (k ? " k-" + k : "") + (iso === isoDay() ? " today" : ""), String(d)); c.type = "button";
    c.title = k === "p" ? "Period" : k === "n" ? "Expected period" : k === "f" ? "Likely fertile (estimate)" : "";
    c.onclick = () => { $("cy-date").value = iso; toast(`Picked ${fmtShort(iso)}. Tap "My period started" to log it.`); };
    cal.append(c);
  }
  const onP = !!st.last && !st.ends[st.last] && Math.round((new Date(isoDay() + "T12:00") - new Date(st.last + "T12:00")) / 864e5) < 12;
  $("cy-end").hidden = !onP; $("cy-start").hidden = onP;
  $("cy-plen").value = +cycle.plen || ""; $("cy-plen").placeholder = String(st.autoP); $("cy-clen").value = +cycle.clen || "";
  $("cy-clen").placeholder = String(st.auto);
  $("cy-note").textContent = st.gaps.length ? `Your average cycle is ${st.auto} days (from your last ${st.gaps.length + 1} periods).${cycle.clen ? ` You set it to ${cycle.clen} days.` : ""}` : "Log 2 or more periods and Flourish works out your average cycle. Until then it uses 28 days.";
  const ul = $("cy-hist"); ul.textContent = "";
  for (const s of [...st.starts].reverse().slice(0, 12)) {
    const li = el("li", "item"); const g = el("div", "grow"); g.append(el("div", "what", new Date(s + "T12:00").toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })));
    const i = st.starts.indexOf(s), bits = [];
    if (st.ends[s]) bits.push(`${Math.round((new Date(st.ends[s] + "T12:00") - new Date(s + "T12:00")) / 864e5) + 1}-day period`);
    if (i > 0) bits.push(`${Math.round((new Date(s + "T12:00") - new Date(st.starts[i - 1] + "T12:00")) / 864e5)}-day cycle`);
    if (bits.length) g.append(el("div", "meta", bits.join(" · ")));
    const del = el("button", "del", "×"); del.type = "button"; del.setAttribute("aria-label", "Remove");
    del.onclick = () => { const e2 = { ...st.ends }; delete e2[s]; saveCycle({ starts: st.starts.filter((x) => x !== s), ends: e2 }); };
    li.append(el("span", "sav-ic", "🩸"), g, del); ul.append(li);
  }
}
async function saveCycle(patch) {
  cycle = { ...cycle, ...patch }; renderCycle();
  const { ...full } = cycle; await setDoc(settingsRef("cycle"), full).catch((e) => fail(e, "Couldn't save"));
  schedCycle();
}
$("cy-start").onclick = () => {
  const d = $("cy-date").value || isoDay(); if (d > isoDay()) { toast("Pick today or a past day"); return; }
  const starts = [...new Set([...(cycle?.starts || []), d])].sort().slice(-36);
  saveCycle({ starts }).then(() => toast(`Logged ${fmtShort(d)} 🌸`));
};
function saveCycleSettings(quiet) {
  const p = +$("cy-plen").value, c = +$("cy-clen").value;
  return saveCycle({ plen: p >= 2 && p <= 10 ? p : null, clen: c >= 18 && c <= 45 ? c : null }).then(() => { if (!quiet) { document.activeElement?.blur(); toast("Cycle settings saved 🌸"); } });
}
$("cy-plen").onchange = () => saveCycleSettings(true);
$("cy-clen").onchange = () => saveCycleSettings(true);
$("cy-save").onclick = () => saveCycleSettings(false);
$("cy-end").onclick = () => {
  const st = cycStats(); if (!st.last) return;
  let d = $("cy-date").value || isoDay(); if (d < st.last || d > isoDay()) d = isoDay();
  const n = Math.round((new Date(d + "T12:00") - new Date(st.last + "T12:00")) / 864e5) + 1;
  saveCycle({ ends: { ...st.ends, [st.last]: d } }).then(() => { $("cy-date").value = isoDay(); toast(`Period ended ✓ (${n} day${n === 1 ? "" : "s"})`); });
};
$("cy-prev").onclick = () => { cyMonth = shiftMonth(cyMonth, -1); renderCycle(); };
$("cy-next").onclick = () => { cyMonth = shiftMonth(cyMonth, 1); renderCycle(); };
function schedCycle() {
  if (!cycle || me?.gender !== "f") { unsched(["cycle"]); return; }
  const st = cycStats(); if (!st.next) return;
  let t = new Date(addDays(st.next, -2) + "T09:00").getTime(); if (t <= Date.now()) t = new Date(addDays(addDays(st.next, st.clen), -2) + "T09:00").getTime();
  sched("cycle", t, "none", { title: "🌸 Heads up", body: "Your period may start in about 2 days. Pack what you need.", tag: "cycle" });
}

// ---------- storage meter ----------
$("st-check").onclick = async () => {
  const b = $("st-check"); b.disabled = true; b.textContent = "Checking…";
  const cols = ["accounts", "budget", "checkin", "focus", "goals", "images", "journal", "moneytx", "notes", "owed", "projects", "reminders", "settings", "spend"];
  const names = { images: "Pictures", notes: "Notes", settings: "Settings & lists", spend: "Spent", budget: "Budget", journal: "Journal", reminders: "Reminders", goals: "Goals", moneytx: "Money history", checkin: "Daily check-ins", focus: "Focus log", owed: "Money owed", accounts: "Accounts", projects: "Projects" };
  try {
    const sizes = {}; let total = 0;
    for (const c of cols) { const s = await getDocs(collection(db, "users", uid, c)); const n = s.docs.reduce((t, d) => t + JSON.stringify(d.data()).length + d.id.length + 32, 0); sizes[c] = n; total += n; }
    const me2 = JSON.stringify(me || {}).length; total += me2;
    const mb = total / 1048576, pct = (total / (1024 * 1048576)) * 100;
    const top = Object.entries(sizes).sort((a, b) => b[1] - a[1]).filter(([, v]) => v > 0).slice(0, 3).map(([k, v]) => `${names[k]} ${v >= 1048576 ? (v / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(v / 1024)) + " KB"}`).join(" · ");
    $("st-text").innerHTML = `You're using about <b>${mb < 0.1 ? (total / 1024).toFixed(0) + " KB" : mb.toFixed(1) + " MB"}</b> of the free 1 GB (${pct < 0.1 ? "less than 0.1" : pct.toFixed(1)}%).<br><span class="muted small">Biggest: ${top || "nothing yet"}. ${pct >= 70 ? "⚠️ Getting full: delete old pictures to free space." : "Plenty of room left 👍"}</span>`;
    const bar = $("st-bar"); bar.hidden = false; bar.classList.toggle("warn", pct >= 70); bar.firstElementChild.style.width = Math.max(1, Math.min(100, pct)) + "%";
  } catch (e) { console.error(e); toast("Couldn't check right now"); }
  b.disabled = false; b.textContent = "Check again";
};

async function syncLifeJobs() {
  try {
    const d = await getDoc(settingsRef("docs")); for (const x of (d.exists() && d.data().items) || []) schedDoc(x);
    const c = await getDoc(settingsRef("cycle")); if (c.exists()) { cycle = c.data(); schedCycle(); }
  } catch (e) { console.error(e); }
}

// ---------- projects ----------
let projects = null, pjUnsub = null, pjOpen = null, pjEdit = null;
const pjCol = () => collection(db, "users", uid, "projects");
const PJ_COLORS = ["#7B3F8C", "#2E7BC4", "#2E9E6B", "#E08A2E", "#D9607A", "#5B5BD6", "#0F766E", "#C2410C"];
function watchProjects() {
  if (pjUnsub || !uid) return;
  pjUnsub = onSnapshot(pjCol(), (s) => {
    projects = s.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (view === "goals" && glist === "projects") renderProjects();
    if (view === "today") renderToday();
  }, (e) => console.error(e));
}
const pjProgress = (p) => { const t = p.tasks || [], d = t.filter((x) => x.done).length; return { total: t.length, done: d, pct: t.length ? Math.round((d / t.length) * 100) : 0 }; };
function pjSave(p, patch, msg) { return updateDoc(doc(pjCol(), p.id), { ...patch, updated: Date.now() }).then(() => msg && toast(msg)).catch((e) => fail(e, "Couldn't save")); }
function renderProjects() {
  watchProjects(); if (!projects) return;
  const box = $("pj-list");
  if ((box.contains(document.activeElement) || $("pj-form-wrap").contains(document.activeElement)) && document.activeElement.matches("input, textarea, select")) return;
  const live = projects.filter((p) => !p.complete).sort((a, b) => (a.deadline || "9").localeCompare(b.deadline || "9") || a.ts - b.ts);
  const done = projects.filter((p) => p.complete).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  box.textContent = "";
  for (const p of live) box.append(projectCard(p));
  $("pj-empty").hidden = projects.length > 0;
  $("pj-done-wrap").hidden = !done.length; $("pj-done-sum").textContent = `✅ Completed (${done.length})`;
  const db2 = $("pj-done"); db2.textContent = ""; for (const p of done) db2.append(projectCard(p));
  const fw = $("pj-form-wrap"); fw.textContent = ""; if (pjEdit === "new") fw.append(projectForm(null));
  $("pj-add").hidden = pjEdit === "new";
}
function projectCard(p) {
  const pr = pjProgress(p), open = pjOpen === p.id, color = p.color || PJ_COLORS[0];
  const card = el("div", "mn-card pj-card" + (p.complete ? " pj-complete" : "")); card.style.setProperty("--pj", color);
  const top = el("div", "mn-top pj-top clickable"); top.onclick = () => { pjOpen = open ? null : p.id; pjEdit = null; renderProjects(); };
  const mid = el("div", "grow");
  let due = "";
  if (p.complete) due = `Completed ${p.completedAt ? fmtShort(isoDay(new Date(p.completedAt))) : ""}`;
  else if (p.deadline) { const n = daysUntil(p.deadline); due = n < 0 ? `⚠️ ${-n} day${n === -1 ? "" : "s"} overdue` : n === 0 ? "Due today" : `${n} day${n === 1 ? "" : "s"} left · due ${fmtShort(p.deadline)}`; }
  mid.append(el("div", "what", p.name), el("div", "meta" + (p.deadline && !p.complete && daysUntil(p.deadline) < 0 ? " pj-late" : ""), [pr.total ? `${pr.done}/${pr.total} tasks` : "No tasks yet", due].filter(Boolean).join(" · ")));
  top.append(el("span", "sav-ic pj-ic", p.complete ? "✅" : "📁"), mid, el("div", "pj-pct", `${pr.pct}%`), el("span", "pj-chev", open ? "▴" : "▾"));
  card.append(top);
  const bar = el("div", "sum-bar pj-bar"); const f = el("span"); f.style.width = pr.pct + "%"; bar.append(f); card.append(bar);
  if (!open) return card;
  if (pjEdit === p.id) { card.append(projectForm(p)); return card; }
  if (p.about) card.append(el("div", "pj-about", p.about));
  // tasks
  const ul = el("ul", "list pj-tasks");
  const tasks = [...(p.tasks || [])].sort((a, b) => (a.done - b.done) || (a.due || "9").localeCompare(b.due || "9") || a.ts - b.ts);
  for (const t of tasks) {
    const li = el("li", "item" + (t.done ? " done" : ""));
    const c = el("button", "check" + (t.done ? " on" : ""), t.done ? "✓" : ""); c.type = "button"; c.setAttribute("aria-label", t.done ? "Not done" : "Done");
    c.onclick = () => {
      const nt = (p.tasks || []).map((x) => x.id === t.id ? { ...x, done: !x.done } : x);
      const all = nt.length && nt.every((x) => x.done);
      pjSave(p, { tasks: nt }, !t.done && all ? "All tasks done 🎉 Mark the project complete when you're ready." : null);
    };
    const g = el("div", "grow"); g.append(el("div", "what", t.text));
    if (t.due) { const n = daysUntil(t.due); g.append(el("div", "meta" + (!t.done && n < 0 ? " pj-late" : ""), t.done ? `Due ${fmtShort(t.due)}` : n < 0 ? `Overdue · ${fmtShort(t.due)}` : n === 0 ? "Due today" : n === 1 ? "Due tomorrow" : `Due ${fmtShort(t.due)}`)); }
    const del = el("button", "del", "×"); del.type = "button"; del.setAttribute("aria-label", "Delete task");
    del.onclick = () => pjSave(p, { tasks: (p.tasks || []).filter((x) => x.id !== t.id) });
    li.append(c, g, del); ul.append(li);
  }
  card.append(ul);
  if (!p.complete) {
    const tf = el("form", "row pj-addtask");
    const ti = el("input"); ti.placeholder = "Add a task…"; ti.maxLength = 120; ti.required = true;
    const td = el("input"); td.type = "date"; td.title = "Due date (optional)"; td.setAttribute("aria-label", "Task due date");
    const tb = el("button", "btn primary", "Add"); tb.type = "submit";
    tf.append(ti, td, tb);
    tf.onsubmit = (e) => { e.preventDefault(); const text = ti.value.trim(); if (!text) return; pjSave(p, { tasks: [...(p.tasks || []), { id: rid(8), text: text.slice(0, 120), due: td.value || "", done: false, ts: Date.now() }] }); ti.value = ""; td.value = ""; setTimeout(() => card.querySelector(".pj-addtask input")?.focus(), 80); };
    card.append(tf);
  }
  // notes
  const nb = el("div", "pj-notes");
  const ta = el("textarea"); ta.rows = 3; ta.maxLength = 3000; ta.placeholder = "Notes, links, ideas for this project…"; ta.value = p.notes || "";
  const st = el("span", "muted small", "");
  const saveNotes = (quiet) => { st.textContent = "Saving…"; return pjSave(p, { notes: ta.value.trim() }).then(() => { st.textContent = "Saved ✓"; if (!quiet) { toast("Notes saved 📁"); ta.blur(); } }); };
  ta.addEventListener("input", () => { st.textContent = "Typing…"; clearTimeout(ta._tm); ta._tm = setTimeout(() => saveNotes(true), 1500); });
  const nd = el("button", "btn small primary", "✓ Done"); nd.type = "button"; nd.onclick = () => saveNotes(false);
  const bar2 = el("div", "jr-bar"); bar2.append(st, nd);
  nb.append(el("div", "meta", "📝 Notes"), ta, bar2); card.append(nb);
  // actions
  const acts = el("div", "vis-acts");
  const btn = (t, fn, cls) => { const b = el("button", "chip-btn" + (cls ? " " + cls : ""), t); b.type = "button"; b.onclick = fn; return b; };
  if (!p.complete) acts.append(btn("✅ Mark complete", () => confirmBox(`Complete "${p.name}"?`, pr.total && pr.done < pr.total ? `${pr.total - pr.done} task${pr.total - pr.done === 1 ? " is" : "s are"} still open.` : "Well done!", "Complete", () => { unsched([`pj-${p.id}-7`, `pj-${p.id}-1`]); return pjSave(p, { complete: true, completedAt: Date.now() }, "Project complete 🎉"); }), "in"));
  else acts.append(btn("↩ Reopen", () => { pjSave(p, { complete: false, completedAt: null }); schedProject({ ...p, complete: false }); }));
  acts.append(btn("✏️ Edit", () => { pjEdit = p.id; renderProjects(); }),
    btn("🗑", () => confirmBox(`Delete "${p.name}"?`, "Its tasks and notes go too.", "Delete", () => { pjOpen = null; unsched([`pj-${p.id}-7`, `pj-${p.id}-1`]); return deleteDoc(doc(pjCol(), p.id)); }), "danger"));
  card.append(acts);
  return card;
}
function projectForm(p) {
  const f = el("form", "mn-form");
  const name = el("input"); name.value = p?.name || ""; name.maxLength = 60; name.required = true; name.placeholder = "e.g. Launch Ngao online shop";
  const about = el("textarea"); about.rows = 2; about.maxLength = 400; about.value = p?.about || ""; about.placeholder = "What's it about? What does done look like? (optional)";
  const dl = el("input"); dl.type = "date"; dl.value = p?.deadline || "";
  let color = p?.color || PJ_COLORS[(projects?.length || 0) % PJ_COLORS.length];
  const cols = el("div", "hb-colors");
  for (const c of PJ_COLORS) { const b = el("button", "hb-col" + (c === color ? " on" : "")); b.type = "button"; b.style.background = c; b.setAttribute("aria-label", "Colour"); b.onclick = () => { color = c; cols.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); }; cols.append(b); }
  const ok = el("button", "btn primary", p ? "Save" : "Create project"); ok.type = "submit";
  const no = el("button", "btn", "Cancel"); no.type = "button"; no.onclick = () => { pjEdit = null; document.activeElement?.blur(); renderProjects(); };
  f.append(el("div", "mn-form-l", p ? "✏️ Edit project" : "📁 New project"), lifeLab("Project name", name), lifeLab("About", about), lifeLab("Deadline (optional)", dl), lifeLab("Colour", cols), ok, no);
  f.onsubmit = async (e) => {
    e.preventDefault(); document.activeElement?.blur();
    const data = { name: name.value.trim().slice(0, 60), about: about.value.trim().slice(0, 400), deadline: dl.value || "", color };
    pjEdit = null;
    try {
      if (p) { await pjSave(p, data, "Saved ✓"); schedProject({ ...p, ...data }); }
      else { const ref = await addDoc(pjCol(), { ...data, tasks: [], notes: "", complete: false, ts: Date.now(), updated: Date.now() }); pjOpen = ref.id; schedProject({ id: ref.id, ...data }); toast("Project created. Add your first tasks 📁"); }
    } catch (err) { fail(err, "Couldn't save"); }
    renderProjects();
  };
  setTimeout(() => name.focus(), 30);
  return f;
}
$("pj-add").onclick = () => { if (projects) { pjEdit = "new"; pjOpen = null; renderProjects(); } };
function schedProject(p) {
  if (p.complete || !p.deadline) { unsched([`pj-${p.id}-7`, `pj-${p.id}-1`]); return; }
  for (const k of [7, 1]) {
    const t = new Date(addDays(p.deadline, -k) + "T09:00").getTime();
    if (t > Date.now()) sched(`pj-${p.id}-${k}`, t, "none", { title: `📁 ${p.name}`, body: k === 7 ? `Deadline in a week (${fmtShort(p.deadline)}). Check what's left.` : "Deadline is tomorrow! Finish the last tasks.", tag: `pj-${p.id}` });
    else unsched([`pj-${p.id}-${k}`]);
  }
}
function renderTodayProjects() {
  watchProjects();
  const card = $("td-proj-card"), ul = $("td-proj"); ul.textContent = "";
  const soon = [];
  for (const p of (projects || []).filter((x) => !x.complete)) for (const t of p.tasks || []) if (!t.done && t.due && daysUntil(t.due) <= 2) soon.push({ p, t });
  soon.sort((a, b) => a.t.due.localeCompare(b.t.due));
  card.hidden = !soon.length;
  for (const { p, t } of soon.slice(0, 8)) {
    const li = el("li", "item" + (daysUntil(t.due) <= 0 ? " due" : ""));
    const c = el("button", "check"); c.type = "button"; c.setAttribute("aria-label", "Done");
    c.onclick = () => pjSave(p, { tasks: (p.tasks || []).map((x) => x.id === t.id ? { ...x, done: true } : x) }, "Task done ✓");
    const n = daysUntil(t.due), g = el("div", "grow"); g.append(el("div", "what", t.text), el("div", "meta", `${p.name} · ${n < 0 ? "overdue" : n === 0 ? "due today" : n === 1 ? "due tomorrow" : "due in 2 days"}`));
    li.append(c, g); ul.append(li);
  }
}
async function syncProjectJobs() { try { const s = await getDocs(pjCol()); for (const d of s.docs) schedProject({ id: d.id, ...d.data() }); } catch (e) { console.error(e); } }

// ---------- ✨ Flourish Assistant (Cloudflare Workers AI) ----------
const AI_URL = "https://flourish-ai.carolinekimani346.workers.dev/";
let aiChat = [];
try { aiChat = JSON.parse(sessionStorage.getItem("fl-ai") || "[]"); } catch {}
const aiSave = () => { try { sessionStorage.setItem("fl-ai", JSON.stringify(aiChat.slice(-20))); } catch {} };
const AI_CHIPS = ["☀️ Plan my day", "💰 How's my money this month?", "⏰ What's due this week?", "🔁 How are my habits going?", "💡 Give me a saving tip", "📁 What should I do next on my projects?"];
function aiFmt(t) {   // tiny, safe markdown: **bold**, bullets, line breaks
  return esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/^\s*[-*•]\s+(.*)$/gm, "<li>$1</li>").replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m.replace(/\n/g, "")}</ul>`).replace(/^#+\s*(.*)$/gm, "<b>$1</b>").replace(/\n/g, "<br>");
}
function aiPaint(thinking) {
  const box = $("ai-msgs"); box.textContent = "";
  if (!aiChat.length) {
    const hi = el("div", "ai-msg bot"); hi.innerHTML = `Hi${(myName() || "").split(" ")[0] && myName() !== "Someone" ? " " + esc(myName().split(" ")[0]) : ""}! ${gEmoji()} I'm your Flourish assistant. Ask me about your money, plans, habits or anything else. Pick one below to start.`;
    box.append(hi);
  }
  for (const m of aiChat) { const d = el("div", "ai-msg " + (m.role === "user" ? "me" : "bot")); if (m.role === "user") d.textContent = m.content; else { d.innerHTML = aiFmt(aiStrip(m.content)); const c = aiActCards(m); if (c) d.append(c); } box.append(d); }
  if (thinking) box.append(Object.assign(el("div", "ai-msg bot ai-typing"), { innerHTML: "<i></i><i></i><i></i>" }));
  box.scrollTop = box.scrollHeight;
  const ch = $("ai-chips"); ch.textContent = ""; ch.hidden = aiChat.length > 2;
  for (const c of AI_CHIPS) { const b = el("button", "chip", c); b.type = "button"; b.onclick = () => aiAsk(c.replace(/^\S+\s/, "")); ch.append(b); }
}
async function aiContext() {
  const L = [], sum = (a) => a.reduce((t, x) => t + (+x.amount || 0), 0), now = new Date();
  L.push(`Now: ${now.toLocaleString([], { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" })}. Name: ${myName()}.`);
  try {
    startExtras(); watchMoney(); watchProjects();
    const soon = reminders.filter((r) => !r.done && r.at < Date.now() + 7 * 864e5).sort((a, b) => a.at - b.at).slice(0, 15);
    L.push("REMINDERS (next 7 days): " + (soon.map((r) => `${r.text} @ ${new Date(r.at).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}${r.at < Date.now() ? " (overdue)" : ""}`).join("; ") || "none"));
    const ck = checkin || {}; if (ck.mood || (ck.three || []).some((x) => x.t)) L.push(`TODAY'S 3 THINGS: ${(ck.three || []).filter((x) => x.t).map((x) => `${x.t}${x.done ? " (done)" : ""}`).join("; ") || "not set"}. Mood: ${ck.mood || "not set"}.`);
    const b = tdBud || {}, items = b.items || [];
    if (items.length || b.income) L.push(`BUDGET ${monthName(monthKey())}: income KSh ${+b.income || 0}; planned KSh ${sum(items)}; paid KSh ${sum(items.filter((i) => i.paid))}. Items: ${items.map((i) => `${i.name} KSh ${i.amount}${i.paid ? " paid" : " unpaid"}${i.due ? ` due ${i.due}th` : ""}${i.week ? ` wk${i.week}` : ""}`).join("; ")}. Savings planned: ${JSON.stringify(b.savings || {})}.`);
    if (tdSpend.length) { const cats = {}; for (const x of tdSpend) { const k = catInfo(catOf(x))[2]; cats[k] = (cats[k] || 0) + (+x.amount || 0); } const wk = curWeek(); L.push(`SPENT this month: KSh ${sum(tdSpend)} (this week KSh ${sum(tdSpend.filter((x) => x.day && weekOf(x.day) === wk))}). By category: ${Object.entries(cats).map(([k, v]) => `${k} ${v}`).join(", ")}. Recent: ${[...tdSpend].sort((a, b2) => (b2.day || "").localeCompare(a.day || "")).slice(0, 10).map((x) => `${x.day} ${x.what} ${x.amount}`).join("; ")}.`); }
    if (accounts) L.push(`ACCOUNTS: ${accounts.map((a) => `${a.label}${a.place ? " (" + a.place + ")" : ""} KSh ${balOf(a)}${+a.goal ? ` goal ${a.goal}${a.goalBy ? " by " + a.goalBy : ""}` : ""}`).join("; ")}. To pay back: KSh ${moneyTx.reduce((t, x) => t + owedOf(x), 0)}.`);
    if (habits?.length) L.push(`HABITS: ${habits.filter((x) => !x.archived).map((x) => `${x.name} (${schedLabel(x)}, ${(x.days || []).includes(isoDay()) ? "done today" : dueToday(x) ? "not done today" : "rest day"}, streak ${streakOf(x)})`).join("; ")}.`);
    const og = goals.filter((g) => !gDone(g)); if (og.length) L.push(`GOALS: ${og.slice(0, 25).map((g) => `[${g.list}] ${g.text}`).join("; ")}.`);
    if (goalPrefs.birthday) L.push(`My birthday in ${daysTo(nextBday(goalPrefs.birthday))} days.`);
    const pj = (projects || []).filter((p) => !p.complete);
    if (pj.length) L.push(`PROJECTS: ${pj.map((p) => { const pr = pjProgress(p); return `${p.name} (${pr.done}/${pr.total} tasks${p.deadline ? ", deadline " + p.deadline : ""}; open: ${(p.tasks || []).filter((t) => !t.done).slice(0, 6).map((t) => t.text + (t.due ? " due " + t.due : "")).join(", ")})`; }).join("; ")}.`);
    const bd = (ppl || []).map((p) => ({ n: p.name, d: daysTo(nextBday(p.date)) })).filter((p) => p.d <= 30); if (bd.length) L.push(`BIRTHDAYS SOON: ${bd.map((p) => `${p.n} in ${p.d} days`).join("; ")}.`);
    const nm = shiftMonth(monthKey(), 1);
    const [ws, dc, nb] = await Promise.all([getDoc(settingsRef("wish")), getDoc(settingsRef("docs")), getDoc(budRef(nm))]);
    if (nb.exists()) { const x = nb.data(), it = x.items || []; L.push(`BUDGET ${monthName(nm)} (next month): income KSh ${+x.income || 0}; planned KSh ${sum(it)}; paid KSh ${sum(it.filter((i) => i.paid))}. Items: ${it.map((i) => `${i.name} KSh ${i.amount}${i.paid ? " paid" : " unpaid"}${i.due ? ` due ${i.due}th` : ""}`).join("; ")}. Savings planned: ${JSON.stringify(x.savings || {})}.`); }
    const wl = (ws.exists() && ws.data().items || []).filter((w) => !w.bought); if (wl.length) L.push(`WISHLIST: ${wl.map((w) => `${w.name} KSh ${w.price} (saved ${w.saved || 0})`).join("; ")}.`);
    const dl = (dc.exists() && dc.data().items || []).filter((d) => daysUntil(d.expires) <= 60); if (dl.length) L.push(`DOCUMENTS EXPIRING: ${dl.map((d) => `${d.name} on ${d.expires}`).join("; ")}.`);
    if (me?.gender === "f" && cycle) { const cs = cycStats(); if (cs.next) L.push(`CYCLE: next period around ${cs.next}, ovulation around ${nextOvulation(cs)} (estimates).`); }
  } catch (e) { console.error(e); }
  return L.join("\n").slice(0, 7000);
}
async function aiAsk(text) {
  const q = String(text || "").trim(); if (!q) return;
  aiChat.push({ role: "user", content: q }); aiSave(); aiPaint(true);
  $("ai-in").value = ""; $("ai-send").disabled = true;
  const useData = $("ai-usedata").checked;
  const system = "You are Flourish Assistant, a friendly helper inside the Flourish personal app. The user is in Kenya; money is in " + CUR() + "." + ({ direct: " Style: brief and direct, no small talk, facts and next steps first.", coach: " Style: an upbeat, motivating coach; encourage, celebrate wins and push gently toward action.", friendly: " Style: friendly and warm." }[PREFS.aiStyle || "friendly"]) + (PREFS.lang === "sw" ? " Reply in simple Kiswahili unless the user writes in English." : "") + (PREFS.nick ? " Call the user " + PREFS.nick + "." : "") + " Keep answers short (under 150 words unless asked), warm and practical, with simple words and short bullet points when listing. Use the APP DATA when the question is about the user's own money, plans, habits or day; never invent figures that aren't there, and say so if something isn't in the data. For anything you can't add, tell the user where to tap (tabs: Today, Reminders, Notes, Goals, Finances, Life, Me). You are not a doctor, lawyer or financial adviser: for medical, legal or investment decisions give general information and suggest a professional." + AI_ACT_HELP + "\n\nNow: " + new Date().toLocaleString([], { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" }) + " (" + isoDay() + ").\n\n" + (useData ? "APP DATA:\n" + await aiContext() : "The user chose not to share their app data. Answer generally.");
  try {
    const r = await fetch(AI_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ system, messages: aiChat.slice(-10).map((m) => ({ role: m.role, content: m.content })) }) });
    const j = await r.json().catch(() => ({}));
    const msg = j.reply || (r.status === 429 ? "You've asked a lot this hour 😊 Give me a little break and try again soon." : "Sorry, I'm resting right now (I might have reached today's free limit). Try again later.");
    aiChat.push({ role: "assistant", content: msg });
  } catch { aiChat.push({ role: "assistant", content: "I couldn't connect. Check your internet and try again." }); }
  aiSave(); $("ai-send").disabled = false; aiPaint(false);
}
$("ai-fab").onclick = () => { closeSheets(); openSheet("ai-sheet"); aiPaint(false); setTimeout(() => $("ai-in").focus(), 50); };
$("ai-form").addEventListener("submit", (e) => { e.preventDefault(); aiAsk($("ai-in").value); });
$("ai-in").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); aiAsk($("ai-in").value); } });
$("ai-in").addEventListener("input", (e) => { e.target.style.height = "auto"; e.target.style.height = Math.min(120, e.target.scrollHeight) + "px"; });
$("ai-clear").onclick = () => { aiChat = []; aiSave(); aiPaint(false); };
try { $("ai-usedata").checked = localStorage.getItem("fl-ai-data") !== "0"; } catch {}
$("ai-usedata").onchange = (e) => { try { localStorage.setItem("fl-ai-data", e.target.checked ? "1" : "0"); } catch {} };

// ---------- M-Pesa SMS paste ----------
const tcase = (s) => String(s || "").trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const mNum = (s) => parseFloat(String(s || "").replace(/,/g, "")) || 0;
function parseMpesa(txt) {
  const src = String(txt || "").replace(/\s+/g, " ").trim(); if (!src) return [];
  const parts = src.split(/(?=\b[A-Z0-9]{10}\s+Confirmed)/i).filter((p) => /ksh/i.test(p));
  const out = [];
  for (const p of parts) {
    const code = (p.match(/\b([A-Z0-9]{10})\s+Confirmed/i) || [])[1] || "";
    const am = p.match(/Ksh\s?([\d,]+(?:\.\d{1,2})?)/i); if (!am) continue;
    const amount = mNum(am[1]);
    const dm = p.match(/on (\d{1,2})\/(\d{1,2})\/(\d{2,4})/i);
    const day = dm ? `${dm[3].length === 2 ? "20" + dm[3] : dm[3]}-${pad(+dm[2])}-${pad(+dm[1])}` : isoDay();
    const fee = mNum((p.match(/Transaction cost,?\s*Ksh\s?([\d,]+(?:\.\d{1,2})?)/i) || [])[1]);
    let kind = "out", what = "", m;
    if ((m = p.match(/received Ksh\s?[\d,.]+ from (.+?)(?:\s+(?:0|\+?254)\d{9})?\s+on \d/i))) { kind = "in"; what = `From ${tcase(m[1])}`; }
    else if ((m = p.match(/sent to (.+?)(\s+for account\s+\S+)?(\s+(?:0|\+?254)\d{9})?\.?\s+on \d/i))) what = m[3] && !m[2] ? `Sent to ${tcase(m[1])}` : tcase(m[1]);
    else if ((m = p.match(/paid to (.+?)\.?\s+on \d/i))) what = tcase(m[1]);
    else if (/of airtime/i.test(p)) what = "Airtime";
    else if ((m = p.match(/Withdraw Ksh\s?[\d,.]+ from (.+?)\s*New/i))) { kind = "cash"; what = "Cash withdrawal"; }
    else if (/fuliza/i.test(p)) continue;
    else what = "M-Pesa payment";
    what = what.replace(/\.$/, "").slice(0, 80);
    out.push({ code, amount, fee, day, kind, what, cat: kind === "out" ? guessCat(what) : "other", pick: kind !== "cash" });
  }
  return out;
}
let mpItems = [];
function openMpesa() {
  closeSheets(); $("mp-text").value = ""; mpItems = []; paintMpesa(); openSheet("mp-sheet");
  setTimeout(() => $("mp-text").focus(), 60);
  navigator.clipboard?.readText?.().then((t) => { if (/ksh/i.test(t || "") && /confirmed|received/i.test(t) && !$("mp-text").value) { $("mp-text").value = t; mpRead(); } }).catch(() => {});
}
function mpRead() {
  mpItems = parseMpesa($("mp-text").value);
  if (!mpItems.length) toast("I couldn't find an M-Pesa message there. Copy the whole SMS and paste it.");
  paintMpesa();
}
function paintMpesa() {
  const box = $("mp-list"); box.textContent = "";
  $("mp-save").hidden = !mpItems.length;
  mpItems.forEach((x, i) => {
    const row = el("div", "mp-row" + (x.kind !== "out" ? " in" : ""));
    const ck = el("input"); ck.type = "checkbox"; ck.checked = x.pick; ck.onchange = () => (x.pick = ck.checked);
    const w = el("input"); w.value = x.what; w.maxLength = 80; w.oninput = () => (x.what = w.value);
    const a = el("input"); a.type = "number"; a.inputMode = "decimal"; a.value = x.amount; a.oninput = () => (x.amount = mNum(a.value));
    const top = el("label", "mp-top"); top.append(ck, el("span", "mp-k", x.kind === "in" ? "💰 Money in" : x.kind === "cash" ? "🏧 Withdrawal" : "💸 Spent"), el("span", "muted small", fmtShort(x.day) + (x.fee ? ` · fee ${KSH(x.fee)}` : "")));
    const fl = el("div", "mp-fl"); fl.append(w, a);
    if (x.kind === "out") { const c = el("select"); c.append(...CATS.map(([k, ic, n]) => Object.assign(el("option", null, `${ic} ${n}`), { value: k }))); c.value = x.cat; c.onchange = () => (x.cat = c.value); fl.append(c); }
    else if (x.kind === "in") {
      const c = el("select"); c.append(Object.assign(el("option", null, "Don't add to an account"), { value: "" }));
      for (const ac of accounts || []) c.append(Object.assign(el("option", null, `Put into ${ac.label}`), { value: ac.id }));
      const mp = (accounts || []).find((ac) => ac.kind === "mpesa"); x.acc = x.acc ?? (mp?.id || ""); c.value = x.acc; c.onchange = () => (x.acc = c.value); fl.append(c);
      if (!x.acc) x.pick = false; ck.checked = x.pick;
    }
    row.append(top, fl); box.append(row);
    void i;
  });
}
$("mp-read").onclick = mpRead;
$("mp-text").addEventListener("paste", () => setTimeout(mpRead, 30));
$("mp-save").onclick = async () => {
  const pick = mpItems.filter((x) => x.pick && x.amount > 0); if (!pick.length) { toast("Tick at least one"); return; }
  let added = 0, dup = 0;
  try {
    for (const x of pick) {
      const id = "mp-" + (x.code || `${x.day}-${Math.round(x.amount)}-${x.what.replace(/\W/g, "").slice(0, 12)}`);
      if (x.kind === "in" || x.kind === "cash") {
        if (x.kind === "in" && !x.acc) continue;
        const acc = x.kind === "in" ? x.acc : (accounts || []).find((a) => a.kind === "mpesa")?.id; if (!acc) continue;
        const ref = doc(txCol(), id); if ((await getDoc(ref)).exists()) { dup++; continue; }
        await setDoc(ref, { acc, type: x.kind === "in" ? "in" : "out", amount: x.amount, note: x.what, day: x.day, ts: Date.now() });
      } else {
        const ref = doc(db, "users", uid, "spend", id); if ((await getDoc(ref)).exists()) { dup++; continue; }
        const amount = x.amount + ($("mp-fee").checked ? x.fee : 0);
        await setDoc(ref, { what: x.what || "M-Pesa", amount, day: x.day, month: x.day.slice(0, 7), cat: x.cat || "other", src: "mpesa", ts: Date.now() });
        setTimeout(() => spendAlert(x.cat), 1500);
      }
      added++;
    }
    closeSheets();
    toast(added ? `Added ${added} ✓${dup ? ` (${dup} already in)` : ""}` : dup ? "Those are already added 👍" : "Nothing to add");
  } catch (e) { fail(e, "Couldn't save"); }
};
$("sp-mpesa").onclick = openMpesa;

// ---------- overspending alerts ----------
const FLEX = ["food", "transport", "airtime", "shopping", "health", "fun"];
function overspend(spendList, bud) {
  const B = {}, S = {};
  for (const i of bud?.items || []) { const c = guessCat(i.name); if (FLEX.includes(c)) B[c] = (B[c] || 0) + (+i.amount || 0); }
  for (const x of spendList || []) { if (x.src === "budget") continue; const c = catOf(x); S[c] = (S[c] || 0) + (+x.amount || 0); }
  return Object.entries(B).filter(([c, b]) => b > 0 && (S[c] || 0) >= 0.8 * b).map(([c, b]) => ({ c, b, s: S[c], pct: Math.round((S[c] / b) * 100) })).sort((a, b) => b.pct - a.pct);
}
const alertLine = (a) => { const [, ic, n] = catInfo(a.c); return a.pct >= 100 ? `${ic} You've gone over your ${n} budget: ${KSH(a.s)} of ${KSH(a.b)} (${KSH(a.s - a.b)} over)` : `${ic} You've used ${a.pct}% of your ${n} budget: ${KSH(a.b - a.s)} left for the month`; };
function renderAlerts() {
  const box = $("td-alerts"); if (!box) return;
  const al = overspend(tdSpend, tdBud); box.hidden = !al.length; box.textContent = "";
  if (!al.length) return;
  box.append(el("div", "h2", "⚠️ Watch your spending"));
  for (const a of al.slice(0, 3)) box.append(el("div", "al-line" + (a.pct >= 100 ? " over" : ""), alertLine(a)));
  box.onclick = () => { finTab = "spent"; spMonth = monthKey(); spWeek = 0; setView("finances"); };
}
function renderSpAlerts() {
  const box = $("sp-alerts"); if (!box) return;
  const al = overspend(spent, allBudgets[spMonth] || spBud); box.hidden = !al.length; box.textContent = "";
  for (const a of al.slice(0, 3)) box.append(el("div", "al-line" + (a.pct >= 100 ? " over" : ""), alertLine(a)));
}
function spendAlert(cat) {
  if (!FLEX.includes(cat)) return;
  const a = overspend(tdSpend, tdBud).find((x) => x.c === cat); if (a) toast(alertLine(a), 6000);
}

// ---------- split a bill ----------
function openSplit() { closeSheets(); $("spl-form").reset(); $("spl-me").checked = true; paintSplit(); openSheet("spl-form"); setTimeout(() => $("spl-what").focus(), 60); }
function splitCalc() {
  const total = mNum($("spl-total").value), lines = $("spl-people").value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  const ppl2 = lines.map((l) => { const m = l.match(/^(.*?)[\s:=-]+(\d[\d,.]*)$/); return m ? { name: m[1].trim(), fixed: mNum(m[2]) } : { name: l, fixed: null }; }).filter((p) => p.name);
  const fixedSum = ppl2.reduce((t, p) => t + (p.fixed || 0), 0), free = ppl2.filter((p) => p.fixed == null).length + ($("spl-me").checked ? 1 : 0);
  const each = free ? Math.max(0, (total - fixedSum) / free) : 0;
  for (const p of ppl2) p.amount = Math.round(p.fixed ?? each);
  const mine = Math.max(0, Math.round(total - ppl2.reduce((t, p) => t + p.amount, 0)));
  return { total, ppl: ppl2, mine, what: $("spl-what").value.trim() };
}
function paintSplit() {
  const s = splitCalc(), box = $("spl-out"); box.textContent = "";
  for (const p of s.ppl) { const r = el("div", "sb-r"); r.append(el("span", null, p.name), el("b", null, KSH(p.amount))); box.append(r); }
  if (s.total) { const r = el("div", "sb-r me"); r.append(el("span", null, "Me"), el("b", null, KSH(s.mine))); box.append(r); }
  $("spl-save").disabled = !s.ppl.length || !s.total;
}
for (const id of ["spl-total", "spl-people", "spl-what"]) $(id).addEventListener("input", paintSplit);
$("spl-me").onchange = paintSplit;
$("spl-wa").onclick = () => {
  const s = splitCalc(); if (!s.total) return;
  const t = `${s.what || "Our bill"} · total ${KSH(s.total)}\n${s.ppl.map((p) => `• ${p.name}: ${KSH(p.amount)}`).join("\n")}${$("spl-me").checked ? `\n• Me: ${KSH(s.mine)}` : ""}\n\nSent from Flourish ${gEmoji()}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(t)}`, "_blank", "noopener");
};
$("spl-form").addEventListener("submit", async (e) => {
  e.preventDefault(); const s = splitCalc(); if (!s.ppl.length || !s.total) return;
  try {
    const b = writeBatch(db), what = (s.what || "Split bill").slice(0, 80);
    for (const p of s.ppl) if (p.amount > 0) b.set(doc(owCol()), { name: p.name.slice(0, 50), amount: p.amount, what, phone: "", date: isoDay(), paid: [], ts: Date.now() });
    if ($("spl-spend").checked && s.mine > 0) b.set(doc(collection(db, "users", uid, "spend")), { what, amount: s.mine, day: isoDay(), month: monthKey(), cat: guessCat(what), ts: Date.now() });
    await b.commit(); closeSheets();
    toast(`Added ${s.ppl.length} to Owed to me ✓`);
  } catch (err) { fail(err, "Couldn't save"); }
});
$("ow-split").onclick = openSplit;

// ---------- voice input ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let micOn = null;
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function addMic(id) {
  const t = $(id); if ((!SR && !IOS) || !t || t.dataset.mic) return; t.dataset.mic = "1";
  const b = el("button", "mic", "🎤"); b.type = "button"; b.title = "Speak instead of typing"; b.setAttribute("aria-label", "Speak");
  b.addEventListener("mousedown", (e) => e.preventDefault());   // keep the keyboard closed so it doesn't steal the mic
  b.onclick = () => {
    if (IOS) { t.focus(); toast("On iPhone, tap the 🎤 on your keyboard (bottom right) and talk. If it's missing: Settings › General › Keyboard › turn on Enable Dictation.", 8000); return; }
    if (micOn) { micOn.stop(); return; }
    const start = (lang) => {
      const r = new SR(); r.lang = lang; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
      const base = t.value ? t.value.replace(/\s*$/, " ") : ""; let heard = false, retry = false;
      let started = false;
      r.onstart = () => { started = true; toast("🎤 Listening… speak now", 2500); };
      setTimeout(() => { if (!started && micOn === r) { try { r.abort(); } catch {} micOn = null; b.classList.remove("on"); delete t.dataset.dictating; toast("The mic didn't start on this phone. Use the 🎤 on your keyboard instead.", 6000); } }, 4000);
      r.onresult = (e) => { heard = true; t.value = base + [...e.results].map((x) => x[0].transcript).join(""); t.dispatchEvent(new Event("input", { bubbles: true })); };
      r.onerror = (e) => {
        if (e.error === "language-not-supported" && lang !== "en-US") { retry = true; return; }
        const m = { "not-allowed": "Flourish isn't allowed to use the microphone. Allow it in your phone's settings for this app/browser, then try again.", "service-not-allowed": "Your phone's speech service is blocked. Allow the microphone for this app, or use the mic on your keyboard.", "audio-capture": "No microphone found. Check that nothing else is using it.", "network": "Speaking needs internet. Check your connection and try again.", "no-speech": "I didn't hear anything. Tap 🎤 and start talking straight away." }[e.error];
        if (m) toast(m, 6000); else if (e.error !== "aborted") toast("Couldn't hear that. Try again, or use the mic on your keyboard.", 5000);
      };
      r.onend = () => {
        micOn = null; b.classList.remove("on"); delete t.dataset.dictating;
        if (retry) { start("en-US"); return; }
        if (!heard) return;
        t.dispatchEvent(new Event("blur"));
        if (id === "ai-in" && t.value.trim()) aiAsk(t.value);
      };
      micOn = r; b.classList.add("on"); t.dataset.dictating = "1";
      try { r.start(); } catch { micOn = null; b.classList.remove("on"); delete t.dataset.dictating; toast("Couldn't start the mic. Try again."); }
    };
    start("en-KE");
  };
  t.after(b);
}
for (const id of ["ai-in", "rem-text", "note-text", "td-journal", "jr-today", "goal-text"]) addMic(id);

// ---------- search everything ----------
let srExtra = null, srAt = 0;
async function srLoad() {
  if (srExtra && Date.now() - srAt < 120000) return;
  const [sp, jr] = await Promise.all([getDocs(collection(db, "users", uid, "spend")), getDocs(collection(db, "users", uid, "journal"))]);
  srExtra = { spend: sp.docs.map((d) => ({ id: d.id, ...d.data() })), journal: jr.docs.map((d) => ({ id: d.id, ...d.data() })) }; srAt = Date.now();
}
function openSearch() { closeSheets(); openSheet("sr-sheet"); $("sr-in").value = ""; $("sr-list").textContent = ""; $("sr-hint").hidden = false; setTimeout(() => $("sr-in").focus(), 60); watchMoney(); watchProjects(); startExtras(); srLoad().then(srRun).catch(() => {}); }
function srRun() {
  const q = $("sr-in").value.trim().toLowerCase(), list = $("sr-list"); list.textContent = "";
  $("sr-hint").hidden = q.length > 1; if (q.length < 2) return;
  const has = (...xs) => xs.some((x) => String(x || "").toLowerCase().includes(q));
  const R = [], go = (fn) => () => { closeSheets(); fn(); };
  for (const r of reminders) if (has(r.text, r.notes)) R.push(["⏰", r.text, `Reminder · ${fmtWhen(r.at)}${r.done ? " · done" : ""}`, go(() => openRemSheet("me", r)), r.at]);
  for (const n of notes) if (has(n.title, n.text)) R.push(["📝", n.title || (n.text || "").slice(0, 60), `Note · ${fmtShort(isoDay(new Date(n.updated || n.ts)))}`, go(() => openNote("me", n)), n.updated || n.ts]);
  for (const g of goals) if (has(g.text)) R.push(["🎯", g.text, `Goal${gDone(g) ? " · done" : ""}`, go(() => { glist = g.list || "bday"; setView("goals"); }), g.ts]);
  for (const p of projects || []) {
    if (has(p.name, p.notes)) R.push(["📁", p.name, "Project", go(() => { glist = "projects"; pjOpen = p.id; setView("goals"); }), p.ts]);
    for (const t of p.tasks || []) if (has(t.text)) R.push(["☑️", t.text, `Task in ${p.name}${t.due ? " · due " + fmtShort(t.due) : ""}`, go(() => { glist = "projects"; pjOpen = p.id; setView("goals"); }), t.ts]);
  }
  for (const h of habits || []) if (has(h.name)) R.push(["🔥", h.name, "Habit", go(() => { lifeTab = "habits"; setView("life"); }), 0]);
  for (const o of owed || []) if (has(o.name, o.what)) R.push(["💸", `${o.name} · ${KSH(owLeft(o))}`, `Owes me${o.what ? " · " + o.what : ""}`, go(() => { finTab = "owed"; setView("finances"); }), o.ts]);
  for (const a of accounts || []) if (has(a.label, a.place)) R.push(["🏦", a.label, `Account · ${KSH(balOf(a))}`, go(() => { finTab = "accounts"; setView("finances"); }), 0]);
  for (const p of ppl || []) if (has(p.name)) R.push(["🎂", p.name, `Birthday · ${p.date}`, go(() => { lifeTab = "people"; setView("life"); }), 0]);
  for (const x of srExtra?.spend || []) if (has(x.what)) R.push([catInfo(catOf(x))[1], `${x.what} · ${KSH(x.amount)}`, `Spent · ${fmtShort(x.day)}`, go(() => { finTab = "spent"; spMonth = x.month; spWeek = 0; setView("finances"); }), x.ts]);
  for (const j of srExtra?.journal || []) if (has(j.text)) R.push(["📖", (j.text || "").slice(0, 70), `Journal · ${fmtShort(j.id)}`, go(() => openInfo(`📖 ${fmtShort(j.id)}`, `<p style="white-space:pre-wrap">${esc(j.text)}</p>`)), new Date(j.id).getTime()]);
  R.sort((a, b) => (b[4] || 0) - (a[4] || 0));
  for (const [ic, t, m, fn] of R.slice(0, 60)) {
    const li = el("li", "item clickable sr-item"); li.onclick = fn;
    const w = el("div", "grow"); w.append(el("div", "what", t), el("div", "meta", m)); li.append(el("span", "sr-ic", ic), w); list.append(li);
  }
  if (!R.length) list.append(el("li", "empty", `Nothing found for “${$("sr-in").value.trim()}”`));
}
$("sr-in").addEventListener("input", srRun);
$("search-btn").onclick = openSearch;

// ---------- quick add ＋ ----------
const QA = [
  ["⏰", "Reminder", () => openRemSheet("me")],
  ["💸", "Spent", () => { finTab = "spent"; spMonth = monthKey(); spWeek = curWeek(); setView("finances"); setTimeout(() => $("sp-what").focus(), 120); }],
  ["📩", "M-Pesa SMS", () => openMpesa()],
  ["📝", "Note", () => openNote("me")],
  ["🎯", "Goal", () => { setView("goals"); setTimeout(() => $("goal-text").focus(), 120); }],
  ["📖", "Journal", () => { lifeTab = "journal"; setView("life"); setTimeout(() => $("jr-today").focus(), 150); }],
  ["➗", "Split a bill", () => openSplit()],
  ["🤝", "Owes me", () => { finTab = "owed"; setView("finances"); setTimeout(() => editOwed(null), 150); }],
];
{
  const g = $("qa-grid");
  for (const [ic, n, fn] of QA) { const b = el("button", "qa-btn"); b.type = "button"; b.append(el("span", "qa-ic", ic), el("span", null, n)); b.onclick = () => { closeSheets(); fn(); }; g.append(b); }
}
$("qa-fab").onclick = () => { closeSheets(); openSheet("qa-sheet"); };

// ---------- AI actions (the assistant can add things, you tap to confirm) ----------
const AI_ACT_RE = /<<ADD\s*(\{[\s\S]*?\})\s*>>/g;
const AI_ACT_HELP = `\n\nYOU CAN ADD THINGS: when the user clearly asks you to add, set, record, remind or save something, reply with one short sentence and then put each item on its own line exactly like this (valid JSON, no code block):\n<<ADD {"type":"reminder","text":"Call Mom","at":"2026-12-21T18:00","repeat":"none"}>>\nTypes and fields: reminder {text, at (local time YYYY-MM-DDTHH:MM), repeat: none|daily|weekly|monthly|yearly}; spend {what, amount (number), cat: food|transport|airtime|bills|shopping|health|fun|other, day YYYY-MM-DD}; note {title, text}; goal {text}; owed {name, amount, what} (someone owes the user money); journal {text}. Work out dates from "Now". The user taps to confirm, so don't say it's done; say "Tap Add to save it". Never use these lines unless asked to add something.`;
function aiActs(m) { const a = []; String(m.content || "").replace(AI_ACT_RE, (_, j) => { try { a.push(JSON.parse(j)); } catch {} return ""; }); return a; }
const aiStrip = (t) => String(t || "").replace(AI_ACT_RE, "").trim();
function aiActLabel(a) {
  if (a.type === "reminder") return `⏰ Reminder: ${a.text} · ${fmtWhen(new Date(a.at).getTime())}${a.repeat && a.repeat !== "none" ? " · " + a.repeat : ""}`;
  if (a.type === "spend") return `💸 Spent: ${a.what} · ${KSH(a.amount)} · ${fmtShort(a.day || isoDay())}`;
  if (a.type === "note") return `📝 Note: ${a.title || (a.text || "").slice(0, 50)}`;
  if (a.type === "goal") return `🎯 Goal: ${a.text}`;
  if (a.type === "owed") return `🤝 ${a.name} owes me ${KSH(a.amount)}${a.what ? " · " + a.what : ""}`;
  if (a.type === "journal") return `📖 Journal: ${(a.text || "").slice(0, 60)}`;
  return "";
}
async function aiDo(a) {
  const s = (x, n) => String(x || "").trim().slice(0, n);
  if (a.type === "reminder") {
    const at = new Date(a.at).getTime(); if (!a.text || !at) throw new Error("bad");
    const data = { text: s(a.text, 200), at, repeat: ["daily", "weekly", "monthly", "yearly"].includes(a.repeat) ? a.repeat : "none", notes: "" };
    const ref = await addDoc(collection(db, "users", uid, "reminders"), { ...data, done: false, ts: Date.now() }); schedRem({ id: ref.id, ...data });
  } else if (a.type === "spend") {
    const amount = mNum(a.amount), day = /^\d{4}-\d{2}-\d{2}$/.test(a.day || "") ? a.day : isoDay(); if (!amount) throw new Error("bad");
    const cat = CATS.some((c) => c[0] === a.cat) ? a.cat : guessCat(a.what);
    await addDoc(collection(db, "users", uid, "spend"), { what: s(a.what, 80) || "Spent", amount, day, month: day.slice(0, 7), cat, ts: Date.now() });
    setTimeout(() => spendAlert(cat), 1500);
  } else if (a.type === "note") await addDoc(notesCol(), { title: s(a.title, 100), text: s(a.text, 5000), imageIds: [], by: uid, ts: Date.now(), updated: Date.now() });
  else if (a.type === "goal") await addDoc(collection(db, "users", uid, "goals"), { text: s(a.text, 200), list: "monthly", done: false, ts: Date.now() });
  else if (a.type === "owed") { const amount = mNum(a.amount); if (!a.name || !amount) throw new Error("bad"); await addDoc(owCol(), { name: s(a.name, 50), amount, what: s(a.what, 80), phone: "", date: isoDay(), paid: [], ts: Date.now() }); }
  else if (a.type === "journal") { startJournal(); saveJournal(((jrToday || "") + (jrToday ? "\n" : "") + s(a.text, 400)), true); }
  else throw new Error("bad");
}
function aiActCards(m) {
  const acts = aiActs(m); if (!acts.length) return null;
  m.did = m.did || [];
  const box = el("div", "ai-acts");
  acts.forEach((a, i) => {
    const lab = aiActLabel(a); if (!lab) return;
    const row = el("div", "ai-act"), b = el("button", "btn small primary", m.did[i] ? "✓ Added" : "Add"); b.type = "button"; b.disabled = !!m.did[i];
    b.onclick = async () => { b.disabled = true; try { await aiDo(a); m.did[i] = 1; aiSave(); b.textContent = "✓ Added"; toast("Added ✓"); } catch (e) { b.disabled = false; fail(e, "Couldn't add that"); } };
    row.append(el("span", "grow", lab), b); box.append(row);
  });
  if (acts.length > 1) {
    const all = el("button", "link", "Add all"); all.type = "button";
    all.onclick = () => box.querySelectorAll(".ai-act button:not(:disabled)").forEach((b) => b.click()); box.append(all);
  }
  return box;
}

// ---------- welcome tour ----------
const TOUR = [
  ["👋", "Welcome to Flourish", "Your day, money, plans and habits in one calm place. Here's a quick look around."],
  ["☀️", "Today", "Start here each morning: your 3 things, reminders, bills due and habits for the day."],
  ["💰", "Finances", "Track accounts, what you spend, your monthly budget and who owes you. Paste an M-Pesa SMS to add it in one tap."],
  ["🌱", "Life & Goals", "Habits, journal, birthdays and focus timer live in Life. Goals holds your plans, wishlist, vision and projects."],
  ["✨", "Two buttons to remember", "＋ adds anything fast. ✨ is your assistant: ask it questions or say “remind me to call Mom at 6pm”. 🔍 at the top finds anything."],
];
let tourAt = 0;
function showTour() { tourAt = 0; paintTour(); closeSheets(); openSheet("tour-sheet"); try { localStorage.setItem("fl-tour", "1"); } catch {} if (uid) updateDoc(doc(db, "users", uid), { toured: true }).catch(() => {}); }
function paintTour() {
  const [ic, h, p] = TOUR[tourAt];
  $("tour-ic").textContent = ic; $("tour-h").textContent = h; $("tour-p").textContent = p;
  $("tour-dots").textContent = ""; TOUR.forEach((_, i) => $("tour-dots").append(el("i", i === tourAt ? "on" : "")));
  $("tour-next").textContent = tourAt === TOUR.length - 1 ? "Let's go" : "Next";
  $("tour-skip").hidden = tourAt === TOUR.length - 1;
}
function endTour() { closeSheets(); try { localStorage.setItem("fl-tour", "1"); } catch {} if (uid) updateDoc(doc(db, "users", uid), { toured: true }).catch(() => {}); }
$("tour-next").onclick = () => { if (tourAt < TOUR.length - 1) { tourAt++; paintTour(); } else endTour(); };
$("tour-skip").onclick = endTour;
$("tour-again").onclick = showTour;
let tourChecked = false;
function maybeTour() {
  if (tourChecked || !uid) return; tourChecked = true;
  let n = 0;
  const t = setInterval(() => {
    if (++n > 40 || me?.toured) { clearInterval(t); return; }
    try { if (localStorage.getItem("fl-tour") === "1") { clearInterval(t); return; } } catch {}
    if (n < 3 || [...document.querySelectorAll(".sheet")].some((x) => !x.hidden) || !$("lock").hidden) return;
    clearInterval(t);
    if (reminders.length || notes.length || goals.length) { endTour(); return; }   // not new: don't show
    if (!PREFS.setupDone) openSetup(showTour); else showTour();
  }, 1500);
}

// ---------- full backup & restore ----------
const BK_COLS = ["accounts", "budget", "checkin", "focus", "goals", "images", "journal", "moneytx", "notes", "owed", "projects", "reminders", "settings", "spend"];
$("bk-save").onclick = async () => {
  try {
    toast("Making your backup…", 6000);
    const data = {};
    for (const c of BK_COLS) { const s = await getDocs(collection(db, "users", uid, c)); data[c] = {}; s.docs.forEach((d) => (data[c][d.id] = d.data())); }
    const blob = new Blob([JSON.stringify({ app: "flourish", v: 1, made: new Date().toISOString(), data })], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `Flourish backup ${isoDay()}.json`; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    try { localStorage.setItem("fl-bk", isoDay()); } catch {} paintBk();
    toast("Backup saved to your downloads ✓");
  } catch (e) { fail(e, "Couldn't make the backup"); }
};
$("bk-file").onchange = async (e) => {
  const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
  let j; try { j = JSON.parse(await f.text()); } catch { toast("That isn't a Flourish backup file"); return; }
  if (j?.app !== "flourish" || !j.data) { toast("That isn't a Flourish backup file"); return; }
  const n = Object.values(j.data).reduce((t, c) => t + Object.keys(c || {}).length, 0);
  confirmBox(`Restore ${n} items from ${new Date(j.made).toLocaleDateString()}?`, "Everything in the backup goes back in. Things you added after the backup stay as they are.", "Restore", async () => {
    try {
    toast("Restoring…", 8000);
    let b = writeBatch(db), k = 0;
    for (const c of BK_COLS) for (const [id, d] of Object.entries(j.data[c] || {})) {
      b.set(doc(db, "users", uid, c, id), d); if (++k % 400 === 0) { await b.commit(); b = writeBatch(db); }
    }
    await b.commit(); toast(`Restored ${k} items ✓`);
    } catch (err) { fail(err, "Couldn't restore everything"); }
  });
};
function paintBk() { let d = ""; try { d = localStorage.getItem("fl-bk") || ""; } catch {} $("bk-last").textContent = d ? `Last backup on this device: ${fmtShort(d)}` : "Save a backup now and then, like once a month."; }
paintBk();

// ---------- make Flourish yours (personal settings) ----------
const TABS_ALL = [["reminders", "⏰ Reminders"], ["notes", "📝 Notes"], ["goals", "🎯 Goals"], ["finances", "💰 Finances"], ["life", "🌱 Life"]];
const TD_CARDS = [["quote", "💬 Verse or quote"], ["stats", "📊 Quick numbers"], ["three", "☀️ My 3 things"], ["rems", "⏰ Today's reminders"], ["proj", "📁 Project tasks due"], ["bills", "💡 Bills coming up"], ["habits", "🔁 Habits"], ["journal", "📓 One line for today"], ["bdays", "🎉 Birthdays"]];
const SAV_DEF = SAV.map((x) => x[2]);
let prefsWatching = false, bgData = null;
function savePrefs(patch) {
  PREFS = { ...PREFS, ...patch };
  try { localStorage.setItem("fl-prefs", JSON.stringify(PREFS)); } catch {}
  applyPrefs();
  if (uid) setDoc(settingsRef("prefs"), patch, { merge: true }).catch((e) => console.error(e));
}
function watchPrefs() {
  if (prefsWatching || !uid) return; prefsWatching = true;
  onSnapshot(settingsRef("prefs"), (s) => {
    const d = s.exists() ? s.data() : {}, old = PREFS;
    PREFS = d; try { localStorage.setItem("fl-prefs", JSON.stringify(d)); } catch {}
    if ((d.cur || "KSh") !== (old.cur || "KSh") || (d.lang || "en") !== (old.lang || "en")) { location.reload(); return; }
    applyPrefs(); if (view === "today") renderToday();
  }, (e) => console.error(e));
}
function tabOn(v) { return !(PREFS.tabsOff || []).includes(v); }
function applyPrefs() {
  // tabs
  for (const b of document.querySelectorAll(".tabs button[data-view]")) b.hidden = !["today", "me"].includes(b.dataset.view) && !tabOn(b.dataset.view);
  if (view && !["today", "me", "group", "groups"].includes(view) && !tabOn(view)) setView("today");
  // today cards: order and on/off
  const order = [...(PREFS.tdOrder || []), ...TD_CARDS.map((c) => c[0])].filter((k, i, a) => a.indexOf(k) === i);
  for (const n of document.querySelectorAll("#view-today [data-tc]")) {
    const k = n.dataset.tc; n.style.order = String(10 + order.indexOf(k) * 2);
    n.classList.toggle("tc-off", (PREFS.tdOff || []).includes(k));
  }
  $("td-alerts").style.order = String(10 + order.indexOf("stats") * 2 + 1);
  // categories
  for (const c of PREFS.cats || []) if (!CATS.some((x) => x[0] === c.k)) CATS.splice(CATS.length - 1, 0, [c.k, c.ic || "🏷️", c.n]);
  const sel = $("sp-cat"), cv = sel.value; sel.textContent = ""; sel.append(...CATS.map(([k, i, n]) => Object.assign(el("option", null, `${i} ${n}`), { value: k }))); sel.value = cv || "food";
  // savings section names
  SAV.forEach((x, i) => (x[2] = (PREFS.savNames || {})[x[0]] || SAV_DEF[i]));
  // morning time label
  $("td-nudge-l").textContent = `Remind me every morning at ${fmtClock(PREFS.morning || "07:30")}`;
  // background picture
  if (PREFS.bg && !bgData && uid) getDoc(settingsRef("bg")).then((s) => { bgData = s.exists() ? s.data().data : null; paintBg(); }).catch(() => {});
  paintBg(); renderPz();
}
function fmtClock(hm) { const [h, m] = String(hm).split(":").map(Number); return new Date(2000, 0, 1, h || 0, m || 0).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
function paintBg() {
  const h = document.querySelector(".td-hello"), on = !!(PREFS.bg && bgData);
  h.classList.toggle("has-bg", on); h.style.backgroundImage = on ? `linear-gradient(180deg,rgb(0 0 0 / .15),rgb(0 0 0 / .55)),url("${bgData}")` : "";
  $("pz-bg-off").hidden = !PREFS.bg;
}
function greetLine() {
  const h = new Date().getHours(), nm = (PREFS.nick || (myName() || "").split(" ")[0] || "").trim(), name = nm && nm !== "Someone" ? nm : "";
  const sw = PREFS.lang === "sw";
  const timeG = sw ? (h < 12 ? "Habari ya asubuhi" : h < 17 ? "Habari ya mchana" : "Habari ya jioni") : (h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening");
  const g = PREFS.greet === "custom" ? (PREFS.greetOwn || timeG) : (PREFS.greet || timeG);
  return `${g}${name ? ", " + name : ""} ${gEmoji()}`;
}
// quiet hours: automatic nudges move to the end of quiet time
function quietShift(at) {
  const q = PREFS.quiet; if (!q?.on) return at;
  const d = new Date(at), mins = d.getHours() * 60 + d.getMinutes();
  const [fh, fm] = (q.from || "22:00").split(":").map(Number), [th, tm] = (q.to || "07:00").split(":").map(Number);
  const f = fh * 60 + fm, t = th * 60 + tm;
  const inQ = f < t ? mins >= f && mins < t : mins >= f || mins < t; if (!inQ) return at;
  const out = new Date(d); out.setHours(th, tm, 0, 0); if (out.getTime() <= at) out.setDate(out.getDate() + 1);
  return out.getTime();
}
// ---- daily verse / quote ----
const QUOTES = {
  faith: ["“I can do all things through Christ who strengthens me.” Philippians 4:13", "“Trust in the Lord with all your heart, and lean not on your own understanding.” Proverbs 3:5", "“The Lord is my shepherd; I shall not want.” Psalm 23:1", "“Be still, and know that I am God.” Psalm 46:10", "“This is the day the Lord has made; let us rejoice and be glad in it.” Psalm 118:24", "“Commit your works to the Lord, and your plans will be established.” Proverbs 16:3", "“Cast all your anxiety on Him, because He cares for you.” 1 Peter 5:7", "“The plans of the diligent lead surely to abundance.” Proverbs 21:5", "“Be strong and courageous. Do not be afraid.” Joshua 1:9", "“His mercies are new every morning; great is Your faithfulness.” Lamentations 3:23", "“Give thanks in all circumstances.” 1 Thessalonians 5:18", "“Delight yourself in the Lord, and He will give you the desires of your heart.” Psalm 37:4", "“Whatever you do, work at it with all your heart.” Colossians 3:23", "“Wealth gained hastily will dwindle, but whoever gathers little by little will increase it.” Proverbs 13:11"],
  money: ["Pay yourself first: save before you spend, not after.", "Haba na haba hujaza kibaba: little by little fills the pot.", "Every shilling needs a job. Give it one before the month starts.", "A budget isn't a cage. It's a plan for the life you want.", "Small leaks sink big ships. Watch the little spending.", "Want it? Wait 48 hours. If you still want it, plan for it.", "An emergency fund turns a crisis into an inconvenience.", "Track it today, thank yourself at the end of the month.", "Earn, save, then spend. In that order.", "Debt borrows from the future you. Be kind to her.", "Your savings goal is closer than yesterday. Keep going.", "Don't compare your wallet with anyone's Instagram."],
  self: ["Rest is part of the work, not a reward for it.", "You don't have to do it all today. Just the next right thing.", "Drink some water. Take a breath. You're doing better than you think.", "Be as kind to yourself as you are to the people you love.", "Progress, not perfection.", "Your pace is still progress.", "Say no to something today so you can say yes to yourself.", "A short walk can change a whole afternoon.", "You are allowed to start again, as many times as you need.", "Celebrate one small win today.", "Protect your peace. It's worth more than being right.", "Asiyefunzwa na mamaye hufunzwa na ulimwengu: keep learning, gently."],
};
function renderQuote() {
  const box = $("td-quote"), th = PREFS.quote || "off";
  box.hidden = th === "off"; if (th === "off") return;
  const day = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / 864e5);
  const list = th === "mixed" ? [...QUOTES.faith, ...QUOTES.money, ...QUOTES.self] : QUOTES[th] || QUOTES.self;
  box.textContent = ""; box.append(el("div", "q-ic", th === "faith" ? "🙏" : th === "money" ? "💰" : th === "self" ? "🌸" : "✨"), el("div", "q-t", list[day % list.length]));
}
// ---- setup question ----
const SETUP = [
  ["money", "💰", "Money & budget", { tabs: ["finances"], cards: ["stats", "bills"], quote: "money" }],
  ["habits", "🔁", "Habits & routine", { tabs: ["life"], cards: ["habits", "three"] }],
  ["faith", "🙏", "Faith & reflection", { tabs: ["life"], cards: ["journal", "quote"], quote: "faith" }],
  ["work", "💼", "Work & projects", { tabs: ["goals", "notes"], cards: ["proj", "three"] }],
  ["health", "🌸", "Health & self-care", { tabs: ["life"], cards: ["habits", "journal", "quote"], quote: "self" }],
  ["plans", "📝", "Reminders, notes & plans", { tabs: ["reminders", "notes", "goals"], cards: ["rems", "bdays"] }],
];
let setupPick = new Set();
function openSetup(then) {
  setupPick = new Set(PREFS.goalsFor || []);
  const g = $("setup-grid"); g.textContent = "";
  for (const [k, ic, n] of SETUP) {
    const b = el("button", "qa-btn setup-btn" + (setupPick.has(k) ? " on" : "")); b.type = "button"; b.append(el("span", "qa-ic", ic), el("span", null, n));
    b.onclick = () => { setupPick.has(k) ? setupPick.delete(k) : setupPick.add(k); b.classList.toggle("on"); }; g.append(b);
  }
  $("setup-go").onclick = () => {
    if (!setupPick.size) { toast("Pick at least one, or tap Skip"); return; }
    const tabs = new Set(["reminders"]), cards = new Set(["rems", "three"]), qs = new Set();
    for (const [k, , , m] of SETUP) if (setupPick.has(k)) { m.tabs.forEach((x) => tabs.add(x)); m.cards.forEach((x) => cards.add(x)); if (m.quote) qs.add(m.quote); }
    const quote = qs.size > 1 ? "mixed" : [...qs][0] || "off";
    const top = ["quote", "stats"].filter((x) => cards.has(x)), tdOrder = [...top, ...[...cards].filter((x) => !top.includes(x)), ...TD_CARDS.map((c) => c[0]).filter((x) => !cards.has(x))];
    savePrefs({ goalsFor: [...setupPick], setupDone: true, tabsOff: TABS_ALL.map((t) => t[0]).filter((t) => !tabs.has(t)), tdOff: TD_CARDS.map((c) => c[0]).filter((c) => !cards.has(c) && c !== "bdays"), tdOrder, quote });
    closeSheets(); toast("All set ✨ Change anything in Me › Make Flourish yours"); renderPz(); if (view === "today") renderToday(); then?.();
  };
  $("setup-skip").onclick = () => { savePrefs({ setupDone: true }); closeSheets(); then?.(); };
  closeSheets(); openSheet("setup-sheet");
}
$("pz-setup").onclick = () => openSetup();
// ---- the Me card ----
function renderPz() {
  $("pz-nick").value = PREFS.nick || ""; $("pz-greet").value = PREFS.greet || ""; $("pz-greet-own").hidden = PREFS.greet !== "custom"; $("pz-greet-own").value = PREFS.greetOwn || "";
  const st = $("pz-start"); st.textContent = "";
  for (const [k, n] of [["today", "☀️ Today"], ...TABS_ALL, ["me", "👤 Me"]]) if (tabOn(k)) st.append(Object.assign(el("option", null, n), { value: k }));
  st.value = PREFS.start && tabOn(PREFS.start) ? PREFS.start : "today";
  const tb = $("pz-tabs"); tb.textContent = "";
  for (const [k, n] of TABS_ALL) {
    const l = el("label", "check-row"), c = el("input"); c.type = "checkbox"; c.checked = tabOn(k);
    c.onchange = () => savePrefs({ tabsOff: c.checked ? (PREFS.tabsOff || []).filter((x) => x !== k) : [...(PREFS.tabsOff || []), k] }) || renderPz();
    l.append(c, el("span", null, n)); tb.append(l);
  }
  const order = [...(PREFS.tdOrder || []), ...TD_CARDS.map((c) => c[0])].filter((k, i, a) => a.indexOf(k) === i), ul = $("pz-today"); ul.textContent = "";
  order.forEach((k, i) => {
    const name = (TD_CARDS.find((c) => c[0] === k) || [])[1]; if (!name) return;
    const li = el("li", "pz-row"), c = el("input"); c.type = "checkbox"; c.checked = !(PREFS.tdOff || []).includes(k);
    c.onchange = () => { savePrefs({ tdOff: c.checked ? (PREFS.tdOff || []).filter((x) => x !== k) : [...(PREFS.tdOff || []), k] }); if (k === "quote" && c.checked && (PREFS.quote || "off") === "off") { savePrefs({ quote: "mixed" }); renderPz(); } };
    const mv = (d) => { const o = [...order], j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; savePrefs({ tdOrder: o }); renderPz(); };
    const up = el("button", "icon pz-mv", "↑"), dn = el("button", "icon pz-mv", "↓"); up.type = dn.type = "button"; up.onclick = () => mv(-1); dn.onclick = () => mv(1); up.disabled = i === 0; dn.disabled = i === order.length - 1;
    const lab = el("label", "check-row grow"); lab.append(c, el("span", null, name)); li.append(lab, up, dn); ul.append(li);
  });
  $("pz-quote").value = PREFS.quote || "off";
  $("pz-cur").value = PREFS.cur || "KSh";
  const cl = $("pz-cats"); cl.textContent = "";
  for (const c of PREFS.cats || []) {
    const li = el("li", "item"), del = el("button", "del", "×"); del.type = "button"; del.setAttribute("aria-label", "Remove");
    del.onclick = () => { savePrefs({ cats: (PREFS.cats || []).filter((x) => x.k !== c.k) }); const i = CATS.findIndex((x) => x[0] === c.k); if (i >= 0) CATS.splice(i, 1); applyPrefs(); renderPz(); };
    li.append(el("div", "grow what", `${c.ic || "🏷️"} ${c.n}`), del); cl.append(li);
  }
  if (!(PREFS.cats || []).length) cl.append(el("li", "muted small", "None yet. Add one below."));
  const sv = $("pz-sav"); sv.textContent = "";
  SAV.forEach(([k, ic], i) => {
    const inp = el("input"); inp.maxLength = 24; inp.value = (PREFS.savNames || {})[k] || ""; inp.placeholder = SAV_DEF[i]; inp.setAttribute("aria-label", SAV_DEF[i]);
    inp.onchange = () => savePrefs({ savNames: { ...(PREFS.savNames || {}), [k]: inp.value.trim() } });
    const l = el("label", "pz-savrow"); l.append(el("span", null, ic), inp); sv.append(l);
  });
  $("pz-morning").value = PREFS.morning || "07:30";
  $("pz-quiet").checked = !!PREFS.quiet?.on; $("pz-qfrom").value = PREFS.quiet?.from || "22:00"; $("pz-qto").value = PREFS.quiet?.to || "07:00";
  $("pz-lang").value = PREFS.lang || "en"; $("pz-ai").value = PREFS.aiStyle || "friendly";
}
$("pz-nick").onchange = (e) => { savePrefs({ nick: e.target.value.trim() }); toast("Saved ✓"); };
$("pz-greet").onchange = (e) => { savePrefs({ greet: e.target.value }); $("pz-greet-own").hidden = e.target.value !== "custom"; if (e.target.value === "custom") $("pz-greet-own").focus(); };
$("pz-greet-own").onchange = (e) => savePrefs({ greetOwn: e.target.value.trim() });
$("pz-start").onchange = (e) => { savePrefs({ start: e.target.value }); toast("Flourish will open there next time"); };
$("pz-quote").onchange = (e) => { const q = e.target.value; savePrefs({ quote: q, tdOff: q === "off" ? PREFS.tdOff || [] : (PREFS.tdOff || []).filter((x) => x !== "quote") }); renderPz(); };
$("pz-cur").onchange = (e) => { savePrefs({ cur: e.target.value }); toast("Currency changed. Reloading…"); setTimeout(() => location.reload(), 900); };
$("pz-catadd").onsubmit = (e) => {
  e.preventDefault(); const n = $("pz-cat-n").value.trim(); if (!n) return;
  const k = "c-" + slug(n).slice(0, 20); if (CATS.some((x) => x[0] === k)) { toast("You already have that one"); return; }
  savePrefs({ cats: [...(PREFS.cats || []), { k, ic: $("pz-cat-ic").value.trim() || "🏷️", n: n.slice(0, 24) }] });
  $("pz-cat-n").value = ""; $("pz-cat-ic").value = ""; renderPz(); toast(`Added ${n} ✓ Pick it in Spent`);
};
$("pz-morning").onchange = (e) => { savePrefs({ morning: e.target.value || "07:30" }); schedMorning(); toast(`Morning check-in at ${fmtClock(e.target.value)}`); };
const saveQuiet = () => { savePrefs({ quiet: { on: $("pz-quiet").checked, from: $("pz-qfrom").value || "22:00", to: $("pz-qto").value || "07:00" } }); toast($("pz-quiet").checked ? "Quiet hours on 🌙 Applies to nudges set from now" : "Quiet hours off"); schedMorning(); };
for (const id of ["pz-quiet", "pz-qfrom", "pz-qto"]) $(id).onchange = saveQuiet;
$("pz-lang").onchange = (e) => { savePrefs({ lang: e.target.value }); toast(e.target.value === "sw" ? "Inabadilisha lugha…" : "Changing language…"); setTimeout(() => location.reload(), 900); };
$("pz-ai").onchange = (e) => { savePrefs({ aiStyle: e.target.value }); toast("The assistant will talk this way now"); };
$("pz-bg").onchange = async (e) => {
  const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = URL.createObjectURL(f); });
    const sc = Math.min(1, 1100 / Math.max(img.width, img.height)), c = document.createElement("canvas"); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); const data = c.toDataURL("image/jpeg", 0.72);
    await setDoc(settingsRef("bg"), { data }); bgData = data; savePrefs({ bg: Date.now() }); toast("Picture set ✓ See it on Today");
  } catch (err) { fail(err, "Couldn't use that picture"); }
};
$("pz-bg-off").onclick = () => { bgData = null; savePrefs({ bg: 0 }); deleteDoc(settingsRef("bg")).catch(() => {}); };
$("look-custom").oninput = (e) => saveLook({ color: "custom", custom: e.target.value });
// ---- Kiswahili for the main screens ----
const SW = {
  "Today": "Leo", "Reminders": "Vikumbusho", "Notes": "Maandishi", "Goals": "Malengo", "Finances": "Fedha", "Life": "Maisha", "Me": "Mimi", "Groups": "Vikundi",
  "☀️ My 3 things today": "☀️ Mambo yangu 3 leo", "✓ Done": "✓ Nimemaliza", "Done": "Nimemaliza", "Save": "Hifadhi", "Cancel": "Ghairi", "Add": "Ongeza", "Edit": "Hariri", "Delete": "Futa", "Close": "Funga", "Next": "Endelea", "Skip": "Ruka",
  "⏰ Today": "⏰ Leo", "All reminders ›": "Vikumbusho vyote ›", "📁 Project tasks due": "📁 Kazi za miradi zinazokaribia", "Projects ›": "Miradi ›", "💡 Bills coming up": "💡 Bili zinazokuja", "Budget ›": "Bajeti ›", "🔁 Habits": "🔁 Tabia", "Manage ›": "Simamia ›", "📓 One line for today": "📓 Mstari mmoja wa leo", "Journal ›": "Shajara ›", "🎉 Birthdays coming up": "🎉 Siku za kuzaliwa zinazokuja", "All ›": "Zote ›",
  "+ New reminder": "+ Kikumbusho kipya", "No reminders yet": "Bado hakuna vikumbusho", "+ New note": "+ Andiko jipya", "No notes yet": "Bado hakuna maandishi",
  "💳 Accounts": "💳 Akaunti", "🧾 Spent": "🧾 Matumizi", "📊 Budget": "📊 Bajeti", "📈 Summary": "📈 Muhtasari", "🛒 Shopping": "🛒 Manunuzi", "💸 Owed to me": "💸 Ninaodai", "📺 Subscriptions": "📺 Usajili",
  "Total in all my accounts": "Jumla kwenye akaunti zangu zote", "+ Add another account": "+ Ongeza akaunti nyingine", "Month": "Mwezi", "Spent this month": "Matumizi ya mwezi huu", "This week": "Wiki hii", "Month budget": "Bajeti ya mwezi", "Left in budget": "Iliyobaki kwenye bajeti",
  "📩 Paste M-Pesa SMS": "📩 Bandika SMS ya M-Pesa", "➗ Split a bill": "➗ Gawanya bili", "Where your money went": "Pesa zako zilikoenda", "Nothing spent yet this month": "Bado hujatumia kitu mwezi huu",
  "People owe me": "Watu wanaonidai", "+ Someone owes me": "+ Mtu ananidai", "Income this month": "Mapato ya mwezi huu", "Total budget": "Jumla ya bajeti", "Paid": "Imelipwa", "Still to pay": "Bado kulipa", "Left from income": "Iliyobaki kwenye mapato", "🏦 Savings": "🏦 Akiba",
  "🎂 Birthday": "🎂 Siku ya kuzaliwa", "📅 Monthly": "📅 Kila mwezi", "🌟 Vision": "🌟 Maono", "🎁 Wishlist": "🎁 Matamanio", "📁 Projects": "📁 Miradi", "+ New project": "+ Mradi mpya",
  "📓 Journal": "📓 Shajara", "⏱ Focus": "⏱ Umakini", "🎉 People": "🎉 Watu", "🌸 Cycle": "🌸 Mzunguko", "📄 Documents": "📄 Hati", "No habits yet": "Bado hakuna tabia",
  "👥 Invite a friend": "👥 Alika rafiki", "📲 Send invite": "📲 Tuma mwaliko", "Colours & font": "Rangi na herufi", "🎨 Make Flourish yours": "🎨 Ifanye Flourish iwe yako", "👋 Help": "👋 Msaada", "📖 User manual": "📖 Mwongozo", "Show the welcome tour": "Onyesha ziara ya mwanzo",
  "👁 Hide my amounts": "👁 Ficha kiasi changu", "🔒 App lock": "🔒 Kufuli ya programu", "Set a PIN": "Weka PIN", "Turn off": "Zima", "📊 Weekly recap": "📊 Muhtasari wa wiki", "Notifications": "Arifa", "Turn on notifications": "Washa arifa", "Sign out": "Toka", "💾 Storage": "💾 Hifadhi",
  "Quick add": "Ongeza haraka", "How do you feel?": "Unajisikiaje?", "+ Put in": "+ Weka", "− Take out": "− Toa", "✏️ Edit": "✏️ Hariri", "Make Flourish yours": "Ifanye Flourish iwe yako", "Reminder": "Kikumbusho", "Spent": "Matumizi", "Note": "Andiko", "Goal": "Lengo", "Journal": "Shajara", "Owes me": "Ananidai", "Split a bill": "Gawanya bili", "M-Pesa SMS": "SMS ya M-Pesa",
  "New reminder": "Kikumbusho kipya", "Remind about": "Nikumbushe kuhusu", "When": "Lini", "Repeat": "Rudia", "Once": "Mara moja", "Every day": "Kila siku", "Every week": "Kila wiki", "Every month": "Kila mwezi", "Every year": "Kila mwaka",
  "✨ Flourish Assistant": "✨ Msaidizi wa Flourish", "New chat": "Mazungumzo mapya", "⚠️ Watch your spending": "⚠️ Angalia matumizi yako", "What do you want Flourish for?": "Unataka Flourish ikusaidie na nini?", "Set it up": "Weka", "Enter your PIN": "Weka PIN yako", "Are you sure?": "Una uhakika?",
};
const SW_PH = { "Ask me anything…": "Niulize chochote…", "Most important thing today…": "Jambo muhimu zaidi leo…", "Second thing…": "Jambo la pili…", "Third thing…": "Jambo la tatu…", "What happened today? What are you grateful for?": "Nini kimetokea leo? Unashukuru kwa nini?", "Add something to do…": "Ongeza la kufanya…", "What did you buy? e.g. Lunch": "Ulinunua nini? mf. Chakula cha mchana" };
function swalify(root) {
  if (PREFS.lang !== "sw" || !root) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const hits = [];
  while (w.nextNode()) { const n = w.currentNode, t = n.nodeValue.trim(); if (t && SW[t] && !n.parentElement?.closest("textarea,script,style,.ai-msgs")) hits.push(n); }
  for (const n of hits) n.nodeValue = n.nodeValue.replace(n.nodeValue.trim(), SW[n.nodeValue.trim()]);
  if (root.querySelectorAll) for (const i of root.querySelectorAll("[placeholder]")) if (SW_PH[i.placeholder]) i.placeholder = SW_PH[i.placeholder];
}
if (PREFS.lang === "sw") {
  document.documentElement.lang = "sw"; swalify(document.body);
  new MutationObserver((ms) => { for (const m of ms) { if (m.type === "characterData") { const t = m.target.nodeValue.trim(); if (SW[t]) m.target.nodeValue = SW[t]; } else for (const n of m.addedNodes) swalify(n.nodeType === 1 ? n : n.parentElement); } }).observe(document.body, { childList: true, subtree: true, characterData: true });
}
applyPrefs();

// ---------- one-tap install ----------
let installEvt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("install-btn").hidden = false; });
window.addEventListener("appinstalled", () => { installEvt = null; $("install-btn").hidden = true; toast("Installed. Flourish is now with your other apps."); });
$("install-btn").onclick = async () => { if (!installEvt) return; installEvt.prompt(); try { await installEvt.userChoice; } catch {} installEvt = null; $("install-btn").hidden = true; };

// ---------- self-update: every install picks up new versions on its own ----------
const APP_VERSION = "2026-12-21-2215";
async function checkForUpdate() {
  try {
    const r = await fetch("/version.json?t=" + Date.now(), { cache: "no-store" });
    const v = (await r.json()).v;
    if (!v || v === APP_VERSION) return;
    const busy = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "") || [...document.querySelectorAll(".sheet")].some((x) => !x.hidden);
    if (busy) return;                      // don't interrupt typing; try again next time
    if (typeof toast === "function") toast("Updating to the newest version…", 1500);
    setTimeout(() => location.reload(), 800);
  } catch {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkForUpdate(); });
setInterval(checkForUpdate, 20 * 60 * 1000);
setTimeout(checkForUpdate, 4000);
