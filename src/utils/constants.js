import { QUEUE_SOURCE_ENABLED } from "./queueSource.js";
// ─── INITIAL MASTER DATA ───

export const initBranches = [
  { id: "b1", name: "สาขาขอนแก่น" },
  { id: "b2", name: "สาขาสยาม" },
  { id: "b3", name: "สาขาลาดพร้าว" },
  { id: "b4", name: "สาขาบางนา" },
  { id: "b5", name: "สาขาอารีย์" },
];

export const PROCEDURE_CATEGORIES = [
  "Injection",
  "Laser",
  "Energy",
  "Lifting",
  "Skincare",
  "Wellness",
  "Body",
  "Other",
];

// ประเภทห้อง — เพิ่มประเภทใหม่ที่นี่ที่เดียว ทุกหน้าดึงสี/ชื่อจาก roomTypeMeta()
// ต้องเพิ่มค่าใน check constraint ของ rooms.type และ procedures.room_type ด้วย
export const ROOM_TYPES = [
  // M เดิมใช้ทั้งงานแพทย์และงานพยาบาล (ดริป/ปากกาลดน้ำหนัก) — ตั้งแต่ 31 ต.ค. 2569 เจ้าของให้ M เป็นห้องแพทย์อย่างเดียว
  // งานพยาบาลย้ายไปห้อง N
  { value: "M", label: "M — ห้องแพทย์ (ฉีด)", short: "ห้องแพทย์", hint: "งานแพทย์ / ฉีด",
    color: "var(--blue)", soft: "var(--blue-soft)", gridBg: "#fde8e8", gridText: "#b91c1c", rowBg: "#eff6ff" },
  { value: "T", label: "T — ห้องเครื่อง / ทรีตเมนต์", short: "ห้องเครื่อง", hint: "เลเซอร์ / ทรีตเมนต์",
    color: "var(--green)", soft: "var(--green-soft)", gridBg: "#d1fae5", gridText: "#065f46", rowBg: "#f0fdf4" },
  { value: "N", label: "N — ห้องพยาบาล (Drip / ปากกาลดน้ำหนัก)", short: "ห้องพยาบาล", hint: "ดริป / ปากกาลดน้ำหนัก",
    color: "var(--purple)", soft: "var(--purple-soft)", gridBg: "#ede4f7", gridText: "#5b3a8c", rowBg: "#f6f1fb" },
];

export const ROOM_TYPE_VALUES = ROOM_TYPES.map((rt) => rt.value);

const UNKNOWN_ROOM_TYPE = {
  value: "?", label: "ไม่ระบุประเภทห้อง", short: "ห้อง", hint: "",
  color: "var(--text3)", soft: "var(--surface2)", gridBg: "#eeeeee", gridText: "#555555", rowBg: "#f6f6f6",
};

/** สี/ชื่อของประเภทห้อง — ใช้แทนการเขียน type === "M" ? ... : ... เอง */
export function roomTypeMeta(type) {
  return ROOM_TYPES.find((rt) => rt.value === type) || { ...UNKNOWN_ROOM_TYPE, value: type || "?" };
}

export const initProcedures = [
  { id: "p1", name: "Botox", blocks: 3, category: "Injection", roomType: "M" },
  { id: "p2", name: "Filler", blocks: 4, category: "Injection", roomType: "M" },
  { id: "p3", name: "Laser CO2", blocks: 6, category: "Laser", roomType: "T" },
  { id: "p4", name: "IPL", blocks: 4, category: "Laser", roomType: "T" },
  { id: "p5", name: "Ultherapy", blocks: 12, category: "Energy", roomType: "T" },
  { id: "p6", name: "HIFU", blocks: 10, category: "Energy", roomType: "T" },
  { id: "p7", name: "ร้อยไหม", blocks: 8, category: "Lifting", roomType: "M" },
  { id: "p8", name: "Diode Laser (กำจัดขน)", blocks: 6, category: "Laser", roomType: "T" },
  { id: "p9", name: "Facial Treatment", blocks: 6, category: "Skincare", roomType: "T" },
  { id: "p10", name: "IV Drip", blocks: 8, category: "Wellness", roomType: "M" },
  { id: "p11", name: "Meso Fat", blocks: 4, category: "Body", roomType: "M" },
  { id: "p12", name: "Chemical Peel", blocks: 3, category: "Skincare", roomType: "T" },
];

