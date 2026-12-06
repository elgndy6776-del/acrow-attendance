import { ref, get, update, push, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { nk, cleanName, normDigits } from "./import-logic.js";
import { LEADER_PERMS } from "./role-ui.js";

// أرقام بصمة قادة الفرق الثمانية (مطابقة من قائمة العمال)
export const LEADER_FPS = ["1239", "715", "1171", "779", "1510", "1083", "1240", "1830"];

export function createTeams(ctx, util) {
  const { db, S, esc, toast, auditEntry, authErr } = ctx;
  const { modal, closeModal } = util;
  const $ = s => document.querySelector(s);
  const view = () => $("#view");
  const aKey = () => push(ref(db, "auditLogs")).key;
  const hKey = () => push(ref(db, "teamHistory")).key;
  const byName = (a, b) => String(a.name).localeCompare(String(b.name), "ar");
  const members = tid => Object.entries(S.employees).filter(([, e]) => e.teamId === tid && e.active !== false);
  const teamName = id => (id && S.teams[id]) ? S.teams[id].name : "";
  const hist = (empId, from, to, name) => ({ empId, empName: name, from: from || null, to: to || null, by: auditEntry("x").uid, at: serverTimestamp() });

  function vTeams() {
    const T = Object.entries(S.teams).map(([id, t]) => ({ id, ...t })).sort(byName);
    const noTeam = Object.values(S.employees).filter(e => e.active !== false && !e.teamId).length;
    view().innerHTML = `<div class="panel"><div class="row">
      <button class="btn" id="addt" style="margin:0">+ إضافة فريق</button>
      ${T.length ? "" : `<button class="btn sec" id="seedt" style="margin:0">إنشاء فرق القادة الثمانية</button>`}</div>
      <div class="k" style="margin-top:8px">عمال نشطون بدون فريق: <b>${noTeam}</b></div></div>
      <div class="msg info">الوردية <b>ليست</b> مرتبطة بالفريق؛ تحدد وردية كل فريق يوميًا عند تسجيل الحضور (مرحلة الحضور) حسب القادة الموجودين.</div>
      ${T.map(t => {
        const m = members(t.id), L = S.employees[t.leaderEmpId];
        return `<div class="req"><b>${esc(t.name)}</b>${t.active === false ? ` <span class="tag off">موقوف</span>` : ""}
        <div class="k">القائد: ${L ? esc(L.name) + " (بصمة " + esc(L.fp) + ")" : "<span style='color:#c0392b'>غير محدد</span>"}</div>
        <div class="k">${m.length} عامل (${m.filter(x => x[1].type === "permanent").length} معين / ${m.filter(x => x[1].type === "daily").length} يومية)</div>
        <div style="margin-top:8px"><button class="btn sm sec" data-a="mem" data-i="${esc(t.id)}">الأعضاء</button>
        <button class="btn sm sec" data-a="acc" data-i="${esc(t.id)}">${L && L.leaderUid ? "حساب القائد ✔" : "حساب القائد"}</button>
        <button class="btn sm sec" data-a="edt" data-i="${esc(t.id)}">تعديل</button>
        <button class="btn sm no" data-a="del" data-i="${esc(t.id)}">حذف</button></div></div>`;
      }).join("") || `<div class="msg info">لا توجد فرق بعد.</div>`}`;
    $("#addt").onclick = () => openTeam(null);
    if ($("#seedt")) $("#seedt").onclick = seed;
    view().onclick = e => {
      const b = e.target.closest("[data-a]"); if (!b) return;
      const id = b.dataset.i;
      if (b.dataset.a === "edt") openTeam(id); else if (b.dataset.a === "acc") openAccount(id); else if (b.dataset.a === "mem") openMembers(id); else if (b.dataset.a === "del") delTeam(id);
    };
  }

  async function seed() {
    const byFp = {}; Object.entries(S.employees).forEach(([id, e]) => { byFp[String(e.fp)] = { id, ...e }; });
    const found = LEADER_FPS.map(fp => byFp[fp]).filter(Boolean);
    if (!found.length) return toast("لم أجد قادة الفرق في قائمة العمال. استورد العمال أولًا.", true);
    if (!confirm(`إنشاء ${found.length} فريق، كل فريق باسم قائده؟ يمكنك تعديل الأسماء بعدها.`)) return;
    try {
      const up = {};
      for (const L of found) {
        const tid = push(ref(db, "teams")).key;
        up["teams/" + tid] = { name: "فريق " + cleanName(L.name).split(" ").slice(0, 2).join(" "), leaderEmpId: L.id, leaderName: L.name, active: true, createdAt: serverTimestamp() };
        if (L.teamId !== tid) { up["employees/" + L.id + "/teamId"] = tid; up["teamHistory/" + hKey()] = hist(L.id, L.teamId, tid, L.name); }
      }
      up["auditLogs/" + aKey()] = auditEntry("seed_teams", "فرق القادة", { note: found.length + " فريق" });
      await update(ref(db), up); toast("تم إنشاء الفرق");
    } catch (er) { toast(authErr(er), true); }
  }

  function openTeam(id) {
    const t = id ? S.teams[id] : { active: true }; if (id && !t) return;
    const usedLeaders = new Set(Object.entries(S.teams).filter(([i]) => i !== id).map(([, x]) => x.leaderEmpId));
    const cand = Object.entries(S.employees).filter(([i, e]) => (e.active !== false && !usedLeaders.has(i)) || i === t.leaderEmpId)
      .map(([i, e]) => ({ id: i, ...e })).sort((a, b) => (a.type === "permanent" ? 0 : 1) - (b.type === "permanent" ? 0 : 1) || byName(a, b));
    modal(`<h2>${id ? "تعديل فريق" : "إضافة فريق"}</h2><form id="tf">
      <label>اسم الفريق</label><input id="tn" value="${esc(t.name || "")}" maxlength="60" required>
      <label>قائد الفريق</label><select id="tl"><option value="">اختر القائد</option>${cand.map(e => `<option value="${esc(e.id)}">${esc(e.name)} - ${esc(e.fp)}${e.type === "permanent" ? "" : " (يومية)"}</option>`).join("")}</select>
      <label style="display:flex;gap:8px;align-items:center;margin-top:14px"><input id="ta" type="checkbox" style="width:auto" ${t.active !== false ? "checked" : ""}> نشط</label>
      <div id="terr"></div><button class="btn" id="tsv">حفظ</button><button type="button" class="link" id="tcl">إلغاء</button></form>`);
    $("#tl").value = t.leaderEmpId || ""; $("#tcl").onclick = closeModal;
    const err = m => { $("#terr").innerHTML = `<div class="msg err">${esc(m)}</div>`; };
    $("#tf").onsubmit = async ev => {
      ev.preventDefault();
      const name = cleanName($("#tn").value), lid = $("#tl").value;
      if (name.length < 2) return err("اكتب اسم الفريق");
      if (!lid) return err("اختر قائد الفريق");
      if (Object.entries(S.teams).some(([i, x]) => i !== id && nk(x.name) === nk(name))) return err("يوجد فريق بنفس الاسم");
      const L = S.employees[lid];
      const rec = { name, leaderEmpId: lid, leaderName: L.name, active: $("#ta").checked };
      const up = {}; let tid = id;
      if (!id) { tid = push(ref(db, "teams")).key; up["teams/" + tid] = { ...rec, createdAt: serverTimestamp() }; }
      else { for (const k of Object.keys(rec)) if ((t[k] ?? null) !== rec[k]) up["teams/" + id + "/" + k] = rec[k]; up["teams/" + id + "/updatedAt"] = serverTimestamp(); }
      if (L.teamId !== tid) { up["employees/" + lid + "/teamId"] = tid; up["teamHistory/" + hKey()] = hist(lid, L.teamId, tid, L.name); }
      up["auditLogs/" + aKey()] = auditEntry(id ? "update_team" : "add_team", name, { note: "القائد: " + L.name });
      const b = $("#tsv"); b.disabled = true;
      try { await update(ref(db), up); closeModal(); toast("تم الحفظ"); } catch (er) { b.disabled = false; err(authErr(er)); }
    };
  }

  async function delTeam(id) {
    const t = S.teams[id]; if (!t) return;
    const m = Object.entries(S.employees).filter(([, e]) => e.teamId === id);
    if (!confirm(`حذف «${t.name}»؟\n${m.length ? "سيصبح " + m.length + " عامل بدون فريق (لا يُحذفون)." : ""}\nلا يمكن التراجع.`)) return;
    try {
      const up = { ["teams/" + id]: null, ["auditLogs/" + aKey()]: auditEntry("delete_team", t.name) };
      m.forEach(([eid, e]) => { up["employees/" + eid + "/teamId"] = null; up["teamHistory/" + hKey()] = hist(eid, id, null, e.name); });
      await update(ref(db), up); toast("تم حذف الفريق");
    } catch (er) { toast(authErr(er), true); }
  }

  function openMembers(id) {
    const t = S.teams[id]; if (!t) return;
    const sel = new Set(Object.entries(S.employees).filter(([, e]) => e.teamId === id).map(([i]) => i));
    const orig = new Set(sel);
    const all = Object.entries(S.employees).filter(([i, e]) => e.active !== false || sel.has(i)).map(([i, e]) => ({ id: i, ...e })).sort(byName);
    modal(`<h2>أعضاء ${esc(t.name)}</h2>
      <input id="mq" placeholder="بحث بالاسم أو البصمة"><div class="k" id="mc" style="margin:6px 0"></div>
      <div id="ml" style="max-height:50vh;overflow:auto"></div>
      <div id="merr"></div><button class="btn" id="msv">حفظ</button><button type="button" class="link" id="mcl">إلغاء</button>`);
    $("#mcl").onclick = closeModal;
    const draw = () => {
      const q = nk($("#mq").value), qd = normDigits($("#mq").value);
      $("#mc").textContent = `المحدد: ${sel.size}`;
      $("#ml").innerHTML = all.filter(e => !q || nk(e.name).includes(q) || String(e.fp).includes(qd)).map(e => {
        const other = e.teamId && e.teamId !== id ? teamName(e.teamId) : "";
        return `<label style="display:flex;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid #eee"><input type="checkbox" style="width:auto" data-e="${esc(e.id)}" ${sel.has(e.id) ? "checked" : ""}>
        <span>${esc(e.name)} <small class="k">${esc(e.fp)}</small>${other ? ` <span class="tag off">${esc(other)}</span>` : ""}</span></label>`;
      }).join("");
    };
    $("#mq").oninput = draw;
    $("#ml").onchange = e => { const c = e.target.closest("[data-e]"); if (!c) return; c.checked ? sel.add(c.dataset.e) : sel.delete(c.dataset.e); $("#mc").textContent = `المحدد: ${sel.size}`; };
    draw();
    $("#msv").onclick = async () => {
      if (t.leaderEmpId && !sel.has(t.leaderEmpId)) sel.add(t.leaderEmpId);
      const up = {}; let n = 0;
      for (const [eid, e] of Object.entries(S.employees)) {
        if (sel.has(eid) && e.teamId !== id) { up["employees/" + eid + "/teamId"] = id; up["teamHistory/" + hKey()] = hist(eid, e.teamId, id, e.name); n++; }
        else if (!sel.has(eid) && orig.has(eid)) { up["employees/" + eid + "/teamId"] = null; up["teamHistory/" + hKey()] = hist(eid, id, null, e.name); n++; }
      }
      if (!n) { closeModal(); return toast("لا توجد تغييرات"); }
      up["auditLogs/" + aKey()] = auditEntry("team_members", t.name, { note: n + " تغيير" });
      const b = $("#msv"); b.disabled = true;
      try { await update(ref(db), up); closeModal(); toast("تم حفظ الأعضاء"); }
      catch (er) { b.disabled = false; $("#merr").innerHTML = `<div class="msg err">${esc(authErr(er))}</div>`; }
    };
  }

  function openAccount(tid) { const t = S.teams[tid]; if (!t || !S.employees[t.leaderEmpId]) return toast("حدد قائد الفريق أولًا", true); return openLeader(t.leaderEmpId); }
  async function openLeader(empId) {
    const L = S.employees[empId]; if (!L) return toast("العامل غير موجود", true);
    const has = !!L.leaderUid; let u = null;
    if (has) { try { u = (await get(ref(db, "users/" + L.leaderUid))).val(); } catch (er) { return toast(authErr(er), true); } }
    const P = (u && u.perms) || { view: true, record: true, s1: true, s2: true, request: true, overtime: true, permission: false, phones: false, reports: true, approve: false };
    modal(`<h2>حساب القائد: ${esc(L.name)}</h2><form id="af">
      ${has ? `<div class="msg info">البريد: <b dir="ltr">${esc((u && u.email) || "")}</b><br>لتغيير كلمة السر استخدم Firebase Console ← Authentication.</div>`
        : `<label>البريد الإلكتروني</label><input id="aem" type="email" dir="ltr" required><label>كلمة السر (6 أحرف على الأقل)</label><input id="apw" type="text" dir="ltr" minlength="6" required>`}
      <label style="margin-top:12px"><b>الصلاحيات</b></label>
      ${LEADER_PERMS.map(([k, n]) => `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" style="width:auto" data-p="${k}" ${P[k] ? "checked" : ""}> ${esc(n)}</label>`).join("")}
      ${has ? `<label style="display:flex;gap:8px;align-items:center;margin-top:10px"><input id="aact" type="checkbox" style="width:auto" ${u && u.active !== false ? "checked" : ""}> الحساب مفعّل</label>` : ""}
      <div id="aerr"></div><button class="btn" id="asv">${has ? "حفظ الصلاحيات" : "إنشاء الحساب"}</button><button type="button" class="link" id="acl">إلغاء</button></form>`);
    $("#acl").onclick = closeModal;
    const err = m => { $("#aerr").innerHTML = `<div class="msg err">${esc(m)}</div>`; };
    $("#af").onsubmit = async ev => {
      ev.preventDefault(); const perms = {}; document.querySelectorAll("#af [data-p]").forEach(c => { perms[c.dataset.p] = c.checked; });
      const b = $("#asv"); b.disabled = true;
      try {
        if (has) {
          await update(ref(db), { ["users/" + L.leaderUid + "/perms"]: perms, ["users/" + L.leaderUid + "/active"]: $("#aact").checked, ["auditLogs/" + aKey()]: auditEntry("update_leader", L.name, { note: "تعديل صلاحيات" }) });
        } else {
          const em = $("#aem").value.trim(), pw = $("#apw").value;
          const uid = await ctx.createAuthUser(em, pw);
          await update(ref(db), { ["users/" + uid]: { role: "leader", active: true, empId, name: L.name, email: em, perms, createdAt: serverTimestamp() },
            ["employees/" + empId + "/leaderUid"]: uid, ["auditLogs/" + aKey()]: auditEntry("add_leader", L.name, { note: em }) });
        }
        closeModal(); toast("تم الحفظ");
      } catch (er) { b.disabled = false; err(er.code === "auth/email-already-in-use" ? "البريد مستخدم بالفعل" : er.code === "auth/weak-password" ? "كلمة السر ضعيفة" : er.code === "auth/invalid-email" ? "البريد غير صحيح" : authErr(er)); }
    };
  }

  /* ---------- شاشة القادة (بدون ربط بفريق) ---------- */
  function vLeaders() {
    const U = Object.entries(S.users || {}).filter(([, u]) => u.role === "leader").map(([uid, u]) => ({ uid, ...u })).sort((a, b) => String(a.name).localeCompare(String(b.name), "ar"));
    const pn = Object.fromEntries(LEADER_PERMS);
    view().innerHTML = `<div class="panel"><button class="btn" id="addl" style="margin:0">+ إضافة قائد</button>
      <div class="k" style="margin-top:8px">القائد ليس مربوطًا باسم فريق: تحدد له أي ورديات يحضّرها (الأولى والثانية)، ويقدر يحضّر أي عامل في الوردية حتى لو كان من فريق آخر.</div></div>
      ${U.map(u => { const P = u.perms || {}; return `<div class="req"><b>${esc(u.name)}</b> ${u.active === false ? `<span class="tag off">موقوف</span>` : `<span class="tag ok">مفعّل</span>`}
        <div class="k" dir="ltr" style="text-align:start">${esc(u.email || "")}</div>
        <div class="k">يحضّر: ${[P.record && P.s1 ? "الوردية الأولى" : "", P.record && P.s2 ? "الوردية الثانية" : ""].filter(Boolean).join(" + ") || "لا يحضّر مباشرة"} · صلاحيات مفعّلة: ${Object.keys(P).filter(k => P[k] && pn[k]).length} من ${LEADER_PERMS.length}</div>
        <div style="margin-top:8px"><button class="btn sm sec" data-a="perm" data-i="${esc(u.empId)}">الصلاحيات</button><button class="btn sm sec" data-a="tog" data-i="${esc(u.uid)}">${u.active === false ? "تفعيل" : "إيقاف"}</button><button class="btn sm no" data-a="del" data-i="${esc(u.uid)}">حذف الحساب</button></div></div>`; }).join("") || `<div class="msg info">لا يوجد قادة بعد. اضغط «إضافة قائد».</div>`}`;
    $("#addl").onclick = openPicker;
    view().onclick = async e => {
      const b = e.target.closest("[data-a]"); if (!b) return; const i = b.dataset.i;
      try {
        if (b.dataset.a === "perm") openLeader(i);
        else if (b.dataset.a === "tog") { const u = S.users[i]; await update(ref(db), { ["users/" + i + "/active"]: u.active === false, ["auditLogs/" + aKey()]: auditEntry("update_leader", u.name, { note: u.active === false ? "تفعيل" : "إيقاف" }) }); }
        else if (b.dataset.a === "del") { const u = S.users[i]; if (!confirm(`حذف حساب القائد «${u.name}»؟ لن يستطيع الدخول. (بيانات العامل لا تُحذف)`)) return;
          await update(ref(db), { ["users/" + i]: null, ["employees/" + u.empId + "/leaderUid"]: null, ["auditLogs/" + aKey()]: auditEntry("delete_leader", u.name) }); toast("تم حذف الحساب"); }
      } catch (er) { toast(authErr(er), true); }
    };
  }
  function openPicker() {
    const C = Object.entries(S.employees).filter(([, e]) => e.active !== false && !e.leaderUid).map(([id, e]) => ({ id, ...e })).sort((a, b) => String(a.name).localeCompare(String(b.name), "ar"));
    modal(`<h2>اختر القائد من قائمة العمال</h2><input id="lq2" placeholder="بحث بالاسم أو البصمة"><div id="ll" style="max-height:50vh;overflow:auto;margin-top:8px"></div><button type="button" class="link" id="lcl">إلغاء</button>`);
    $("#lcl").onclick = closeModal;
    const draw = () => { const q = nk($("#lq2").value), qd = normDigits($("#lq2").value);
      $("#ll").innerHTML = C.filter(e => !q || nk(e.name).includes(q) || String(e.fp).includes(qd)).slice(0, 60).map(e => `<div class="req clk" data-p="${esc(e.id)}"><b>${esc(e.name)}</b> <small class="k">${esc(e.fp)} · ${e.type === "permanent" ? "معين" : "يومية"}</small></div>`).join(""); };
    $("#lq2").oninput = draw; draw();
    $("#ll").onclick = e => { const c = e.target.closest("[data-p]"); if (c) openLeader(c.dataset.p); };
  }

  return { vTeams, vLeaders };
}
