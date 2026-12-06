import { ref, get, update, push, onValue, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { nk, normDigits } from "./import-logic.js";
import { ST, SHIFT_NAME, PERM_KIND, cairoDate, addDays, monthDays, permHours, dayCalc, fmtDay, num, listen, matchEmp, voiceErr } from "./core.js";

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

  let date = cairoDate(), unsubs = [], A = {}, PL = {}, tab = "s1", undo = null, Q = { t: "", ids: null };
  const leave = () => { unsubs.forEach(f => f()); unsubs = []; };

  const shiftOf = e => (e.id && A[e.id] && A[e.id].sh) || (e.id && PL.emp && PL.emp[e.id]) || (e.teamId && PL[e.teamId]) || e.defaultShift || "s1";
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

  const stamp = () => ({ by: auditEntry("x").uid, at: serverTimestamp() });
  /* كتابة مع حفظ نسخة للتراجع (لما تكون كل التعديلات على اليوم المفتوح) */
  async function doWrite(up, label) {
    const keys = Object.keys(up).filter(k => k.startsWith("attendance/")), vals = {};
    let ok = keys.length > 0;
    for (const k of keys) { const [, d, eid] = k.split("/"); if (d !== date || k.split("/").length !== 3) { ok = false; break; } vals[k] = A[eid] ? JSON.parse(JSON.stringify(A[eid])) : null; }
    await update(ref(db), up);
    undo = ok ? { label, vals } : null; drawUndo();
  }
  async function doUndo() {
    if (!undo) return; const u = undo; undo = null; drawUndo();
    try { await update(ref(db), { ...u.vals, ["auditLogs/" + aKey()]: auditEntry("undo_attendance", u.label, { note: date }) }); toast("تم التراجع"); } catch (er) { toast(authErr(er), true); }
  }
  function drawUndo() { const b = $("#undo"); if (!b) return; b.style.display = undo ? "" : "none"; if (undo) b.textContent = "↩ تراجع: " + undo.label; }
  async function writeRec(eid, d, rec, note, extra = {}) {
    const e = S.employees[eid] || {};
    const up = {
      ["attendance/" + d + "/" + eid]: rec ? { ...clean(rec), ...stamp() } : null,
      ["auditLogs/" + aKey()]: auditEntry(rec ? "set_attendance" : "clear_attendance", e.name || eid, { note: `${d}: ${note}` }), ...extra
    };
    await doWrite(up, (e.name || "") + " - " + note);
  }
  const txt = r => !r ? "بدون سجل" : `${ST[r.st]}${r.sh ? " · " + shName(r.sh) : ""}${r.ot ? " · سهر " + r.ot + "س" : ""}${r.pm ? " · " + PERM_KIND[r.pm.k] + " (" + num(permHours(r.pm)) + "س" + (r.pm.x ? "، استثناء" : "") + ")" : ""}${r.note ? " · " + r.note : ""}`;

  /* ---------- شاشة تسجيل الحضور ---------- */
  const fpKey = e => { const n = Number(e.fp); return isNaN(n) ? Infinity : n; };
  const byFp = (a, b) => fpKey(a) - fpKey(b) || String(a.fp).localeCompare(String(b.fp)) || byName(a, b);
  const SECT = [["permanent", "معين"], ["daily", "يومية"], ["", "نوع غير محدد"]];

  function vAtt(live) {
    if (live && view().dataset.v === "att") return draw();
    leave(); view().dataset.v = "att"; A = {}; PL = {}; undo = null;
    view().innerHTML = `<div class="panel"><div class="row" style="align-items:center">
      <button class="btn sm sec" id="dn" style="margin:0">◀</button><input id="dd" type="date" value="${date}" style="flex:1">
      <button class="btn sm sec" id="dp" style="margin:0">▶</button><button class="btn sm sec" id="dt" style="margin:0">اليوم</button></div>
      <div id="dl" class="k" style="margin-top:6px"></div>
      <button class="btn sm" id="undo" style="display:none;margin:8px 0 0"></button></div>
      <div class="row" id="tabs"></div>
      <div class="panel"><div class="row" style="align-items:center"><input id="aq" placeholder="بحث بالاسم أو رقم البصمة" style="flex:1"><button class="btn" id="amic" style="margin:0" title="بحث صوتي">🎤</button></div><div id="avo" class="k" style="margin-top:6px">اضغط 🎤 وانطق الاسم أو رقم البصمة، يظهر العامل وتسجّله، وبعدها اضغط 🎤 تاني للتالي.</div></div><div id="ds" class="cards"></div><details class="panel" id="plan"><summary><b>ورديات الفرق اليوم</b> (اختياري)</summary><div id="pb"></div></details><div id="al"></div>
      <div class="panel"><button class="btn sm no" data-clrall style="margin:0">مسح كل تسجيلات هذا اليوم</button></div>`;
    const go = d => { if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { date = d; vAtt(false); } };
    $("#dd").onchange = e => go(e.target.value); $("#dn").onclick = () => go(addDays(date, -1)); $("#dp").onclick = () => go(addDays(date, 1)); $("#dt").onclick = () => go(cairoDate());
    $("#dl").textContent = fmtDay(date); $("#undo").onclick = doUndo;
    unsubs.push(onValue(ref(db, "attendance/" + date), s => { A = s.val() || {}; draw(); }, er => toast(authErr(er), true)));
    unsubs.push(onValue(ref(db, "dailyPlan/" + date), s => { PL = s.val() || {}; draw(); }, er => toast(authErr(er), true)));
    view().onclick = onClick; view().onchange = onChange;
    Q = { t: "", ids: null };
    $("#aq").oninput = e => { Q = { t: e.target.value, ids: null }; draw(); };
    $("#amic").onclick = () => {
      const vo = $("#avo"), b = $("#amic"); b.disabled = true; vo.textContent = "🎙️ اتكلم دلوقتي...";
      const ok = listen(alts => {
        const W = Object.entries(S.employees).filter(([id, x]) => x.active !== false || A[id]).map(([id, x]) => ({ id, ...x }));
        for (const t of alts) { const m = matchEmp(W, t); if (m.length) { Q = { t, ids: m.map(x => x.id) }; $("#aq").value = t; vo.textContent = "سمعت: " + t; return draw(); } }
        Q = { t: alts[0] || "", ids: [] }; $("#aq").value = alts[0] || ""; vo.textContent = "ما لقيتش عامل بالاسم: " + (alts[0] || ""); draw();
      }, got => { b.disabled = false; if (!got) vo.textContent = "ما سمعتش صوت خالص. لو متوصّل بسماعة بلوتوث افصلها، أو استخدم ميكروفون الكيبورد: دوس على خانة البحث ثم 🎤 اللي على كيبورد الموبايل وانطق الاسم."; }, er => { b.disabled = false; vo.textContent = voiceErr(er); }, t => { vo.textContent = t; });
      if (!ok) { b.disabled = false; vo.textContent = "المتصفح لا يدعم البحث الصوتي. استخدم Chrome على الموبايل."; }
    };
  }

  function draw() {
    const box = $("#al"); if (!box) return;
    const W = Object.entries(S.employees).filter(([id, e]) => e.active !== false || A[id]).map(([id, e]) => ({ id, ...e }));
    const of = sh => W.filter(e => shiftOf(e) === sh);
    const qt = nk(normDigits(Q.t)), L = Q.ids ? Q.ids.map(id => W.find(x => x.id === id)).filter(Boolean) : qt ? (W.filter(e => nk(e.name).includes(qt) || String(e.fp).includes(qt.replace(/\s/g, ""))).sort(byFp).concat([]) ) : of(tab);
    const L2 = (qt && !Q.ids && !L.length) ? matchEmp(W, Q.t) : L;
    $("#tabs").innerHTML = ["s1", "s2"].map(k => `<button class="btn ${tab === k ? "" : "sec"}" data-tab="${k}" style="margin:0;flex:1">${esc(shName(k))} (${of(k).filter(e => A[e.id]).length}/${of(k).length})</button>`).join("");
    const rc = L.map(e => A[e.id]).filter(Boolean), c = k => rc.filter(r => r.st === k).length;
    $("#ds").innerHTML = `<div class="card green"><small>حاضر</small><div class="n">${c("present")}</div></div><div class="card"><small>نصف يوم</small><div class="n">${c("half")}</div></div>
      <div class="card red"><small>غائب</small><div class="n">${c("absent")}</div></div><div class="card"><small>إجازة</small><div class="n">${c("leave")}</div></div>`;
    const T = Object.entries(S.teams).filter(([, t]) => t.active !== false).sort((a, b) => byName(a[1], b[1]));
    const pb = $("#pb"); if (pb && !pb.contains(document.activeElement)) { pb.innerHTML = T.map(([id, t]) => `<div class="row" style="align-items:center;margin-top:6px"><span style="flex:1">${esc(t.name)}</span><select data-pl="${esc(id)}" style="width:auto"><option value="">حسب المعتاد</option><option value="s1">${esc(shName("s1"))}</option><option value="s2">${esc(shName("s2"))}</option></select></div>`).join("") || `<div class="k">لا توجد فرق</div>`;
      pb.querySelectorAll("[data-pl]").forEach(x => { x.value = PL[x.dataset.pl] || ""; }); }
    const other = tab === "s1" ? "s2" : "s1";
    const rowH = e => { const r = A[e.id], on = r && (r.st === "present" || r.st === "half");
        return `<div class="wr" data-e="${esc(e.id)}"><div><b class="fpn">${esc(e.fp)}</b> <b>${esc(e.name)}</b> <span class="k">${Q.t.trim() || Q.ids ? esc(shName(shiftOf(e))) + " · " : ""}${esc((S.professions[e.professionId] || {}).name || "")}${e.teamId && S.teams[e.teamId] ? " · " + esc(S.teams[e.teamId].name) : ""}</span>${e.active === false ? ` <span class="tag off">غير نشط</span>` : ""}</div>
        <div class="chips">${Object.keys(ST).map(k => `<button class="chip ${r && r.st === k ? "act " + k : ""}" data-s="${k}">${ST[k]}</button>`).join("")}</div>
        <div class="row" style="align-items:center;margin-top:6px"><label class="k" style="margin:0">سهر</label>
        <input data-ot type="number" inputmode="decimal" step="0.25" min="0" max="8" placeholder="0" value="${(r && r.ot) || ""}" ${on ? "" : "disabled"} style="width:80px"><span class="k">ساعة (اكتبها بنفسك)</span>
        <button class="btn sm sec" data-d style="margin:0">${r && r.pm ? "إذن ✔ " : ""}تفاصيل</button><button class="btn sm sec" data-mv style="margin:0">نقل لـ ${esc(shName(other))}</button></div>
        ${r && (r.pm || r.note) ? `<div class="k">${r.pm ? esc(PERM_KIND[r.pm.k]) + " " + num(permHours(r.pm)) + " س" + (r.pm.x ? " (استثناء)" : "") : ""} ${esc(r.note || "")}</div>` : ""}</div>`; };
    const searching = !!(Q.ids || Q.t.trim());
    if (searching) { box.innerHTML = `<div class="panel"><b>نتائج البحث (${L2.length})</b>${L2.map(rowH).join("") || `<div class="msg info">لا توجد نتيجة. جرّب نطق الاسم تاني أو اكتب رقم البصمة.</div>`}</div>`; drawUndo(); return; }
    box.innerHTML = SECT.map(([ty, nm]) => {
      const m = L.filter(e => (e.type || "") === ty).sort(byFp); if (!m.length) return "";
      return `<div class="panel"><div class="team-h"><b>${esc(shName(tab))} - ${nm} (${m.length})</b><span class="k">سُجّل ${m.filter(e => A[e.id]).length}</span></div>
      <div class="row" style="margin-top:6px"><button class="btn sm sec" data-sec="${ty}" style="margin:0">تسجيل الكل حاضر</button><button class="btn sm sec" data-clr="${ty}" style="margin:0">مسح تسجيل هذا القسم</button></div>
      ${m.map(rowH).join("")}</div>`;
    }).join("") || `<div class="msg info">لا يوجد عمال في هذه الوردية. حدّد الوردية المعتادة لكل عامل من شاشة العمال، أو انقل العمال من الوردية الأخرى.</div>`;
    drawUndo();
  }

  const clearUp = list => { const up = {}; list.forEach(e => { if (A[e.id]) up["attendance/" + date + "/" + e.id] = null; }); return up; };
  async function onClick(e) {
    const row = e.target.closest("[data-e]"), chip = e.target.closest("[data-s]"), det = e.target.closest("[data-d]"), mv = e.target.closest("[data-mv]");
    const tb = e.target.closest("[data-tab]"), sec = e.target.closest("[data-sec]"), clr = e.target.closest("[data-clr]"), clrAll = e.target.closest("[data-clrall]");
    const W = () => Object.entries(S.employees).filter(([id, x]) => x.active !== false || A[id]).map(([id, x]) => ({ id, ...x })).filter(x => shiftOf(x) === tab);
    try {
      if (tb) { tab = tb.dataset.tab; return draw(); }
      if (chip && row) {
        const eid = row.dataset.e, emp = { id: eid, ...S.employees[eid] }, old = A[eid], st = chip.dataset.s;
        if (old && old.st === st) return writeRec(eid, date, null, "إلغاء التسجيل");
        const keep = (st === "present" || st === "half") && old ? { ot: old.ot, pm: old.pm } : {};
        const wasSearch = !!(Q.ids || Q.t.trim());
        await writeRec(eid, date, { st, ...snap(eid, emp, old ? old.sh : wasSearch ? tab : shiftOf(emp)), ...keep, note: old && old.note }, ST[st]);
        if (wasSearch && !old) { Q = { t: "", ids: null }; $("#aq").value = ""; $("#avo").textContent = "تم تسجيل " + emp.name + " (" + ST[st] + "). اضغط 🎤 للتالي."; draw(); }
        return;
      }
      if (det && row) return openDetail(row.dataset.e);
      if (mv && row) {
        const eid = row.dataset.e, emp = { id: eid, ...S.employees[eid] }, to = shiftOf(emp) === "s1" ? "s2" : "s1", up = { ["dailyPlan/" + date + "/emp/" + eid]: to };
        if (A[eid]) up["attendance/" + date + "/" + eid + "/sh"] = to;
        up["auditLogs/" + aKey()] = auditEntry("move_shift", emp.name, { note: `${date}: ${shName(to)}` });
        await update(ref(db), up); return toast("تم النقل إلى " + shName(to));
      }
      if (sec) {
        const ty = sec.dataset.sec, up = {}; let n = 0;
        W().filter(x => (x.type || "") === ty && !A[x.id] && x.active !== false).forEach(x => { up["attendance/" + date + "/" + x.id] = { st: "present", ...clean(snap(x.id, x, shiftOf(x))), ...stamp() }; n++; });
        if (!n) return toast("الكل مسجل بالفعل");
        up["auditLogs/" + aKey()] = auditEntry("bulk_attendance", shName(tab), { note: `${date}: ${n} حاضر` });
        await doWrite(up, `تسجيل ${n} حاضر`); return toast(`تم تسجيل ${n} حاضر - يمكنك التراجع من الزر أعلى الصفحة`);
      }
      if (clr) {
        const up = clearUp(W().filter(x => (x.type || "") === clr.dataset.clr)), n = Object.keys(up).length;
        if (!n) return toast("لا توجد تسجيلات لمسحها"); if (!confirm(`مسح ${n} تسجيل؟ (يمكنك التراجع بعدها)`)) return;
        up["auditLogs/" + aKey()] = auditEntry("bulk_clear_attendance", shName(tab), { note: `${date}: ${n}` });
        await doWrite(up, `مسح ${n} تسجيل`); return toast("تم المسح");
      }
      if (clrAll) {
        const up = clearUp(Object.entries(S.employees).map(([id, x]) => ({ id, ...x }))), n = Object.keys(up).length;
        if (!n) return toast("لا توجد تسجيلات"); if (!confirm(`مسح كل تسجيلات هذا اليوم (${n})؟ يمكنك التراجع بعدها.`)) return;
        up["auditLogs/" + aKey()] = auditEntry("bulk_clear_attendance", "كل اليوم", { note: `${date}: ${n}` });
        await doWrite(up, `مسح اليوم (${n})`); return toast("تم المسح");
      }
    } catch (er) { toast(authErr(er), true); }
  }
  async function onChange(e) {
    try {
      const pl = e.target.closest("[data-pl]"), ot = e.target.closest("[data-ot]"), row = e.target.closest("[data-e]");
      if (pl) {
        const tid = pl.dataset.pl, v = pl.value || null, up = { ["dailyPlan/" + date + "/" + tid]: v };
        Object.entries(S.employees).forEach(([eid, emp]) => { if (emp.teamId !== tid) return; if (PL.emp && PL.emp[eid]) up["dailyPlan/" + date + "/emp/" + eid] = null; if (A[eid]) up["attendance/" + date + "/" + eid + "/sh"] = v || emp.defaultShift || "s1"; });
        up["auditLogs/" + aKey()] = auditEntry("set_team_shift", S.teams[tid].name, { note: `${date}: ${v ? shName(v) : "حسب المعتاد"}` });
        await update(ref(db), up);
      } else if (ot && row) {
        const eid = row.dataset.e, r = A[eid]; if (!r) return; const v = Number(ot.value) || 0;
        if (v < 0 || v > 8) return toast("السهر من 0 إلى 8 ساعات", true);
        await writeRec(eid, date, { ...r, ot: v || null }, v ? "سهر " + v + " س" : "إلغاء السهر");
      }
    } catch (er) { toast(authErr(er), true); }
  }

  async function openDetail(eid) {
    const emp = S.employees[eid], r = A[eid] || null; if (!emp) return;
    const pm = (r && r.pm) || null;
    modal(`<h2>${esc(emp.name)}</h2><div class="k">${esc(fmtDay(date))}</div><form id="df">
      <label>الحالة</label><select id="dst">${Object.entries(ST).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
      <label>الوردية</label><select id="dsh"><option value="s1">${esc(shName("s1"))}</option><option value="s2">${esc(shName("s2"))}</option></select>
      <label>ساعات السهر (اكتبها بنفسك، مثل 1.5 أو 2.5)</label><input id="dot" type="number" min="0" max="8" step="0.25" inputmode="decimal" value="${(r && r.ot) || 0}">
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
      let ot = Number($("#dot").value) || 0; if (ot < 0 || ot > 8) return err("السهر من 0 إلى 8 ساعات");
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
    const tmUp = r.tm ? { ["teamInbox/" + r.tm + "/" + rid + "/status"]: "approved" } : {};
    const review = { ...tmUp, ["attendanceRequests/" + uid + "/" + rid + "/status"]: "approved", ["attendanceRequests/" + uid + "/" + rid + "/reviewedBy"]: auditEntry("x").uid, ["attendanceRequests/" + uid + "/" + rid + "/reviewedAt"]: serverTimestamp() };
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
    const up = { ...(r.tm ? { ["teamInbox/" + r.tm + "/" + rid + "/status"]: "rejected" } : {}), ["attendanceRequests/" + uid + "/" + rid + "/status"]: "rejected", ["attendanceRequests/" + uid + "/" + rid + "/reviewedBy"]: auditEntry("x").uid, ["attendanceRequests/" + uid + "/" + rid + "/reviewedAt"]: serverTimestamp(),
      ["auditLogs/" + aKey()]: auditEntry("reject_att_request", r.empName, { note: `${r.date}: ${propTxt(r.proposed)}` }) };
    if (note.trim()) up["attendanceRequests/" + uid + "/" + rid + "/note"] = note.trim().slice(0, 200);
    await update(ref(db), up); toast("تم رفض الطلب");
  }

  return { vAtt, vAReq, leave, pendingCount: () => pendingReq().length, empMonth, txt };
}