export const initRooms = [
  { id: "r1", name: "M01", branchId: "b1", type: "M", notes: "", openBlock: 108, closeBlock: 264 },
  { id: "r2", name: "M02", branchId: "b1", type: "M", notes: "", openBlock: 108, closeBlock: 264 },
  { id: "r3", name: "T01", branchId: "b1", type: "T", notes: "", openBlock: 108, closeBlock: 264 },
  { id: "r4", name: "T02", branchId: "b1", type: "T", notes: "", openBlock: 108, closeBlock: 264 },
  { id: "r5", name: "T03", branchId: "b1", type: "T", notes: "", openBlock: 108, closeBlock: 264 },
  { id: "r6", name: "M01", branchId: "b2", type: "M", notes: "", openBlock: 108, closeBlock: 264 },
  { id: "r7", name: "T01", branchId: "b2", type: "T", notes: "", openBlock: 108, closeBlock: 264 },
  { id: "r8", name: "T02", branchId: "b2", type: "T", notes: "", openBlock: 108, closeBlock: 264 },
];

export const initPromos = [
  { id: "pr1", name: "Botox 50u", procedureId: "p1", price: 2500, active: true },
  { id: "pr2", name: "Botox 100u", procedureId: "p1", price: 4500, active: true },
  { id: "pr3", name: "Filler 1cc", procedureId: "p2", price: 5900, active: true },
  { id: "pr4", name: "Filler 2cc", procedureId: "p2", price: 10900, active: true },
  { id: "pr5", name: "Ultherapy Full Face", procedureId: "p5", price: 25000, active: true },
  { id: "pr6", name: "HIFU 300 shots", procedureId: "p6", price: 3900, active: true },
  { id: "pr7", name: "HIFU 600 shots", procedureId: "p6", price: 6900, active: true },
  { id: "pr8", name: "Laser CO2 Fractional", procedureId: "p3", price: 3500, active: true },
  { id: "pr9", name: "IPL Full Face", procedureId: "p4", price: 1500, active: true },
  { id: "pr10", name: "Diode รักแร้", procedureId: "p8", price: 990, active: true },
  { id: "pr11", name: "Diode ขา Full", procedureId: "p8", price: 2900, active: true },
  { id: "pr12", name: "ร้อยไหม 10 เส้น", procedureId: "p7", price: 9900, active: true },
  { id: "pr13", name: "Facial Hydra", procedureId: "p9", price: 1290, active: true },
  { id: "pr14", name: "IV Drip Glow", procedureId: "p10", price: 1990, active: true },
];

// block reference: 09:00=108, 12:00=144, 13:00=156, 14:00=168, 18:00=216, 20:00=240, 22:00=264
export const initRoomSchedules = [
  // T01 ขอนแก่น: ปิดพักเที่ยง 12:00-13:00 ทุกวัน
  { id: "rs1", roomId: "r3", date: "", available: false, startBlock: 144, endBlock: 156, note: "พักเที่ยง" },
  // T02 ขอนแก่น: เครื่องส่งซ่อมวันนี้ ปิดตลอดวัน
  { id: "rs2", roomId: "r4", date: "2026-04-04", available: false, startBlock: 108, endBlock: 264, note: "เครื่อง HIFU ส่งซ่อม" },
  // M01 สยาม: หมอเข้าเฉพาะบ่าย 14:00-20:00 ทุกวัน
  { id: "rs3", roomId: "r6", date: "", available: true, startBlock: 168, endBlock: 240, note: "หมอเข้าเฉพาะ 14:00-20:00" },
];

export const QUEUE_STATUSES = [
  { value: "waiting_queue", label: "คิวรอ (Waiting)",   emoji: "⏳", color: "#d97706", bg: "rgba(217,119,6,0.15)" },
  { value: "pending",     label: "รอยืนยัน",          emoji: "⏳", color: "#f59e0b", bg: "rgba(245,158,11,0.12)" },
  { value: "follow1",    label: "โทรตาม ×1",          emoji: "📞", color: "#3b82f6", bg: "rgba(59,130,246,0.12)" },
  { value: "follow2",    label: "โทรตาม ×2",          emoji: "📞", color: "#2563eb", bg: "rgba(37,99,235,0.15)" },
  { value: "follow3",    label: "โทรตาม ×3",          emoji: "📞", color: "#dc2626", bg: "rgba(220,38,38,0.12)" },
  { value: "confirmed",  label: "ยืนยันแล้ว",          emoji: "✅", color: "#16a34a", bg: "rgba(22,163,74,0.12)" },
  { value: "rescheduled",   label: "เลื่อนออก",         emoji: "📤", color: "#7c3aed", bg: "rgba(124,58,237,0.12)" },
  { value: "rescheduled_in", label: "เลื่อนมา (ใหม่)",    emoji: "📥", color: "#0891b2", bg: "rgba(8,145,178,0.12)" },
  { value: "no_show",    label: "ไม่มาตามนัด",         emoji: "🚫", color: "#dc2626", bg: "rgba(220,38,38,0.1)" },
  { value: "cancelled",  label: "ยกเลิก",              emoji: "❌", color: "#6b7280", bg: "rgba(107,114,128,0.1)" },
  { value: "done",       label: "มาแล้ว / เสร็จ",      emoji: "🎉", color: "#059669", bg: "rgba(5,150,105,0.12)" },
];

