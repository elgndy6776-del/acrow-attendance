import { ref, get, update, push, onValue, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { ST, SHIFT_NAME, PERM_KIND, cairoDate, addDays, monthDays, fmtDay, num, permHours, monthCalc } from "./core.js";

export const LEADER_PERMS = [["view", "عرض فريقه وحضوره"], ["request", "إرسال طلبات تعديل الحضور"], ["overtime", "طلب ساعات سهر"], ["permission", "طلب أذونات"], ["phones", "رؤية أرقام التليفون"], ["reports", "عرض ملخص الشهر"], ["approve", "اعتماد طلبات حضور عمال فريقه"]];

export function createRoles(ctx) {
  const { db, auth, S, esc, toast, authErr, shell, signOut } = ctx;
  const $ = s => document.querySelector(s);
  const REQ = { pending: "قيد المراجعة", approved: "✔ معتمد", rejected: "✖ مرفوض" };
  const sNames = st => { const sh = (st && st.shifts) || {}; return id => (sh[id] && sh[id].name) || SHIFT_NAME[id] || id; };
  const propTxt = (p, shn) => [p.st === "clear" ? "حذف السجل" : p.st ? ST[p.st] : "", p.sh ? shn(p.sh) : "", p.ot != null ? "سهر " + p.ot + " س" : "", p.pm ? PERM_KIND[p.pm.k] : "", p.note || ""].filter(Boolean).join(" · ");
  const reqCards = (reqs, shn) => Object.entries(reqs || {}).sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0)).slice(0, 15).map(([, r]) =>
    `<div class="req"><b>${esc(r.empName)}</b> <span class="tag ${r.status === "approved" ? "ok" : r.status === "rejected" ? "off" : ""}">${REQ[r.status]}</span><div class="k">${esc(r.date)} · ${esc(propTxt(r.proposed || {}, shn))}</div>${r.note ? `<div class="k">ملاحظة الإدارة: ${esc(r.note)}</div>` : ""}</div>`).join("") || `<div class="msg info">لا توجد طلبات</div>`;

  function out() { return `<button class="btn sec" id="lo">تسجيل خروج</button>`; }

  /* ---------- العامل ---------- */
  async function renderWorker(u) {
    let e = {}, st = {};
    try { e = (await get(ref(db, "employees/" + u.empId))).val() || {}; st = (await get(ref(db, "settings"))).val() || {}; } catch (_) {}
    const shn = sNames(st), today = cairoDate(), ym = today.slice(0, 7);
    shell(`<div class="msg ok">حسابك معتمد ✔</div><div class="panel" style="margin-top:12px"><div>الاسم: <b>${esc(e.name || u.name)}</b></div><div>رقم البصمة: <b>${esc(e.fp || "")}</b></div></div>
      <div class="panel"><h2>اليوم</h2><div id="wt" class="k">...</div></div>
      <div class="panel"><h2>طلب جديد (يحتاج موافقة الإدارة)</h2><form id="wf"><label>نوع الطلب</label><select id="wk"><option value="present">تسجيل حضور اليوم</option><option value="short">إذن ساعتين</option><option value="exit">إذن خروج وعودة</option></select>
      <div id="wsh"><label>الوردية</label><select id="wsl"><option value="s1">${esc(shn("s1"))}</option><option value="s2">${esc(shn("s2"))}</option></select></div>
      <div id="wex" style="display:none"><div class="row"><div><label>وقت الخروج</label><input id="wo" type="time"></div><div><label>وقت الرجوع</label><input id="wb" type="time"></div></div></div>
      <label>ملاحظة (اختياري)</label><input id="wn" maxlength="120"><div id="werr"></div><button class="btn" id="wsv">إرسال الطلب</button></form></div>
      <div class="panel"><h2>طلباتي</h2><div id="wq"></div></div><div class="panel"><h2>ملخص هذا الشهر</h2><div id="wm" class="k">...</div></div>${out()}`);
    $("#lo").onclick = () => signOut(auth);
    const sync = () => { const k = $("#wk").value; $("#wsh").style.display = k === "present" ? "" : "none"; $("#wex").style.display = k === "exit" ? "" : "none"; };
    $("#wk").onchange = sync;
    const uid = auth.currentUser.uid;
    let reqs = {}; onValue(ref(db, "attendanceRequests/" + uid), s => { reqs = s.val() || {}; const q = $("#wq"); if (q) q.innerHTML = reqCards(reqs, shn); }, () => {});
    get(ref(db, `attendance/${today}/${u.empId}`)).then(s => { const r = s.val(); $("#wt").textContent = r ? ST[r.st] + (r.sh ? " · " + shn(r.sh) : "") + (r.ot ? " · سهر " + r.ot + " س" : "") : "لم يُسجَّل حضورك اليوم بعد"; }).catch(() => { $("#wt").textContent = "تعذر التحميل"; });
    Promise.all(monthDays(ym).filter(d => d <= today).map(d => get(ref(db, `attendance/${d}/${u.empId}`)).then(s => [d, s.val()]))).then(a => {
      const c = monthCalc(a.filter(x => x[1]), [], st.rules || {}, st.shifts || {});
      $("#wm").innerHTML = `حضور: <b>${c.present}</b> · نصف يوم: <b>${c.half}</b> · غياب: <b>${c.absent}</b> · إجازة: <b>${c.leave}</b><br>أيام عمل: <b>${num(c.days)}</b> · سهر: <b>${num(c.ot)}</b> ساعة · أذونات: <b>${c.permShort + c.permExit}</b>`;
    }).catch(() => { $("#wm").textContent = "تعذر التحميل"; });
    $("#wf").onsubmit = async ev => {
      ev.preventDefault(); const k = $("#wk").value, err = m => { $("#werr").innerHTML = `<div class="msg err">${esc(m)}</div>`; };
      let proposed;
      if (k === "present") proposed = { st: "present", sh: $("#wsl").value };
      else if (k === "short") proposed = { pm: { k: "short", h: 2 } };
      else { if (!$("#wo").value || !$("#wb").value) return err("اكتب وقت الخروج والرجوع"); proposed = { pm: { k: "exit", o: $("#wo").value, b: $("#wb").value } }; }
      if ($("#wn").value.trim()) proposed.note = $("#wn").value.trim().slice(0, 120);
      if (Object.values(reqs).some(r => r.status === "pending" && r.date === today && JSON.stringify(r.proposed) === JSON.stringify(proposed))) return err("لديك طلب مماثل قيد المراجعة");
      const b = $("#wsv"); b.disabled = true;
      try {
        const rid = push(ref(db, "attendanceRequests/" + uid)).key, body = { kind: "self", empId: u.empId, empName: e.name || u.name, date: today, proposed, status: "pending", byName: e.name || u.name, createdAt: serverTimestamp() };
        const up = { [`attendanceRequests/${uid}/${rid}`]: e.teamId ? { ...body, tm: e.teamId } : body };
        if (e.teamId) up[`teamInbox/${e.teamId}/${rid}`] = { ...body, wuid: uid, tm: e.teamId };
        await update(ref(db), up);
        toast("تم إرسال الطلب"); $("#werr").innerHTML = "";
      } catch (er) { err(authErr(er)); }
      b.disabled = false;
    };
  }

  /* ---------- قائد الفريق ---------- */
  async function renderLeader(u) {
    const P = u.perms || {};
    if (!P.view) return shell(`<div class="msg warn">لا تملك صلاحية عرض الفريق. تواصل مع الإدارة.</div>${out()}`), $("#lo").onclick = () => signOut(auth);
    let st = {}, emps = {}, teams = {};
    try { [st, emps, teams] = await Promise.all(["settings", "employees", "teams"].map(p => get(ref(db, p)).then(s => s.val() || {}))); }
    catch (er) { return shell(`<div class="msg err">${esc(authErr(er))}</div>${out()}`), $("#lo").onclick = () => signOut(auth); }
    const shn = sNames(st), maxOt = Number((st.rules || {}).overtimeMaxHours ?? 4);
    const myTeams = Object.entries(teams).filter(([, t]) => t.leaderEmpId === u.empId).map(([id, t]) => ({ id, ...t }));
    if (!myTeams.length) return shell(`<div class="msg warn">لم يتم ربطك بفريق بعد. تواصل مع الإدارة.</div>${out()}`), $("#lo").onclick = () => signOut(auth);
    const ids = new Set(myTeams.map(t => t.id));
    const mem = Object.entries(emps).filter(([, e]) => ids.has(e.teamId) && e.active !== false).map(([id, e]) => ({ id, ...e })).sort((a, b) => String(a.name).localeCompare(String(b.name), "ar"));
    let date = cairoDate(), A = {}, unsub = null, reqs = {}, mon = null;
    shell(`<div class="msg ok">قائد فريق: <b>${esc(myTeams.map(t => t.name).join("، "))}</b></div>
      <div class="panel"><div class="row" style="align-items:center"><button class="btn sm sec" id="ln" style="margin:0">◀</button><input id="ld" type="date" style="flex:1"><button class="btn sm sec" id="lp" style="margin:0">▶</button></div><div id="lc" class="k" style="margin-top:6px"></div></div>
      <div class="panel"><h2>الفريق (${mem.length})</h2><div id="lm"></div></div>
      ${P.approve ? `<div class="panel"><h2>طلبات حضور العمال (تحتاج اعتمادك)</h2><div id="lin"></div></div>` : ""}
      <div class="panel"><h2>طلباتي</h2><div id="lq"></div></div>${P.reports ? `<div class="panel"><h2>ملخص الشهر</h2><div id="lmon" class="k">...</div></div>` : ""}${out()}`);
    $("#lo").onclick = () => { if (unsub) unsub(); signOut(auth); };
    const uid = auth.currentUser.uid;
    onValue(ref(db, "attendanceRequests/" + uid), s => { reqs = s.val() || {}; if ($("#lq")) $("#lq").innerHTML = reqCards(reqs, shn); }, () => {});
    if (P.approve) {
      let inbox = {};
      const drawIn = () => {
        const L = Object.entries(inbox).filter(([, r]) => r.status === "pending").sort((a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0));
        $("#lin").innerHTML = L.map(([key, r]) => { const tm = r.tm, can = r.proposed && r.proposed.st === "present" && !r.proposed.pm;
          return `<div class="req"><b>${esc(r.empName)}</b><div class="k">${esc(r.date)} · ${esc(propTxt(r.proposed || {}, shn))}</div>${can ? `<div style="margin-top:8px"><button class="btn sm ok" data-ok="${esc(tm + "|" + key)}">اعتماد</button><button class="btn sm no" data-no="${esc(tm + "|" + key)}">رفض</button></div>` : `<div class="k">هذا الطلب تعتمده الإدارة</div>`}</div>`; }).join("") || `<div class="msg info">لا توجد طلبات</div>`;
      };
      myTeams.forEach(t => onValue(ref(db, "teamInbox/" + t.id), s => { Object.keys(inbox).forEach(k => { if (inbox[k].tm === t.id) delete inbox[k]; }); Object.entries(s.val() || {}).forEach(([k, v]) => { inbox[k] = { ...v, tm: t.id }; }); drawIn(); }, () => {}));
      $("#lin").onclick = async e => {
        const ok = e.target.closest("[data-ok]"), no = e.target.closest("[data-no]"), b = ok || no; if (!b) return;
        const [tm, key] = (ok ? b.dataset.ok : b.dataset.no).split("|"), r = inbox[key]; if (!r) return; b.disabled = true;
        const up = { [`attendanceRequests/${r.wuid}/${key}/status`]: ok ? "approved" : "rejected", [`attendanceRequests/${r.wuid}/${key}/reviewedBy`]: uid, [`attendanceRequests/${r.wuid}/${key}/reviewedAt`]: serverTimestamp(),
          [`teamInbox/${tm}/${key}/status`]: ok ? "approved" : "rejected" };
        if (ok) { const em = emps[r.empId] || {}; up[`attendance/${r.date}/${r.empId}`] = { st: "present", sh: (r.proposed && r.proposed.sh) || em.defaultShift || "s1", tm: em.teamId || tm, ...(em.professionId ? { pr: em.professionId } : {}), ...(em.type ? { ty: em.type } : {}), by: uid, at: serverTimestamp() }; }
        try { await update(ref(db), up); toast(ok ? "تم اعتماد الحضور" : "تم الرفض"); } catch (er) { toast(authErr(er), true); b.disabled = false; }
      };
    }
    const draw = () => {
      $("#lc").textContent = fmtDay(date);
      $("#lm").innerHTML = mem.map(e => { const r = A[e.id]; return `<div class="wr" data-e="${esc(e.id)}"><b>${esc(e.name)}</b> <small class="k">${esc(e.fp)}</small>${P.phones && e.phone ? ` <small class="k" dir="ltr">${esc(e.phone)}</small>` : ""}
        <div class="k">${r ? esc(ST[r.st]) + (r.sh ? " · " + esc(shn(r.sh)) : "") + (r.ot ? " · سهر " + r.ot + " س" : "") + (r.pm ? " · " + esc(PERM_KIND[r.pm.k]) : "") : "بدون سجل"}</div>
        ${P.request ? `<button class="btn sm sec" data-q style="margin:6px 0 0">طلب تعديل</button>` : ""}</div>`; }).join("");
    };
    const load = () => { if (unsub) unsub(); $("#ld").value = date; unsub = onValue(ref(db, "attendance/" + date), s => { A = s.val() || {}; draw(); }, er => toast(authErr(er), true)); };
    $("#ld").onchange = e => { if (e.target.value) { date = e.target.value; load(); } }; $("#ln").onclick = () => { date = addDays(date, -1); load(); }; $("#lp").onclick = () => { date = addDays(date, 1); load(); };
    load();
    $("#lm").onclick = e => { const b = e.target.closest("[data-q]"), row = e.target.closest("[data-e]"); if (b && row) openReq(row.dataset.e); };
    if (P.reports) {
      const ym = cairoDate().slice(0, 7), today = cairoDate();
      Promise.all(monthDays(ym).filter(d => d <= today).map(d => get(ref(db, "attendance/" + d)).then(s => [d, s.val() || {}]))).then(all => {
        const T = { present: 0, half: 0, absent: 0, leave: 0, ot: 0 };
        all.forEach(([, m]) => mem.forEach(e => { const r = m[e.id]; if (r) { T[r.st]++; T.ot += Number(r.ot) || 0; } }));
        $("#lmon").innerHTML = `حضور <b>${T.present}</b> · نصف يوم <b>${T.half}</b> · غياب <b>${T.absent}</b> · إجازة <b>${T.leave}</b> · سهر <b>${num(T.ot)}</b> ساعة (مجموع فريقك هذا الشهر)`;
      }).catch(() => { $("#lmon").textContent = "تعذر التحميل"; });
    }
    function openReq(eid) {
      const e = emps[eid], r = A[eid]; const m = document.createElement("div"); m.className = "modal"; m.id = "modal";
      m.innerHTML = `<div class="modal-box"><h2>طلب تعديل: ${esc(e.name)}</h2><div class="k">${esc(fmtDay(date))}</div><form id="qf">
        <label>الحالة المطلوبة</label><select id="qs"><option value="">بدون تغيير</option>${Object.entries(ST).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}<option value="clear">حذف السجل</option></select>
        <label>الوردية</label><select id="qh"><option value="">بدون تغيير</option><option value="s1">${esc(shn("s1"))}</option><option value="s2">${esc(shn("s2"))}</option></select>
        ${P.overtime ? `<label>ساعات السهر (0 - ${maxOt})</label><input id="qo" type="number" min="0" max="${maxOt}" step="0.5" placeholder="بدون تغيير">` : ""}
        ${P.permission ? `<label>إذن</label><select id="qp"><option value="">بدون</option><option value="short">إذن ساعتين</option><option value="exit">إذن خروج وعودة</option></select>
        <div id="qx" style="display:none" class="row"><div><label>الخروج</label><input id="qxo" type="time"></div><div><label>الرجوع</label><input id="qxb" type="time"></div></div>` : ""}
        <label>السبب / ملاحظة</label><input id="qn" maxlength="120" required><div id="qe"></div><button class="btn" id="qsv">إرسال للإدارة</button><button type="button" class="link" id="qcl">إلغاء</button></form></div>`;
      document.body.appendChild(m); m.addEventListener("mousedown", ev => { if (ev.target === m) m.remove(); }); $("#qcl").onclick = () => m.remove();
      if ($("#qp")) $("#qp").onchange = () => { $("#qx").style.display = $("#qp").value === "exit" ? "" : "none"; };
      $("#qf").onsubmit = async ev => {
        ev.preventDefault(); const err = x => { $("#qe").innerHTML = `<div class="msg err">${esc(x)}</div>`; };
        const p = {}; if ($("#qs").value) p.st = $("#qs").value; if ($("#qh").value) p.sh = $("#qh").value;
        if ($("#qo") && $("#qo").value !== "") { const o = Number($("#qo").value); if (!(o >= 0 && o <= maxOt)) return err("السهر من 0 إلى " + maxOt); p.ot = o; }
        if ($("#qp") && $("#qp").value) { const k = $("#qp").value; if (k === "exit") { if (!$("#qxo").value || !$("#qxb").value) return err("اكتب وقت الخروج والرجوع"); p.pm = { k, o: $("#qxo").value, b: $("#qxb").value }; } else p.pm = { k, h: 2 }; }
        if (!Object.keys(p).length) return err("اختر تعديلًا واحدًا على الأقل");
        const b = $("#qsv"); b.disabled = true;
        try {
          await update(ref(db), { [`attendanceRequests/${uid}/${push(ref(db, "attendanceRequests/" + uid)).key}`]: { kind: "leader", empId: eid, empName: e.name, date, proposed: p, reason: $("#qn").value.trim(), status: "pending", byName: u.name || "", createdAt: serverTimestamp() } });
          m.remove(); toast("تم إرسال الطلب للإدارة");
        } catch (er) { b.disabled = false; err(authErr(er)); }
      };
    }
  }
  return { renderWorker, renderLeader };
}
