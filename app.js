import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signInAnonymously, signOut, createUserWithEmailAndPassword }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getDatabase, ref, get, set, update, push, onValue, query, orderByChild, limitToLast, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { firebaseConfig, SUPER_ADMIN_UID } from "./firebase-config.js";
import { createAdmin } from "./admin-workers.js";
import { createRoles } from "./role-ui.js";
import { cairoDate, fmtDay } from "./core.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

/* ---------- أدوات ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const A = $("#app");
let toastT;
function toast(msg, err) {
  const t = $("#toast"); t.textContent = msg; t.className = "toast show" + (err ? " err" : "");
  clearTimeout(toastT); toastT = setTimeout(() => t.className = "toast", 3500);
}
function normDigits(s) {
  return String(s || "").trim()
    .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d));
}
function fmtTime(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleString("ar-EG", { timeZone: "Africa/Cairo", dateStyle: "medium", timeStyle: "short" });
}
function authErr(e) {
  const c = e && e.code || "";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found") || c.includes("invalid-email")) return "البريد أو كلمة السر غير صحيحة";
  if (c.includes("too-many-requests")) return "محاولات كثيرة، انتظر قليلًا ثم أعد المحاولة";
  if (c.includes("network")) return "لا يوجد اتصال بالإنترنت";
  if (c.includes("admin-restricted") || c.includes("operation-not-allowed")) return "تسجيل العمال غير مفعّل في Firebase (فعّل Anonymous)";
  if (c.includes("permission") || /permission_denied/i.test(e && e.message || "")) return "لا تملك صلاحية لهذه العملية";
  return "حدث خطأ: " + (e && e.message || c);
}

/* ---------- مؤشر الاتصال ---------- */
onValue(ref(db, ".info/connected"), s => {
  const c = $("#conn");
  if (s.val() === true) { c.textContent = "متصل"; c.className = "conn on"; }
  else { c.textContent = "غير متصل بالإنترنت - لن تُحفظ أي عملية قبل عودة الاتصال"; c.className = "conn off"; }
});

/* ---------- تثبيت التطبيق ---------- */
let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredPrompt = e; refreshInstall(); });
window.addEventListener("appinstalled", () => { deferredPrompt = null; refreshInstall(); });
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone;
function installHtml() {
  if (isStandalone()) return "";
  if (deferredPrompt) return `<button class="btn sec inst-btn" id="instBtn">📲 تثبيت التطبيق على هاتفك</button>`;
  if (/iphone|ipad|ipod/i.test(navigator.userAgent))
    return `<div class="msg info inst">لتثبيت التطبيق على الآيفون: اضغط زر المشاركة في Safari ثم "إضافة إلى الشاشة الرئيسية".</div>`;
  return `<div class="msg info inst">لتثبيت التطبيق: من قائمة المتصفح (⋮) اختر "تثبيت التطبيق" أو "إضافة إلى الشاشة الرئيسية".</div>`;
}
function refreshInstall() { document.querySelectorAll(".inst-slot").forEach(el => { el.innerHTML = installHtml(); bindInstall(); }); }
function bindInstall() {
  const b = $("#instBtn");
  if (b) b.onclick = async () => { deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; refreshInstall(); };
}
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

