import { ref, get, update, push, onValue, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { nk, normDigits } from "./import-logic.js";
import { ST, SHIFT_NAME, PERM_KIND, cairoDate, addDays, monthDays, permHours, dayCalc, fmtDay, num } from "./core.js";

export function createAtt(ctx, util) {
  const { db, S, esc, toast, auditEntry, authErr } = ctx;
  const { modal, closeModal } = util;
  const $ = s => document.querySelector(s);
  const view = () => $("#view");
  const aKey = () => push(ref(db, "auditLogs")).key;
  const shifts = () => (S.settings && S.settings.shifts) || {};
  const rules = () => (S.settings && S.settings.rules) || {};
  const shName = id => (shifts()[id] && shifts()[id].name) || SHIFT_NAME[id] || id;
  const byName = (a, b) => String(a.name).localeCompare(String(b.name), "ar");
  const maxOt = () => Number(rules().overtimeMaxHours ?? 4);
  const limit = () => Number(rules().monthlyPermissions ?? 2);

  let date = cairoDate(), unsubs = [], A = {}, PL = {};
  const leave = () => { unsubs.forEach(f => f()); unsubs = []; };

  const shiftOf = e => (e.teamId && PL[e.teamId]) || e.defaultShift || "s1";
  const snap = (eid, e, sh) => ({ sh, tm: e.teamId || null, pr: e.professionId || null, ty: e.type || null });

  /* سجلات عامل خلال شهر (للحد الشهري والتقارير) */
  async function empMonth(eid, ym) {
    const days = monthDays(ym);
    const r = await Promise.all(days.map(d => get(ref(db, `attendance/${d}/${eid}`)).then(s => [d, s.val()])));
    return r.filter(x => x[1]);
  }
  /* يفحص حد الأذونات الشهري. يرجع pm معدّل أو null إذا رفض المدير */
  async function permCheck(eid, d, pm) {
    if (!pm || pm.k !== "short") return pm;
    const recs = await empMonth(eid, d.slice(0, 7));
    const used = recs.filter(([dd, r]) => dd !== d && r.pm && r.pm.k === "short").length;
    if (used < limit()) { const { x, ...rest } = pm; return rest; }
    if (!confirm(`هذا العامل استخدم ${used} من ${limit()} أذونات ساعتين هذا الشهر.\nاعتماد هذا الإذن كاستثناء طارئ يُخصم من الشهر القادم؟\n(إلغاء = رفض الإذن)`)) return null;
    return { ...pm, x: true };
  }
  const clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

  async function writeRec(eid, d, rec, note, extra = {}) {
    const e = S.employees[eid] || {};
    const up = {
      ["attendance/" + d + "/" + eid]: rec ? { ...clean(rec), by: auditEntry("x").uid, at: serverTimestamp() } : null,
      ["auditLogs/" + aKey()]: auditEntry(rec ? "set_attendance" : "clear_attendance", e.name || eid, { note: `${d}: ${note}` }), ...extra
    };
    await update(ref(db), up);
  }
  const txt = r => !r ? "بدون سجل" : `${ST[r.st]}${r.sh ? " · " + shName(r.sh) : ""}${r.ot ? " · سهر " + r.ot + "س" : ""}${r.pm ? " · " + PERM_KIND[r.pm.k] + " (" + num(permHours(r.pm)) + "س" + (r.pm.x ? "، استثناء" : "") + ")" : ""}${r.note ? " · " + r.note : ""}`;

  /* ---------- شاشة تسجيل الحضور ---------- */
  function vAtt(live) {
    if (live && view().dataset.v === "att") return draw();
    leave(); view().dataset.v = "att"; A = {}; PL = {};
    view().innerHTML = `<div class="panel"><div class="row" style="align-items:center">
      <button class="btn sm sec" id="dn" style="margin:0">◀</button><input id="dd" type="date" value="${date}" style="flex:1">
      <button class="btn sm sec" id="dp" style="margin:0">▶</button><button class="btn sm sec" id="dt" style="margin:0">اليوم</button></div>
      <div id="dl" class="k" style="margin-top:6px"></div></div><div id="ds" class="cards"></div><div id="al"></div>`;
    const go = d => { if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { date = d; vAtt(false); } };
    $("#dd").onchange = e => go(e.target.value); $("#dn").onclick = () => go(addDays(date, -1)); $("#dp").onclick = () => go(addDays(date, 1)); $("#dt").onclick = () => go(cairoDate());
    $("#dl").textContent = fmtDay(date);
    unsubs.push(onValue(ref(db, "attendance/" + date), s => { A = s.val() || {}; draw(); }, er => toast(authErr(er), true)));
    unsubs.push(onValue(ref(db, "dailyPlan/" + date), s => { PL = s.val() || {}; draw(); }, er => toast(authErr(er), true)));
    $("#al").onclick = onClick; $("#al").onchange = onChange;
  }

  function groups() {
    const T = Object.entries(S.teams).filter(([, t]) => t.active !== false).map(([id, t]) => ({ id, name: t.name, leader: t.leaderName })).sort(byName);
    const G = T.map(t => ({ ...t, m: [] })); const none = { id: "", name: "بدون فريق", m: [] };
    Object.entries(S.employees).forEach(([id, e]) => {
      if (e.active === false && !A[id]) return;
      const g = G.find(x => x.id === e.teamId) || none; g.m.push({ id, ...e });
    });
    G.push(none); G.forEach(g => g.m.sort(byName)); return G.filter(g => g.m.length);
  }

  function draw() {
    const box = $("#al"); if (!box) return;
    const G = groups(), recs = Object.values(A);
    const c = k => recs.filter(r => r.st === k).length;
    $("#ds").innerHTML = `<div class="card green"><small>حاضر</small><div class="n">${c("present")}</div></div><div class="card"><small>نصف يوم</small><div class="n">${c("half")}</div></div>
      <div class="card red"><small>غائب</small><div class="n">${c("absent")}</div></div><div class="card"><small>إجازة</small><div class="n">${c("leave")}</div></div>`;
    const ot = Array.from({ length: maxOt() + 1 }, (_, i) => i);
    box.innerHTML = G.map(g => {
      const done = g.m.filter(e => A[e.id]).length;
      return `<div class="panel"><div class="team-h"><div><b>${esc(g.name)}</b>${g.leader ? `<div class="k">القائد: ${esc(g.leader)}</div>` : ""}</div>
      ${g.id ? `<select data-pl="${esc(g.id)}"><option value="">وردية الفريق: حسب المعتاد</option><option value="s1">${esc(shName("s1"))}</option><option value="s2">${esc(shName("s2"))}</option></select>` : ""}</div>
      <div class="k">سُجّل ${done} من ${g.m.length}</div>
      <button class="btn sm sec" data-all="${esc(g.id)}">تسجيل الكل حاضر</button>
      ${g.m.map(e => { const r = A[e.id]; const on = r && (r.st === "present" || r.st === "half");
        return `<div class="wr" data-e="${esc(e.id)}"><div><b>${esc(e.name)}</b> <small class="k">${esc(e.fp)}</small>${e.type === "daily" ? ` <span class="tag">يومية</span>` : ""}${e.active === false ? ` <span class="tag off">غير نشط</span>` : ""}
        ${r ? `<span class="k"> ${esc(shName(r.sh))}</span>` : ""}</div>
        <div class="chips">${Object.keys(ST).map(k => `<button class="chip ${r && r.st === k ? "act " + k : ""}" data-s="${k}">${ST[k]}</button>`).join("")}</div>
        <div class="row" style="align-items:center;margin-top:6px"><label class="k" style="margin:0">سهر</label>
        <select data-ot ${on ? "" : "disabled"} style="width:auto">${ot.map(i => `<option value="${i}" ${(r && r.ot || 0) === i ? "selected" : ""}>${i}</option>`).join("")}</select>
        <button class="btn sm sec" data-d style="margin:0">${r && r.pm ? "إذن ✔ " : ""}تفاصيل</button></div>
        ${r && (r.pm || r.note) ? `<div class="k">${r.pm ? esc(PERM_KIND[r.pm.k]) + " " + num(permHours(r.pm)) + " س" + (r.pm.x ? " (استثناء)" : "") : ""} ${esc(r.note || "")}</div>` : ""}</div>`; }).join("")}</div>`;
    }).join("") || `<div class="msg info">لا يوجد عمال. أضف عمالًا أولًا.</div>`;
    box.querySelectorAll("[data-pl]").forEach(s => { s.value = PL[s.dataset.pl] || ""; });
  }

  async function onClick(e) {
    const row = e.target.closest("[data-e]"), chip = e.target.closest("[data-s]"), all = e.target.closest("[data-all]"), det = e.target.closest("[data-d]");
    try {
      if (chip && row) {
        const eid = row.dataset.e, emp = S.employees[eid], old = A[eid], st = chip.dataset.s;
        if (old && old.st === st) return writeRec(eid, date, null, "إلغاء التسجيل");
        const keep = (st === "present" || st === "half") && old ? { ot: old.ot, pm: old.pm } : {};
        return writeRec(eid, date, { st, ...snap(eid, emp, old ? old.sh : shiftOf(emp)), ...keep, note: old && old.note }, ST[st]);
      }
      if (det && row) return openDetail(row.dataset.e);
      if (all) {
        const tid = all.dataset.all, up = {}; let n = 0;
        Object.entries(S.employees).forEach(([id, emp]) => {
          if (emp.active === false || (emp.teamId || "") !== tid || A[id]) return;
          up["attendance/" + date + "/" + id] = { st: "present", ...clean(snap(id, emp, shiftOf(emp))), by: auditEntry("x").uid, at: serverTimestamp() }; n++;
        });
        if (!n) return toast("الكل مسجل بالفعل");
        up["auditLogs/" + aKey()] = auditEntry("bulk_attendance", tid ? S.teams[tid].name : "بدون فريق", { note: `${date}: ${n} حاضر` });
        await update(ref(db), up); toast(`تم تسجيل ${n} حاضر`);
      }
    } catch (er) { toast(authErr(er), true); }
  }
  async function onChange(e) {
    try {
      const pl = e.target.closest("[data-pl]"), ot = e.target.closest("[data-ot]"), row = e.target.closest("[data-e]");
      if (pl) {
        const tid = pl.dataset.pl, v = pl.value || null, up = { ["dailyPlan/" + date + "/" + tid]: v };
        Object.entries(A).forEach(([eid, r]) => { const emp = S.employees[eid]; if (emp && emp.teamId === tid) up["attendance/" + date + "/" + eid + "/sh"] = v || emp.defaultShift || "s1"; });
        up["auditLogs/" + aKey()] = auditEntry("set_team_shift", S.teams[tid].name, { note: `${date}: ${v ? shName(v) : "حسب المعتاد"}` });
        await update(ref(db), up);
      } else if (ot && row) {
        const eid = row.dataset.e, r = A[eid]; if (!r) return;
        await writeRec(eid, date, { ...r, ot: Number(ot.value) || null }, "سهر " + ot.value + " س");
      }
    } catch (er) { toast(authErr(er), true); }
  }

  async function openDetail(eid) {
    const emp = S.employees[eid], r = A[eid] || null; if (!emp) return;
    const pm = (r && r.pm) || null;
    modal(`<h2>${esc(emp.name)}</h2><div class="k">${esc(fmtDay(date))}</div><form id="df">
      <label>الحالة</label><select id="dst">${Object.entries(ST).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
      <label>الوردية</label><select id="dsh"><option value="s1">${esc(shName("s1"))}</option><option value="s2">${esc(shName("s2"))}</option></select>
      <label>ساعات السهر (0 - ${maxOt()})</label><input id="dot" type="number" min="0" max="${maxOt()}" step="0.5" value="${(r && r.ot) || 0}">
      <label>إذن</label><select id="dpk"><option value="">بدون إذن</option><option value="short">إذن ساعتين</option><option value="exit">إذن خروج وعودة</option></select>
      <div id="dps" style="display:none"><div class="row"><div><label>عدد الساعات</label><input id="dph" type="number" min="0.5" max="4" step="0.5" value="${(pm && pm.h) || 2}"></div></div></div>
      <div id="dpe" style="display:none"><div class="row"><div><label>وقت الخروج</label><input id="dpo" type="time" value="${(pm && pm.o) || ""}"></div><div><label>وقت الرجوع</label><input id="dpb" type="time" value="${(pm && pm.b) || ""}"></div></div></div>
      <div id="dcount" class="k"></div>
      <label>ملاحظة</label><input id="dnt" maxlength="120" value="${esc((r && r.note) || "")}">
      <div id="derr"></div><button class="btn" id="dsv">حفظ</button>${r ? `<button type="button" class="btn no" id="ddl">حذف السجل</button>` : ""}<button type="button" class="link" id="dcl">إلغاء</button></form>`);
    $("#dst").value = (r && r.st) || "present"; $("#dsh").value = (r && r.sh) || shiftOf(emp); $("#dpk").value = (pm && pm.k) || "";
    const sync = () => { $("#dps").style.display = $("#dpk").value === "short" ? "" : "none"; $("#dpe").style.display = $("#dpk").value === "exit" ? "" : "none"; };
    $("#dpk").onchange = sync; sync(); $("#dcl").onclick = closeModal;
    empMonth(eid, date.slice(0, 7)).then(rs => { const el = $("#dcount"); if (el) el.textContent = `أذونات الساعتين هذا الشهر: ${rs.filter(x => x[1].pm && x[1].pm.k === "short").length} من ${limit()}`; }).catch(() => {});
    const err = m => { $("#derr").innerHTML = `<div class="msg err">${esc(m)}</div>`; };
    if (r) $("#ddl").onclick = async () => { if (!confirm("حذف سجل هذا اليوم؟")) return; try { await writeRec(eid, date, null, "حذف السجل"); closeModal(); toast("تم الحذف"); } catch (er) { err(authErr(er)); } };
    $("#df").onsubmit = async ev => {
      ev.preventDefault();
      const st = $("#dst").value, worked = st === "present" || st === "half";
      let ot = Number($("#dot").value) || 0; if (ot < 0 || ot > maxOt()) return err("السهر من 0 إلى " + maxOt() + " ساعات");
      let pmN = null; const k = $("#dpk").value;
      if (k && !worked) return err("الإذن يُسجَّل للحاضر أو نصف اليوم فقط");
      if (!worked) ot = 0;
      if (k === "short") pmN = { k, h: Number($("#dph").value) || 2 };
      if (k === "exit") { if (!$("#dpo").value || !$("#dpb").value) return err("اكتب وقت الخروج ووقت الرجوع"); pmN = { k, o: $("#dpo").value, b: $("#dpb").value }; }
      const b = $("#dsv"); b.disabled = true;
      try {
        if (pmN) { pmN = await permCheck(eid, date, pmN); if (!pmN) { b.disabled = false; return; } }
        await writeRec(eid, date, { st, ...snap(eid, emp, $("#dsh").value), ot: ot || null, pm: pmN, note: $("#dnt").value.trim() || null }, ST[st] + (ot ? " + سهر" + ot : "") + (pmN ? " + " + PERM_KIND[pmN.k] : ""));
        closeModal(); toast("تم الحفظ");
      } catch (er) { b.disabled = false; err(authErr(er)); }
    };
  }

  /* ---------- طلبات الحضور (من القادة والعمال) ---------- */
  const flat = () => Object.entries(S.attReq || {}).flatMap(([uid, o]) => Object.entries(o || {}).map(([rid, r]) => ({ uid, rid, ...r })));
  const pendingReq = () => flat().filter(r => r.status === "pending");
  const propTxt = p => !p ? "" : [p.st === "clear" ? "حذف السجل" : p.st ? ST[p.st] : "", p.sh ? shName(p.sh) : "", p.ot != null ? "سهر " + p.ot + " س" : "", p.pm ? PERM_KIND[p.pm.k] + " (" + num(permHours(p.pm)) + " س)" : "", p.note || ""].filter(Boolean).join(" · ");

  async function vAReq() {
    leave(); view().dataset.v = "areq";
    const P = pendingReq().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const D = flat().filter(r => r.status !== "pending").sort((a, b) => (b.reviewedAt || 0) - (a.reviewedAt || 0)).slice(0, 15);
    const card = (r, act) => `<div class="req"><b>${esc(r.empName)}</b> <span class="tag">${r.kind === "self" ? "طلب من العامل" : "تعديل قائد: " + esc(r.byName || "")}</span>
      <div class="k">${esc(fmtDay(r.date))}</div><div>المطلوب: ${esc(propTxt(r.proposed))}</div>
      ${r.reason ? `<div class="k">السبب: ${esc(r.reason)}</div>` : ""}
      ${act ? `<div class="k" data-cur="${esc(r.uid)}|${esc(r.rid)}">الحالي: ...</div><div style="margin-top:8px"><button class="btn sm ok" data-ok="${esc(r.uid)}|${esc(r.rid)}">اعتماد</button><button class="btn sm no" data-no="${esc(r.uid)}|${esc(r.rid)}">رفض</button></div>`
        : `<div class="k">${r.status === "approved" ? "✔ معتمد" : "✖ مرفوض"}${r.note ? " - " + esc(r.note) : ""}</div>`}</div>`;
    view().innerHTML = `<div class="panel"><h2>قيد المراجعة (${P.length})</h2>${P.map(r => card(r, true)).join("") || `<div class="msg info">لا توجد طلبات</div>`}</div>
      ${D.length ? `<div class="panel"><h2>آخر القرارات</h2>${D.map(r => card(r, false)).join("")}</div>` : ""}`;
    P.forEach(r => get(ref(db, `attendance/${r.date}/${r.empId}`)).then(s => { const el = view().querySelector(`[data-cur="${CSS.escape(r.uid + "|" + r.rid)}"]`); if (el) el.textContent = "الحالي: " + txt(s.val()); }).catch(() => {}));
    view().onclick = async e => {
      const ok = e.target.closest("[data-ok]"), no = e.target.closest("[data-no]"), b = ok || no; if (!b) return;
      const [uid, rid] = (ok ? b.dataset.ok : b.dataset.no).split("|"); const r = (S.attReq[uid] || {})[rid]; if (!r || r.status !== "pending") return;
      b.disabled = true;
      try { await (ok ? approveReq(uid, rid, r) : rejectReq(uid, rid, r)); } catch (er) { toast(authErr(er), true); b.disabled = false; }
    };
  }
  async function approveReq(uid, rid, r) {
    const emp = S.employees[r.empId]; if (!emp) return toast("العامل غير موجود", true);
    const old = (await get(ref(db, `attendance/${r.date}/${r.empId}`))).val(), p = r.proposed || {};
    const review = { ["attendanceRequests/" + uid + "/" + rid + "/status"]: "approved", ["attendanceRequests/" + uid + "/" + rid + "/reviewedBy"]: auditEntry("x").uid, ["attendanceRequests/" + uid + "/" + rid + "/reviewedAt"]: serverTimestamp() };
    if (p.st === "clear") { await writeRec(r.empId, r.date, null, "حذف بطلب", review); return toast("تم اعتماد الطلب"); }
    const st = p.st || (old && old.st); if (!st) return toast("لا يوجد سجل حضور لهذا اليوم؛ الطلب لا يحدد الحالة", true);
    let pm = p.pm !== undefined ? p.pm : (old && old.pm) || null;
    if (p.pm) { pm = await permCheck(r.empId, r.date, p.pm); if (!pm) return toast("لم يُعتمد الإذن", true); }
    const worked = st === "present" || st === "half";
    const rec = { st, ...snap(r.empId, emp, p.sh || (old && old.sh) || emp.defaultShift || "s1"), ot: worked ? (p.ot != null ? p.ot : old && old.ot) || null : null, pm: worked ? pm : null, note: p.note || (old && old.note) || null };
    await writeRec(r.empId, r.date, rec, "اعتماد طلب: " + propTxt(p), review); toast("تم اعتماد الطلب وتسجيله");
  }
  async function rejectReq(uid, rid, r) {
    const note = prompt("سبب الرفض (اختياري)", ""); if (note === null) return;
    const up = { ["attendanceRequests/" + uid + "/" + rid + "/status"]: "rejected", ["attendanceRequests/" + uid + "/" + rid + "/reviewedBy"]: auditEntry("x").uid, ["attendanceRequests/" + uid + "/" + rid + "/reviewedAt"]: serverTimestamp(),
      ["auditLogs/" + aKey()]: auditEntry("reject_att_request", r.empName, { note: `${r.date}: ${propTxt(r.proposed)}` }) };
    if (note.trim()) up["attendanceRequests/" + uid + "/" + rid + "/note"] = note.trim().slice(0, 200);
    await update(ref(db), up); toast("تم رفض الطلب");
  }

  return { vAtt, vAReq, leave, pendingCount: () => pendingReq().length, empMonth, txt };
}
