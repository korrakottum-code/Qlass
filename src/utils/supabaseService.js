import { supabase } from "./supabaseClient";
import { searchWords } from "./queueSearch";
import { fetchAllByUuidRanges, HISTORY_PAGE_SIZE, fetchAllByDateSegments, buildDateSegments } from "./queueHistoryPagination";
import { getServerSessionToken } from "./sessionAuth";
import { buildQueueStatusUpdate } from "./queueStatusUpdate";
import { lookupHnCustomers } from "./hnLookup";
import { fetchAdsSpend } from "./adsSpend";
import { retryLoad } from "./retryLoad";

// ═══════════════════════════════════════════════════════════
// BRANCHES
// ═══════════════════════════════════════════════════════════

export async function fetchBranches() {
  const { data, error } = await supabase
    .from("branches")
    .select("*")
    .order("created_at", { ascending: true });

  if (error) throw error;
  // createdAt: ใช้คำนวณว่าสาขาไหน "เปิดอยู่จริง" ในวันที่ผ่านมาแล้วกี่วัน (เช่น Goal ที่ต้อง
  // เทียบตัวเลขย้อนหลังแบบไม่ให้สาขาใหม่ที่ทยอยเปิดมาดันค่าเฉลี่ยเพี้ยน)
  return data.map(b => ({ id: b.id, name: b.name, createdAt: b.created_at }));
}

export async function createBranch(branch) {
  const { data, error } = await supabase
    .from("branches")
    .insert([{ name: branch.name }])
    .select()
    .single();
  
  if (error) throw error;
  return { id: data.id, name: data.name };
}

export async function updateBranch(id, branch) {
  const { data, error } = await supabase
    .from("branches")
    .update({ name: branch.name })
    .eq("id", id)
    .select()
    .single();
  
  if (error) throw error;
  return { id: data.id, name: data.name };
}

export async function deleteBranch(id) {
  const { error } = await supabase
    .from("branches")
    .delete()
    .eq("id", id);
  
  if (error) throw error;
}

// ═══════════════════════════════════════════════════════════
// PROCEDURES
// ═══════════════════════════════════════════════════════════

export async function fetchProcedures() {
  const { data, error } = await supabase
    .from("procedures")
    .select("*")
    .order("created_at", { ascending: true });
  
  if (error) throw error;
  return data.map(p => ({
    id: p.id,
    name: p.name,
    blocks: p.blocks,
    category: p.category || "",
    roomType: p.room_type,
    // ประเภทห้องที่ต้องติ๊กรายเตียง (ดู roomProcedures.js) — ไม่มีคอลัมน์ = '' = ไม่ต้องติ๊ก
    optInRoomTypes: p.opt_in_room_types || "",
  }));
}

export async function createProcedure(procedure) {
  const { data, error } = await supabase
    .from("procedures")
    .insert([{
      name: procedure.name,
      blocks: procedure.blocks,
      category: procedure.category,
      room_type: procedure.roomType,
    }])
    .select()
    .single();
  
  if (error) throw error;
  return {
    id: data.id,
    name: data.name,
    blocks: data.blocks,
    category: data.category || "",
    roomType: data.room_type,
    optInRoomTypes: data.opt_in_room_types || "",
  };
}

export async function updateProcedure(id, procedure) {
  const payload = {
    name: procedure.name,
    blocks: procedure.blocks,
    category: procedure.category,
  };
  // roomType ไม่ส่งมา = ผู้ใช้ไม่ได้เปลี่ยนประเภทห้อง อย่าเขียนทับ (ดู saveProcedure ใน App.jsx)
  if (procedure.roomType !== undefined) payload.room_type = procedure.roomType;
  const { data, error } = await supabase
    .from("procedures")
    .update(payload)
    .eq("id", id)
    .select()
    .single();
  
  if (error) throw error;
  return {
    id: data.id,
    name: data.name,
    blocks: data.blocks,
    category: data.category || "",
    roomType: data.room_type,
    optInRoomTypes: data.opt_in_room_types || "",
  };
}

export async function deleteProcedure(id) {
  const { error } = await supabase
    .from("procedures")
    .delete()
    .eq("id", id);
  
  if (error) throw error;
}

// ═══════════════════════════════════════════════════════════
// PROCEDURE AREAS — บริเวณของหัตถการ (Diode: รักแร้ / แขน / ขา / hollywood ...)
// หัตถการที่ไม่มีแถวที่นี่ = ยังไม่ตั้งค่า ฝั่งแอปต้องทำงานเหมือนเดิม
// กติกาทั้งหมดอยู่ใน src/utils/procedureAreas.js
// ═══════════════════════════════════════════════════════════

export function mapProcedureAreaRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    procedureId: row.procedure_id,
    name: row.name || "",
    blocks: row.blocks,
    sortOrder: row.sort_order ?? 0,
    active: row.active !== false,
  };
}

export async function fetchProcedureAreas() {
  const { data, error } = await supabase
    .from("procedure_areas")
    .select("*")
    .order("sort_order", { ascending: true });

  if (error) throw error;
  return (data || []).map(mapProcedureAreaRow);
}

export async function createProcedureArea(area) {
  const { data, error } = await supabase
    .from("procedure_areas")
    .insert([{
      procedure_id: area.procedureId,
      name: area.name,
      blocks: area.blocks,
      sort_order: area.sortOrder ?? 0,
    }])
    .select()
    .single();

  if (error) throw error;
  return mapProcedureAreaRow(data);
}

export async function updateProcedureArea(id, area) {
  const payload = {};
  if (area.name !== undefined) payload.name = area.name;
  if (area.blocks !== undefined) payload.blocks = area.blocks;
  if (area.sortOrder !== undefined) payload.sort_order = area.sortOrder;
  if (area.active !== undefined) payload.active = area.active;

  const { data, error } = await supabase
    .from("procedure_areas")
    .update(payload)
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;
  return mapProcedureAreaRow(data);
}

export async function deleteProcedureArea(id) {
  const { error } = await supabase
    .from("procedure_areas")
    .delete()
    .eq("id", id);

  if (error) throw error;
}

// ═══════════════════════════════════════════════════════════
// QUIZ — แบบทดสอบก่อน/หลังเทรน (เมนูคู่มือ): สวิตช์เปิดรอบ + ผลคะแนนของทุกคน
// ตาราง quiz_settings (แถวเดียว) / quiz_results (1 คน 1 รอบ 1 แถว)
// ยังไม่ได้รัน migration → ฟังก์ชันอ่านจะ throw ผู้เรียกต้องถือว่า "ปิดอยู่" ไม่ให้แอปล้ม
// ═══════════════════════════════════════════════════════════

export function mapQuizResultRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    staffId: row.staff_id,
    staffName: row.staff_name || "",
    staffRole: row.staff_role || "",
    branchId: row.branch_id || null,
    round: row.round,
    score: row.score,
    total: row.total,
    pct: row.pct,
    answers: row.answers || {},
    attempts: row.attempts ?? 1,
    submittedAt: row.submitted_at,
  };
}