export const CUSTOMER_TYPES = [
  { value: "new", label: "ลูกค้าใหม่", emoji: "🆕" },
  { value: "old", label: "ลูกค้าเก่า", emoji: "🔄" },
  { value: "course", label: "ใช้คอร์ส", emoji: "📋" },
];

// Time blocks: default room hours 11:00 - 20:00 (block 132 - 240)
export const WORK_START_BLOCK = 132;
export const WORK_END_BLOCK = 240;
// Day block pool: 08:00 - 24:00 (block 96 - 288) — allows schedules/rooms to extend hours
export const DAY_START_BLOCK = 96;
export const DAY_END_BLOCK = 288;

export const NAV_ITEMS = [
  { section: "งานหลัก" },
  { id: "ceo-dashboard", label: "CEO Dashboard",       icon: "👑" },
  { id: "booking",       label: "บันทึกคิว",          icon: "📝" },
  { id: "waiting-queue", label: "คิวรอ (Waiting Queue)", icon: "⏳" },
  { id: "queue-table",   label: "ตารางคิว",            icon: "📋" },
  { id: "timeline",      label: "Timeline คิว",        icon: "🗓️" },
  { id: "summary",       label: "สรุปประจำวัน",        icon: "📊" },
  { id: "capacity",      label: "คิวว่าง (Capacity)",  icon: "🟢" },
  { id: "commission",    label: "ค่าคอมมิชชั่น",       icon: "💰" },
  { id: "export",        label: "Export ข้อมูล",       icon: "📥" },
  { id: "tickets",       label: "แจ้งปัญหาระบบ",       icon: "🎫" },
  { id: "coupons",       label: "คูปอง",                icon: "🎟️" },
  { id: "deposits",      label: "ลูกค้าโอนแล้ว รอจองคิว", icon: "💸" },
  { id: "online-booking", label: "จองออนไลน์ (ลูกค้า)", icon: "🌐" },
  { section: "ตั้งค่าระบบ" },
  { id: "branches",      label: "จัดการสาขา",          icon: "🏢" },
  { id: "procedures",    label: "จัดการหัตถการ",        icon: "💉" },
  { id: "promos",        label: "จัดการโปร/แพ็กเกจ",   icon: "🏷️" },
  { id: "queue-pages",   label: "เพจ / ช่องทาง",       icon: "📣" },
  { id: "rooms",         label: "จัดการห้อง",           icon: "🚪" },
  { id: "room-schedule", label: "ตารางห้อง/เครื่อง",   icon: "📅" },
  { id: "staff",         label: "จัดการพนักงาน",        icon: "👥" },
  { id: "activity-log",  label: "ประวัติการลบ",          icon: "🔍" },
  { section: "ช่วยเหลือ" },
  { id: "manual",        label: "คู่มือการใช้งาน",        icon: "📖" },
];

