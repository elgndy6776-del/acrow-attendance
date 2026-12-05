// منطق قراءة وفحص ملف العمال (دوال نقية بدون واجهة أو Firebase، قابلة للاختبار)

export const nk = s => String(s ?? "").replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();
export const cleanName = s => String(s ?? "").replace(/\s+/g, " ").trim();
const key = s => nk(s).replace(/\s/g, "");
export const normDigits = s => String(s ?? "").trim()
  .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
  .replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d));

const ALIASES = {
  name: ["الاسم", "اسمالموظف", "اسمالعامل", "اسم"],
  fp: ["رقمالبصمه", "البصمه", "الكود", "الرقمالثابت", "رقمالكود", "كود"],
  phone: ["التليفون", "رقمالتليفون", "الهاتف", "رقمالهاتف", "تليفون", "موبايل", "رقمالموبايل"],
  prof: ["المهنه", "الوظيفه", "مهنه"],
  type: ["نوعالتعيين", "نوعالتعين", "النوع", "نوعالعامل"],
  shift: ["الورديه", "ورديه"],
  start: ["تاريخالانضمام", "تاريخبدايهالعمل", "تاريخالبدايه", "تاريخالتعيين"],
  status: ["الحاله", "حالهالعامل"]
};

export function parseType(v) {
  const k = key(v); if (!k) return { v: null };
  if (k.includes("معين")) return { v: "permanent" };
  if (k.startsWith("يومي")) return { v: "daily" };
  return { err: "نوع التعيين غير معروف (" + cleanName(v) + ")" };
}
export function parseShift(v) {
  const k = key(v); if (!k) return { v: null };
  if (["اولي", "الاولي", "1", "اول", "الاول"].includes(k)) return { v: "s1" };
  if (["تانيه", "الثانيه", "ثانيه", "التانيه", "2", "ثاني", "التاني"].includes(k)) return { v: "s2" };
  return { err: "وردية غير معروفة (" + cleanName(v) + ")" };
}
export function parseStatus(v) {
  const k = key(v); if (!k) return { v: true };
  if (["نشط", "مستمر", "فعال", "يعمل"].includes(k)) return { v: true };
  if (["غيرنشط", "منقطع", "موقوف", "متوقف"].includes(k)) return { v: false };
  return { err: "حالة غير معروفة (" + cleanName(v) + ")" };
}
export function parseDate(v) {
  if (v === "" || v == null) return { v: null };
  const d = v instanceof Date ? v : null;
  const pad = n => String(n).padStart(2, "0");
  if (d && !isNaN(d)) return { v: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` };
  const s = normDigits(v);
  let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (m) return { v: `${m[3]}-${pad(m[2])}-${pad(m[1])}` };
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return { v: `${m[1]}-${pad(m[2])}-${pad(m[3])}` };
  return { err: "تاريخ غير مفهوم (" + s + ")" };
}
export function parseFp(v) {
  if (v === "" || v == null) return { err: "رقم البصمة فارغ" };
  let s = typeof v === "number" ? String(Math.trunc(v)) : normDigits(v);
  s = s.replace(/\.0+$/, "").trim();
  if (!/^[0-9A-Za-z]{1,20}$/.test(s)) return { err: "رقم البصمة غير صالح (" + s + ")" };
  return { v: s };
}
export function parsePhone(v) {
  if (v === "" || v == null) return { v: null };
  let s = typeof v === "number" ? String(Math.trunc(v)) : normDigits(v);
  s = s.replace(/[\s-]/g, "");
  if (/^\d{10}$/.test(s) && s[0] === "1") s = "0" + s; // الصفر الأول يضيع في Excel
  if (!/^\+?[0-9]{6,19}$/.test(s)) return { err: "رقم تليفون غير صالح (" + s + ")" };
  return { v: s };
}

export function findColumns(aoa) {
  for (let i = 0; i < Math.min(aoa.length, 15); i++) {
    const row = aoa[i] || [], col = {};
    row.forEach((h, j) => {
      const k = key(h); if (!k) return;
      for (const f in ALIASES) if (col[f] === undefined && ALIASES[f].includes(k)) col[f] = j;
    });
    if (col.name !== undefined && col.fp !== undefined) return { headerRow: i, col };
  }
  return null;
}

// employees: {id:{fp,...}}   professions: {id:{name}}
export function parseWorkers(aoa, employees = {}, professions = {}) {
  const found = findColumns(aoa);
  if (!found) return { fatal: "لم أجد عمودي «الاسم» و«رقم البصمة» (أو «الكود») في الصف العلوي من الملف." };
  const { headerRow, col } = found;
  const fpToId = {}; Object.entries(employees).forEach(([id, e]) => { if (e.fp) fpToId[String(e.fp)] = id; });
  const profByKey = {}; Object.entries(professions).forEach(([id, p]) => { profByKey[key(p.name)] = { id, name: p.name }; });
  const newProfs = {}; const seen = {}; const records = [];
  for (let i = headerRow + 1; i < aoa.length; i++) {
    const r = aoa[i] || []; const g = f => col[f] === undefined ? "" : r[col[f]];
    if (r.every(c => c === "" || c == null)) continue;
    const rec = { row: i + 1, errors: [] };
    rec.name = cleanName(g("name"));
    if (rec.name.length < 3) rec.errors.push("الاسم ناقص");
    const fp = parseFp(g("fp")); if (fp.err) rec.errors.push(fp.err); else rec.fp = fp.v;
    for (const [f, fn, k] of [["phone", parsePhone, "phone"], ["type", parseType, "type"], ["shift", parseShift, "defaultShift"], ["start", parseDate, "startDate"], ["status", parseStatus, "active"]]) {
      const x = fn(g(f)); if (x.err) rec.errors.push(x.err); else rec[k] = x.v;
    }
    const pn = cleanName(g("prof")); rec.profName = pn || null;
    if (pn) {
      const pk = key(pn);
      if (profByKey[pk]) rec.professionId = profByKey[pk].id;
      else { newProfs[pk] = newProfs[pk] || pn; rec.newProfKey = pk; }
    }
    if (rec.fp) {
      if (seen[rec.fp]) rec.errors.push("البصمة مكررة في الملف (صف " + seen[rec.fp] + ")");
      else seen[rec.fp] = rec.row;
      rec.id = fpToId[rec.fp] || null;
    }
    rec.status = rec.errors.length ? "error" : rec.id ? "update" : "new";
    records.push(rec);
  }
  const count = s => records.filter(r => r.status === s).length;
  return { records, newProfs, summary: { total: records.length, new: count("new"), update: count("update"), error: count("error") } };
}
