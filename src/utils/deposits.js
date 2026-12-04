// ตัวช่วยล้วน (ไม่มี React / ไม่ต่อเครือข่าย) ของหน้า "ลูกค้าโอนแล้ว รอจองคิว" — เทสต์ได้ด้วย node --test
// ห้าม import helpers.js (import แบบไม่มีนามสกุล node --test เปิดไม่ได้) — ฟอร์มว่างส่งเข้ามาจาก App.jsx
import { addDays } from "./queueRanges.js";

export const DEPOSIT_PAGE_SIZE = 50;
// วันที่บันทึกย้อนได้ไม่เกิน 7 วัน ห้ามล่วงหน้า (ตรงกับ deposit_create_v1)
export const DEPOSIT_BACKDATE_DAYS = 7;
export const MAX_SLIP_BYTES = 1_500_000;
// สลิปต่อรายการรวมสูงสุด (ใบแรก + เติมได้อีก 4) — ตรงกับ deposit_slip_add_v1
export const MAX_DEPOSIT_SLIPS = 5;

export function phoneDigits(value) {
  return String(value ?? "").replace(/\D/g, "");
}

export function phonesMatch(a, b) {
  const x = phoneDigits(a);
  return x.length > 0 && x === phoneDigits(b);
}

/** คืนข้อความผิดพลาดภาษาไทยข้อแรกที่เจอ หรือ null ถ้าฟอร์มครบ */
export function validateDepositForm(form, { today, branchLocked = false } = {}) {
  const name = String(form?.customerName ?? "").trim();
  if (!name) return "กรุณากรอกชื่อ-นามสกุลลูกค้า";
  if (name.length > 120) return "ชื่อยาวเกิน 120 ตัวอักษร";
  const phone = phoneDigits(form?.customerPhone);
  if (!/^[0-9]{9,10}$/.test(phone)) return "เบอร์โทรต้องเป็นตัวเลข 9–10 หลัก";
  if (/^(.)\1+$/.test(phone)) return "กรุณาใส่เบอร์จริงของลูกค้า (ใช้ผูกกับคิวตอนจอง)";
  if (!branchLocked && !form?.branchId) return "กรุณาเลือกสาขา";
  if (!form?.promoId) return "กรุณาเลือกโปร/หัตถการ";
  const amount = Number(form?.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) return "ยอดโอนต้องมากกว่า 0 บาท";
  const day = String(form?.recordDate ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "กรุณาเลือกวันที่บันทึก";
  if (today) {
    if (day > today) return "วันที่บันทึกต้องไม่ใช่วันล่วงหน้า";
    if (day < addDays(today, -DEPOSIT_BACKDATE_DAYS)) return `วันที่บันทึกย้อนได้ไม่เกิน ${DEPOSIT_BACKDATE_DAYS} วัน`;
  }
  if (!form?.slipBase64) return "กรุณาแนบสลิปการโอน";
  return null;
}

/**
 * สถานะคอลัมน์ "จองลงคิว"
 *   cancelled — ยกเลิก/คืนเงินแล้ว
 *   waiting   — ยังไม่จอง (ปุ่ม "เลือกวันที่")
 *   lost      — เคยจองแต่คิวถูกยกเลิก/ไม่มา/ถูกลบ (ปุ่ม "เลือกวันที่" ให้จองใหม่)
 *   waitlist  — ลงเป็น "คิวรอ" (ยังไม่มีห้อง/วันเวลา) — นับว่าจองแล้ว แต่ไม่แสดงวันที่ (วันที่ของคิวรอไม่ใช่วันนัด)
 *   done      — ลูกค้ามาทำแล้ว
 *   booked    — จองแล้ว (วันเวลาของคิวล่าสุด ไล่ตามการเลื่อนนัดแล้วที่เซิร์ฟเวอร์)
 */
export function depositBookingState(deposit) {
  if (!deposit) return "waiting";
  if (deposit.cancelledAt) return "cancelled";
  const b = deposit.booking;
  if (!b) return deposit.queueId ? "lost" : "waiting";
  // rescheduled = เลื่อนออกแล้วยังไม่มีวันใหม่ (ถ้ามีวันใหม่ เซิร์ฟเวอร์ส่งคิวใหม่มาแทนแล้ว)
  if (b.status === "cancelled" || b.status === "no_show" || b.status === "rescheduled") return "lost";
  if (b.status === "done") return "done";
  if (b.status === "waiting_queue") return "waitlist";
  return "booked";
}

export function canBookDeposit(deposit) {
  const s = depositBookingState(deposit);
  return s === "waiting" || s === "lost";
}

/** ฟอร์มบันทึกคิวที่กรอกล่วงหน้าจากรายการโอน — ประเภทลูกค้ายังว่าง (กติกา: ระบบห้ามเลือกให้) */
export function depositToBookingForm(deposit, { promos = [], procedures = [], emptyForm = {} } = {}) {
  const promo = promos.find((p) => p.id === deposit.promoId && p.active !== false);
  const procedureId = promo?.procedureId || (procedures.some((p) => p.id === deposit.procedureId) ? deposit.procedureId : "");
  return {
    ...emptyForm,
    name: deposit.customerName || "",
    phone: phoneDigits(deposit.customerPhone),
    branchId: deposit.branchId || "",
    procedureId: procedureId || "",
    promoId: promo ? promo.id : "",
    price: promo ? promo.price : "",
    note: `โอนแล้ว ${formatBaht(deposit.amount)} บาท (บันทึกการโอน ${deposit.recordDate || ""})`,
  };
}

export function formatBaht(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString("th-TH", { maximumFractionDigits: 2 });
}

/** แสดงเบอร์แบบ 08X-XXX-XXXX อ่านง่าย */
export function formatPhone(value) {
  const d = phoneDigits(value);
  if (d.length === 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  if (d.length === 9) return `${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`;
  return d;
}

// ค่าคอมแคมเปญโอนเงิน: **เฉพาะตำแหน่งแอดมิน (role admin)** ได้ 2% ของยอดโอน ทันทีที่บันทึก (เจ้าของกำหนด 23 พ.ย. 2569)
// นับจาก "บันทึกทั้งหมด" ไม่ต้องรอจองคิว/มาทำ — รายการที่ยกเลิก/คืนเงินไม่นับ (deposit_stats_v1 ตัดทิ้งแล้ว) จึงหักคืนเอง
// หัวหน้าแอดมิน / ผู้ดูแลระบบ / ผู้จัดการสาขา / แคชเชีย ไม่ได้ (เจ้าของตอบ "แค่ แอดมิน")
export const DEPOSIT_COMMISSION_RATE = 0.02;
export const DEPOSIT_COMMISSION_ROLES = new Set(["admin"]);
export function depositCommission(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * DEPOSIT_COMMISSION_RATE * 100) / 100;
}

/**
 * ค่าคอมของแถวสรุปหนึ่งคน — null = ตำแหน่งนี้ไม่ได้ค่าคอม (แสดง "—")
 * ตำแหน่งดูจากรายชื่อพนักงานปัจจุบัน; พนักงานที่ถูกลบไปแล้ว (staffId ว่าง/ไม่พบ) = ไม่ได้
 */
export function depositCommissionForRow(row, staffList = []) {
  const s = row?.staffId ? staffList.find((x) => x.id === row.staffId) : null;
  if (!s || !DEPOSIT_COMMISSION_ROLES.has(s.role)) return null;
  return depositCommission(row.amount);
}

/** ยอดรวมของตารางสรุป (แถวสุดท้าย "รวม") — ค่าคอมรวมเฉพาะคนที่ได้ (แอดมิน) */
export function sumDepositStats(rows, staffList = []) {
  return (rows || []).reduce((acc, r) => ({
    count: acc.count + Number(r.count || 0),
    amount: acc.amount + Number(r.amount || 0),
    bookedCount: acc.bookedCount + Number(r.bookedCount || 0),
    bookedAmount: acc.bookedAmount + Number(r.bookedAmount || 0),
    doneCount: acc.doneCount + Number(r.doneCount || 0),
    doneAmount: acc.doneAmount + Number(r.doneAmount || 0),
    commission: Math.round((acc.commission + (depositCommissionForRow(r, staffList) ?? 0)) * 100) / 100,
  }), { count: 0, amount: 0, bookedCount: 0, bookedAmount: 0, doneCount: 0, doneAmount: 0, commission: 0 });
}

const STAT_FIELDS = ["count", "amount", "bookedCount", "bookedAmount", "doneCount", "doneAmount"];
const STAT_GROUPS = {
  staff: (c) => [c.staffId, c.staffName],
  promo: (c) => [c.promoName, c.promoName],
  branch: (c) => [c.branchId, c.branchName],
};

/**
 * รวมยอดย่อย (คน × สาขา × โปร จากเซิร์ฟเวอร์) ตามมุมที่เลือก: staff / promo / branch + กรองสาขา/โปรได้
 * commission = 2% ของยอดที่แอดมินบันทึกในกลุ่มนั้น (null = ไม่มีใครในกลุ่มได้ค่าคอม)
 */
export function groupDepositStats(cells, by, { branchId = "", promoName = "" } = {}, staffList = []) {
  const groups = new Map();
  for (const c of cells || []) {
    if ((branchId && c.branchId !== branchId) || (promoName && c.promoName !== promoName)) continue;
    const [id, name] = STAT_GROUPS[by](c);
    const g = groups.get(id) || { key: id ?? "none", name: name || "—", commissionBase: null, ...Object.fromEntries(STAT_FIELDS.map((f) => [f, 0])) };
    for (const f of STAT_FIELDS) g[f] = Math.round((g[f] + Number(c[f] || 0)) * 100) / 100;
    if (depositCommissionForRow(c, staffList) != null) g.commissionBase = (g.commissionBase ?? 0) + Number(c.amount || 0);
    groups.set(id, g);
  }
  return [...groups.values()]
    .map(({ commissionBase, ...g }) => ({ ...g, commission: commissionBase == null ? null : depositCommission(commissionBase) }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, "th"));
}

/** แถวของไฟล์ Excel แท็บยอดรวม (หัวตาราง + ข้อมูล + แถวรวม) — จำนวนรายกับยอดเงินแยกคอลัมน์ ให้เอาไปบวกต่อได้ */
export function depositStatsSheetRows(label, rows) {
  const line = (name, r) => [name, r.count, r.amount, r.bookedCount, r.bookedAmount, r.doneCount, r.doneAmount, r.commission ?? ""];
  const total = {
    ...sumDepositStats(rows),
    commission: rows.reduce((sum, r) => Math.round((sum + (r.commission ?? 0)) * 100) / 100, 0),
  };
  return [
    [label, "บันทึกทั้งหมด (ราย)", "บันทึกทั้งหมด (บาท)", "จองคิวแล้ว (ราย)", "จองคิวแล้ว (บาท)", "ลูกค้ามาทำแล้ว (ราย)", "ลูกค้ามาทำแล้ว (บาท)", "ค่าคอม 2% แอดมิน (บาท)"],
    ...rows.map((r) => line(r.name, r)),
    ...(rows.length > 1 ? [line("รวม", total)] : []),
  ];
}

/**
 * หลังบันทึกคิวสำเร็จ: ผูกกับรายการโอนไหม — ผูกเฉพาะคิวใหม่ (ไม่ใช่การแก้คิว) และเบอร์ตรงกับรายการโอน
 * (เซิร์ฟเวอร์ตรวจซ้ำอีกชั้น) กันผูกผิดคนถ้าพนักงานเปลี่ยนไปลงคิวลูกค้าคนอื่นในฟอร์มเดียวกัน
 */
export function shouldLinkDeposit(pending, { newQueue, editing }) {
  if (!pending || editing || !newQueue?.id) return false;
  return phonesMatch(pending.customerPhone, newQueue.phone);
}

// เวลาที่กดบันทึกจริง (เวลาไทย) จาก createdAt — ถ้าวันที่กดบันทึกไม่ตรงกับ "วันที่บันทึก" ที่เลือกไว้ (ลงย้อนหลัง) คืน sameDay=false
export function depositRecordedAt(createdAt, recordDate) {
  if (!createdAt) return null;
  const t = new Date(createdAt);
  if (Number.isNaN(t.getTime())) return null;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(t).map((p) => [p.type, p.value])
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, time: `${parts.hour}:${parts.minute}`, sameDay: !recordDate || date === recordDate };
}