export async function fetchQuizSettings() {
  const { data, error } = await supabase
    .from("quiz_settings")
    .select("pre_open, post_open, updated_at")
    .eq("id", "global")
    .maybeSingle();
  if (error) throw error;
  return { preOpen: !!data?.pre_open, postOpen: !!data?.post_open, updatedAt: data?.updated_at || null };
}

export async function updateQuizSettings({ preOpen, postOpen }, updatedBy = null) {
  const { data, error } = await supabase
    .from("quiz_settings")
    .upsert([{ id: "global", pre_open: !!preOpen, post_open: !!postOpen, updated_at: new Date().toISOString(), updated_by: updatedBy }], { onConflict: "id" })
    .select("pre_open, post_open, updated_at")
    .single();
  if (error) throw error;
  return { preOpen: !!data.pre_open, postOpen: !!data.post_open, updatedAt: data.updated_at };
}

// ทุกแถว (ผู้ดูแลระบบดูคะแนนทุกคน) หรือเฉพาะของ staffId เดียว
export async function fetchQuizResults({ staffId = null } = {}) {
  let query = supabase.from("quiz_results").select("*").order("submitted_at", { ascending: false });
  if (staffId) query = query.eq("staff_id", staffId);
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map(mapQuizResultRow);
}

// ล้างผลของคนหนึ่ง (ทั้งสองรอบ หรือระบุรอบ) หรือของทุกคน (staffId = null) — ผู้ดูแลระบบใช้ก่อนเริ่มเทรนรอบใหม่
export async function deleteQuizResults({ staffId = null, round = null } = {}) {
  let query = supabase.from("quiz_results").delete();
  if (staffId) query = query.eq("staff_id", staffId);
  else query = query.neq("round", ""); // ต้องมีเงื่อนไข ไม่งั้น PostgREST ปฏิเสธการลบทั้งตาราง
  if (round) query = query.eq("round", round);
  const { error } = await query;
  if (error) throw error;
}

// ทำใหม่ = ทับแถวเดิมของ (คน, รอบ) และนับ attempts เพิ่ม
export async function upsertQuizResult(result) {
  const { data: existing } = await supabase
    .from("quiz_results")
    .select("attempts")
    .eq("staff_id", result.staffId)
    .eq("round", result.round)
    .maybeSingle();
  const { data, error } = await supabase
    .from("quiz_results")
    .upsert([{
      staff_id: result.staffId,
      staff_name: result.staffName,
      staff_role: result.staffRole || null,
      branch_id: result.branchId || null,
      round: result.round,
      score: result.score,
      total: result.total,
      pct: result.pct,
      answers: result.answers || {},
      attempts: (existing?.attempts || 0) + 1,
      submitted_at: new Date().toISOString(),
    }], { onConflict: "staff_id,round" })
    .select()
    .single();
  if (error) throw error;
  return mapQuizResultRow(data);
}

// ═══════════════════════════════════════════════════════════
// PROMOS
// ═══════════════════════════════════════════════════════════

export async function fetchPromos() {
  const { data, error } = await supabase
    .from("promos")
    .select("*")
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  
  if (error) throw error;
  return data.map(p => ({
    id: p.id,
    name: p.name,
    procedureId: p.procedure_id,
    price: parseFloat(p.price),
    active: p.active,
    sortOrder: p.sort_order ?? 0,
  }));
}

export async function createPromo(promo) {
  const { data, error } = await supabase
    .from("promos")
    .insert([{
      name: promo.name,
      procedure_id: promo.procedureId,
      price: promo.price,
      active: promo.active,
      sort_order: promo.sortOrder ?? 0,
    }])
    .select()
    .single();
  
  if (error) throw error;
  return {
    id: data.id,
    name: data.name,
    procedureId: data.procedure_id,
    price: parseFloat(data.price),
    active: data.active,
    sortOrder: data.sort_order ?? 0,
  };
}

export async function updatePromo(id, promo) {
  const payload = {};
  if (promo.name !== undefined) payload.name = promo.name;
  if (promo.procedureId !== undefined) payload.procedure_id = promo.procedureId;
  if (promo.price !== undefined) payload.price = promo.price;
  if (promo.active !== undefined) payload.active = promo.active;
  if (promo.sortOrder !== undefined) payload.sort_order = promo.sortOrder;
  
  const { data, error } = await supabase
    .from("promos")
    .update(payload)
    .eq("id", id)
    .select()
    .single();
  
  if (error) throw error;
  return {
    id: data.id,
    name: data.name,
    procedureId: data.procedure_id,
    price: parseFloat(data.price),
    active: data.active,
    sortOrder: data.sort_order ?? 0,
  };
}

export async function deletePromo(id) {
  const { error } = await supabase
    .from("promos")
    .delete()
    .eq("id", id);
  
  if (error) throw error;
}

// ═══════════════════════════════════════════════════════════
// ROOMS
// ═══════════════════════════════════════════════════════════

export async function fetchRooms() {
  const { data, error } = await supabase
    .from("rooms")
    .select("*")
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  
  if (error) throw error;
  return data.map(r => ({
    id: r.id,
    name: r.name,
    branchId: r.branch_id,
    type: r.type,
    notes: r.notes || "",
    openBlock: r.open_block,
    closeBlock: r.close_block,
    sortOrder: r.sort_order ?? 0,
    // หัตถการที่เตียงนี้ติ๊กให้ (เช่น ดริป/ปากกาบนเตียง M) — ไม่มีคอลัมน์ = ว่าง
    optInProcedureIds: Array.isArray(r.opt_in_procedure_ids) ? r.opt_in_procedure_ids : [],
    // เตียงนี้รับเฉพาะคิวโปร TikTok (ติ๊กในหน้าแก้ไขเตียง) — ไม่มีคอลัมน์ = false
    tiktokOnly: r.tiktok_only === true,
  }));
}

export async function createRoom(room) {
  const { data, error } = await supabase
    .from("rooms")
    .insert([{
      name: room.name,
      branch_id: room.branchId,
      type: room.type,
      notes: room.notes,
      open_block: room.openBlock,
      close_block: room.closeBlock,
      sort_order: room.sortOrder ?? 0,
    }])
    .select()
    .single();
  
  if (error) throw error;
  return {
    id: data.id,
    name: data.name,
    branchId: data.branch_id,
    type: data.type,
    notes: data.notes || "",
    openBlock: data.open_block,
    closeBlock: data.close_block,
    sortOrder: data.sort_order ?? 0,
    optInProcedureIds: Array.isArray(data.opt_in_procedure_ids) ? data.opt_in_procedure_ids : [],
    tiktokOnly: data.tiktok_only === true,
  };
}

