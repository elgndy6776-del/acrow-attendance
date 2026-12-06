import { ref, get, update, push, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { nk, cleanName, normDigits, parseWorkers } from "./import-logic.js";
import { createTeams } from "./admin-teams.js";
import { createAtt } from "./admin-att.js";
import { createReports } from "./admin-reports.js";

const TYPE = { daily: "يومية", permanent: "معين" };
const SHIFT_FALLBACK = { s1: "الوردية الأولى", s2: "الوردية الثانية" };

export function createAdmin(ctx) {
  const { db, S, esc, toast, auditEntry, authErr } = ctx;
  const $ = s => document.querySelector(s);
  const view = () => $("#view");
  let shiftsCache = null;
  const getShifts = async () => shiftsCache || (shiftsCache = (await get(ref(db, "settings/shifts"))).val() || {});
  const shiftName = (id, sh) => id ? ((sh && sh[id] && sh[id].name) || SHIFT_FALLBACK[id] || id) : "";
  const profName = id => (id && S.professions[id]) ? S.professions[id].name : "";
  const aKey = () => push(ref(db, "auditLogs")).key;
  const strip = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

  /* ---------- نافذة منبثقة ---------- */
  function modal(html) {
    closeModal();
    const m = document.createElement("div"); m.className = "modal"; m.id = "modal";
    m.innerHTML = `<div class="modal-box">${html}</div>`;
    m.addEventListener("mousedown", e => { if (e.target === m) closeModal(); });
    document.body.appendChild(m); return m;
  }
  function closeModal() { const m = $("#modal"); if (m) m.remove(); }

  /* ---------- المهن ---------- */
  function vProfs() {
    const cnt = {}; Object.values(S.employees).forEach(e => { if (e.professionId) cnt[e.professionId] = (cnt[e.professionId] || 0) + 1; });
    const P = Object.entries(S.professions).map(([id, p]) => ({ id, ...p })).sort((a, b) => a.name.localeCompare(b.name, "ar"));
    view().innerHTML = `<div class="panel"><h2>إضافة مهنة</h2>
      <form id="pf" class="row"><input id="pn" placeholder="اسم المهنة" maxlength="40" required><button class="btn" style="margin:0">إضافة</button></form></div>
      <div class="panel"><h2>المهن (${P.length})</h2>${P.map(p => `<div class="req"><b>${esc(p.name)}</b>${p.active === false ? ` <span class="tag off">موقوفة</span>` : ""}
        <div class="k">${cnt[p.id] || 0} عامل</div>
        <div style="margin-top:8px"><button class="btn sm sec" data-a="ren" data-i="${esc(p.id)}">تعديل الاسم</button>
        <button class="btn sm sec" data-a="tog" data-i="${esc(p.id)}">${p.active === false ? "تفعيل" : "إيقاف"}</button>
        <button class="btn sm no" data-a="del" data-i="${esc(p.id)}" ${cnt[p.id] ? "disabled title='توجد عمال على هذه المهنة'" : ""}>حذف</button></div></div>`).join("")
        || `<div class="msg info">لا توجد مهن بعد. أضف مهنة، أو استورد العمال من Excel وستُضاف مهنهم تلقائيًا.</div>`}</div>`;
    $("#pf").onsubmit = async e => {
      e.preventDefault(); const name = cleanName($("#pn").value); if (!name) return;
      if (Object.values(S.professions).some(p => nk(p.name) === nk(name))) return toast("المهنة موجودة بالفعل", true);
      try {
        await update(ref(db), { ["professions/" + push(ref(db, "professions")).key]: { name, active: true, createdAt: serverTimestamp() }, ["auditLogs/" + aKey()]: auditEntry("add_profession", name) });
        toast("تمت إضافة المهنة");
      } catch (er) { toast(authErr(er), true); }
    };
    view().onclick = async e => {
      const b = e.target.closest("[data-a]"); if (!b || b.disabled) return;
      const id = b.dataset.i, p = S.professions[id]; if (!p) return;
      try {
        if (b.dataset.a === "ren") {
          const n = cleanName(prompt("الاسم الجديد للمهنة", p.name) || ""); if (!n || n === p.name) return;
          if (Object.entries(S.professions).some(([i, x]) => i !== id && nk(x.name) === nk(n))) return toast("يوجد مهنة بهذا الاسم", true);
          await update(ref(db), { ["professions/" + id + "/name"]: n, ["auditLogs/" + aKey()]: auditEntry("rename_profession", n, { note: p.name + " ← " + n }) });
          toast("تم تعديل الاسم");
        } else if (b.dataset.a === "tog") {
          const act = p.active === false;
          await update(ref(db), { ["professions/" + id + "/active"]: act, ["auditLogs/" + aKey()]: auditEntry("toggle_profession", p.name, { note: act ? "تفعيل" : "إيقاف" }) });
        } else if (b.dataset.a === "del") {
          if (!confirm("حذف المهنة «" + p.name + "» نهائيًا؟")) return;
          await update(ref(db), { ["professions/" + id]: null, ["auditLogs/" + aKey()]: auditEntry("delete_profession", p.name) });
          toast("تم حذف المهنة");
        }
      } catch (er) { toast(authErr(er), true); }
    };
  }

  /* ---------- العمال ---------- */
  const F = { q: "", type: "", prof: "", active: "1", acct: "", team: "" };
  const teamName = id => (id && S.teams[id]) ? S.teams[id].name : "";
  function filtered() {
    const q = nk(F.q), qd = normDigits(F.q);
    return Object.entries(S.employees).map(([id, e]) => ({ id, ...e })).filter(e =>
      (!q || nk(e.name).includes(q) || String(e.fp).includes(qd)) &&
      (!F.type || e.type === F.type) &&
      (!F.prof || (F.prof === "none" ? !e.professionId : e.professionId === F.prof)) &&
      (!F.team || (F.team === "none" ? !e.teamId : e.teamId === F.team)) &&
      (!F.active || (F.active === "1" ? e.active !== false : e.active === false)) &&
      (!F.acct || (F.acct === "approved" ? e.accountStatus === "approved" : e.accountStatus !== "approved"))
    ).sort((a, b) => String(a.name).localeCompare(String(b.name), "ar"));
  }
  async function refreshList() {
    const list = $("#wl"); if (!list) return;
    const sh = await getShifts(), L = filtered(), total = Object.keys(S.employees).length;
    $("#wc").textContent = `عرض ${L.length} من ${total}`;
    list.innerHTML = L.map(e => `<div class="req clk" data-e="${esc(e.id)}"><b>${esc(e.name)}</b>
      ${e.type ? `<span class="tag">${TYPE[e.type]}</span>` : `<span class="tag off">نوع غير محدد</span>`}${e.active === false ? ` <span class="tag off">غير نشط</span>` : ""}${e.accountStatus === "approved" ? ` <span class="tag ok">له حساب</span>` : ""}${e.teamId && teamName(e.teamId) ? ` <span class="tag">${esc(teamName(e.teamId))}</span>` : ""}
      <div class="k">بصمة ${esc(e.fp)} · ${esc(profName(e.professionId) || "مهنة غير محددة")}${e.defaultShift ? " · " + esc(shiftName(e.defaultShift, sh)) : ""}</div></div>`).join("")
      || `<div class="msg info">${total ? "لا نتائج مطابقة للفلاتر" : "لا يوجد عمال بعد. أضف عاملًا أو استورد قائمة من Excel."}</div>`;
  }
  function vWorkers(live) {
    if (live && $("#wl")) return refreshList();
    const profs = Object.entries(S.professions).sort((a, b) => a[1].name.localeCompare(b[1].name, "ar"));
    view().innerHTML = `<div class="panel"><div class="row">
      <button class="btn" id="addw" style="margin:0">+ إضافة عامل</button>
      <button class="btn sec" id="impw" style="margin:0">استيراد من Excel</button>
      <button class="btn sec" id="expw" style="margin:0">تنزيل القائمة</button></div>
      <input id="q" placeholder="بحث بالاسم أو رقم البصمة" value="${esc(F.q)}" style="margin-top:10px">
      <div class="row" style="margin-top:10px">
      <select id="ft"><option value="">كل الأنواع</option><option value="daily">يومية</option><option value="permanent">معين</option></select>
      <select id="fpf"><option value="">كل المهن</option><option value="none">بدون مهنة</option>${profs.map(([i, p]) => `<option value="${esc(i)}">${esc(p.name)}</option>`).join("")}</select>
      <select id="ftm"><option value="">كل الفرق</option><option value="none">بدون فريق</option>${Object.entries(S.teams).sort((a, b) => a[1].name.localeCompare(b[1].name, "ar")).map(([i, t]) => `<option value="${esc(i)}">${esc(t.name)}</option>`).join("")}</select>
      <select id="fa"><option value="1">النشطون</option><option value="0">غير النشطين</option><option value="">الكل</option></select>
      <select id="fc"><option value="">كل الحسابات</option><option value="approved">له حساب</option><option value="none">بدون حساب</option></select></div></div>
      <div id="wc" class="k" style="margin:0 4px 8px"></div><div id="wl"></div>`;
    $("#ftm").value = F.team; $("#ftm").onchange = e => { F.team = e.target.value; refreshList(); };
    $("#ft").value = F.type; $("#fpf").value = F.prof; $("#fa").value = F.active; $("#fc").value = F.acct;
    $("#q").oninput = e => { F.q = e.target.value; refreshList(); };
    $("#ft").onchange = e => { F.type = e.target.value; refreshList(); };
    $("#fpf").onchange = e => { F.prof = e.target.value; refreshList(); };
    $("#fa").onchange = e => { F.active = e.target.value; refreshList(); };
    $("#fc").onchange = e => { F.acct = e.target.value; refreshList(); };
    $("#addw").onclick = () => openEmp(null);
    $("#impw").onclick = openImport;
    $("#expw").onclick = exportList;
    view().onclick = e => { const c = e.target.closest("[data-e]"); if (c) openEmp(c.dataset.e); };
    refreshList();
  }

  async function openEmp(id) {
    const sh = await getShifts(), e = id ? S.employees[id] : { active: true };
    if (id && !e) return;
    const profs = Object.entries(S.professions).filter(([i, p]) => p.active !== false || i === e.professionId).sort((a, b) => a[1].name.localeCompare(b[1].name, "ar"));
    modal(`<h2>${id ? "تعديل عامل" : "إضافة عامل"}</h2><form id="ef">
      <label>الاسم بالكامل</label><input id="en" value="${esc(e.name || "")}" maxlength="80" required>
      <label>رقم البصمة</label><input id="efp" value="${esc(e.fp || "")}" maxlength="20" dir="ltr" required>
      <label>رقم التليفون (اختياري)</label><input id="eph" value="${esc(e.phone || "")}" maxlength="20" dir="ltr" type="tel">
      <label>المهنة</label><select id="epr"><option value="">غير محددة</option>${profs.map(([i, p]) => `<option value="${esc(i)}">${esc(p.name)}</option>`).join("")}</select>
      <label>نوع التعيين</label><select id="ety"><option value="">غير محدد</option><option value="daily">يومية</option><option value="permanent">معين</option></select>
      <label>الفريق</label><select id="etm"><option value="">بدون فريق</option>${Object.entries(S.teams).sort((a, b) => a[1].name.localeCompare(b[1].name, "ar")).map(([i, t]) => `<option value="${esc(i)}">${esc(t.name)}</option>`).join("")}</select>
      <label>الوردية المعتادة</label><select id="esh"><option value="">غير محددة</option><option value="s1">${esc(shiftName("s1", sh))}</option><option value="s2">${esc(shiftName("s2", sh))}</option></select>
      <label>تاريخ بداية العمل (اختياري)</label><input id="esd" type="date" value="${esc(e.startDate || "")}">
      <label style="display:flex;gap:8px;align-items:center;margin-top:14px"><input id="eac" type="checkbox" style="width:auto" ${e.active !== false ? "checked" : ""}> نشط</label>
      <div id="eerr"></div><button class="btn" id="esv">حفظ</button>
      ${id ? `<button type="button" class="btn no" id="edl">حذف العامل</button>` : ""}<button type="button" class="link" id="ecl">إلغاء</button></form>`);
    $("#epr").value = e.professionId || ""; $("#ety").value = e.type || ""; $("#esh").value = e.defaultShift || ""; $("#etm").value = (e.teamId && S.teams[e.teamId]) ? e.teamId : "";
    $("#ecl").onclick = closeModal;
    const err = m => { $("#eerr").innerHTML = `<div class="msg err">${esc(m)}</div>`; };
    $("#ef").onsubmit = async ev => {
      ev.preventDefault();
      const name = cleanName($("#en").value), fp = normDigits($("#efp").value).trim(), phone = normDigits($("#eph").value).replace(/[\s-]/g, "");
      if (name.length < 3) return err("اكتب الاسم بالكامل");
      if (!/^[0-9A-Za-z]{1,20}$/.test(fp)) return err("رقم البصمة: أرقام أو حروف إنجليزية فقط");
      if (phone && !/^\+?[0-9]{6,19}$/.test(phone)) return err("رقم التليفون غير صحيح");
      const b = $("#esv"); b.disabled = true;
      try {
        const idx = await get(ref(db, "fpIndex/" + fp));
        if (idx.exists() && idx.val() !== id) { b.disabled = false; return err("رقم البصمة مستخدم لعامل آخر"); }
        const rec = { name, fp, phone: phone || null, professionId: $("#epr").value || null, type: $("#ety").value || null,
          defaultShift: $("#esh").value || null, teamId: $("#etm").value || null, startDate: $("#esd").value || null, active: $("#eac").checked };
        const up = {}; let eid = id;
        if (!id) {
          eid = push(ref(db, "employees")).key;
          up["employees/" + eid] = { ...strip(rec), accountStatus: "none", createdAt: serverTimestamp() };
          up["fpIndex/" + fp] = eid;
          if (rec.teamId) up["teamHistory/" + push(ref(db, "teamHistory")).key] = { empId: eid, empName: name, from: null, to: rec.teamId, by: auditEntry("x").uid, at: serverTimestamp() };
          up["auditLogs/" + aKey()] = auditEntry("add_employee", name, { note: "بصمة " + fp });
        } else {
          const changed = [];
          for (const k of Object.keys(rec)) { if ((e[k] ?? null) !== rec[k]) { up["employees/" + id + "/" + k] = rec[k]; changed.push(k); } }
          if (!changed.length) { closeModal(); return toast("لا توجد تغييرات"); }
          up["employees/" + id + "/updatedAt"] = serverTimestamp();
          if ((e.teamId ?? null) !== rec.teamId) up["teamHistory/" + push(ref(db, "teamHistory")).key] = { empId: id, empName: name, from: e.teamId || null, to: rec.teamId, by: auditEntry("x").uid, at: serverTimestamp() };
          if (e.teamId && rec.teamId !== e.teamId && S.teams[e.teamId] && S.teams[e.teamId].leaderEmpId === id) { b.disabled = false; return err("هذا العامل قائد فريق «" + S.teams[e.teamId].name + "». غيّر قائد الفريق أولًا من شاشة الفرق."); }
          if (fp !== e.fp) { up["fpIndex/" + e.fp] = null; up["fpIndex/" + fp] = id; }
          if (e.uid && name !== e.name) up["users/" + e.uid + "/name"] = name;
          up["auditLogs/" + aKey()] = auditEntry("update_employee", name, { note: "تغيير: " + changed.join("، ") });
        }
        await update(ref(db), up);
        closeModal(); toast(id ? "تم حفظ التعديلات" : "تمت إضافة العامل");
      } catch (er) { b.disabled = false; err(authErr(er)); }
    };
    if (id) $("#edl").onclick = async () => {
      const led = Object.values(S.teams).find(t => t.leaderEmpId === id);
      if (led) return err("هذا العامل قائد فريق «" + led.name + "». غيّر قائد الفريق أولًا من شاشة الفرق.");
      if (!confirm(`حذف «${e.name}» نهائيًا؟\nلا يمكن التراجع. إذا كان له سجل حضور فالأفضل إيقافه (إلغاء علامة نشط) بدل الحذف.`)) return;
      try {
        const up = { ["employees/" + id]: null, ["fpIndex/" + e.fp]: null,
          ["auditLogs/" + aKey()]: auditEntry("delete_employee", e.name, { note: "بصمة " + e.fp }) };
        if (e.uid) { up["users/" + e.uid] = null; up["registrationRequests/" + e.uid] = null; }
        if (e.leaderUid) up["users/" + e.leaderUid] = null;
        await update(ref(db), up); closeModal(); toast("تم حذف العامل");
      } catch (er) { err(authErr(er)); }
    };
  }

  /* ---------- Excel ---------- */
  function loadXLSX() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
      s.onload = () => res(window.XLSX); s.onerror = () => rej(new Error("تعذر تحميل مكتبة Excel. تأكد من الإنترنت."));
      document.head.appendChild(s);
    });
  }
  async function exportList() {
    try {
      const X = await loadXLSX(), sh = await getShifts();
      const aoa = [["الاسم", "رقم البصمة", "التليفون", "المهنة", "نوع التعيين", "الوردية", "تاريخ الانضمام", "الحالة"]]
        .concat(filtered().map(e => [e.name, String(e.fp), e.phone || "", profName(e.professionId), TYPE[e.type] || "", e.defaultShift === "s1" ? "اولي" : e.defaultShift === "s2" ? "تانية" : "", e.startDate || "", e.active === false ? "غير نشط" : "نشط"]));
      const ws = X.utils.aoa_to_sheet(aoa), wb = X.utils.book_new();
      ws["!cols"] = [{ wch: 28 }, { wch: 14 }, { wch: 16 }, { wch: 18 }, { wch: 14 }, { wch: 12 }, { wch: 16 }, { wch: 10 }];
      wb.Workbook = { Views: [{ RTL: true }] }; X.utils.book_append_sheet(wb, ws, "العمال");
      X.writeFile(wb, "قائمة-العمال.xlsx"); toast("تم تنزيل الملف");
    } catch (er) { toast(er.message || authErr(er), true); }
  }
  function openImport() {
    modal(`<h2>استيراد عمال من Excel</h2>
      <div class="msg info">الأعمدة المطلوبة: <b>الاسم</b> و<b>رقم البصمة</b> (أو الكود). الاختيارية: التليفون، المهنة، نوع التعيين (يومية/معين)، الوردية (اولي/تانية)، تاريخ الانضمام، الحالة.<br>سيظهر لك فحص كامل قبل أي حفظ.</div>
      <label>اختر الملف (.xlsx)</label><input id="ifile" type="file" accept=".xlsx,.xls">
      <div id="ires"></div><button type="button" class="link" id="icl">إغلاق</button>`);
    $("#icl").onclick = closeModal;
    $("#ifile").onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      $("#ires").innerHTML = `<div class="spinner" style="margin:16px auto"></div>`;
      try {
        const X = await loadXLSX(); const wb = X.read(await f.arrayBuffer(), { type: "array", cellDates: true });
        const sheetSel = wb.SheetNames.length > 1;
        const run = name => {
          const aoa = X.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "", raw: true });
          showPreview(parseWorkers(aoa, S.employees, S.professions), sheetSel ? wb.SheetNames : null, name, run);
        };
        run(wb.SheetNames[0]);
      } catch (er) { $("#ires").innerHTML = `<div class="msg err">${esc(er.message || "تعذر قراءة الملف")}</div>`; }
    };
  }
  function showPreview(P, sheets, cur, rerun) {
    const box = $("#ires");
    const selHtml = sheets ? `<label>الورقة</label><select id="isheet">${sheets.map(s => `<option ${s === cur ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>` : "";
    if (P.fatal) { box.innerHTML = selHtml + `<div class="msg err">${esc(P.fatal)}</div>`; bindSheet(); return; }
    const errs = P.records.filter(r => r.status === "error"), np = Object.values(P.newProfs), ok = P.summary.new + P.summary.update;
    box.innerHTML = selHtml + `<div class="cards" style="margin-top:12px">
      <div class="card green"><small>جديد</small><div class="n">${P.summary.new}</div></div>
      <div class="card"><small>موجود (يُحدَّث)</small><div class="n">${P.summary.update}</div></div>
      <div class="card red"><small>أخطاء (لن تُستورد)</small><div class="n">${P.summary.error}</div></div></div>
      ${np.length ? `<div class="msg warn"><b>مهن جديدة ستُضاف (${np.length}):</b> ${np.map(esc).join("، ")}</div>` : ""}
      ${P.summary.update ? `<div class="msg info">العمال الموجودين مسبقًا (نفس رقم البصمة) سيتم تحديث مهنتهم ونوعهم وورديتهم وحالتهم فقط، ولن يتغير اسمهم أو حسابهم.</div>` : ""}
      ${errs.length ? `<div class="msg err"><b>الأخطاء:</b><br>${errs.slice(0, 30).map(r => `صف ${r.row}: ${esc(r.name || "")} - ${r.errors.map(esc).join("، ")}`).join("<br>")}${errs.length > 30 ? "<br>..." : ""}</div>` : ""}
      <button class="btn" id="igo" ${ok ? "" : "disabled"}>اعتماد استيراد ${ok} عامل</button><div id="iprog"></div>`;
    bindSheet();
    function bindSheet() { const s = $("#isheet"); if (s) s.onchange = () => rerun(s.value); }
    if ($("#igo")) $("#igo").onclick = () => commitImport(P);
  }
  async function commitImport(P) {
    const btn = $("#igo"); btn.disabled = true; const prog = $("#iprog");
    try {
      const up0 = {}, profIds = {};
      for (const [k, name] of Object.entries(P.newProfs)) { const id = push(ref(db, "professions")).key; profIds[k] = id; up0["professions/" + id] = { name, active: true, createdAt: serverTimestamp() }; }
      if (Object.keys(up0).length) await update(ref(db), up0);
      const recs = P.records.filter(r => r.status !== "error"); let done = 0;
      for (let i = 0; i < recs.length; i += 40) {
        const up = {};
        for (const r of recs.slice(i, i + 40)) {
          const pid = r.professionId || (r.newProfKey ? profIds[r.newProfKey] : null);
          if (r.status === "new") {
            const id = push(ref(db, "employees")).key;
            up["employees/" + id] = strip({ name: r.name, fp: r.fp, phone: r.phone, professionId: pid, type: r.type, defaultShift: r.defaultShift, startDate: r.startDate, active: r.active, accountStatus: "none", createdAt: serverTimestamp() });
            up["fpIndex/" + r.fp] = id;
          } else {
            const b = "employees/" + r.id + "/";
            if (pid) up[b + "professionId"] = pid; if (r.type) up[b + "type"] = r.type; if (r.defaultShift) up[b + "defaultShift"] = r.defaultShift;
            if (r.startDate) up[b + "startDate"] = r.startDate; if (r.phone) up[b + "phone"] = r.phone; up[b + "active"] = r.active; up[b + "updatedAt"] = serverTimestamp();
          }
        }
        await update(ref(db), up); done += Math.min(40, recs.length - i);
        prog.innerHTML = `<div class="msg info">تم حفظ ${done} من ${recs.length}...</div>`;
      }
      await update(ref(db), { ["auditLogs/" + aKey()]: auditEntry("import_employees", "استيراد Excel", { note: `جديد ${P.summary.new}، تحديث ${P.summary.update}، مهن جديدة ${Object.keys(P.newProfs).length}` }) });
      closeModal(); toast(`تم استيراد ${recs.length} عامل`);
    } catch (er) { btn.disabled = false; prog.innerHTML = `<div class="msg err">${esc(authErr(er))}<br>يمكنك إعادة الاستيراد، فلن يتكرر أحد (البصمة فريدة).</div>`; }
  }

  const T = createTeams(ctx, { modal, closeModal });
  const AT = createAtt(ctx, { modal, closeModal }), RP = createReports(ctx);
  return { vProfs, vWorkers, vTeams: T.vTeams, vLeaders: T.vLeaders, vAtt: AT.vAtt, vAReq: AT.vAReq, leave: AT.leave, pendingCount: AT.pendingCount, vReports: RP.vReports, vPrint: RP.vPrint };
}