// ─── ROLES & PERMISSIONS ───
// ลำดับในอาร์เรย์นี้ = ระดับสิทธิ์ (บนสุดสูงสุด) — helpers.roleAtLeast อาศัยลำดับนี้ ห้ามสลับ
const ROLE_DEFS = [
  {
    value: "ceo",
    label: "CEO",
    branchScope: "all",
    color: "#b45309",
    bg: "rgba(180,83,9,0.1)",
    pages: ["ceo-dashboard","summary","capacity","deposits","manual"],
  },
  {
    value: "superadmin",
    label: "ผู้ดูแลระบบ",
    branchScope: "all",
    color: "#dc2626",
    bg: "rgba(220,38,38,0.1)",
    pages: ["ceo-dashboard","booking","queue-table","waiting-queue","timeline","summary","capacity","commission","export","tickets","coupons","deposits","online-booking","branches","procedures","promos","queue-pages","rooms","room-schedule","staff","activity-log","manual"],
  },
  {
    value: "head_admin",
    label: "หัวหน้าแอดมิน",
    branchScope: "all",
    color: "#7c3aed",
    bg: "rgba(124,58,237,0.1)",
    pages: ["ceo-dashboard","booking","queue-table","waiting-queue","timeline","summary","capacity","commission","export","tickets","coupons","deposits","online-booking","procedures","promos","queue-pages","rooms","room-schedule","staff","activity-log","manual"],
  },
  {
    value: "admin",
    label: "แอดมิน",
    branchScope: "all",
    color: "#2563eb",
    bg: "rgba(37,99,235,0.1)",
    pages: ["booking","queue-table","waiting-queue","timeline","summary","capacity","commission","export","tickets","coupons","deposits","room-schedule","manual"],
  },
  {
    value: "branch_manager",
    label: "ผู้จัดการสาขา",
    branchScope: "single",
    color: "#059669",
    bg: "rgba(5,150,105,0.1)",
    pages: ["booking","queue-table","waiting-queue","timeline","summary","export","tickets","coupons","deposits","rooms","room-schedule","manual"],
  },
  {
    value: "cashier",
    label: "แคชเชีย",
    branchScope: "single",
    color: "#d97706",
    bg: "rgba(217,119,6,0.1)",
    pages: ["booking","queue-table","waiting-queue","timeline","summary","export","tickets","coupons","deposits","manual"],
  },
];

// เมนูคูปองซ่อนไว้จนกว่าจะเปิดใช้จริง (ตารางในฐานข้อมูล + staff-session เวอร์ชันที่รู้จัก coupon_* พร้อมแล้ว)
// เปิดด้วย VITE_ENABLE_COUPONS=true (ต้อง build/deploy ใหม่) — ปิดอยู่: ไม่มีเมนู เข้าหน้าไม่ได้ และหัวข้อในคู่มือซ่อนตาม
// (เมนู/เส้นทาง/คู่มือทั้งหมดอ่านจาก pages ของบทบาทนี้ จึงซ่อนที่จุดเดียว)
// บทบาท+หน้าที่เปิดได้ "เมื่อเปิดสวิตช์คูปองแล้ว" (ให้เทสต์คู่มือตรวจกับตัวนี้ ไม่ใช่ตัวที่กรองแล้ว)
export const ALL_ROLES = ROLE_DEFS;
export const COUPONS_ENABLED = import.meta.env?.VITE_ENABLE_COUPONS === "true";
// เมนู "ลูกค้าโอนแล้ว รอจองคิว" ซ่อนไว้แบบเดียวกับคูปอง จนกว่าตาราง transfer_deposits + staff-session deposit_* จะขึ้นระบบจริง
// เปิดด้วย VITE_ENABLE_DEPOSITS=true (ต้อง build/deploy ใหม่)
export const DEPOSITS_ENABLED = import.meta.env?.VITE_ENABLE_DEPOSITS === "true";
// ช่องทาง/เพจตอนลงคิว: เมนู "เพจ / ช่องทาง" ซ่อนตามสวิตช์เดียวกับช่องในฟอร์ม (VITE_ENABLE_QUEUE_SOURCE)
export const ROLES = ROLE_DEFS.map((role) => ({
  ...role,
  pages: role.pages.filter((page) => (page !== "coupons" || COUPONS_ENABLED) && (page !== "deposits" || DEPOSITS_ENABLED) && (page !== "queue-pages" || QUEUE_SOURCE_ENABLED)),
}));

// ─── INITIAL STAFF ───
export const initStaff = [
  {
    id: "s1", name: "ผู้ดูแลระบบ", nickname: "Admin",
    phone: "", branchId: null, role: "superadmin", pin: "0000", active: true,
    commissionRates: { new: 0, old: 0, course: 0 },
  },
  {
    id: "s2", name: "น้องแนน", nickname: "แนน",
    phone: "0891234567", branchId: "b1", role: "cashier", pin: "1234", active: true,
    commissionRates: { new: 200, old: 150, course: 100 },
  },
  {
    id: "s3", name: "คุณหมอสมชาย", nickname: "หมอสม",
    phone: "0812345678", branchId: "b1", role: "admin", pin: "5678", active: true,
    commissionRates: { new: 500, old: 400, course: 300 },
  },
  {
    id: "s4", name: "น้องจอย", nickname: "จอย",
    phone: "0856789012", branchId: "b2", role: "cashier", pin: "9999", active: true,
    commissionRates: { new: 200, old: 150, course: 100 },
  },
];