/* ---------- سجل العمليات ---------- */
const ACTIONS = {
  approve_registration: "اعتماد طلب تسجيل", reject_registration: "رفض طلب تسجيل",
  update_settings: "تعديل الإعدادات", init_settings: "إنشاء الإعدادات الأولية", init_admin: "تهيئة حساب المدير",
  add_employee: "إضافة عامل", update_employee: "تعديل عامل", delete_employee: "حذف عامل", import_employees: "استيراد عمال من Excel",
  set_attendance: "تسجيل حضور", move_shift: "نقل عامل لوردية", undo_attendance: "تراجع عن عملية حضور", bulk_clear_attendance: "مسح جماعي للحضور", clear_attendance: "حذف سجل حضور", bulk_attendance: "تسجيل جماعي للحضور", set_team_shift: "تحديد وردية فريق", reject_att_request: "رفض طلب حضور", add_leader: "إنشاء حساب قائد", delete_leader: "حذف حساب قائد", update_leader: "تعديل صلاحيات قائد",
  add_team: "إضافة فريق", update_team: "تعديل فريق", delete_team: "حذف فريق", seed_teams: "إنشاء فرق القادة", team_members: "تعديل أعضاء فريق",
  add_profession: "إضافة مهنة", rename_profession: "تعديل اسم مهنة", toggle_profession: "تغيير حالة مهنة", delete_profession: "حذف مهنة"
};
function auditEntry(action, target, extra = {}) {
  return { uid: auth.currentUser.uid, userName: S.name || "", role: S.role || "", action, target: target || "", at: serverTimestamp(), ...extra };
}

/* ---------- الحالة ---------- */
const S = { role: null, name: "", view: "dashboard", requests: {}, employees: {}, professions: {}, teams: {}, users: {}, settings: null, attReq: {}, unsub: [] };
async function createAuthUser(email, pw) {
  const a2 = initializeApp(firebaseConfig, "sec" + Date.now()), au = getAuth(a2);
  try { return (await createUserWithEmailAndPassword(au, email, pw)).user.uid; } finally { try { await signOut(au); } catch (_) {} }
}
const W = createAdmin({ db, S, esc, toast, auditEntry, authErr, createAuthUser });
const R = createRoles({ db, auth, S, esc, toast, authErr, shell: inner => shell(inner), signOut });
let registering = false;

onAuthStateChanged(auth, user => { if (!registering) resolve(user); });

async function resolve(user) {
  S.unsub.forEach(f => f()); S.unsub = [];
  document.body.classList.remove("admin");
  if (!user) return renderLanding();
  try {
    if (user.uid === SUPER_ADMIN_UID) {
      S.role = "admin"; S.name = user.email || "المدير";
      const u = await get(ref(db, "users/" + user.uid));
      if (!u.exists()) {
        const k = push(ref(db, "auditLogs")).key;
        await update(ref(db), {
          ["users/" + user.uid]: { role: "admin", active: true, name: S.name, createdAt: serverTimestamp() },
          ["auditLogs/" + k]: auditEntry("init_admin", S.name)
        });
      }
      return startAdmin();
    }
    const u = (await get(ref(db, "users/" + user.uid))).val();
    if (u) {
      if (!u.active) return renderMessage("حسابك موقوف", "تواصل مع الإدارة لإعادة تفعيله.", true);
      S.role = u.role; S.name = u.name || "";
      if (u.role === "admin") return startAdmin();
      if (u.role === "employee") return R.renderWorker(u);
      if (u.role === "leader") return R.renderLeader(u);
      return renderMessage("لا توجد صلاحية", "نوع الحساب غير معروف.", true);
    }
    const r = (await get(ref(db, "registrationRequests/" + user.uid))).val();
    if (r) return renderRequestStatus(r);
    if (user.isAnonymous) return renderRegister();
    return renderMessage("لا توجد صلاحية", "هذا الحساب غير مضاف في النظام.", true);
  } catch (e) {
    renderMessage("تعذر التحميل", authErr(e), true);
  }
}

