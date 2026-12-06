import { ref, get } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { ST, ST_SHORT, SHIFT_NAME, TYPE, cairoDate, monthDays, prevMonth, fmtDay, num, dayCalc, monthCalc } from "./core.js";

export function createReports(ctx) {
  const { db, S, esc, toast, authErr } = ctx;
  const $ = s => document.querySelector(s);
  const shifts = () => (S.settings && S.settings.shifts) || {};
  const rules = () => (S.settings && S.settings.rules) || {};
  const shName = id => (shifts()[id] && shifts()[id].name) || SHIFT_NAME[id] || id;
  const R = { tab: "daily", date: cairoDate(), variant: "all", shift: "", month: cairoDate().slice(0, 7), mtype: "", mteam: "" };
  let last = null;

  const loadScript = (src, test) => test() ? Promise.resolve() : new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("تعذر تحميل مكتبة. تأكد من الإنترنت.")); document.head.appendChild(s); });
  const loadX = () => loadScript("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js", () => window.XLSX).then(() => window.XLSX);
  const loadH = () => loadScript("https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js", () => window.html2canvas).then(() => window.html2canvas);

  function vReports() {
    $("#view").dataset.v = "rep";
    $("#view").innerHTML = `<div class="panel"><div class="row"><button class="btn ${R.tab === "daily" ? "" : "sec"} sm" data-t="daily" style="margin:0">التقرير اليومي</button>
      <button class="btn ${R.tab === "month" ? "" : "sec"} sm" data-t="month" style="margin:0">الشيت الشهري</button></div></div><div id="rc"></div>`;
    $("#view").onclick = e => { const b = e.target.closest("[data-t]"); if (b) { R.tab = b.dataset.t; vReports(); } };
    R.tab === "daily" ? daily() : monthly();
  }

  /* ---------- التقرير اليومي ---------- */
  function daily() {
    $("#rc").innerHTML = `<div class="panel"><div class="row"><div><label>التاريخ</label><input id="rd" type="date" value="${R.date}"></div>
      <div><label>نوع التقرير</label><select id="rv"><option value="all">الكل (معين + يومية)</option><option value="daily">يومية فقط</option><option value="permanent">معين فقط</option></select></div>
      <div><label>الوردية</label><select id="rs"><option value="">كل الورديات</option><option value="s1">${esc(shName("s1"))}</option><option value="s2">${esc(shName("s2"))}</option></select></div></div></div>
      <div id="rbox"><div class="spinner" style="margin:30px auto"></div></div>`;
    $("#rv").value = R.variant; $("#rs").value = R.shift;
    $("#rd").onchange = e => { R.date = e.target.value; daily(); }; $("#rv").onchange = e => { R.variant = e.target.value; daily(); }; $("#rs").onchange = e => { R.shift = e.target.value; daily(); };
    get(ref(db, "attendance/" + R.date)).then(s => draw(s.val() || {})).catch(er => { $("#rbox").innerHTML = `<div class="msg err">${esc(authErr(er))}</div>`; });
  }
  const dateLine = d => {
    const wd = new Date(d + "T12:00:00Z").toLocaleDateString("ar-EG", { timeZone: "UTC", weekday: "long" }), [y, m, dd] = d.split("-");
    let hj = ""; try { hj = new Date(d + "T12:00:00Z").toLocaleDateString("ar-EG-u-ca-islamic-umalqura", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }); } catch (_) {}
    return `${wd} ${dd}/${m}/${y} م${hj ? " - " + hj : ""}`;
  };
  function title() { return "حضور مصنع " + ((S.settings && S.settings.factory && S.settings.factory.no) || "5") + " - " + (R.shift ? shName(R.shift) : "كل الورديات") + (R.variant === "daily" ? " (يومية)" : R.variant === "permanent" ? " (معين)" : ""); }
  // أيام العمل المكافئة (حاضر = 1، نصف يوم = القيمة من الإعدادات) حسب المهنة والنوع
  function agg(recs, shift) {
    const P = {}, tot = { permanent: 0, daily: 0 };
    for (const [eid, r] of Object.entries(recs)) {
      if ((shift && r.sh !== shift) || (r.st !== "present" && r.st !== "half")) continue;
      const ty = (r.ty || (S.employees[eid] || {}).type) === "permanent" ? "permanent" : "daily", d = dayCalc(r, rules(), shifts()).days;
      const pid = r.pr || (S.employees[eid] || {}).professionId || "", x = P[pid || "none"] || (P[pid || "none"] = { name: pid && S.professions[pid] ? S.professions[pid].name : "غير محددة", permanent: 0, daily: 0 });
      x[ty] += d; tot[ty] += d;
    }
    return { rows: Object.values(P).sort((a, b) => (b.permanent + b.daily) - (a.permanent + a.daily)), tot };
  }
  function draw(recs) {
    const V = R.variant, types = V === "all" ? ["permanent", "daily"] : [V], tn = { permanent: "معين", daily: "يومية" };
    const val = (o, only) => types.reduce((a, t) => a + o[t], 0);
    const secs = R.shift ? [[R.shift, true]] : [[null, false], ["s1", true], ["s2", true]];
    const dl = dateLine(R.date);
    const card = (lab, n, cls) => `<div class="rc ${cls}"><small>${lab}</small><b>${num(n, 2)}</b><small>عامل</small></div>`;
    const html = secs.map(([sh, withTable]) => {
      const g = agg(recs, sh), ttl = sh ? shName(sh) : "الإجمالي الكلي";
      const cards = V === "all" ? card("معين", g.tot.permanent, "b1") + card("يومية", g.tot.daily, "b2") : card(tn[V], g.tot[V], V === "daily" ? "b2" : "b1");
      let tbl = "";
      if (withTable) {
        const head = V === "all" ? `<tr><th>المهنة</th><th>معين</th><th>يومية</th><th>الإجمالي</th></tr>` : `<tr><th>المهنة</th><th>العدد</th></tr>`;
        const body = g.rows.filter(r => val(r) > 0).map((r, i) => `<tr class="${i % 2 ? "o2" : "o1"}"><td>${esc(r.name)}</td>${V === "all" ? `<td>${num(r.permanent)}</td><td>${num(r.daily)}</td><td><b>${num(val(r))}</b></td>` : `<td>${num(val(r))}</td>`}</tr>`).join("");
        const tr = V === "all" ? `<tr class="tt"><td>الإجمالي</td><td>${num(g.tot.permanent)}</td><td>${num(g.tot.daily)}</td><td>${num(val(g.tot))}</td></tr>` : `<tr class="tt"><td>الإجمالي</td><td>${num(val(g.tot))}</td></tr>`;
        tbl = `<table class="rt">${head}${body || `<tr><td colspan="4">لا يوجد حضور مسجل</td></tr>`}${tr}</table>`;
      }
      return `<div class="rsec"><div class="rbar">${esc(ttl)} - ${esc(dl)}</div><div class="rcards">${cards}</div>${tbl}</div>`;
    }).join("");
    const absent = Object.entries(recs).filter(([, r]) => r.st === "absent" && (!R.shift || r.sh === R.shift) && (V === "all" || r.ty === V)).map(([id]) => (S.employees[id] || {}).name).filter(Boolean);
    last = { recs, absent, title: title(), secs: secs.map(([sh]) => [sh, agg(recs, sh)]), types, tn };
    $("#rbox").innerHTML = `<div class="rp printable" id="rep"><div class="rhead"><div class="rt1">${esc(title())}</div><div class="rlogo"><img src="logo.png" alt="ACROW"></div><div class="rdate">${esc(dl)}</div></div>${html}</div>
      <div class="panel"><div class="row"><button class="btn sm" id="bimg" style="margin:0">مشاركة صورة (واتساب)</button><button class="btn sm sec" id="bwa" style="margin:0">مشاركة نص</button>
      <button class="btn sm sec" id="bxl" style="margin:0">Excel</button><button class="btn sm sec" id="bpr" style="margin:0">طباعة / PDF</button></div>
      ${absent.length ? `<div class="k" style="margin-top:8px"><b>الغياب (${absent.length}):</b> ${absent.map(esc).join("، ")}</div>` : ""}</div>`;
    $("#bpr").onclick = () => window.print();
    $("#bwa").onclick = () => { window.open("https://wa.me/?text=" + encodeURIComponent(waText()), "_blank"); };
    $("#bimg").onclick = shareImg; $("#bxl").onclick = xlDaily;
  }
  function waText() {
    const tv = (g) => last.types.reduce((a, t) => a + g.tot[t], 0), L = [`*${last.title}*`, dateLine(R.date), ""];
    last.secs.forEach(([sh, g]) => { L.push(`*${sh ? shName(sh) : "الإجمالي الكلي"}*: ${num(tv(g))} عامل`); if (sh) g.rows.filter(r => last.types.reduce((a, t) => a + r[t], 0) > 0).forEach(r => L.push(`- ${r.name}: ${num(last.types.reduce((a, t) => a + r[t], 0))}`)); L.push(""); });
    if (last.absent.length) L.push("الغياب: " + last.absent.join("، "));
    return L.join("\n");
  }
  async function shareImg() {
    const b = $("#bimg"); b.disabled = true;
    try {
      const h = await loadH(), cv = await h($("#rep"), { scale: 2, backgroundColor: "#fff", useCORS: true });
      const blob = await new Promise(r => cv.toBlob(r, "image/png")), file = new File([blob], `حضور-${R.date}.png`, { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: last.title }); }
      else { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); toast("تم تنزيل الصورة، أرسلها من واتساب"); }
    } catch (er) { if (er.name !== "AbortError") toast(er.message || authErr(er), true); }
    b.disabled = false;
  }
  async function xlDaily() {
    try {
      const X = await loadX(); const aoa = [["الاسم", "البصمة", "المهنة", "النوع", "الفريق", "الوردية", "الحالة", "سهر (س)", "إذن", "ملاحظة"]];
      Object.entries(last.recs).filter(([, r]) => (!R.shift || r.sh === R.shift) && (R.variant === "all" || r.ty === R.variant)).map(([id, r]) => ({ e: S.employees[id] || {}, r }))
        .sort((a, b) => String(a.e.name).localeCompare(String(b.e.name), "ar")).forEach(({ e, r }) => aoa.push([e.name || "", String(e.fp || ""), (S.professions[r.pr] || {}).name || "", TYPE[r.ty] || "", (S.teams[r.tm] || {}).name || "", shName(r.sh), ST[r.st], r.ot || 0, r.pm ? (r.pm.k === "short" ? "ساعتين" : `خروج ${r.pm.o} رجوع ${r.pm.b}`) + (r.pm.x ? " (استثناء)" : "") : "", r.note || ""]));
      save(X, aoa, "الحضور", `حضور-${R.date}.xlsx`, [26, 10, 16, 8, 16, 16, 10, 9, 22, 20]);
    } catch (er) { toast(er.message || authErr(er), true); }
  }
  function save(X, aoa, sheet, name, w) {
    const ws = X.utils.aoa_to_sheet(aoa), wb = X.utils.book_new(); ws["!cols"] = w.map(x => ({ wch: x })); wb.Workbook = { Views: [{ RTL: true }] };
    X.utils.book_append_sheet(wb, ws, sheet); X.writeFile(wb, name); toast("تم تنزيل الملف");
  }

  /* ---------- الشيت الشهري ---------- */
  function monthly() {
    $("#rc").innerHTML = `<div class="panel"><div class="row"><div><label>الشهر</label><input id="rm" type="month" value="${R.month}"></div>
      <div><label>النوع</label><select id="rt"><option value="">الكل</option><option value="permanent">معين</option><option value="daily">يومية</option></select></div>
      <div><label>الفريق</label><select id="rf"><option value="">كل الفرق</option>${Object.entries(S.teams).map(([i, t]) => `<option value="${esc(i)}">${esc(t.name)}</option>`).join("")}</select></div></div></div>
      <div id="rbox"><div class="spinner" style="margin:30px auto"></div></div>`;
    $("#rt").value = R.mtype; $("#rf").value = R.mteam;
    $("#rm").onchange = e => { if (e.target.value) { R.month = e.target.value; monthly(); } }; $("#rt").onchange = e => { R.mtype = e.target.value; monthly(); }; $("#rf").onchange = e => { R.mteam = e.target.value; monthly(); };
    const days = monthDays(R.month), pdays = monthDays(prevMonth(R.month));
    Promise.all([...days, ...pdays].map(d => get(ref(db, "attendance/" + d)).then(s => [d, s.val() || {}]))).then(all => build(Object.fromEntries(all), days, pdays))
      .catch(er => { $("#rbox").innerHTML = `<div class="msg err">${esc(authErr(er))}</div>`; });
  }
  function build(M, days, pdays) {
    const emps = Object.entries(S.employees).filter(([, e]) => (!R.mtype || e.type === R.mtype) && (!R.mteam || e.teamId === R.mteam))
      .map(([id, e]) => ({ id, e, recs: days.map(d => [d, M[d][id]]).filter(x => x[1]), prev: pdays.map(d => [d, M[d][id]]).filter(x => x[1]) }))
      .filter(x => x.e.active !== false || x.recs.length).sort((a, b) => String(a.e.name).localeCompare(String(b.e.name), "ar"));
    const rows = emps.map(x => ({ ...x, c: monthCalc(x.recs, x.prev, rules(), shifts()) }));
    last = { rows, days };
    const code = r => !r ? "" : ST_SHORT[r.st] + (r.ot ? "+" + r.ot : "") + (r.pm ? "ذ" : "");
    $("#rbox").innerHTML = `<div class="k" style="margin:6px 0">ح حاضر · غ غائب · ½ نصف يوم · إ إجازة · +رقم = ساعات سهر · ذ = إذن</div>
      <div class="sheet printable" id="rep"><table><tr><th>الاسم</th>${days.map(d => `<th>${+d.slice(8)}</th>`).join("")}<th>أيام</th><th>ساعات</th><th>سهر</th><th>أذونات</th><th>خصم/مرحّل</th></tr>
      ${rows.map(x => `<tr><td>${esc(x.e.name)}</td>${days.map(d => { const r = M[d][x.id]; return `<td ${r && r.st === "absent" ? 'style="background:#fde8e6"' : ""}>${code(r)}</td>`; }).join("")}
      <td><b>${num(x.c.days)}</b></td><td>${num(x.c.hours)}</td><td>${num(x.c.ot)}</td><td>${x.c.permShort + x.c.permExit}</td><td>${num(x.c.carryIn)}${x.c.carryOut ? " / " + num(x.c.carryOut) : ""}</td></tr>`).join("")}</table></div>
      <div class="panel"><div class="row"><button class="btn sm sec" id="bxl" style="margin:0">Excel</button><button class="btn sm sec" id="bpr" style="margin:0">طباعة / PDF</button></div>
      <div class="k">«أيام» = أيام عمل مكافئة (نصف اليوم محسوب بقيمته من الإعدادات). «خصم/مرحّل» = ساعات تُخصم من أذونات استثنائية الشهر السابق / ساعات مرحّلة للشهر القادم.</div></div>`;
    $("#bpr").onclick = () => window.print();
    $("#bxl").onclick = async () => {
      try {
        const X = await loadX(), aoa = [["الاسم", "البصمة", "النوع", ...days.map(d => +d.slice(8)), "أيام عمل", "حضور", "نصف يوم", "غياب", "إجازة", "ساعات", "سهر", "أذونات", "خصم من السابق", "مرحّل للقادم"]];
        rows.forEach(x => aoa.push([x.e.name, String(x.e.fp || ""), TYPE[x.e.type] || "", ...days.map(d => code(M[d][x.id])), x.c.days, x.c.present, x.c.half, x.c.absent, x.c.leave, x.c.hours, x.c.ot, x.c.permShort + x.c.permExit, x.c.carryIn, x.c.carryOut]));
        save(X, aoa, "الشهر", `شيت-حضور-${R.month}.xlsx`, [26, 10, 8, ...days.map(() => 5), 9, 7, 8, 7, 7, 8, 7, 8, 12, 12]);
      } catch (er) { toast(er.message || authErr(er), true); }
    };
  }
  /* ---------- أوراق الطباعة الفاضية (A4) ---------- */
  const P = { ty: "permanent", sh: "s1", lay: "month", date: "", month: "", dn: 31, extra: 3 };
  const SHL = { s1: "الوردية الأولى", s2: "الوردية الثانية", none: "بدون وردية محددة" };
  const fpN = e => { const n = Number(e.fp); return isNaN(n) ? Infinity : n; };
  function sheetOf(ty, sh) {
    const L = Object.entries(S.employees).map(([id, e]) => ({ id, ...e })).filter(e => e.active !== false && (e.type || "") === (ty === "none" ? "" : ty) && (e.defaultShift || "none") === sh)
      .sort((a, b) => fpN(a) - fpN(b) || String(a.fp).localeCompare(String(b.fp)));
    const days = P.lay === "month" ? Array.from({ length: P.dn }, (_, i) => i + 1) : [], head = P.lay === "month"
      ? `<th>م</th><th class="l">الاسم</th><th>المهنة</th><th>البصمة</th>${days.map(d => `<th class="dc">${d}</th>`).join("")}`
      : `<th style="width:8mm">م</th><th class="l">الاسم</th><th>المهنة</th><th>البصمة</th><th>حاضر</th><th>غائب</th><th>نصف يوم</th><th>سهر</th><th>إذن</th><th>ملاحظات</th>`;
    const empty = P.lay === "month" ? days.length : 6, blank = n => `<td class="bx"></td>`.repeat(n);
    const rows = L.map((e, i) => `<tr><td>${i + 1}</td><td class="l">${esc(e.name)}</td><td>${esc((S.professions[e.professionId] || {}).name || "")}</td><td><b>${esc(e.fp)}</b></td>${blank(empty)}</tr>`).join("")
      + Array.from({ length: P.extra }, (_, i) => `<tr><td>${L.length + i + 1}</td><td class="l"></td><td></td><td></td>${blank(empty)}</tr>`).join("");
    const ttl = `حضور مصنع ${(S.settings && S.settings.factory && S.settings.factory.no) || "5"} - ${ty === "none" ? "نوع غير محدد" : TYPE[ty]} - ${SHL[sh]}`;
    return { n: L.length, html: `<section class="psheet ${P.lay === "month" ? "land" : "port"}"><table class="pt ${P.lay}">${P.lay === "month" ? `<colgroup><col style="width:7mm"><col style="width:50mm"><col style="width:30mm"><col style="width:13mm">${days.map(() => "<col>").join("")}</colgroup>` : ""}<thead><tr><th colspan="${P.lay === "month" ? 4 + days.length : 10}" class="ph"><div class="rh" style="margin:0"><img src="logo.png" alt=""><div><h3>${esc(ttl)}</h3>
      <div class="k">${P.lay === "month" ? "الشهر: " + (P.month ? esc(P.month) : "____ / ________") : "التاريخ: " + (P.date ? esc(fmtDay(P.date)) : "____ / ____ / ________")} · عدد العمال: ${L.length}</div></div></div></th></tr><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
      <div class="psig">توقيع المسؤول: ______________________ &nbsp;&nbsp;&nbsp; توقيع قائد الفريق: ______________________</div></section>` };
  }
  function vPrint() {
    $("#view").dataset.v = "print";
    const has = (ty, sh) => Object.values(S.employees).some(e => e.active !== false && (e.type || "") === (ty === "none" ? "" : ty) && (e.defaultShift || "none") === sh);
    const cnt = (ty, sh) => Object.values(S.employees).filter(e => e.active !== false && (e.type || "") === ty && (e.defaultShift || "none") === sh).length;
    $("#view").innerHTML = `<div class="panel"><h2>أوراق حضور فاضية للطباعة (A4)</h2>
      <div class="row"><div><label>النوع</label><select id="pty"><option value="permanent">معين</option><option value="daily">يومية</option></select></div>
      <div><label>الوردية</label><select id="psh"><option value="s1">${SHL.s1}</option><option value="s2">${SHL.s2}</option><option value="none">${SHL.none}</option></select></div></div>
      <div class="row"><div><label>شكل الورقة</label><select id="play"><option value="month">شهرية بالعرض (خانة لكل يوم)</option><option value="day">يومية بالطول (حاضر/غائب/سهر/إذن)</option></select></div>
      <div id="pdnw"><label>عدد خانات الأيام</label><select id="pdn"><option value="31">31 يوم</option><option value="30">30 يوم</option><option value="29">29 يوم</option><option value="28">28 يوم</option></select></div>
      <div id="pdw"><label>التاريخ (اتركه فاضي لتكتبه بيدك)</label><input id="pdt" type="date"></div><div id="pmw"><label>الشهر (اختياري)</label><input id="pmo" type="month"></div>
      <div><label>صفوف فاضية إضافية</label><input id="pex" type="number" min="0" max="30"></div></div>
      <div class="row"><button class="btn" id="ppr" style="margin:0">طباعة هذه الورقة</button><button class="btn sec" id="pall" style="margin:0">طباعة الأربع أوراق (معين وردية 1 و2، يومية وردية 1 و2)</button></div>
      <div class="k" style="margin-top:6px">العمال مرتبون حسب رقم البصمة، والوردية هي «الوردية المعتادة» المسجلة لكل عامل. في نافذة الطباعة اختر ورق A4.</div></div>
      <div id="pv" class="printable"></div>`;
    $("#pty").value = P.ty; $("#psh").value = P.sh; $("#play").value = P.lay; $("#pdt").value = P.date; $("#pmo").value = P.month; $("#pdn").value = String(P.dn); $("#pex").value = P.extra;
    const show = () => {
      P.ty = $("#pty").value; P.sh = $("#psh").value; P.lay = $("#play").value; P.date = $("#pdt").value; P.month = $("#pmo").value; P.dn = Number($("#pdn").value) || 31; P.extra = Math.max(0, Math.min(30, Number($("#pex").value) || 0));
      $("#pdw").style.display = P.lay === "day" ? "" : "none"; $("#pmw").style.display = $("#pdnw").style.display = P.lay === "month" ? "" : "none";
      $("#psh").options[0].text = `${SHL.s1} (${cnt(P.ty, "s1")})`; $("#psh").options[1].text = `${SHL.s2} (${cnt(P.ty, "s2")})`; $("#psh").options[2].text = `${SHL.none} (${cnt(P.ty, "none")})`;
      const sh = sheetOf(P.ty, P.sh); $("#pv").innerHTML = sh.n || P.extra ? sh.html : `<div class="msg info">لا يوجد عمال بهذا النوع والوردية. حدّد الوردية المعتادة للعمال من شاشة العمال.</div>`;
    };
    ["pty", "psh", "play", "pdt", "pmo", "pex", "pdn"].forEach(i => { $("#" + i).onchange = show; });
    const go = () => { let st = document.getElementById("pgstyle"); if (!st) { st = document.createElement("style"); st.id = "pgstyle"; document.head.appendChild(st); } st.textContent = `@page{size:A4 ${P.lay === "month" ? "landscape" : "portrait"};margin:7mm}`; window.print(); };
    $("#ppr").onclick = () => { show(); go(); };
    $("#pall").onclick = () => { show(); $("#pv").innerHTML = [["permanent", "s1"], ["permanent", "s2"], ["daily", "s1"], ["daily", "s2"]].map(([t, h]) => sheetOf(t, h).html).join(""); go(); setTimeout(show, 500); };
    show();
  }
  return { vReports, vPrint };
}