export async function updateRoom(id, room) {
  const payload = {};
  if (room.name !== undefined) payload.name = room.name;
  if (room.branchId !== undefined) payload.branch_id = room.branchId;
  if (room.type !== undefined) payload.type = room.type;
  if (room.notes !== undefined) payload.notes = room.notes;
  if (room.openBlock !== undefined) payload.open_block = room.openBlock;
  if (room.closeBlock !== undefined) payload.close_block = room.closeBlock;
  if (room.sortOrder !== undefined) payload.sort_order = room.sortOrder;
  // ส่งเฉพาะตอนผู้ใช้เปลี่ยนการติ๊กจริง — undefined = ไม่แตะของเดิม
  if (room.optInProcedureIds !== undefined) payload.opt_in_procedure_ids = room.optInProcedureIds;
  // เตียง TikTok — ส่งเฉพาะตอนผู้ใช้เปลี่ยนการติ๊กจริง undefined = ไม่แตะของเดิม
  if (room.tiktokOnly !== undefined) payload.tiktok_only = room.tiktokOnly === true;

  const { data, error } = await supabase
    .from("rooms")
    .update(payload)
    .eq("id", id)
    .select()
    .single();
  
  if (error) throw error;
  return {
    id: data.id,
    name: data.name,
    branchId: data.branch_id,
    type: data.type,
    notes: data.notes || "",
    openBlock: data.open_block,
    closeBlock: data.close_block,
    sortOrder: data.sort_order ?? 0,
    optInProcedureIds: Array.isArray(data.opt_in_procedure_ids) ? data.opt_in_procedure_ids : [],
    tiktokOnly: data.tiktok_only === true,
  };
}

export async function deleteRoom(id) {
  const { error } = await supabase
    .from("rooms")
    .delete()
    .eq("id", id);
  
  if (error) throw error;
}

// ═══════════════════════════════════════════════════════════
// ROOM PROCEDURES (เตียงไหนรับหัตถการอะไร)
// ═══════════════════════════════════════════════════════════

export function mapRoomProcedureRow(row) {
  return { roomId: row.room_id, procedureId: row.procedure_id };
}

export async function fetchRoomProcedures() {
  const { data, error } = await supabase
    .from("room_procedures")
    .select("room_id, procedure_id");

  if (error) throw error;
  return data.map(mapRoomProcedureRow);
}

/**
 * เขียนทับชุดหัตถการของเตียงหนึ่ง ๆ ให้เท่ากับ procedureIds ที่ส่งมา
 *
 * ลบเฉพาะส่วนเกินแล้วเพิ่มเฉพาะส่วนขาด ไม่ใช่ล้างทั้งเตียงแล้วใส่ใหม่ — ระหว่างที่ล้าง
 * เตียงจะไม่มีแถวเลย ซึ่งฝั่งแอปแปลว่า "ยังไม่ตั้งค่า" (เปิดรับทุกหัตถการตามกติกาเดิม)
 * ถ้ามีคนลงคิวแทรกจังหวะนั้นพอดีจะลงผิดเตียงได้
 */
export async function setRoomProcedures(roomId, procedureIds) {
  const wanted = Array.from(new Set(procedureIds || []));

  const { data: existingRows, error: readError } = await supabase
    .from("room_procedures")
    .select("procedure_id")
    .eq("room_id", roomId);
  if (readError) throw readError;

  const existing = new Set((existingRows || []).map((row) => row.procedure_id));
  const toAdd = wanted.filter((id) => !existing.has(id));
  const toRemove = [...existing].filter((id) => !wanted.includes(id));

  if (toAdd.length > 0) {
    const { error } = await supabase
      .from("room_procedures")
      .insert(toAdd.map((procedureId) => ({ room_id: roomId, procedure_id: procedureId })));
    if (error) throw error;
  }

  if (toRemove.length > 0) {
    const { error } = await supabase
      .from("room_procedures")
      .delete()
      .eq("room_id", roomId)
      .in("procedure_id", toRemove);
    if (error) throw error;
  }

  return wanted.map((procedureId) => ({ roomId, procedureId }));
}

export const getAllRoomProcedures = fetchRoomProcedures;

// ═══════════════════════════════════════════════════════════
// ROOM SCHEDULES
// ═══════════════════════════════════════════════════════════

// mapper เดียวสำหรับทุกทางที่อ่านแถว room_schedules (fetch / create / update / realtime)
// noteOnly ไม่ใช่คอลัมน์ — คำนวณจากค่าอื่นตอนอ่าน / source เป็นคอลัมน์ใหม่ (nullable) จาก
// migration 20260817200000: null = แถวเดิม/กรอกเอง, 'bed_switch' = ปุ่มปิดเตียงบน Timeline
export function mapRoomScheduleRow(s) {
  return {
    id: s.id,
    roomId: s.room_id,
    date: s.date || "",
    available: s.available,
    startBlock: s.start_block,
    endBlock: s.end_block,
    noteOnly: s.start_block === null && s.end_block === null && s.available === true,
    note: s.note || "",
    source: s.source ?? null,
  };
}

// หน้าเดียวล้มไม่ควรทำให้ทั้งก้อนเริ่มใหม่ — ลองซ้ำเฉพาะหน้านั้นก่อน
// (หลายครั้งพอสมควร: ถ้ายอมแพ้เร็ว ผู้เรียกจะเริ่มทั้งก้อนใหม่ = ดึงหน้าที่ได้แล้วซ้ำ ยิ่งซ้ำเติมฐานข้อมูลตอนช้า)
const PAGE_ATTEMPTS = 6;
const loadPage = (makeQuery) => retryLoad(async () => {
  const res = await makeQuery();
  if (res.error) throw res.error;
  return res;
}, { maxAttempts: PAGE_ATTEMPTS });
// ไม่ได้ตัวเลขกลับมา ≠ ไม่มีข้อมูล — ถ้าปล่อยผ่านเป็น 0 แอปจะเปิดมาแบบว่างเปล่า
const loadCount = (makeQuery) => loadPage(async () => {
  const res = await makeQuery();
  if (!res.error && !Number.isInteger(res.count)) throw new Error("count missing from response");
  return res;
});

// sinceDate: เฉพาะวันที่ >= sinceDate (ตอนเปิดแอป) · beforeDate: เฉพาะที่เก่ากว่า (ตามมาเบื้องหลัง)
// ไม่ส่งอะไร = ทั้งตาราง
export async function fetchRoomSchedules({ sinceDate = null, beforeDate = null } = {}) {
  const PAGE_SIZE = 1000;
  const scoped = (q) => {
    // date ว่าง = "ใช้ทุกวัน" ต้องมากับก้อนแรกเสมอ ไม่งั้นเตียงที่ปิดไว้จะดูเหมือนเปิด
    if (sinceDate) q = q.or(`date.gte.${sinceDate},date.is.null`);
    if (beforeDate) q = q.lt("date", beforeDate);
    return q;
  };

  const { count } = await loadCount(() => scoped(supabase
    .from("room_schedules")
    .select("*", { count: "exact", head: true })));
  if (!count) return [];

  let allData;
  if (sinceDate) {
    // ก้อนเล็ก (~9 หน้า) ยิงพร้อมกันได้
    const numPages = Math.ceil(count / PAGE_SIZE);
    const results = await Promise.all(Array.from({ length: numPages }, (_, i) => loadPage(() => scoped(supabase
      .from("room_schedules")
      .select("*"))
      .order("created_at", { ascending: true })
      // created_at ซ้ำกันได้ (บันทึกทั้งเดือนทีเดียว) ไม่มีตัวตัดสิน = แถวหาย/ซ้ำข้ามหน้า
      .order("id", { ascending: true })
      .range(i * PAGE_SIZE, (i + 1) * PAGE_SIZE - 1))));
    allData = results.flatMap((r) => r.data || []);
  } else {
    // ก้อนใหญ่ (หลายหมื่นแถว) เดิน keyset บน id ทีละ 4 — OFFSET ต้องเรียงทั้งตารางใหม่ทุกหน้า (~1.2 วิ/หน้า)
    const { rows, complete, errors } = await fetchAllByUuidRanges(async (afterId, upperInclusive, pageSize) => {
      const { data } = await loadPage(() => scoped(supabase.from("room_schedules").select("*"))
        .gt("id", afterId).lte("id", upperInclusive)
        .order("id", { ascending: true }).limit(pageSize));
      return data || [];
    }, { pageSize: PAGE_SIZE, expectedCount: count });
    if (!complete) throw errors[0];
    allData = rows;
  }

  const unique = Array.from(new Map(allData.map((s) => [s.id, s])).values());
  // ลำดับเดิม (เก่า→ใหม่) — ผู้ใช้บางจุดหยิบแถวแรกที่เจอ
  unique.sort(byCreatedAtThenId);

  return unique.map(mapRoomScheduleRow);
}