/* ---------- شاشات الدخول ---------- */
function shell(inner) {
  A.innerHTML = `<div class="center"><div class="box"><img class="logo" src="logo.png" alt="ACROW">
  <h1>حضور مصنع 5</h1>${inner}<div class="inst-slot">${installHtml()}</div></div></div>`;
  bindInstall();
}
function renderLanding() {
  shell(`<p class="sub">تسجيل دخول الإدارة وقادة الفرق</p>
  <form id="f"><label>البريد الإلكتروني</label><input id="em" type="email" autocomplete="username" required dir="ltr">
  <label>كلمة السر</label><input id="pw" type="password" autocomplete="current-password" required dir="ltr">
  <div id="err"></div><button class="btn" id="go">دخول</button></form>
  <button class="link" id="reg">أنا عامل - تسجيل جديد</button>`);
  $("#f").onsubmit = async e => {
    e.preventDefault(); const b = $("#go"); b.disabled = true; b.textContent = "جاري الدخول...";
    try { await signInWithEmailAndPassword(auth, $("#em").value.trim(), $("#pw").value); }
    catch (er) { $("#err").innerHTML = `<div class="msg err">${esc(authErr(er))}</div>`; b.disabled = false; b.textContent = "دخول"; }
  };
  $("#reg").onclick = () => renderRegister();
}
function renderRegister() {
  shell(`<p class="sub">تسجيل عامل جديد - ثلاث بيانات فقط</p>
  <form id="f"><label>الاسم بالكامل</label><input id="nm" required maxlength="80">
  <label>رقم البصمة</label><input id="fp" inputmode="numeric" required maxlength="20" dir="ltr">
  <label>رقم التليفون</label><input id="ph" type="tel" required maxlength="20" dir="ltr">
  <div id="err"></div><button class="btn" id="go">إرسال طلب التسجيل</button></form>
  ${auth.currentUser ? "" : `<button class="link" id="back">رجوع</button>`}`);
  if ($("#back")) $("#back").onclick = renderLanding;
  $("#f").onsubmit = async e => {
    e.preventDefault();
    const name = $("#nm").value.trim().replace(/\s+/g, " "), fp = normDigits($("#fp").value), phone = normDigits($("#ph").value).replace(/[\s-]/g, "");
    const bad = name.length < 3 ? "اكتب الاسم بالكامل" : !/^[0-9A-Za-z]{1,20}$/.test(fp) ? "رقم البصمة يجب أن يكون أرقامًا أو حروفًا إنجليزية فقط"
      : !/^\+?[0-9]{6,19}$/.test(phone) ? "رقم التليفون غير صحيح" : "";
    if (bad) { $("#err").innerHTML = `<div class="msg err">${bad}</div>`; return; }
    const b = $("#go"); b.disabled = true; b.textContent = "جاري الإرسال...";
    registering = true;
    try {
      if (!auth.currentUser) await signInAnonymously(auth);
      const uid = auth.currentUser.uid;
      await set(ref(db, "registrationRequests/" + uid), { name, fp, phone, status: "pending", createdAt: serverTimestamp() });
      registering = false; resolve(auth.currentUser);
    } catch (er) {
      registering = false;
      $("#err").innerHTML = `<div class="msg err">${esc(authErr(er))}</div>`; b.disabled = false; b.textContent = "إرسال طلب التسجيل";
    }
  };
}
function renderRequestStatus(r) {
  if (r.status === "rejected")
    return shell(`<div class="msg err">تم رفض طلب التسجيل.${r.note ? "<br>السبب: " + esc(r.note) : ""}</div><p class="sub">تواصل مع الإدارة لمراجعة بياناتك.</p>`);
  shell(`<div class="msg warn">طلبك قيد مراجعة الإدارة</div>
  <div class="panel" style="margin-top:12px"><div>الاسم: <b>${esc(r.name)}</b></div><div>رقم البصمة: <b>${esc(r.fp)}</b></div><div>التليفون: <b dir="ltr">${esc(r.phone)}</b></div></div>
  <button class="btn sec" id="rf">تحديث الحالة</button>`);
  $("#rf").onclick = () => resolve(auth.currentUser);
}
function renderMessage(title, text, logout) {
  shell(`<h2 style="text-align:center">${esc(title)}</h2><div class="msg info">${esc(text)}</div>${logout ? `<button class="btn sec" id="lo">تسجيل خروج</button>` : ""}`);
  if (logout) $("#lo").onclick = () => signOut(auth);
}
/* ---------- لوحة المدير ---------- */
const NAV = [["dashboard", "لوحة التحكم"], ["att", "تسجيل الحضور"], ["areq", "طلبات الحضور"], ["reports", "التقارير"], ["print", "أوراق الطباعة"], ["workers", "العمال"], ["leaders", "القادة"], ["teams", "الفرق"], ["professions", "المهن"], ["requests", "طلبات التسجيل"], ["settings", "الإعدادات"], ["audit", "سجل العمليات"]];
async function startAdmin() {
  document.body.classList.add("admin");
  await ensureSettings();
  A.innerHTML = `<div class="top"><button class="ham" id="ham">☰</button><b id="ttl"></b></div>
  <div class="shade" id="shade"></div>
  <aside class="side" id="side"><img class="logo" src="logo.png" alt="">
  <div id="nav"></div><button class="nav" id="lo">تسجيل خروج</button><div class="inst-slot">${installHtml()}</div></aside>
  <main id="view"></main>`;
  bindInstall();
  const tog = o => { $("#side").classList.toggle("open", o); $("#shade").classList.toggle("open", o); };
  $("#ham").onclick = () => tog(true); $("#shade").onclick = () => tog(false);
  $("#lo").onclick = () => signOut(auth);
  $("#nav").onclick = e => { const b = e.target.closest("[data-v]"); if (b) { S.view = b.dataset.v; tog(false); paint(); } };
  S.unsub.push(onValue(ref(db, "registrationRequests"), s => { S.requests = s.val() || {}; paint(true); }, er => toast(authErr(er), true)));
  S.unsub.push(onValue(ref(db, "employees"), s => { S.employees = s.val() || {}; paint(true); }, er => toast(authErr(er), true)));
  S.unsub.push(onValue(ref(db, "professions"), s => { S.professions = s.val() || {}; paint(true); }, er => toast(authErr(er), true)));
  S.unsub.push(onValue(ref(db, "users"), s => { S.users = s.val() || {}; paint(true); }, er => toast(authErr(er), true)));
  S.unsub.push(onValue(ref(db, "settings"), s => { S.settings = s.val(); }, er => toast(authErr(er), true)));
  S.unsub.push(onValue(ref(db, "attendanceRequests"), s => { S.attReq = s.val() || {}; paint(true); }, er => toast(authErr(er), true)));
  S.unsub.push(onValue(ref(db, "teams"), s => { S.teams = s.val() || {}; paint(true); }, er => toast(authErr(er), true)));
  paint();
}
const pending = () => Object.entries(S.requests).filter(([, r]) => r.status === "pending");
function paint(live) {
  if (!$("#nav")) return;
  const n = pending().length, na = W.pendingCount();
  $("#nav").innerHTML = NAV.map(([k, t]) =>
    `<button class="nav ${S.view === k ? "act" : ""}" data-v="${k}">${t}${k === "requests" && n ? `<span class="badge">${n}</span>` : ""}${k === "areq" && na ? `<span class="badge">${na}</span>` : ""}</button>`).join("");
  $("#ttl").textContent = NAV.find(x => x[0] === S.view)[1];
  if (live && (S.view === "settings")) return; // لا نقاطع التعديل أثناء الكتابة
  if (live && S.view === "audit") return;
  if (live && (S.view === "reports" || S.view === "print")) return;
  if (!live) { $("#view").onclick = null; $("#view").onchange = null; delete $("#view").dataset.v; W.leave(); }
  ({ dashboard: vDash, requests: vReq, settings: vSettings, audit: vAudit, workers: () => W.vWorkers(live), professions: () => W.vProfs(live), att: () => W.vAtt(live), areq: () => W.vAReq(live), reports: () => W.vReports(live), print: () => W.vPrint(live), teams: () => W.vTeams(live), leaders: () => W.vLeaders(live) })[S.view]();
}
async function vDash() {
  const emps = Object.values(S.employees), today = cairoDate();
  $("#view").innerHTML = `<div class="cards">
  <div class="card red"><small>طلبات تسجيل قيد المراجعة</small><div class="n">${pending().length}</div></div>
  <div class="card red"><small>طلبات حضور قيد المراجعة</small><div class="n">${W.pendingCount()}</div></div>
  <div class="card"><small>العمال النشطون (يومية / معين)</small><div class="n">${emps.filter(e => e.type === "daily" && e.active !== false).length} / ${emps.filter(e => e.type === "permanent" && e.active !== false).length}</div></div>
  <div class="card"><small>الفرق</small><div class="n">${Object.keys(S.teams).length}</div></div></div>
  <div class="panel"><h2>حضور اليوم - ${esc(fmtDay(today))}</h2><div id="dtoday"><div class="spinner" style="margin:16px auto"></div></div></div>`;
  try {
    const A = (await get(ref(db, "attendance/" + today))).val() || {}, R2 = Object.values(A), sh = (S.settings && S.settings.shifts) || {};
    const c = (f) => R2.filter(f).length, nm = id => (sh[id] && sh[id].name) || id;
    const el = $("#dtoday"); if (!el) return;
    el.innerHTML = R2.length ? `<div class="cards"><div class="card green"><small>حاضر</small><div class="n">${c(r => r.st === "present")}</div></div><div class="card"><small>نصف يوم</small><div class="n">${c(r => r.st === "half")}</div></div>
      <div class="card red"><small>غائب</small><div class="n">${c(r => r.st === "absent")}</div></div><div class="card"><small>إجازة</small><div class="n">${c(r => r.st === "leave")}</div></div>
      <div class="card"><small>${esc(nm("s1"))} (حضور)</small><div class="n">${c(r => r.sh === "s1" && (r.st === "present" || r.st === "half"))}</div></div>
      <div class="card"><small>${esc(nm("s2"))} (حضور)</small><div class="n">${c(r => r.sh === "s2" && (r.st === "present" || r.st === "half"))}</div></div>
      <div class="card"><small>ساعات السهر اليوم</small><div class="n">${R2.reduce((a, r) => a + (Number(r.ot) || 0), 0)}</div></div></div>` : `<div class="msg info">لم يُسجَّل حضور اليوم بعد. افتح «تسجيل الحضور».</div>`;
  } catch (e) { const el = $("#dtoday"); if (el) el.innerHTML = `<div class="msg err">${esc(authErr(e))}</div>`; }
}
function vReq() {
  const list = pending();
  const done = Object.entries(S.requests).filter(([, r]) => r.status !== "pending").sort((a, b) => (b[1].reviewedAt || 0) - (a[1].reviewedAt || 0)).slice(0, 10);
  const card = ([uid, r], act) => `<div class="req"><b>${esc(r.name)}</b>
  <div class="k">البصمة: ${esc(r.fp)} · التليفون: <span dir="ltr">${esc(r.phone)}</span></div><div class="k">${fmtTime(r.createdAt)}</div>
  ${act ? `<div style="margin-top:10px"><button class="btn sm ok" data-a="ok" data-u="${esc(uid)}">اعتماد</button><button class="btn sm no" data-a="no" data-u="${esc(uid)}">رفض</button></div>`
      : `<div class="k">${r.status === "approved" ? "✔ معتمد" : "✖ مرفوض"}</div>`}</div>`;
  $("#view").innerHTML = `<div class="panel"><h2>قيد المراجعة (${list.length})</h2>${list.map(x => card(x, true)).join("") || `<div class="msg info">لا توجد طلبات جديدة</div>`}</div>
  ${done.length ? `<div class="panel"><h2>آخر القرارات</h2>${done.map(x => card(x, false)).join("")}</div>` : ""}`;
  $("#view").onclick = async e => {
    const b = e.target.closest("[data-a]"); if (!b) return;
    b.disabled = true;
    try { await (b.dataset.a === "ok" ? approve : reject)(b.dataset.u); } catch (er) { toast(authErr(er), true); b.disabled = false; }
  };
}
async function approve(uid) {
  const r = S.requests[uid]; if (!r) return;
  const fp = normDigits(r.fp);
  if (!/^[0-9A-Za-z]{1,20}$/.test(fp)) return toast("رقم البصمة غير صالح، ارفض الطلب", true);
  const idx = await get(ref(db, "fpIndex/" + fp));
  const up = {}; let empId, linked = false;
  if (idx.exists()) {
    empId = idx.val();
    const ex = S.employees[empId] || (await get(ref(db, "employees/" + empId))).val() || {};
    if (ex.uid && ex.uid !== uid) return toast("رقم البصمة مرتبط بحساب عامل آخر", true);
    up["employees/" + empId + "/uid"] = uid; up["employees/" + empId + "/accountStatus"] = "approved"; linked = true;
  } else {
    empId = push(ref(db, "employees")).key;
    up["employees/" + empId] = { name: r.name, fp, phone: r.phone, active: true, accountStatus: "approved", uid, createdAt: serverTimestamp() };
    up["fpIndex/" + fp] = empId;
  }
  up["users/" + uid] = { role: "employee", active: true, empId, name: r.name, createdAt: serverTimestamp() };
  up["registrationRequests/" + uid + "/status"] = "approved";
  up["registrationRequests/" + uid + "/reviewedBy"] = auth.currentUser.uid;
  up["registrationRequests/" + uid + "/reviewedAt"] = serverTimestamp();
  up["auditLogs/" + push(ref(db, "auditLogs")).key] = auditEntry("approve_registration", r.name, { note: linked ? "ربط بعامل موجود" : "إنشاء عامل جديد" });
  await update(ref(db), up);
  toast(linked ? "تم الربط بالعامل الموجود" : "تم اعتماد العامل (حدّد المهنة والنوع في مرحلة إدارة العمال)");
}
async function reject(uid) {
  const r = S.requests[uid]; if (!r) return;
  const note = prompt("سبب الرفض (اختياري)", "") ; if (note === null) return;
  const up = {};
  up["registrationRequests/" + uid + "/status"] = "rejected";
  if (note.trim()) up["registrationRequests/" + uid + "/note"] = note.trim().slice(0, 200);
  up["registrationRequests/" + uid + "/reviewedBy"] = auth.currentUser.uid;
  up["registrationRequests/" + uid + "/reviewedAt"] = serverTimestamp();
  up["auditLogs/" + push(ref(db, "auditLogs")).key] = auditEntry("reject_registration", r.name, { note: note.trim() });
  await update(ref(db), up);
  toast("تم رفض الطلب");
}

