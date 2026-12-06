import { ref, get, update, push, onValue, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { ST, SHIFT_NAME, PERM_KIND, cairoDate, addDays, monthDays, fmtDay, num, permHours, monthCalc, listen, matchEmp, voiceErr } from "./core.js";

export const LEADER_PERMS = [["view", "عرض العمال وحضورهم"], ["record", "تحضير الحضور مباشرة (تسجيل أول مرة)"], ["s1", "تحضير الوردية الأولى"], ["s2", "تحضير الوردية الثانية"], ["request", "إرسال طلبات تعديل الحضور"], ["overtime", "طلب ساعات سهر"], ["permission", "طلب أذونات"], ["phones", "رؤية أرقام التليفون"], ["reports", "عرض ملخص الشهر"], ["approve", "اعتماد طلبات حضور عمال فريقه"]];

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

  /* ---------- القائد: يحضّر الورديات المسموحة له ---------- */
  async function renderLeader(u) {
    const P = u.perms || {}, back = () => { $("#lo").onclick = () => signOut(auth); };
    if (!P.view) return shell(`<div class="msg warn">لا تملك صلاحية عرض العمال. تواصل مع الإدارة.</div>${out()}`), back();
    let st = {}, emps = {}, teams = {};
    try { [st, emps, teams] = await Promise.all(["settings", "employees", "teams"].map(p => get(ref(db, p)).then(s => s.val() || {}))); }
    catch (er) { return shell(`<div class="msg err">${esc(authErr(er))}</div>${out()}`), back(); }
    const shn = sNames(st), uid = auth.currentUser.uid;
    const myTeams = Object.entries(teams).filter(([, t]) => t.leaderEmpId === u.empId).map(([id]) => id);
    const canRec = sh => !!(P.record && P[sh]), tabs = ["s1", "s2"].filter(k => P.record ? P[k] : true);
    let date = cairoDate(), A = {}, PL = {}, tab = tabs[0] || "s1", q = "", vids = null, unsubs = [], reqs = {};
    const E = Object.entries(emps).filter(([, e]) => e.active !== false).map(([id, e]) => ({ id, ...e }));
    const shiftOf = e => (A[e.id] && A[e.id].sh) || (PL.emp && PL.emp[e.id]) || (e.teamId && PL[e.teamId]) || e.defaultShift || "s1";
    const prof = e => (emps[e.id] && emps[e.id].professionId && ctxProf[emps[e.id].professionId]) || "";
    let ctxProf = {}; try { const pr = (await get(ref(db, "professions"))).val() || {}; Object.entries(pr).forEach(([k, v]) => { ctxProf[k] = v.name; }); } catch (_) {}
    shell(`<div class="msg ok">قائد: <b>${esc(u.name || "")}</b>${P.record ? " · تحضّر: " + tabs.map(shn).map(esc).join(" + ") : " · عرض فقط"}</div>
      <div class="panel"><div class="row" style="align-items:center"><button class="btn sm sec" id="ln" style="margin:0">◀</button><input id="ld" type="date" style="flex:1"><button class="btn sm sec" id="lp" style="margin:0">▶</button></div><div id="lc" class="k" style="margin-top:6px"></div></div>
      <div class="row" id="ltabs"></div><div id="lsum" class="k" style="margin:6px 0"></div>
      <div class="row" style="align-items:center"><input id="lq" placeholder="بحث بالاسم أو رقم البصمة" style="flex:1"><button class="btn" id="lmic" style="margin:0" title="بحث صوتي">🎤</button></div>
      <div id="lvo" class="k" style="margin:6px 0">اضغط 🎤 وانطق الاسم أو رقم البصمة (حتى لو العامل من وردية أخرى)، سجّله، وبعدها 🎤 للتالي.</div><div id="lm" style="margin-top:8px"></div>
      ${P.approve && myTeams.length ? `<div class="panel"><h2>طلبات حضور العمال (تحتاج اعتمادك)</h2><div id="lin"></div></div>` : ""}
      <div class="panel"><h2>طلباتي</h2><div id="lq2"></div></div>${out()}`);
    $("#lo").onclick = () => { unsubs.forEach(f => f()); signOut(auth); };
    unsubs.push(onValue(ref(db, "attendanceRequests/" + uid), s => { reqs = s.val() || {}; if ($("#lq2")) $("#lq2").innerHTML = reqCards(reqs, shn); }, () => {}));
    const statusTxt = r => r ? esc(ST[r.st]) + (r.sh ? " · " + esc(shn(r.sh)) : "") + (r.ot ? " · سهر " + r.ot + " س" : "") + (r.pm ? " · " + esc(PERM_KIND[r.pm.k]) : "") : "";
    const fpK = e => { const n = Number(e.fp); return isNaN(n) ? Infinity : n; };
    const draw = () => {
      $("#lc").textContent = fmtDay(date); const qq = q.trim().toLowerCase(), qd = qq.replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
      const srch = !!(qq || vids), L = (vids ? vids.map(id => E.find(x => x.id === id)).filter(Boolean) : qq ? (() => { const a = E.filter(e => String(e.name).includes(q.trim()) || String(e.fp).includes(qd)); return a.length ? a : matchEmp(E, q); })() : E.filter(e => shiftOf(e) === tab)).sort((a, b) => fpK(a) - fpK(b));
      const inTab = E.filter(e => shiftOf(e) === tab), c = k => inTab.filter(e => A[e.id] && A[e.id].st === k).length;
      $("#ltabs").innerHTML = tabs.map(k => `<button class="btn ${tab === k ? "" : "sec"}" data-tab="${k}" style="margin:0;flex:1">${esc(shn(k))} (${E.filter(e => shiftOf(e) === k && A[e.id]).length}/${E.filter(e => shiftOf(e) === k).length})</button>`).join("");
      $("#lsum").innerHTML = `حاضر <b>${c("present")}</b> · نصف يوم <b>${c("half")}</b> · غائب <b>${c("absent")}</b> · إجازة <b>${c("leave")}</b> · لم يُسجَّل <b>${inTab.filter(e => !A[e.id]).length}</b>`;
      const sect = (ty, nm) => { const m = L.filter(e => (e.type || "") === ty); if (!m.length) return "";
        return `<div class="panel"><b>${nm} (${m.length})</b>${m.map(e => { const r = A[e.id], rec = canRec(tab) && !r;
          return `<div class="wr" data-e="${esc(e.id)}"><div><b class="fpn">${esc(e.fp)}</b> <b>${esc(e.name)}</b> <span class="k">${esc(prof(e))}${srch ? " · " + esc(shn(shiftOf(e))) : ""}</span>${P.phones && e.phone ? ` <small class="k" dir="ltr">${esc(e.phone)}</small>` : ""}</div>
          ${r ? `<div class="k">${statusTxt(r)}</div>${P.request ? `<button class="btn sm sec" data-q style="margin:6px 0 0">طلب تعديل</button>` : ""}`
            : rec ? `<div class="chips">${Object.keys(ST).map(k => `<button class="chip" data-s="${k}">${ST[k]}</button>`).join("")}</div><div class="row" style="align-items:center;margin-top:6px"><label class="k" style="margin:0">سهر (اختياري)</label><input data-ot type="number" step="0.25" min="0" max="8" inputmode="decimal" style="width:80px"></div>`
            : `<div class="k">لم يُسجَّل</div>`}</div>`; }).join("")}</div>`; };
      $("#lm").innerHTML = sect("permanent", "معين") + sect("daily", "يومية") + sect("", "نوع غير محدد") || `<div class="msg info">لا يوجد عمال</div>`;
    };
    // نحتفظ بآخر مستمعين فقط
    let cur = null; const reload = () => { if (cur) cur(); $("#ld").value = date;
      const f1 = onValue(ref(db, "attendance/" + date), s => { A = s.val() || {}; draw(); }, er => toast(authErr(er), true)), f2 = onValue(ref(db, "dailyPlan/" + date), s => { PL = s.val() || {}; draw(); }, () => {}); cur = () => { f1(); f2(); }; unsubs.push(() => cur && cur()); };
    $("#ld").onchange = e => { if (e.target.value) { date = e.target.value; reload(); } }; $("#ln").onclick = () => { date = addDays(date, -1); reload(); }; $("#lp").onclick = () => { date = addDays(date, 1); reload(); };
    $("#lq").oninput = e => { q = e.target.value; vids = null; draw(); };
    $("#lmic").onclick = () => {
      const vo = $("#lvo"), b = $("#lmic"); b.disabled = true; vo.textContent = "🎙️ اتكلم دلوقتي...";
      const ok = listen(alts => {
        for (const t of alts) { const m = matchEmp(E, t); if (m.length) { q = t; vids = m.map(x => x.id); $("#lq").value = t; vo.textContent = "سمعت: " + t; return draw(); } }
        q = alts[0] || ""; vids = []; $("#lq").value = q; vo.textContent = "ما لقيتش عامل بالاسم: " + q; draw();
      }, got => { b.disabled = false; if (!got) vo.textContent = "ما سمعتش صوت خالص. لو متوصّل بسماعة بلوتوث افصلها، أو استخدم ميكروفون الكيبورد: دوس على خانة البحث ثم 🎤 اللي على كيبورد الموبايل وانطق الاسم."; }, er => { b.disabled = false; vo.textContent = voiceErr(er); }, t => { vo.textContent = t; });
      if (!ok) { b.disabled = false; vo.textContent = "المتصفح لا يدعم البحث الصوتي. استخدم Chrome على الموبايل."; }
    };
    reload();
    $("#ltabs").onclick = e => { const b = e.target.closest("[data-tab]"); if (b) { tab = b.dataset.tab; draw(); } };
    $("#lm").onclick = async e => {
      const row = e.target.closest("[data-e]"), chip = e.target.closest("[data-s]"), rq = e.target.closest("[data-q]"); if (!row) return;
      const eid = row.dataset.e, emp = emps[eid];
      if (rq) return openReq(eid);
      if (chip) {
        if (!canRec(tab)) return toast("لا تملك صلاحية تحضير هذه الوردية", true);
        const stv = chip.dataset.s, worked = stv === "present" || stv === "half", ov = Number(row.querySelector("[data-ot]").value) || 0;
        if (ov < 0 || ov > 8) return toast("السهر من 0 إلى 8", true);
        const rec = { st: stv, sh: tab, ...(emp.teamId ? { tm: emp.teamId } : {}), ...(emp.professionId ? { pr: emp.professionId } : {}), ...(emp.type ? { ty: emp.type } : {}), ...(worked && ov ? { ot: ov } : {}), by: uid, at: serverTimestamp() };
        try { await update(ref(db), { [`attendance/${date}/${eid}`]: rec }); toast("تم تسجيل " + ST[stv] + " - " + emp.name); if (q || vids) { q = ""; vids = null; $("#lq").value = ""; $("#lvo").textContent = "تم تسجيل " + emp.name + " (" + ST[stv] + "). اضغط 🎤 للتالي."; draw(); } } catch (er) { toast(authErr(er), true); }
      }
    };
    if (P.approve && myTeams.length) {
      let inbox = {};
      const drawIn = () => {
        const L = Object.entries(inbox).filter(([, r]) => r.status === "pending").sort((a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0));
        $("#lin").innerHTML = L.map(([key, r]) => { const can = r.proposed && r.proposed.st === "present" && !r.proposed.pm;
          return `<div class="req"><b>${esc(r.empName)}</b><div class="k">${esc(r.date)} · ${esc(propTxt(r.proposed || {}, shn))}</div>${can ? `<div style="margin-top:8px"><button class="btn sm ok" data-ok="${esc(r.tm + "|" + key)}">اعتماد</button><button class="btn sm no" data-no="${esc(r.tm + "|" + key)}">رفض</button></div>` : `<div class="k">هذا الطلب تعتمده الإدارة</div>`}</div>`; }).join("") || `<div class="msg info">لا توجد طلبات</div>`;
      };
      myTeams.forEach(t => unsubs.push(onValue(ref(db, "teamInbox/" + t), s => { Object.keys(inbox).forEach(k => { if (inbox[k].tm === t) delete inbox[k]; }); Object.entries(s.val() || {}).forEach(([k, v]) => { inbox[k] = { ...v, tm: t }; }); drawIn(); }, () => {})));
      $("#lin").onclick = async e => {
        const ok = e.target.closest("[data-ok]"), no = e.target.closest("[data-no]"), b = ok || no; if (!b) return;
        const [tm, key] = (ok ? b.dataset.ok : b.dataset.no).split("|"), r = inbox[key]; if (!r) return; b.disabled = true;
        const up = { [`attendanceRequests/${r.wuid}/${key}/status`]: ok ? "approved" : "rejected", [`attendanceRequests/${r.wuid}/${key}/reviewedBy`]: uid, [`attendanceRequests/${r.wuid}/${key}/reviewedAt`]: serverTimestamp(), [`teamInbox/${tm}/${key}/status`]: ok ? "approved" : "rejected" };
        if (ok) { const em = emps[r.empId] || {}; up[`attendance/${r.date}/${r.empId}`] = { st: "present", sh: (r.proposed && r.proposed.sh) || em.defaultShift || "s1", tm: em.teamId || tm, ...(em.professionId ? { pr: em.professionId } : {}), ...(em.type ? { ty: em.type } : {}), by: uid, at: serverTimestamp() }; }
        try { await update(ref(db), up); toast(ok ? "تم اعتماد الحضور" : "تم الرفض"); } catch (er) { toast(authErr(er), true); b.disabled = false; }
      };
    }
    function openReq(eid) {
      const e = emps[eid], r = A[eid]; const m = document.createElement("div"); m.className = "modal"; m.id = "modal";
      m.innerHTML = `<div class="modal-box"><h2>طلب تعديل: ${esc(e.name)}</h2><div class="k">${esc(fmtDay(date))}${r ? " · الحالي: " + statusTxt(r) : ""}</div><form id="qf">
        <label>الحالة المطلوبة</label><select id="qs"><option value="">بدون تغيير</option>${Object.entries(ST).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}<option value="clear">حذف السجل</option></select>
        <label>الوردية</label><select id="qh"><option value="">بدون تغيير</option><option value="s1">${esc(shn("s1"))}</option><option value="s2">${esc(shn("s2"))}</option></select>
        ${P.overtime ? `<label>ساعات السهر (اكتبها بنفسك)</label><input id="qo" type="number" min="0" max="8" step="0.25" inputmode="decimal" placeholder="بدون تغيير">` : ""}
        ${P.permission ? `<label>إذن</label><select id="qp"><option value="">بدون</option><option value="short">إذن ساعتين</option><option value="exit">إذن خروج وعودة</option></select>
        <div id="qx" style="display:none" class="row"><div><label>الخروج</label><input id="qxo" type="time"></div><div><label>الرجوع</label><input id="qxb" type="time"></div></div>` : ""}
        <label>السبب / ملاحظة</label><input id="qn" maxlength="120" required><div id="qe"></div><button class="btn" id="qsv">إرسال للإدارة</button><button type="button" class="link" id="qcl">إلغاء</button></form></div>`;
      document.body.appendChild(m); m.addEventListener("mousedown", ev => { if (ev.target === m) m.remove(); }); $("#qcl").onclick = () => m.remove();
      if ($("#qp")) $("#qp").onchange = () => { $("#qx").style.display = $("#qp").value === "exit" ? "" : "none"; };
      $("#qf").onsubmit = async ev => {
        ev.preventDefault(); const err = x => { $("#qe").innerHTML = `<div class="msg err">${esc(x)}</div>`; };
        const p = {}; if ($("#qs").value) p.st = $("#qs").value; if ($("#qh").value) p.sh = $("#qh").value;
        if ($("#qo") && $("#qo").value !== "") { const o = Number($("#qo").value); if (!(o >= 0 && o <= 8)) return err("السهر من 0 إلى 8"); p.ot = o; }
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
