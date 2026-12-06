import { nk, normDigits } from "./import-logic.js";
// منطق الحضور والحسابات (دوال نقية قابلة للاختبار)
export const ST = { present: "حاضر", absent: "غائب", half: "نصف يوم", leave: "إجازة" };
export const ST_SHORT = { present: "ح", absent: "غ", half: "½", leave: "إ" };
export const SHIFT_NAME = { s1: "الوردية الأولى", s2: "الوردية الثانية" };
export const PERM_KIND = { short: "إذن ساعتين", exit: "إذن خروج وعودة" };
export const TYPE = { daily: "يومية", permanent: "معين" };

export const cairoDate = (d = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Cairo" }).format(d);
export const addDays = (ds, n) => { const d = new Date(ds + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const monthDays = ym => { const [y, m] = ym.split("-").map(Number); const n = new Date(Date.UTC(y, m, 0)).getUTCDate(); return Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`); };
export const prevMonth = ym => { const [y, m] = ym.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; };
export const fmtDay = ds => new Date(ds + "T12:00:00Z").toLocaleDateString("ar-EG", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const num = (x, d = 2) => { const n = Math.round(Number(x || 0) * 10 ** d) / 10 ** d; return String(n); };

const mins = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ""); return m ? (+m[1]) * 60 + (+m[2]) : null; };
// ساعات الإذن: ساعتين = h، خروج وعودة = من الخروج إلى الرجوع (يمر بمنتصف الليل لو لزم)
export function permHours(pm) {
  if (!pm) return 0;
  if (pm.k === "exit") {
    const a = mins(pm.o), b = mins(pm.b); if (a == null || b == null) return 0;
    return (b >= a ? b - a : b + 1440 - a) / 60;
  }
  return Number(pm.h) || 0;
}

// day: حساب يوم واحد لسجل واحد
export function dayCalc(rec, rules = {}, shifts = {}) {
  if (!rec) return { people: 0, days: 0, hours: 0, ot: 0, perm: 0 };
  const half = rules.halfDayFactor ?? 0.5;
  const sh = (shifts[rec.sh] && Number(shifts[rec.sh].hours)) || (rec.sh === "s2" ? 7 : 7.5);
  const days = rec.st === "present" ? 1 : rec.st === "half" ? half : 0;
  const worked = days > 0;
  const ot = worked ? Number(rec.ot) || 0 : 0;
  const perm = worked ? permHours(rec.pm) : 0;
  return { people: worked ? 1 : 0, days, base: days * sh, ot, perm, hours: days * sh + ot - (rec.pm && rec.pm.x ? 0 : perm) };
}

// month: recs = [[date, rec], ...] للشهر ، prev = سجلات الشهر السابق (لخصم الإذن الاستثنائي)
export function monthCalc(recs, prev, rules = {}, shifts = {}) {
  const r = { present: 0, absent: 0, half: 0, leave: 0, people: 0, days: 0, base: 0, ot: 0, permShort: 0, permExit: 0, permHours: 0, carryIn: 0, carryOut: 0, hours: 0 };
  for (const [, rec] of recs) {
    if (!rec) continue; r[rec.st] = (r[rec.st] || 0) + 1;
    const c = dayCalc(rec, rules, shifts); r.days += c.days; r.base += c.base; r.ot += c.ot;
    if (rec.pm) {
      if (rec.pm.k === "short") r.permShort++; else r.permExit++;
      if (c.perm) { if (rec.pm.x) r.carryOut += c.perm; else r.permHours += c.perm; }
    }
  }
  for (const [, rec] of prev || []) if (rec && rec.pm && rec.pm.x) r.carryIn += permHours(rec.pm);
  r.hours = r.base + r.ot - r.permHours - r.carryIn;
  return r;
}

// ملخص يوم لكل الحاضرين: {rows by profession}
export function daySummary(recs, employees, professions, filter = {}) {
  const rows = {}; const tot = { n: 0, present: 0, half: 0, absent: 0, leave: 0, days: 0, ot: 0, sh1: 0, sh2: 0 };
  const add = (key, name, rec, c) => {
    const x = rows[key] || (rows[key] = { name, n: 0, present: 0, half: 0, absent: 0, leave: 0, days: 0, ot: 0, sh1: 0, sh2: 0 });
    for (const o of [x, tot]) { o.n++; o[rec.st]++; o.days += c.days; o.ot += c.ot; if (rec.st === "present" || rec.st === "half") o[rec.sh === "s2" ? "sh2" : "sh1"]++; }
  };
  for (const [eid, rec] of Object.entries(recs || {})) {
    if (filter.type && rec.ty !== filter.type) continue;
    if (filter.shift && rec.sh !== filter.shift) continue;
    const pid = rec.pr || (employees[eid] && employees[eid].professionId) || "";
    add(pid || "none", pid && professions[pid] ? professions[pid].name : "غير محددة", rec, dayCalc(rec, filter.rules, filter.shifts));
  }
  return { rows: Object.values(rows).sort((a, b) => b.n - a.n), tot };
}

// ---- البحث الصوتي (Web Speech API - مجاني، يعمل في Chrome على الموبايل) ----
export const voiceErr = c => ({ "not-allowed": "الميكروفون غير مسموح: اضغط على القفل بجانب عنوان الموقع ← الأذونات ← الميكروفون ← سماح، ثم أعد المحاولة", "service-not-allowed": "خدمة الصوت غير مسموحة في هذا المتصفح. افتح الموقع من Chrome (وليس من التطبيق المثبّت)",
  "no-speech": "ما سمعتش صوت. اضغط 🎤 وابدأ الكلام فورًا", "audio-capture": "مفيش ميكروفون شغال في الجهاز", "network": "البحث الصوتي يحتاج إنترنت", "language-not-supported": "اللغة العربية غير مدعومة في هذا الجهاز", "aborted": "اتقطع التسجيل، جرّب تاني" }[c] || ("تعذر التعرف على الصوت (" + c + ")"));
export function listen(onAlts, onEnd, onErr, onStatus) {
  const SR = typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition); if (!SR) return false;
  const r = new SR(); let got = false, heard = false, tm = null; r.lang = "ar-EG"; r.interimResults = true; r.maxAlternatives = 4; r.continuous = false;
  r.onstart = () => onStatus && onStatus("🎙️ اتكلم دلوقتي...");
  r.onspeechstart = () => { heard = true; onStatus && onStatus("🎙️ سامعك... كمّل"); };
  r.onresult = e => { heard = true; const res = e.results[e.results.length - 1]; if (!res.isFinal) { onStatus && onStatus("سمعت: " + res[0].transcript + " ..."); return; } got = true; onAlts([...res].map(a => a.transcript)); };
  r.onnomatch = () => onStatus && onStatus("ما فهمتش الكلام، جرّب تاني");
  r.onerror = e => { got = true; onErr && onErr(e.error); };
  r.onend = () => { clearTimeout(tm); onEnd && onEnd(got); };
  try { r.start(); } catch (_) { return false; }
  tm = setTimeout(() => { if (!heard) { try { r.abort(); } catch (_) {} } }, 9000);
  return true;
}
const lev = (a, b) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
// مطابقة نص منطوق (اسم أو رقم بصمة) مع قائمة عمال
export function matchEmp(list, text) {
  const t = nk(normDigits(text)).replace(/[.,،؟?!]/g, "").trim(), dig = t.replace(/\s/g, "");
  if (/^\d+$/.test(dig)) { const ex = list.filter(e => String(e.fp) === dig); if (ex.length) return ex; }
  const toks = t.split(" ").filter(Boolean); if (!toks.length) return [];
  const sc = list.map(e => { const w = nk(e.name).split(" "); let s = 0;
    toks.forEach(k => { if (w.includes(k)) s += 3; else if (w.some(x => x.length > 2 && k.length > 2 && (x.startsWith(k) || k.startsWith(x)))) s += 2; else if (k.length >= 4 && w.some(x => x.length >= 4 && lev(x, k) <= 1)) s += 1; });
    return [e, s]; }).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
  if (!sc.length) return []; const best = sc[0][1];
  return sc.filter(x => x[1] >= Math.max(1, best - 1)).slice(0, 8).map(x => x[0]);
}