/* ---------- الإعدادات ---------- */
const DEFAULTS = {
  factory: { name: "ACROW", no: "5" },
  rules: { halfDayFactor: 0.5, monthlyPermissions: 2, overtimeMaxHours: 4 },
  shifts: {
    s1: { name: "الوردية الأولى", start: "07:00", end: "16:00", hours: 7.5, active: true },
    s2: { name: "الوردية الثانية", start: "15:30", end: "23:30", hours: 7, active: true }
  }
};
async function ensureSettings() {
  try {
    const s = await get(ref(db, "settings"));
    if (s.exists()) return;
    await update(ref(db), { settings: DEFAULTS, ["auditLogs/" + push(ref(db, "auditLogs")).key]: auditEntry("init_settings", "settings") });
  } catch (e) { toast(authErr(e), true); }
}
async function vSettings() {
  $("#view").innerHTML = `<div class="spinner" style="margin:40px auto"></div>`;
  const st = (await get(ref(db, "settings"))).val() || DEFAULTS;
  const sh = (k, s) => `<div class="panel"><h2>${esc(s.name)}</h2><div class="row">
  <div><label>اسم الوردية</label><input data-k="shifts/${k}/name" value="${esc(s.name)}"></div>
  <div><label>ساعات العمل المعتمدة</label><input data-k="shifts/${k}/hours" data-n type="number" step="0.25" min="1" max="16" value="${s.hours}"></div></div>
  <div class="row"><div><label>بداية</label><input data-k="shifts/${k}/start" type="time" value="${esc(s.start)}"></div>
  <div><label>نهاية</label><input data-k="shifts/${k}/end" type="time" value="${esc(s.end)}"></div></div></div>`;
  $("#view").innerHTML = `<form id="sf"><div class="panel"><h2>المصنع</h2><div class="row">
  <div><label>اسم المصنع</label><input data-k="factory/name" value="${esc(st.factory.name)}"></div>
  <div><label>رقم المصنع</label><input data-k="factory/no" value="${esc(st.factory.no)}"></div></div></div>
  ${sh("s1", st.shifts.s1)}${sh("s2", st.shifts.s2)}
  <div class="panel"><h2>قواعد الحساب</h2><div class="row">
  <div><label>قيمة نصف اليوم (من يوم)</label><input data-k="rules/halfDayFactor" data-n type="number" step="0.05" min="0" max="1" value="${st.rules.halfDayFactor}"></div>
  <div><label>أذونات الساعتين الشهرية لكل عامل</label><input data-k="rules/monthlyPermissions" data-n type="number" min="0" max="31" value="${st.rules.monthlyPermissions}"></div>
  <div><label>أقصى ساعات سهر للوردية</label><input data-k="rules/overtimeMaxHours" data-n type="number" min="0" max="8" value="${st.rules.overtimeMaxHours}"></div></div></div>
  <div class="msg info">القيم الأولية مأخوذة من تقريرك (7.5 ساعة للأولى و7 للثانية) ومواعيدك. عدّلها حسب الواقع (مثلًا في رمضان) ثم احفظ.</div>
  <button class="btn" id="sv">حفظ الإعدادات</button></form>`;
  $("#sf").onsubmit = async e => {
    e.preventDefault(); const b = $("#sv"); b.disabled = true;
    const next = JSON.parse(JSON.stringify(st));
    for (const i of document.querySelectorAll("#sf [data-k]")) {
      const p = i.dataset.k.split("/"); let o = next; while (p.length > 1) o = o[p.shift()];
      o[p[0]] = i.dataset.n !== undefined ? Number(i.value) : i.value.trim();
    }
    const ok = next.factory.name && Object.values(next.shifts).every(s => s.name && s.start && s.end && s.hours > 0) && next.rules.halfDayFactor >= 0 && next.rules.halfDayFactor <= 1;
    if (!ok) { toast("راجع القيم المدخلة", true); b.disabled = false; return; }
    try {
      await update(ref(db), { settings: next, ["auditLogs/" + push(ref(db, "auditLogs")).key]: auditEntry("update_settings", "settings", { old: JSON.stringify(st), new: JSON.stringify(next) }) });
      toast("تم حفظ الإعدادات");
    } catch (er) { toast(authErr(er), true); }
    b.disabled = false;
  };
}
async function vAudit() {
  $("#view").innerHTML = `<div class="spinner" style="margin:40px auto"></div>`;
  try {
    const s = await get(query(ref(db, "auditLogs"), orderByChild("at"), limitToLast(50)));
    const rows = []; s.forEach(c => { rows.unshift(c.val()); });
    $("#view").innerHTML = `<div class="panel"><h2>آخر ${rows.length} عملية</h2>${rows.map(r =>
      `<div class="log"><b>${esc(ACTIONS[r.action] || r.action)}</b>${r.target ? " - " + esc(r.target) : ""}${r.note ? `<br><small>${esc(r.note)}</small>` : ""}
      <br><small>${esc(r.userName)} · ${fmtTime(r.at)}</small></div>`).join("") || `<div class="msg info">لا توجد عمليات بعد</div>`}</div>`;
  } catch (e) { $("#view").innerHTML = `<div class="msg err">${esc(authErr(e))}</div>`; }
}