function byCreatedAtThenId(a, b) {
  if (a.created_at !== b.created_at) return (a.created_at || "") < (b.created_at || "") ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export async function createRoomSchedule(schedule) {
  const isNoteOnly = schedule.noteOnly;
  const { data, error } = await supabase
    .from("room_schedules")
    .insert([{
      room_id: schedule.roomId,
      date: schedule.date || null,
      available: schedule.available,
      start_block: isNoteOnly ? null : schedule.startBlock,
      end_block: isNoteOnly ? null : schedule.endBlock,
      note: schedule.note,
      // ส่ง source เฉพาะเมื่อมีค่า — payload ของ ScheduleModal เดิมต้องเหมือนเดิมทุกไบต์
      // ไม่งั้นถ้า migration คอลัมน์ source ยังไม่ลง การบันทึกตารางเดิมทั้งหมดจะพัง (PGRST204)
      ...(schedule.source ? { source: schedule.source } : {}),
    }])
    .select()
    .single();
  
  if (error) throw error;
  return mapRoomScheduleRow(data);
}

export async function updateRoomSchedule(id, schedule) {
  const isNoteOnly = schedule.noteOnly;
  const { data, error } = await supabase
    .from("room_schedules")
    .update({
      room_id: schedule.roomId,
      date: schedule.date || null,
      available: isNoteOnly ? true : schedule.available,
      start_block: isNoteOnly ? null : schedule.startBlock,
      end_block: isNoteOnly ? null : schedule.endBlock,
      note: schedule.note,
    })
    .eq("id", id)
    .select()
    .single();
  
  if (error) throw error;
  return mapRoomScheduleRow(data);
}

export async function deleteRoomSchedule(id) {
  const { error } = await supabase
    .from("room_schedules")
    .delete()
    .eq("id", id);
  
  if (error) throw error;
}

/**
 * เปิดเตียงคืน: ลบเฉพาะแถว "ปิดทั้งวัน" ที่ปุ่มปิดเตียงสร้าง (source = 'bed_switch') ของเตียง+วันนั้น
 * กรองที่ DB ไม่ใช่ local state — ถ้าสองคนกดปิดพร้อมกันจนมีสองแถว จะลบครบ
 * แถวที่คนกรอกเองผ่าน ScheduleModal (source ว่าง) ไม่ถูกแตะเด็ดขาด
 * คืน id[] ที่ลบไป เพื่อให้ผู้เรียกเอาออกจาก state ได้ตรงตัว
 */
export async function deleteBedSwitchClosures(roomId, date) {
  const { data, error } = await supabase
    .from("room_schedules")
    .delete()
    .eq("room_id", roomId)
    .eq("date", date)
    .eq("source", "bed_switch")
    .eq("available", false)
    .is("start_block", null)
    .is("end_block", null)
    .select("id");

  if (error) throw error;
  return (data || []).map((row) => row.id);
}

// ═══════════════════════════════════════════════════════════
// STAFF
// ═══════════════════════════════════════════════════════════

export async function fetchStaff() {
  const { data, error } = await supabase
    .from("staff")
    .select("*")
    .order("created_at", { ascending: true });
  
  if (error) throw error;
  return data.map(s => ({
    id: s.id,
    name: s.name,
    nickname: s.nickname || "",
    phone: s.phone || "",
    branchId: s.branch_id,
    role: s.role,
    pin: s.pin,
    active: s.active,
    commissionRates: {
      new: parseFloat(s.commission_rate_new || 0),
      old: parseFloat(s.commission_rate_old || 0),
      course: parseFloat(s.commission_rate_course || 0),
    },
  }));
}

export async function createStaff(staff) {
  const rates = staff.commissionRates || { new: 0, old: 0, course: 0 };
  const { data, error } = await supabase
    .from("staff")
    .insert([{
      name: staff.name,
      nickname: staff.nickname,
      phone: staff.phone,
      branch_id: staff.branchId,
      role: staff.role,
      pin: staff.pin,
      active: staff.active,
      commission_rate_new: rates.new,
      commission_rate_old: rates.old,
      commission_rate_course: rates.course,
    }])
    .select()
    .single();
  
  if (error) throw error;
  return {
    id: data.id,
    name: data.name,
    nickname: data.nickname || "",
    phone: data.phone || "",
    branchId: data.branch_id,
    role: data.role,
    pin: data.pin,
    active: data.active,
    commissionRates: {
      new: parseFloat(data.commission_rate_new || 0),
      old: parseFloat(data.commission_rate_old || 0),
      course: parseFloat(data.commission_rate_course || 0),
    },
  };
}

export async function updateStaff(id, staff) {
  const rates = staff.commissionRates || { new: 0, old: 0, course: 0 };
  const { data, error } = await supabase
    .from("staff")
    .update({
      name: staff.name,
      nickname: staff.nickname,
      phone: staff.phone,
      branch_id: staff.branchId,
      role: staff.role,
      pin: staff.pin,
      active: staff.active,
      commission_rate_new: rates.new,
      commission_rate_old: rates.old,
      commission_rate_course: rates.course,
    })
    .eq("id", id)
    .select()
    .single();
  
  if (error) throw error;
  return {
    id: data.id,
    name: data.name,
    nickname: data.nickname || "",
    phone: data.phone || "",
    branchId: data.branch_id,
    role: data.role,
    pin: data.pin,
    active: data.active,
    commissionRates: {
      new: parseFloat(data.commission_rate_new || 0),
      old: parseFloat(data.commission_rate_old || 0),
      course: parseFloat(data.commission_rate_course || 0),
    },
  };
}

export async function deleteStaff(id) {
  const { error } = await supabase
    .from("staff")
    .delete()
    .eq("id", id);
  
  if (error) throw error;
}

// ═══════════════════════════════════════════════════════════
// QUEUES
// ═══════════════════════════════════════════════════════════

export function mapQueueRow(q) {
  return {
    id: q.id,
    name: q.name,
    phone: q.phone,
    branchId: q.branch_id,
    procedureId: q.procedure_id,
    promoId: q.promo_id,
    price: q.price ? parseFloat(q.price) : "",
    note: q.note || "",
    customerType: q.customer_type,
    date: q.date,
    timeBlock: q.time_block,
    durationBlocks: q.duration_blocks ?? null,
    // บริเวณที่เลือก (ดู src/utils/procedureAreas.js) — snapshot ข้อความ ไม่ใช่ id
    // เก็บเป็นข้อความเพราะรอดจากการที่บริเวณถูกเปลี่ยนชื่อ/ปิดใช้ทีหลัง
    areaNames: q.area_names || "",
    // ชื่อโปร/ห้อง ณ ตอนเลือก — trigger ฝั่งฐานข้อมูลเป็นคนเขียนให้เสมอ (ดู migration
    // 20260916120000) ไม่ล้างแม้ promo_id/room_id ถูกลบทีหลัง ใช้เป็น fallback แสดงผล
    // เมื่อหาโปร/ห้องจริงไม่เจอแล้ว
    promoNameSnapshot: q.promo_name_snapshot || "",
    roomLabelSnapshot: q.room_label_snapshot || "",
    roomId: q.room_id,
    status: q.status,
    statusNote: q.status_note || "",
    recordedBy: q.recorded_by,
    recordedNote: q.recorded_note || "",
    createdAt: q.created_at,
    statusUpdatedAt: q.status_updated_at,
  };
}

// เกินนี้ = ช่วงใหญ่ → keyset ตามวัน (เปิดแอป 30 วัน+ล่วงหน้า ≈ 67,000 แถว ณ 4 พ.ย. 2569 ยังอยู่ใต้เส้นนี้;
// ข้ามเส้นเมื่อไหร่ก็ใช้ keyset แทน — วัดแล้วได้แถวตรงกันทุกแถว ช้ากว่าเดิม ~0.5s)
const LARGE_RANGE_ROWS = 70000;

async function fetchQueuesByDateKeyset(sinceDate, untilDate, expectedCount) {
  // ขอบจริงของข้อมูลในช่วง (index date — เร็ว) จะได้ไม่แตกช่วงว่างจาก "2000-01-01" หรือขอบบนที่ไม่จำกัด
  const edge = async (ascending) => {
    let q = supabase.from("queues").select("date").gte("date", sinceDate);
    if (untilDate) q = q.lte("date", untilDate);
    const { data } = await loadPage(() => q.order("date", { ascending }).limit(1));
    return data?.[0]?.date ?? null;
  };
  const [first, last] = await Promise.all([edge(true), edge(false)]);
  if (!first || !last) return { rows: [], complete: true, errors: [] };
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const fetchPage = async ({ from, to, cursor, pageSize }) => {
    const { data } = await loadPage(() => {
      let q = supabase.from("queues").select("*").gte("date", from).lte("date", cursor ? cursor.date : to);
      if (cursor) q = q.or(`date.lt.${cursor.date},id.gt.${cursor.id}`);
      return q.order("date", { ascending: false }).order("id", { ascending: true }).limit(pageSize);
    });
    return data || [];
  };
  return fetchAllByDateSegments(fetchPage, buildDateSegments(first, last, { today }), { expectedCount });
}

export async function fetchQueues(opts = {}) {
  // sinceDate / untilDate: "YYYY-MM-DD" — โหลดเฉพาะคิวที่ sinceDate <= date <= untilDate
  //   (ตอนเปิดแอป: 30 วันล่าสุด; หน้าที่ต้องการข้อมูลเก่ากว่านั้นเรียกเพิ่มเฉพาะช่วงที่ยังไม่มี)
  //   ถ้าไม่ส่ง sinceDate = โหลดทั้งตาราง (ใช้เฉพาะปุ่ม Backup)
  // allowPartial: ถ้า true และบางส่วนล้ม จะคืนของที่ได้ + แจ้ง onResult({ complete:false })
  // onResult({ complete, errors, rowCount }): callback รายงานความครบถ้วน — ถูกเรียกทุก path
  // keyset: true = บังคับเดิน keyset แม้ช่วงเล็ก (ก้อนย้อนหลังที่ตามมาเบื้องหลัง — ยิงพร้อมกันไม่เกิน 8 ไม่แย่งคนกำลังใช้)
  const { sinceDate = null, untilDate = null, allowPartial = false, onResult = null, keyset = false } = opts;
  const report = (r) => { if (typeof onResult === "function") onResult(r); };

  let rows;
  let complete = true;
  let errors = [];

  if (sinceDate) {
    // ─── Phase 2a: กรองตามวันที่ → ใช้ index date เดิม (ไม่เคย timeout; keyset-by-id ทำช้าลง 5 เท่า) ───
    // เพิ่ม tiebreaker id ให้ลำดับคงที่ข้ามหน้า (เดิมไม่มี → OFFSET ทำแถวซ้ำ/หายได้)
    const PAGE_SIZE = 1000;
    const { count } = await loadCount(() => {
      let countQ = supabase.from("queues").select("*", { count: "exact", head: true }).gte("date", sinceDate);
      if (untilDate) countQ = countQ.lte("date", untilDate);
      return countQ;
    });
    if (!count) { report({ complete: true, errors: [], rowCount: 0 }); return []; }
    if (keyset || count > LARGE_RANGE_ROWS) {
      // ช่วงใหญ่ (ย้อนหลังหลายเดือน) — OFFSET ลึก + ยิงทุกหน้าพร้อมกันทำ statement timeout (3 พ.ย. 2569)
      // เดิน keyset ตาม (date desc, id) ทีละช่วง 2 วัน พร้อมกันไม่เกิน 8 ช่วง ดู queueHistoryPagination.js
      ({ rows, complete, errors } = await fetchQueuesByDateKeyset(sinceDate, untilDate, count));
      if (!complete && !allowPartial) {
        report({ complete, errors, rowCount: rows.length });
        throw errors[0];
      }
    } else {
    // ช่วงเล็ก (เปิดแอป 30 วัน ~67 หน้า) ใช้ทางเดิมที่ใช้มาตลอดและไม่เคย timeout — จำนวนหน้าถูกจำกัดด้วย LARGE_RANGE_ROWS
    const numPages = Math.ceil(count / PAGE_SIZE);
    const results = await Promise.all(Array.from({ length: numPages }, (_, i) => loadPage(() => {
      let q = supabase.from("queues").select("*").gte("date", sinceDate);
      if (untilDate) q = q.lte("date", untilDate);
      return q
        .order("date", { ascending: false })
        .order("time_block", { ascending: true, nullsFirst: false })
        .order("id", { ascending: true })
        .range(i * PAGE_SIZE, (i + 1) * PAGE_SIZE - 1);
    })));
    // แต่ละหน้าเป็นคนละ snapshot — ถ้ามีคน INSERT ระหว่างยิง แถวอาจเลื่อนไปโผล่ 2 หน้า → dedupe ด้วย id
    // (keyset ใน Phase 2b ไม่มีปัญหานี้เพราะช่วง id ไม่ทับกัน)
    const byId = new Map();
    for (const { data } of results) {
      if (data) for (const r of data) byId.set(r.id, r);
    }
    rows = Array.from(byId.values());
    }
  } else {
    // ─── Phase 2b: ทั้งตาราง → keyset บน id แบ่ง 4 ช่วงเดินขนาน (ดู queueHistoryPagination.js) ───
    // count(*) ไว้เทียบว่าได้ครบจริง (กัน server ตัดหน้าสั้นกว่า pageSize แล้วเข้าใจผิดว่าหมด)
    // ถ้า count เองล้ม (เช่น timeout) อย่าทิ้งทั้ง phase — โหลดต่อแบบ "ยืนยันความครบไม่ได้" ดีกว่าได้ศูนย์
    const { count, error: countError } = await supabase
      .from("queues").select("*", { count: "exact", head: true });
    if (countError) console.error("fetchQueues: count(*) failed, completeness unverified:", countError);
    // limit ต้องเท่ากับ pageSize ที่ walkRange ใช้ตัดสินว่า "หมดช่วง" — รับมาจาก walkRange เสมอ
    const fetchPage = async (afterId, upperInclusive, pageSize) => {
      const { data, error } = await supabase.from("queues").select("*")
        .gt("id", afterId).lte("id", upperInclusive)
        .order("id", { ascending: true }).limit(pageSize);
      if (error) throw error;
      return data || [];
    };
    ({ rows, complete, errors } = await fetchAllByUuidRanges(fetchPage, { pageSize: HISTORY_PAGE_SIZE, expectedCount: countError ? null : (count ?? null) }));
    // count(*) ล้ม = ยืนยันความครบไม่ได้ → ต้องรายงานว่า "ไม่ครบ" ให้ banner ขึ้น ไม่ใช่ปล่อยผ่านเป็น complete
    if (countError && complete) { complete = false; errors = [countError]; }
    if (!complete && !allowPartial) {
      report({ complete, errors, rowCount: rows.length });
      throw errors[0];
    }
  }

  report({ complete, errors, rowCount: rows.length });

  const mapped = rows.map(mapQueueRow);
  // เรียงให้คงที่ (ใหม่สุดก่อน, tiebreak ด้วย id) — consumer ปัจจุบันทุกตัว sort เองอยู่แล้ว แต่ผลจาก
  // keyset มาเป็นลำดับ uuid ล้วน ๆ การคืนลำดับที่คาดเดาได้จึงเป็นสัญญาที่ปลอดภัยกว่าสำหรับ consumer
  // ในอนาคต และราคาถูก (~85ms/146k แถว รันครั้งเดียวใน background)
  // date เป็น "YYYY-MM-DD" และ id เป็น uuid ตัวพิมพ์เล็ก → เทียบ < > ตรง ๆ ได้ผลเท่า localeCompare
  // แต่เร็วกว่า ~3.5 เท่า (146k แถว: ~85ms vs ~295ms บน main thread)
  mapped.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    const ta = a.timeBlock ?? 1e9, tb = b.timeBlock ?? 1e9;
    if (ta !== tb) return ta - tb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return mapped;
}

export async function createQueue(queue) {
  const { data, error } = await supabase
    .from("queues")
    .insert([{
      name: queue.name,
      phone: queue.phone,
      branch_id: queue.branchId || null,
      procedure_id: queue.procedureId || null,
      promo_id: queue.promoId || null,
      price: queue.price || null,
      note: queue.note,
      customer_type: queue.customerType,
      date: queue.date,
      time_block: queue.timeBlock,
      duration_blocks: queue.durationBlocks ?? null,
      area_names: queue.areaNames || null,
      room_id: queue.roomId || null,
      status: queue.status,
      status_note: queue.statusNote,
      recorded_by: queue.recordedBy || null,
      recorded_note: queue.recordedNote || null,
    }])
    .select()
    .single();

  if (error) throw error;
  return {
    id: data.id,
    name: data.name,
    phone: data.phone,
    branchId: data.branch_id,
    procedureId: data.procedure_id,
    promoId: data.promo_id,
    price: data.price ? parseFloat(data.price) : "",
    note: data.note || "",
    customerType: data.customer_type,
    date: data.date,
    timeBlock: data.time_block,
    durationBlocks: data.duration_blocks ?? null,
    areaNames: data.area_names || "",
    promoNameSnapshot: data.promo_name_snapshot || "",
    roomLabelSnapshot: data.room_label_snapshot || "",
    roomId: data.room_id,
    status: data.status,
    statusNote: data.status_note || "",
    recordedBy: data.recorded_by,
    recordedNote: data.recorded_note || "",
    createdAt: data.created_at,
    statusUpdatedAt: data.status_updated_at,
  };
}

export async function updateQueue(id, queue) {
  const { data, error } = await supabase
    .from("queues")
    .update({
      name: queue.name,
      phone: queue.phone,
      branch_id: queue.branchId || null,
      procedure_id: queue.procedureId || null,
      promo_id: queue.promoId || null,
      price: queue.price || null,
      note: queue.note,
      customer_type: queue.customerType,
      date: queue.date,
      time_block: queue.timeBlock,
      duration_blocks: queue.durationBlocks ?? null,
      area_names: queue.areaNames || null,
      room_id: queue.roomId || null,
      status: queue.status,
      status_note: queue.statusNote,
      status_updated_at: new Date().toISOString(),
      // ผู้บันทึก (recorded_by) ไม่เปลี่ยนตอนแก้ไข ยังคงเป็นบัญชีตอนสร้างคิวเสมอ —
      // แก้ได้เฉพาะข้อความชื่อจริงที่พิมพ์เพิ่ม (recorded_note) เท่านั้น
      recorded_note: queue.recordedNote || null,
    })
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;
  return {
    id: data.id,
    name: data.name,
    phone: data.phone,
    branchId: data.branch_id,
    procedureId: data.procedure_id,
    promoId: data.promo_id,
    price: data.price ? parseFloat(data.price) : "",
    note: data.note || "",
    customerType: data.customer_type,
    date: data.date,
    timeBlock: data.time_block,
    durationBlocks: data.duration_blocks ?? null,
    areaNames: data.area_names || "",
    promoNameSnapshot: data.promo_name_snapshot || "",
    roomLabelSnapshot: data.room_label_snapshot || "",
    roomId: data.room_id,
    status: data.status,
    statusNote: data.status_note || "",
    recordedBy: data.recorded_by,
    recordedNote: data.recorded_note || "",
    createdAt: data.created_at,
    statusUpdatedAt: data.status_updated_at,
  };
}

// Used only by the status modal. Do not replace this with updateQueue(): that
// function is for complete booking edits and writes every booking column.
export async function updateQueueStatus(id, statusUpdate) {
  const { data, error } = await supabase
    .from("queues")
    .update(buildQueueStatusUpdate(statusUpdate))
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;
  return mapQueueRow(data);
}

export async function deleteQueue(id) {
  const { error } = await supabase
    .from("queues")
    .delete()
    .eq("id", id);
  
  if (error) throw error;
}

// ═══════════════════════════════════════════════════════════
// TICKETS
// ═══════════════════════════════════════════════════════════

export async function fetchTickets() {
  const { data, error } = await supabase
    .from("tickets")
    .select("*")
    .order("created_at", { ascending: false });
  
  if (error) throw error;
  return data.map(t => ({
    id: t.id,
    title: t.title,
    description: t.description,
    category: t.category,
    priority: t.priority,
    status: t.status,
    branchId: t.branch_id,
    reportedBy: t.reported_by,
    assignedTo: t.assigned_to,
    imageUrls: t.image_urls || [],
    adminNotes: t.admin_notes || "",
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    resolvedAt: t.resolved_at,
  }));
}

export async function createTicketDB(ticket) {
  const { data, error } = await supabase
    .from("tickets")
    .insert([{
      title: ticket.title,
      description: ticket.description,
      category: ticket.category,
      priority: ticket.priority,
      status: "open",
      branch_id: ticket.branchId || null,
      reported_by: ticket.reportedBy || null,
      image_urls: ticket.imageUrls || [],
    }])
    .select()
    .single();
  
  if (error) throw error;
  return {
    id: data.id,
    title: data.title,
    description: data.description,
    category: data.category,
    priority: data.priority,
    status: data.status,
    branchId: data.branch_id,
    reportedBy: data.reported_by,
    assignedTo: data.assigned_to,
    imageUrls: data.image_urls || [],
    adminNotes: data.admin_notes || "",
    createdAt: data.created_at,
    updatedAt: data.updated_at,
    resolvedAt: data.resolved_at,
  };
}

export async function updateTicketDB(id, updates) {
  const updateData = {};
  if (updates.status !== undefined) updateData.status = updates.status;
  if (updates.adminNotes !== undefined) updateData.admin_notes = updates.adminNotes;
  if (updates.assignedTo !== undefined) updateData.assigned_to = updates.assignedTo;
  if (updates.priority !== undefined) updateData.priority = updates.priority;
  updateData.updated_at = new Date().toISOString();
  if (updates.status === "resolved" || updates.status === "closed") {
    updateData.resolved_at = new Date().toISOString();
  }

  const { data, error } = await supabase
    .from("tickets")
    .update(updateData)
    .eq("id", id)
    .select()
    .single();
  
  if (error) throw error;
  return {
    id: data.id,
    title: data.title,
    description: data.description,
    category: data.category,
    priority: data.priority,
    status: data.status,
    branchId: data.branch_id,
    reportedBy: data.reported_by,
    assignedTo: data.assigned_to,
    imageUrls: data.image_urls || [],
    adminNotes: data.admin_notes || "",
    createdAt: data.created_at,
    updatedAt: data.updated_at,
    resolvedAt: data.resolved_at,
  };
}

export async function deleteTicketDB(id) {
  const { error } = await supabase
    .from("tickets")
    .delete()
    .eq("id", id);
  
  if (error) throw error;
}

// ═══════════════════════════════════════════════════════════
// ALIAS FUNCTIONS FOR COMPATIBILITY
// ═══════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════
// PROCEDURE CATEGORIES
// ═══════════════════════════════════════════════════════════

export async function fetchCategories() {
  const { data, error } = await supabase
    .from("procedure_categories")
    .select("*")
    .order("created_at", { ascending: true });
  
  if (error) throw error;
  return data.map(c => c.name);
}

export async function createCategory(name) {
  const { data, error } = await supabase
    .from("procedure_categories")
    .insert([{ name }])
    .select()
    .single();
  
  if (error) throw error;
  return data.name;
}

export async function deleteCategory(name) {
  const { error } = await supabase
    .from("procedure_categories")
    .delete()
    .eq("name", name);
  
  if (error) throw error;
}

export const getAllBranches = fetchBranches;
export const getAllProcedures = fetchProcedures;
export const getAllProcedureAreas = fetchProcedureAreas;
export const getAllPromos = fetchPromos;
export const getAllRooms = fetchRooms;
export const getAllRoomSchedules = fetchRoomSchedules;
export const getAllStaff = fetchStaff;
export const getAllQueues = fetchQueues;

// ─── ตามข้อมูลหลัง Realtime หลุดแล้วต่อกลับ (ดู src/utils/realtimeCatchUp.js) ───
// คิวที่ถูกเพิ่ม/แก้ตั้งแต่ sinceIso: queues.updated_at ตั้งโดย trigger queue_set_concurrency_metadata เป็นเวลา
// เซิร์ฟเวอร์ทุกครั้งที่แถวถูก INSERT หรือเปลี่ยนจริง (ทุกทางเขียน) ปกติได้ไม่กี่สิบแถว
// แบ่งหน้าแบบต่อเนื่องเรียงตาม updated_at,id — ผลอาจตกหล่นได้เล็กน้อยถ้ามีการแก้ระหว่างดึง แต่ใช้เพื่อ "เพิ่ม/ทับ"
// เท่านั้น ห้ามใช้ตีความว่า "ไม่อยู่ในผล = ถูกลบ" (ตัวลบใช้ประวัติการลบแทน ดู fetchDeletedQueueIdsSince)
// truncated = ยังมีแถวเหลือเกินเพดาน maxPages (ปกติไม่เกิดเพราะจำกัดย้อนหลังไม่เกิน 24 ชม. ~3.7k แถว)
export async function fetchQueuesChangedSince(sinceIso, { maxPages = 5 } = {}) {
  const since = new Date(sinceIso);
  if (Number.isNaN(since.getTime())) throw new Error("fetchQueuesChangedSince: invalid sinceIso");
  const PAGE_SIZE = 1000;
  const byId = new Map();
  // updated_at สูงสุดที่เห็น (เวลาเซิร์ฟเวอร์) — ตัวดึงเป็นระยะใช้เป็นจุดเริ่มรอบถัดไป ไม่พึ่งนาฬิกาเครื่องพนักงาน
  // เรียงจากเก่าไปใหม่ ดังนั้นแม้ดึงได้ไม่ครบทุกหน้า ค่านี้ก็ยังเป็นความคืบหน้าที่ปลอดภัย
  let maxUpdatedAt = null;
  const finish = (truncated) => ({ rows: Array.from(byId.values()).map(mapQueueRow), truncated, maxUpdatedAt });
  for (let page = 0; page < maxPages; page += 1) {
    const { data, error } = await supabase
      .from("queues")
      .select("*")
      .gte("updated_at", since.toISOString())
      .order("updated_at", { ascending: true })
      .order("id", { ascending: true })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (error) throw error;
    for (const row of data || []) {
      byId.set(row.id, row);
      if (row.updated_at && (maxUpdatedAt === null || row.updated_at > maxUpdatedAt)) maxUpdatedAt = row.updated_at;
    }
    if (!data || data.length < PAGE_SIZE) return finish(false);
  }
  return finish(true);
}

// id ของคิวที่ถูกลบตั้งแต่ sinceIso ตามประวัติการลบ (activity_logs) — แอปบันทึกทุกครั้งที่ลบคิวผ่านหน้าจอ
// เลือกเฉพาะ target_id: คอลัมน์ detail มีชื่อ/เบอร์ลูกค้า ไม่มีเหตุผลต้องดึงมาเครื่องอื่น
// (ลบตรงผ่าน API ไม่ทิ้งประวัติ จึงตามไม่ทัน = พฤติกรรมเดิมก่อนมีฟังก์ชันนี้ ไม่แย่ลง)
export async function fetchDeletedQueueIdsSince(sinceIso) {
  const since = new Date(sinceIso);
  if (Number.isNaN(since.getTime())) throw new Error("fetchDeletedQueueIdsSince: invalid sinceIso");
  const { data, error } = await supabase
    .from("activity_logs")
    .select("target_id")
    .eq("action", "delete_queue")
    .eq("target_type", "queue")
    .gte("created_at", since.toISOString())
    .limit(500);
  if (error) throw error;
  return (data || []).map((r) => r.target_id).filter(Boolean);
}

// ─── ดึงคิวเฉพาะห้อง+วัน (สำหรับเช็ค conflict จาก DB สด ก่อน save) ───
// query เล็กมาก (ห้องเดียว วันเดียว) เร็ว ไม่กระทบ performance
// คิวรอทั้งหมดที่ยังค้างอยู่ ไม่จำกัดวันที่
//
// คิวรอไม่มี "วันนัด" จริง — คอลัมน์ date คือวันที่ลงคิวไว้เฉย ๆ คนที่ลงคิวรอไว้เมื่อเดือน
// ที่แล้วจึงอยู่นอกหน้าต่าง 30 วันที่แอปโหลดตอนเปิด แล้วค้นหาในหน้าตารางคิว/คิวรอไม่เจอ
// ทั้งที่ยังรออยู่จริง — ตารางนี้เล็ก (หลักร้อยแถว) โหลดทั้งก้อนได้ ไม่ต้องแบ่งช่วงวัน
export async function fetchWaitingQueues() {
  const PAGE_SIZE = 1000;
  const rows = [];
  for (let page = 0; ; page += 1) {
    const { data, error } = await supabase
      .from("queues").select("*")
      .eq("status", "waiting_queue")
      .order("id", { ascending: true })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (error) throw error;
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows.map(mapQueueRow);
}

// ค้นหาคิวด้วยชื่อ/เบอร์ ทั้งตาราง ไม่จำกัดวันที่และสาขา
//
// พนักงานหน้าร้านพิมพ์ชื่อลูกค้าเพื่อ "ตามหาคน" ไม่ใช่ "กรองตารางของวันนี้" — ถ้าค้นแค่
// ในช่วงวันที่ที่เปิดดูอยู่ ลูกค้าที่จองไว้วันอื่นจะหาไม่เจอ แล้วหน้าร้านจะเชื่อว่าไม่มีคิว
// แล้วลงใหม่ทับของเดิม (เจอจริงหน้าร้าน 12 ก.ย. 2569)
//
// วัดบนข้อมูลจริง 179,000 แถว หลังมีดัชนี trigram (migration 20260912090000):
// ค้นชื่อ+นามสกุล 0.84ms, ไม่เจอเลย 0.33ms, คำสั้น 3 ตัวอักษร ~68ms (สั้นเกินใช้ดัชนี)
// ก่อนมีดัชนีคือ 337ms / 288ms และโตตามจำนวนแถว — อย่าถอดดัชนีออก
// เรียกแบบ debounce ตอนพิมพ์ ไม่ได้ยิงทุกตัวอักษร
export async function searchQueues(term, { limit = 200 } = {}) {
  const words = searchWords(term);
  if (words.length === 0) return [];
  // ทีละคำ AND กัน (PostgREST: .or() หลายครั้ง = AND ระหว่างก้อน) พิมพ์ "ชื่อ นามสกุล"
  // จึงเจอแม้ในฐานข้อมูลเว้นวรรคไม่เท่ากัน ดูเหตุผลที่ searchWords
  let query = supabase.from("queues").select("*");
  for (const w of words) query = query.or(`name.ilike.%${w}%,phone.ilike.%${w}%`);
  const { data, error } = await query.order("date", { ascending: false }).limit(limit);
  if (error) throw error;
  return (data || []).map(mapQueueRow);
}

export async function fetchQueuesForRoomDate(roomId, date) {
  if (!roomId || !date) return [];
  const { data, error } = await supabase
    .from("queues")
    .select("*")
    .eq("room_id", roomId)
    .eq("date", date)
    .not("status", "in", "(cancelled,no_show,rescheduled)");
  if (error) throw error;
  return (data || []).map(mapQueueRow);
}
export const getAllCategories = fetchCategories;

// ═══════════════════════════════════════════════════════════
// ACTIVITY LOGS
// ═══════════════════════════════════════════════════════════

export async function createActivityLog(log) {
  const { error } = await supabase
    .from("activity_logs")
    .insert([{
      action: log.action,
      target_type: log.targetType,
      target_id: log.targetId,
      detail: log.detail,
      performed_by: log.performedBy || null,
      performed_by_name: log.performedByName || null,
    }]);
  if (error) console.error("activity log error:", error);
}

export async function fetchActivityLogs({ limit = 100, date = null } = {}) {
  let query = supabase
    .from("activity_logs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (date) {
    // filter created_at within the selected local day (browser timezone)
    const start = new Date(`${date}T00:00:00`);
    const end = new Date(`${date}T00:00:00`);
    end.setDate(end.getDate() + 1);
    query = query.gte("created_at", start.toISOString()).lt("created_at", end.toISOString());
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map((r) => ({
    id: r.id,
    action: r.action,
    targetType: r.target_type,
    targetId: r.target_id,
    detail: r.detail,
    performedBy: r.performed_by,
    performedByName: r.performed_by_name,
    createdAt: r.created_at,
  }));
}

// ═══════════════════════════════════════════════════════════
// HN CUSTOMERS (Pro Clinic lookup)
// ═══════════════════════════════════════════════════════════

export async function fetchAllHnCustomers() {
  const PAGE_SIZE = 1000;
  const { count, error: countError } = await supabase
    .from("hn_customers")
    .select("*", { count: "exact", head: true });
  if (countError) throw countError;
  if (!count || count === 0) return [];

  const numPages = Math.ceil(count / PAGE_SIZE);
  const promises = [];
  for (let i = 0; i < numPages; i++) {
    promises.push(
      supabase
        .from("hn_customers")
        .select("*")
        .order("hn_id", { ascending: true })
        .range(i * PAGE_SIZE, (i + 1) * PAGE_SIZE - 1)
    );
  }
  const results = await Promise.all(promises);
  const allData = [];
  for (const { data, error } of results) {
    if (error) throw error;
    if (data) allData.push(...data);
  }
  return allData;
}

export async function fetchAdsSpendRange(since, until) {
  // ค่าโฆษณาผ่าน Edge Function เท่านั้น — token ของ Korrakot-DB อยู่ฝั่ง server (SPA bundle เปิดอ่านได้)
  return fetchAdsSpend({
    since,
    until,
    token: getServerSessionToken(),
    invoke: (name, options) => supabase.functions.invoke(name, options),
  });
}

export async function searchHnCustomers(query) {
  // HN data must only travel through an authenticated server function.
  return lookupHnCustomers({
    query,
    requestedFunction: import.meta.env.VITE_HN_LOOKUP_FUNCTION || "search-hn",
    token: getServerSessionToken(),
    invoke: (name, options) => supabase.functions.invoke(name, options),
  });
}