// สรุปรายการโอนของวันหนึ่ง แยกตามโปร (ไม่นับที่ยกเลิก/คืนเงิน)
// "จองลงคิวแล้ว" นับแบบเดียวกับตัวกรอง "จองแล้ว" ของเซิร์ฟเวอร์: มีคิวที่ยังไม่ ยกเลิก/ไม่มา/เลื่อนออก (รวมคิวรอและมาทำแล้ว)
export function summarizeDepositsByPromo(rows = []) {
  const groups = new Map();
  const total = { count: 0, amount: 0, booked: 0, waiting: 0 };
  for (const d of rows) {
    if (!d || d.cancelledAt) continue;
    const state = depositBookingState(d);
    const booked = state === "booked" || state === "waitlist" || state === "done";
    const name = d.promoName || d.procedureName || "ไม่ระบุโปร";
    const g = groups.get(name) || { name, count: 0, amount: 0, booked: 0, waiting: 0 };
    const amount = Number(d.amount) || 0;
    g.count += 1; g.amount += amount; g[booked ? "booked" : "waiting"] += 1;
    total.count += 1; total.amount += amount; total[booked ? "booked" : "waiting"] += 1;
    groups.set(name, g);
  }
  const round = (n) => Math.round(n * 100) / 100;
  const promos = [...groups.values()]
    .map((g) => ({ ...g, amount: round(g.amount) }))
    .sort((a, b) => b.count - a.count || b.amount - a.amount || a.name.localeCompare(b.name, "th"));
  return { ...total, amount: round(total.amount), promos };
}
