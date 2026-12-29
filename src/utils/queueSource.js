// ช่องทาง + ชื่อเพจของคิว (เจ้าของสั่ง 28 ธ.ค. 2569) — ไว้เทียบกับจำนวนแชทของเพจเพื่อคิด % ปิด
// ระบบห้ามเลือกให้: เพจของสาขาแค่ "ขึ้นก่อน" ในรายการ คนลงคิวต้องกดเลือกเอง

// เปิดได้หลัง migration 20261229120000 ขึ้นแล้วเท่านั้น — เปิดก่อน = เขียนคอลัมน์ที่ยังไม่มี ลงคิวไม่ได้ทั้งระบบ
export const QUEUE_SOURCE_ENABLED = import.meta.env?.VITE_ENABLE_QUEUE_SOURCE === "true";

export const SOURCE_CHANNELS = [
  { value: "facebook", label: "Facebook", hasPages: true },
  { value: "line", label: "LINE", hasPages: true },
  { value: "tiktok", label: "TikTok", hasPages: true },
  { value: "instagram", label: "Instagram", hasPages: true },
  { value: "phone", label: "โทรเข้า" },
  { value: "walkin", label: "หน้าร้าน" },
  { value: "other", label: "อื่นๆ" },
];
export const PAGE_CHANNELS = SOURCE_CHANNELS.filter((c) => c.hasPages);
const ONLINE = { value: "online", label: "จองออนไลน์" }; // ฐานข้อมูลใส่ให้ พนักงานเลือกเองไม่ได้

// เพจที่ไม่มีในรายการ: เลือกได้เสมอ กันลงคิวไม่ได้เพราะยังไม่มีใครเพิ่มเพจ
export const UNLISTED_PAGE = "__unlisted__";
export const UNLISTED_PAGE_NAME = "เพจอื่น (ไม่มีในรายการ)";

/** LINE ไม่มีเพจรายสาขา มีแค่บัญชีกลาง (Class ธรรมดา / Class Go) จึงเรียกว่า "บัญชี LINE" */
export const pageFieldLabel = (channel) => (channel === "line" ? "บัญชี LINE" : "ชื่อเพจ");

export const EMPTY_SOURCE = { sourceChannel: "", sourcePageId: "", sourcePageName: "" };

export function channelLabel(value) {
  return [...SOURCE_CHANNELS, ONLINE].find((c) => c.value === value)?.label || value || "";
}

/** ตัวเลือกช่องทาง — คิวที่ลูกค้าจองเองเปิดมาแก้ ต้องเห็นค่าเดิม ไม่ใช่ช่องว่าง */
export function channelOptions(current) {
  return current === ONLINE.value ? [...SOURCE_CHANNELS, ONLINE] : SOURCE_CHANNELS;
}

/** เพจที่เปิดใช้ของช่องทางนั้น: เพจของสาขาที่เลือก → เพจกลางที่ใช้ทุกสาขา (เช่น เพจกำจัดขน) → เพจสาขาอื่น */
export function pagesForChannel(pages, channel, branchId) {
  const list = (pages || []).filter((p) => p.active !== false && p.channel === channel);
  const byName = (a, b) => a.name.localeCompare(b.name, "th");
  return {
    own: list.filter((p) => branchId && p.branchId === branchId).sort(byName),
    shared: list.filter((p) => !p.branchId).sort(byName),
    others: list.filter((p) => p.branchId && p.branchId !== branchId).sort(byName),
  };
}

/** ข้อความเตือนถ้ายังกรอกไม่ครบ (null = ครบ) — ใช้กับคิวใหม่เท่านั้น คิวเก่าที่ไม่เคยมีข้อมูลนี้ต้องแก้ได้ตามเดิม */
export function sourceError(form, pages, enabled = QUEUE_SOURCE_ENABLED) {
  if (!enabled) return null;
  if (!form?.sourceChannel) return "กรุณาเลือกช่องทางที่ลูกค้าติดต่อมาก่อนบันทึกคิว";
  // ช่องทางที่ยังไม่มีรายชื่อเพจ (หรือรายชื่อโหลดไม่ขึ้น) ไม่บังคับเพจ — ห้ามทำให้ลงคิวไม่ได้
  const hasPages = (pages || []).some((p) => p.active !== false && p.channel === form.sourceChannel);
  if (hasPages && !form.sourcePageId && !form.sourcePageName) return `กรุณาเลือก${pageFieldLabel(form.sourceChannel)} ก่อนบันทึกคิว`;
  return null;
}

/** ค่าที่จะใส่ฟอร์มเมื่อเลือกเพจ */
export function pageSelection(value, pages) {
  if (value === UNLISTED_PAGE) return { sourcePageId: "", sourcePageName: UNLISTED_PAGE_NAME };
  const page = (pages || []).find((p) => p.id === value);
  return { sourcePageId: page?.id || "", sourcePageName: page?.name || "" };
}

/** "Facebook · ชื่อเพจ" สำหรับแสดงผล (ว่าง = คิวก่อนมีช่องนี้) */
export function sourceLabel(queue) {
  if (!queue?.sourceChannel) return "";
  const channel = channelLabel(queue.sourceChannel);
  return queue.sourcePageName ? `${channel} · ${queue.sourcePageName}` : channel;
}

// ─── แปลงกับฐานข้อมูล ───
export function mapSourceRow(row) {
  return {
    sourceChannel: row.source_channel || "",
    sourcePageId: row.source_page_id || "",
    sourcePageName: row.source_page_name || "",
  };
}

/** คอลัมน์ที่ส่งไปบันทึก — ปิดสวิตช์ หรือผู้เรียกไม่ได้ส่งช่องทางมา = ไม่แตะคอลัมน์ (ห้ามล้างของเดิม) */
export function sourceColumns(queue, enabled = QUEUE_SOURCE_ENABLED) {
  if (!enabled || queue?.sourceChannel === undefined) return {};
  return {
    source_channel: queue.sourceChannel || null,
    source_page_id: queue.sourcePageId || null,
    source_page_name: queue.sourcePageName || null,
  };
}

export function mapSourcePageRow(row) {
  return { id: row.id, channel: row.channel, name: row.name, branchId: row.branch_id || "", active: row.active !== false };
}
