import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
// During the API-key handover this custom secret can use an sb_secret key.
// Keep the Supabase-managed legacy value as a compatibility fallback until all
// environments are migrated and the legacy keys are deactivated.
const serviceRoleKey = Deno.env.get("QLASS_SUPABASE_SECRET_KEY")
  ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// Exact-match origin allowlist: the union of the legacy single
// QLASS_ALLOWED_ORIGIN (production) and the optional comma-separated
// QLASS_ALLOWED_ORIGINS (extra origins such as localhost for dev preview).
// No wildcards: every origin is spelled out, and an empty union fails closed.
const allowedOrigins = [Deno.env.get("QLASS_ALLOWED_ORIGIN") ?? "", ...(Deno.env.get("QLASS_ALLOWED_ORIGINS") ?? "").split(",")]
  .map((value) => value.trim()).filter(Boolean);
function isAllowedOrigin(origin: string | null): origin is string {
  return typeof origin === "string" && allowedOrigins.includes(origin);
}
const observabilityEnabled = Deno.env.get("QLASS_OBSERVABILITY_ENABLED") === "true";
const controlledRefreshEnabled = Deno.env.get("QLASS_CONTROLLED_REFRESH_ENABLED") === "true";
const requiredClientRelease = Deno.env.get("QLASS_REQUIRED_CLIENT_RELEASE") ?? "";
const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const jsonHeaders = { "Content-Type": "application/json" };

function corsHeaders(origin: string | null) {
  return {
    ...jsonHeaders,
    "Access-Control-Allow-Origin": isAllowedOrigin(origin) ? origin : "null",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Vary": "Origin",
  };
}

function response(body: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(origin) });
}

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let result = 0;
  for (let i = 0; i < left.length; i += 1) result |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return result === 0;
}

function publicStaff(staff: Record<string, unknown>) {
  return {
    id: staff.id,
    name: staff.name,
    nickname: staff.nickname ?? "",
    branchId: staff.branch_id,
    role: staff.role,
    active: staff.active,
  };
}

// ช่องทาง + เพจตอนลงคิว — ค่าต้องตรงกับ src/utils/queueSource.js
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const queueSourcePageRoles = new Set(["superadmin", "head_admin"]);
const queueSourcePageChannels = new Set(["facebook", "line", "tiktok", "instagram"]);
const queueSourceChannels = new Set([...queueSourcePageChannels, "phone", "walkin", "other"]);
function queueSourcePatch(queue: Record<string, unknown>) {
  if (!queueSourceChannels.has(String(queue.source_channel ?? ""))) return null;
  const pageId = String(queue.source_page_id ?? "");
  const pageName = typeof queue.source_page_name === "string" ? queue.source_page_name.trim().slice(0, 120) : "";
  return { source_channel: queue.source_channel, source_page_id: uuidPattern.test(pageId) ? pageId : null, source_page_name: pageName || null };
}

const authenticatedRoles = new Set(["ceo", "superadmin", "head_admin", "admin", "branch_manager", "cashier"]);
const staffManagementRoles = new Set(["superadmin", "head_admin"]);
// หน้า "จัดการสาขา" เปิดให้ superadmin คนเดียวใน constants.js — ฝั่งเซิร์ฟเวอร์ต้องเข้มเท่ากัน
// ไม่ใช่เชื่อว่าเบราว์เซอร์ซ่อนเมนูให้แล้วจะไม่มีใครยิงตรงเข้ามา
const branchManagementRoles = new Set(["superadmin"]);

// บัญชีบอท Saifa AI (พนักงาน role admin ที่ลงคิวผ่าน booking-api): แก้/ลบจากหน้าจัดการพนักงานไม่ได้ กันเผลอกด "ใช้งาน" ให้ไปโผล่
// ในรายชื่อหน้าล็อกอิน หรือลบจนคิวที่บอทลงไม่มีชื่อผู้บันทึก — เปลี่ยนสถานะ/PIN ของบอททำที่ฐานข้อมูลโดยผู้ดูแลเท่านั้น
// บัญชี "จองออนไลน์ (ลูกค้าจองเอง)" (migration 20261103120000) ก็ห้ามแก้/ลบเช่นกัน — คิวที่ลูกค้าจองเองผูกกับบัญชีนี้
const protectedStaffIds = new Set(["1f43d7fe-19a3-4a17-a5c7-f68a89087345", "0b0c1a55-5e1f-4b00-8000-000000000001"]);

// ลูกค้าจองเอง (/#book): ตั้งค่าว่าสาขาไหนเปิด และบริการ (โปร) ไหนให้จอง — ตาราง online_booking_* ปิดจากคีย์หน้าเว็บ
const onlineBookingRoles = new Set(["superadmin", "head_admin"]);
const MAX_ONLINE_PROMOS = 500;

// คูปอง: ออกล็อต/ยกเลิกได้เฉพาะระดับหัวหน้าขึ้นไป, ตัดใช้ได้ทุกบทบาทที่ลงคิว (CEO ดูอย่างเดียว ไม่มีเมนู)
const couponManageRoles = new Set(["superadmin", "head_admin"]);
const couponRevertRoles = new Set(["superadmin", "head_admin", "admin", "branch_manager"]);
// สถิติ: เฉพาะแอดมิน/หัวหน้าแอดมิน/ผู้ดูแลระบบ (ผู้จัดการสาขา แคชเชีย CEO ไม่เห็น)
const couponStatsRoles = new Set(["superadmin", "head_admin", "admin"]);
const couponUseRoles = new Set(["superadmin", "head_admin", "admin", "branch_manager", "cashier"]);
const couponErrors = new Set([
  "coupon_not_found", "coupon_cancelled", "coupon_used_up", "coupon_expired", "invalid_branch",
  "redemption_not_found", "already_reverted", "invalid_quantity", "invalid_uses", "invalid_prefix",
  "invalid_expiry", "invalid_price", "invalid_name", "prefix_exhausted", "invalid_start", "batch_not_found", "batch_already_cancelled", "batch_not_cancelled", "batch_has_used", "batch_not_latest", "invalid_range",
  "category_exists", "category_not_found", "category_inactive", "invalid_category",
]);
// ลูกค้าโอนแล้ว รอจองคิว (ตาราง transfer_deposits + bucket deposit-slips ปิดจากคีย์หน้าเว็บ)
// บันทึก/ดูรายการ/จองคิว = ทุกบทบาทที่ลงคิวได้ (ผู้จัดการสาขา/แคชเชียถูกล็อกสาขาตัวเองฝั่งเซิร์ฟเวอร์)
// ยกเลิก/คืนเงิน = แอดมินขึ้นไป, ยอดรวมทุกคน = ผู้ดูแลระบบ หัวหน้าแอดมิน CEO (คนอื่นเห็นยอดของตัวเองเท่านั้น)
const depositUseRoles = new Set(["superadmin", "head_admin", "admin", "branch_manager", "cashier"]);
const depositCancelRoles = new Set(["superadmin", "head_admin", "admin"]);
const depositAllStatsRoles = new Set(["superadmin", "head_admin", "ceo"]);
const depositErrors = new Set([
  "invalid_name", "invalid_phone", "invalid_amount", "invalid_date", "invalid_branch", "invalid_promo",
  "deposit_not_found", "deposit_cancelled", "deposit_already_booked", "queue_not_found", "queue_phone_mismatch",
  "queue_already_linked", "queue_not_new", "invalid_reason", "invalid_deposit_payload", "invalid_range",
  "slip_limit",
]);
const MAX_SLIP_BYTES = 1_500_000;
const isUuidValue = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
// สลิป: รับเป็น base64 (หน้าเว็บย่อรูปให้เหลือ ~200 KB แล้ว) ตรวจชนิดจากไบต์จริง ไม่เชื่อนามสกุลหรือชนิดที่เบราว์เซอร์บอก
function decodeSlip(value: unknown): { bytes: Uint8Array; ext: "jpg" | "png" | "webp"; type: string } | null {
  if (typeof value !== "string" || value.length < 100 || value.length > Math.ceil(MAX_SLIP_BYTES * 4 / 3) + 8) return null;
  let bytes: Uint8Array;
  try {
    const bin = atob(value);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  } catch {
    return null;
  }
  if (bytes.length > MAX_SLIP_BYTES) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { bytes, ext: "jpg", type: "image/jpeg" };
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { bytes, ext: "png", type: "image/png" };
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return { bytes, ext: "webp", type: "image/webp" };
  return null;
}

function validDay(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value ? value : null;
}
function couponCode(value: unknown) {
  const code = String(value ?? "").trim().toUpperCase();
  return /^[A-Z0-9-]{4,40}$/.test(code) ? code : null;
}

function branchName(value: unknown) {
  const name = String(value ?? "").trim();
  return name.length >= 1 && name.length <= 80 ? name : null;
}
// รหัสสาขาที่บอทน้องคลาส (booking-api) ใช้อ้างถึงสาขา: ตัวพิมพ์ใหญ่ 2–6 ตัว ตรงกับ check constraint ของ
// booking_api_branches — undefined = ฟอร์มไม่ได้ส่งมา (หน้าเว็บเวอร์ชันก่อนช่องนี้ยังเปิดค้างอยู่) ต้องไม่แตะ
// รหัสเดิม ไม่งั้นแค่แก้ชื่อสาขาก็ทำให้สาขาหายจาก /v1/branches, "" = ถอนออกจากบอท, null = รูปแบบผิด
function bookingApiCode(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return "";
  const code = String(value).trim().toUpperCase();
  if (code === "") return "";
  return /^[A-Z]{2,6}$/.test(code) ? code : null;
}
async function readBookingApiBranch(branchId: string) {
  const { data, error } = await supabase
    .from("booking_api_branches").select("code,active").eq("branch_id", branchId).maybeSingle();
  if (error) throw error;
  return data ? { code: String(data.code), active: data.active === true } : { code: "", active: false };
}
// ตาราง booking_api_branches ปิดจากคีย์หน้าเว็บ จึงเขียนได้ทางนี้ทางเดียว (service_role)
// code เป็น primary key, branch_id เป็น unique, ไม่มีตารางไหน FK มาที่ code → เปลี่ยนรหัสของสาขา = update คอลัมน์
// code ในแถวเดิม (statement เดียว ชนรหัสสาขาอื่นก็ล้มทั้งก้อน แถวเดิมยังอยู่) ห้ามลบแล้วใส่ใหม่ (insert ชน = แถวเดิม
// หายไปแล้ว สาขาตกจาก /v1/branches ทั้งที่ตอบ 409) และห้าม upsert on conflict(code) (แย่งรหัสจากสาขาอื่นเงียบ ๆ)
async function saveBookingApiBranch(branchId: string, code: string, active: boolean) {
  const { data: existing, error: readError } = await supabase
    .from("booking_api_branches").select("code,active").eq("branch_id", branchId).maybeSingle();
  if (readError) throw readError;
  if (!code) {
    if (existing) {
      const { error } = await supabase.from("booking_api_branches").delete().eq("branch_id", branchId);
      if (error) throw error;
    }
    return { code: "", active: false };
  }
  if (existing?.code === code && existing.active === active) return { code, active };
  const { error } = existing
    ? await supabase.from("booking_api_branches").update({ code, active }).eq("branch_id", branchId)
    : await supabase.from("booking_api_branches").insert({ code, branch_id: branchId, active });
  if (error) {
    if (String((error as { code?: string }).code ?? "") === "23505") return "in_use";
    throw error;
  }
  return { code, active };
}
function publicBranch(branch: { id: unknown; name: unknown }, booking: { code: string; active: boolean }) {
  return { id: branch.id, name: branch.name, bookingApiCode: booking.code, bookingApiActive: booking.active };
}
const queueCreateErrors = new Set([
  "invalid_queue_payload", "past_date_not_allowed", "invalid_branch", "branch_forbidden",
  "invalid_room", "room_required", "invalid_procedure", "invalid_duration",
  "procedure_required", "invalid_promo", "invalid_time", "room_closed", "room_conflict",
  "request_id_forbidden", "request_id_stale", "invalid_session", "forbidden",
]);
const diagnosticEventNames = new Set([
  "client_error", "initial_load", "realtime_status", "render_error", "write_outcome",
]);
const diagnosticOutcomes = new Set(["started", "succeeded", "failed"]);
const diagnosticStages = new Set(["staff", "core", "history"]);
const diagnosticRealtimeStatuses = new Set(["SUBSCRIBED", "TIMED_OUT", "CLOSED", "CHANNEL_ERROR"]);

function validRelease(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(value);
}

function sanitizeDiagnostic(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const event = value as Record<string, unknown>;
  if (!diagnosticEventNames.has(String(event.name)) || !validRelease(event.release)) return null;

  const safe: Record<string, unknown> = {
    release_id: event.release,
    event_name: event.name,
  };
  if (diagnosticOutcomes.has(String(event.outcome))) safe.outcome = event.outcome;
  if (diagnosticStages.has(String(event.stage))) safe.stage = event.stage;
  if (diagnosticRealtimeStatuses.has(String(event.status))) safe.realtime_status = event.status;
  if (Number.isInteger(event.durationMs) && Number(event.durationMs) >= 0 && Number(event.durationMs) <= 600000) {
    safe.duration_ms = event.durationMs;
  }
  return safe;
}

// Goal 18: staff writes go through this server boundary only. The payload is
// validated here because the browser can no longer be trusted once its direct
// staff grants are revoked.
function staffWriteRow(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const staff = value as Record<string, unknown>;
  const name = String(staff.name ?? "").trim();
  const role = String(staff.role ?? "");
  const pin = String(staff.pin ?? "");
  const rates = (staff.commissionRates && typeof staff.commissionRates === "object" && !Array.isArray(staff.commissionRates))
    ? staff.commissionRates as Record<string, unknown>
    : {};
  const rateNew = Number(rates.new ?? 0);
  const rateOld = Number(rates.old ?? 0);
  const rateCourse = Number(rates.course ?? 0);

  if (!name || !authenticatedRoles.has(role) || !/^\d{4}$/.test(pin)) return null;
  if (![rateNew, rateOld, rateCourse].every((rate) => Number.isFinite(rate) && rate >= 0)) return null;

  return {
    name,
    nickname: String(staff.nickname ?? ""),
    phone: String(staff.phone ?? ""),
    branch_id: staff.branchId ? String(staff.branchId) : null,
    role,
    pin,
    active: staff.active !== false,
    commission_rate_new: rateNew,
    commission_rate_old: rateOld,
    commission_rate_course: rateCourse,
  };
}

function staffDetails(staff: Record<string, unknown>, includePin: boolean) {
  const details: Record<string, unknown> = {
    ...publicStaff(staff),
    phone: staff.phone ?? "",
    commissionRates: {
      new: Number(staff.commission_rate_new ?? 0),
      old: Number(staff.commission_rate_old ?? 0),
      course: Number(staff.commission_rate_course ?? 0),
    },
  };
  if (includePin) details.pin = staff.pin ?? "";
  return details;
}

async function createSession(staffId: string) {
  const rawToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const tokenHash = await sha256(rawToken);
  const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
  const { error } = await supabase.from("app_sessions").insert({ token_hash: tokenHash, staff_id: staffId, expires_at: expiresAt });
  if (error) throw error;
  return { token: rawToken, expiresAt };
}

async function findSession(token: unknown) {
  if (typeof token !== "string" || token.length !== 64) return null;
  const tokenHash = await sha256(token);
  const { data: session } = await supabase
    .from("app_sessions")
    .select("id,staff_id,expires_at,revoked_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (!session || session.revoked_at || new Date(session.expires_at) <= new Date()) return null;
  const { data: staff } = await supabase
    .from("staff")
    .select("id,name,nickname,branch_id,role,active")
    .eq("id", session.staff_id)
    .eq("active", true)
    .maybeSingle();
  if (!staff) return null;
  await supabase.from("app_sessions").update({ last_seen_at: new Date().toISOString() }).eq("id", session.id);
  return { session, user: publicStaff(staff) };
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });
  if (!isAllowedOrigin(origin)) return response({ error: "origin_not_allowed" }, 403, origin);
  if (req.method !== "POST") return response({ error: "method_not_allowed" }, 405, origin);

  try {
    const body = await req.json();
    if (body?.action === "directory") {
      const { data, error } = await supabase.from("staff").select("id,name,nickname,branch_id,role,active").eq("active", true).order("created_at");
      if (error) throw error;
      return response({ staff: (data ?? []).map(publicStaff) }, 200, origin);
    }

    if (body?.action === "staff-details") {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      if (!authenticatedRoles.has(String(current.user.role ?? ""))) {
        return response({ error: "forbidden" }, 403, origin);
      }

      const includePin = staffManagementRoles.has(String(current.user.role));
      const columns = includePin
        ? "id,name,nickname,phone,branch_id,role,active,pin,commission_rate_new,commission_rate_old,commission_rate_course"
        : "id,name,nickname,phone,branch_id,role,active,commission_rate_new,commission_rate_old,commission_rate_course";
      const { data, error } = await supabase.from("staff").select(columns).order("created_at");
      if (error) throw error;
      return response({ staff: (data ?? []).map((staff) => staffDetails(staff, includePin)) }, 200, origin);
    }

    if (body?.action === "staff_create" || body?.action === "staff_update") {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      if (!staffManagementRoles.has(String(current.user.role ?? ""))) {
        return response({ error: "forbidden" }, 403, origin);
      }

      const row = staffWriteRow(body.staff);
      if (!row) return response({ error: "invalid_staff_payload" }, 400, origin);

      if (body.action === "staff_update") {
        if (typeof body.staffId !== "string" || body.staffId.length === 0) {
          return response({ error: "invalid_staff_payload" }, 400, origin);
        }
        if (protectedStaffIds.has(body.staffId)) return response({ error: "protected_staff" }, 403, origin);
        const { data, error } = await supabase.from("staff").update(row).eq("id", body.staffId).select().single();
        if (error) throw error;
        return response({ staff: staffDetails(data, true) }, 200, origin);
      }

      const { data, error } = await supabase.from("staff").insert(row).select().single();
      if (error) throw error;
      return response({ staff: staffDetails(data, true) }, 200, origin);
    }

    if (body?.action === "staff_delete") {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      if (!staffManagementRoles.has(String(current.user.role ?? ""))) {
        return response({ error: "forbidden" }, 403, origin);
      }
      if (typeof body.staffId !== "string" || body.staffId.length === 0) {
        return response({ error: "invalid_staff_payload" }, 400, origin);
      }
      if (body.staffId === current.user.id) {
        return response({ error: "cannot_delete_self" }, 400, origin);
      }
      if (protectedStaffIds.has(body.staffId)) return response({ error: "protected_staff" }, 403, origin);
      const { error } = await supabase.from("staff").delete().eq("id", body.staffId);
      if (error) throw error;
      return response({ ok: true }, 200, origin);
    }

    if (body?.action === "branch_create" || body?.action === "branch_update") {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      if (!branchManagementRoles.has(String(current.user.role ?? ""))) {
        return response({ error: "forbidden" }, 403, origin);
      }

      const name = branchName(body.branch?.name);
      if (!name) return response({ error: "invalid_branch_payload" }, 400, origin);
      const code = bookingApiCode(body.branch?.bookingApiCode);
      if (code === null) return response({ error: "invalid_booking_code" }, 400, origin);
      const active = body.branch?.bookingApiActive !== false;

      if (body.action === "branch_update") {
        if (typeof body.branchId !== "string" || body.branchId.length === 0) {
          return response({ error: "invalid_branch_payload" }, 400, origin);
        }
        // เช็ครหัสชนสาขาอื่นก่อนแตะชื่อ — ไม่งั้นชื่อเปลี่ยนใน DB แล้วแต่ตอบ 409 แอปโชว์ชื่อเดิมจนรีเฟรช
        if (code) {
          const { data: taken, error: takenError } = await supabase
            .from("booking_api_branches").select("branch_id").eq("code", code).neq("branch_id", body.branchId).maybeSingle();
          if (takenError) throw takenError;
          if (taken) return response({ error: "booking_code_in_use" }, 409, origin);
        }
        const { data, error } = await supabase.from("branches").update({ name }).eq("id", body.branchId).select().single();
        if (error) throw error;
        const booking = code === undefined
          ? await readBookingApiBranch(data.id)
          : await saveBookingApiBranch(data.id, code, active);
        if (booking === "in_use") return response({ error: "booking_code_in_use" }, 409, origin);
        return response({ branch: publicBranch(data, booking) }, 200, origin);
      }

      // เช็ครหัสซ้ำก่อนสร้างสาขา ไม่งั้นสาขาเกิดแล้วแต่รหัสไม่ติด ผู้ใช้เห็นแต่ "ไม่สำเร็จ" ทั้งที่สาขาโผล่ในรายการ
      if (code) {
        const { data: taken, error: takenError } = await supabase
          .from("booking_api_branches").select("branch_id").eq("code", code).maybeSingle();
        if (takenError) throw takenError;
        if (taken) return response({ error: "booking_code_in_use" }, 409, origin);
      }
      const { data, error } = await supabase.from("branches").insert({ name }).select().single();
      if (error) throw error;
      const booking = code ? await saveBookingApiBranch(data.id, code, active) : { code: "", active: false };
      if (booking === "in_use") return response({ error: "booking_code_in_use" }, 409, origin);
      return response({ branch: publicBranch(data, booking) }, 200, origin);
    }

    // รายการรหัส Booking API ของทุกสาขา (หน้า "จัดการสาขา" ใช้แสดงคอลัมน์และเติมค่าในฟอร์ม)
    if (body?.action === "branch_booking_list") {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      if (!branchManagementRoles.has(String(current.user.role ?? ""))) {
        return response({ error: "forbidden" }, 403, origin);
      }
      const { data, error } = await supabase.from("booking_api_branches").select("branch_id,code,active");
      if (error) throw error;
      return response({
        codes: (data ?? []).map((row) => ({ branchId: row.branch_id, code: row.code, active: row.active === true })),
      }, 200, origin);
    }

    if (body?.action === "branch_delete") {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      if (!branchManagementRoles.has(String(current.user.role ?? ""))) {
        return response({ error: "forbidden" }, 403, origin);
      }
      if (typeof body.branchId !== "string" || body.branchId.length === 0) {
        return response({ error: "invalid_branch_payload" }, 400, origin);
      }

      const { error } = await supabase.from("branches").delete().eq("id", body.branchId);
      if (error) {
        // 23503 = ยังมีคิว/ห้องผูกอยู่ (FK RESTRICT จาก 20260912150000) ไม่ใช่ระบบพัง
        // ต้องส่งรหัสที่หน้าจออ่านออก ไม่งั้นจะขึ้นเป็น "ลองอีกครั้ง" แล้วผู้ใช้กดวนไม่จบ
        if (String((error as { code?: string }).code ?? "") === "23503") {
          return response({ error: "branch_in_use" }, 409, origin);
        }
        throw error;
      }
      return response({ ok: true }, 200, origin);
    }

    if (typeof body?.action === "string" && body.action.startsWith("coupon_")) {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      const role = String(current.user.role ?? "");
      const staffId = String(current.user.id);

      // แคชเชีย/ผู้จัดการสาขาเห็นเบอร์ลูกค้าแค่ 4 ตัวท้าย (ชื่อยังเห็นเพื่อยืนยันตัวตนตอนตัด) — ส่วนแอดมินขึ้นไปเห็นเต็ม
      const maskPhones = role === "branch_manager" || role === "cashier";
      const maskCoupon = (c: Record<string, unknown> | null) => {
        if (!c || !maskPhones || typeof c.customerPhone !== "string") return c;
        const phone = c.customerPhone;
        return { ...c, customerPhone: phone.length > 4 ? `${"•".repeat(phone.length - 4)}${phone.slice(-4)}` : phone };
      };

      const fail = (error: { message?: string }) => {
        const code = String(error?.message ?? "");
        if (couponErrors.has(code)) return response({ error: code }, code === "coupon_not_found" || code === "redemption_not_found" || code === "batch_not_found" || code === "category_not_found" ? 404 : 409, origin);
        throw error;
      };

      // บันทึกประวัติการทำรายการ (ใครทำอะไร) — เรียกหลังรายการหลักสำเร็จแล้วเท่านั้น และไม่เคยทำให้รายการหลักพัง:
      // ถ้าเขียนบันทึกไม่ได้ แค่ log ลงคอนโซลของฟังก์ชัน (รายการหลักผ่านไปแล้ว)
      const audit = async (action: string, target: string, detail: Record<string, unknown>) => {
        try {
          const { error } = await supabase.rpc("coupon_audit_write_v1", {
            p_actor_staff_id: staffId, p_action: action, p_target: target, p_detail: detail,
          });
          if (error) console.error("coupon audit write failed", action, error.message);
        } catch (err) {
          console.error("coupon audit write failed", action, err instanceof Error ? err.message : err);
        }
      };

      if (body.action === "coupon_lookup") {
        if (!couponUseRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        const code = couponCode(body.code);
        if (!code) return response({ error: "invalid_coupon_payload" }, 400, origin);
        const { data, error } = await supabase.rpc("coupon_lookup_v1", { p_code: code });
        if (error) return fail(error);
        return response({ coupon: maskCoupon(data) }, 200, origin);
      }

      if (body.action === "coupon_batches") {
        if (!couponUseRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        const { data, error } = await supabase.rpc("coupon_batches_v1", {
          p_limit: Number.isInteger(body.limit) ? body.limit : 100,
          p_offset: Number.isInteger(body.offset) ? body.offset : 0,
        });
        if (error) return fail(error);
        return response(data, 200, origin);
      }

      if (body.action === "coupon_list") {
        if (!couponUseRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        const status = String(body.status ?? "all");
        if (!["all", "active", "used_up", "expired", "cancelled"].includes(status)) {
          return response({ error: "invalid_coupon_payload" }, 400, origin);
        }
        const { data, error } = await supabase.rpc("coupon_list_v1", {
          p_search: typeof body.search === "string" ? body.search.slice(0, 80) : null,
          p_status: status,
          p_limit: Number.isInteger(body.limit) ? body.limit : 50,
          p_offset: Number.isInteger(body.offset) ? body.offset : 0,
        });
        if (error) return fail(error);
        return response(maskPhones ? { ...data, coupons: (data.coupons ?? []).map(maskCoupon) } : data, 200, origin);
      }

      if (body.action === "coupon_redeem") {
        if (!couponUseRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        const code = couponCode(body.code);
        // แคชเชีย/ผู้จัดการสาขาตัดได้เฉพาะสาขาตัวเอง — บังคับฝั่งเซิร์ฟเวอร์ ไม่เชื่อสาขาที่เบราว์เซอร์ส่งมา
        const branchScoped = role === "branch_manager" || role === "cashier";
        const branchId = branchScoped ? String(current.user.branchId ?? "") : String(body.branchId ?? "");
        if (!code || !branchId) return response({ error: "invalid_coupon_payload" }, 400, origin);
        const { data, error } = await supabase.rpc("coupon_redeem_v1", {
          p_actor_staff_id: staffId, p_code: code, p_branch_id: branchId,
          p_note: typeof body.note === "string" ? body.note.slice(0, 200) : null,
        });
        if (error) return fail(error);
        return response({ coupon: maskCoupon(data) }, 200, origin);
      }

      if (body.action === "coupon_revert") {
        if (!couponRevertRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        if (typeof body.redemptionId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.redemptionId)) {
          return response({ error: "invalid_coupon_payload" }, 400, origin);
        }
        const { data, error } = await supabase.rpc("coupon_revert_v1", { p_actor_staff_id: staffId, p_redemption_id: body.redemptionId });
        if (error) return fail(error);
        return response({ coupon: maskCoupon(data) }, 200, origin);
      }

      if (body.action === "coupon_cancel") {
        if (!couponManageRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        const code = couponCode(body.code);
        if (!code) return response({ error: "invalid_coupon_payload" }, 400, origin);
        const { data, error } = await supabase.rpc("coupon_cancel_v1", { p_code: code, p_cancel: body.cancel !== false });
        if (error) return fail(error);
        await audit(body.cancel !== false ? "coupon_cancel" : "coupon_restore", code, { name: data?.name ?? null, price: data?.price ?? null });
        return response({ coupon: maskCoupon(data) }, 200, origin);
      }

      if (body.action === "coupon_cancel_batch") {
        if (!couponManageRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        if (typeof body.batchId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.batchId)) {
          return response({ error: "invalid_coupon_payload" }, 400, origin);
        }
        const { data, error } = await supabase.rpc("coupon_cancel_batch_v1", { p_batch_id: body.batchId, p_cancel: body.cancel !== false });
        if (error) return fail(error);
        await audit(body.cancel !== false ? "batch_cancel" : "batch_restore", "", { batchId: body.batchId, changed: data?.changed ?? null, usedKept: data?.usedKept ?? null });
        return response(data, 200, origin);
      }

      // แก้ข้อมูลทั้งล็อต (ล็อตที่ยังไม่มีใบไหนถูกใช้) รหัสไม่เปลี่ยน
      if (body.action === "coupon_batch_update") {
        if (!couponManageRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        if (typeof body.batchId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.batchId)) {
          return response({ error: "invalid_coupon_payload" }, 400, origin);
        }
        const g = body.batch;
        if (!g || typeof g !== "object" || Array.isArray(g)) return response({ error: "invalid_coupon_payload" }, 400, origin);
        const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
        const expiryDate = validDay(text(g.expiryDate, 10));
        if (!expiryDate) return response({ error: "invalid_expiry" }, 400, origin);
        const { data, error } = await supabase.rpc("coupon_batch_update_v1", {
          p_actor_staff_id: staffId, p_batch_id: body.batchId,
          p_name: text(g.name, 120), p_category: text(g.category, 60),
          p_price: Number(g.price ?? -1), p_expiry_date: expiryDate,
          p_note: text(g.note, 200) || null,
        });
        if (error) return fail(error);
        return response(data, 200, origin);
      }

      // ลบล็อตท้ายสุดของหมวดที่ยังไม่เคยถูกใช้ แล้วเลขรันถอยกลับ (ถาวร)
      if (body.action === "coupon_batch_delete") {
        if (!couponManageRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        if (typeof body.batchId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.batchId)) {
          return response({ error: "invalid_coupon_payload" }, 400, origin);
        }
        const { data, error } = await supabase.rpc("coupon_batch_delete_v1", { p_actor_staff_id: staffId, p_batch_id: body.batchId });
        if (error) return fail(error);
        return response(data, 200, origin);
      }

      // ประวัติการทำรายการ (อ่านอย่างเดียว): ระดับเดียวกับสถิติ
      if (body.action === "coupon_audit") {
        if (!couponStatsRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        const known = ["generate", "coupon_cancel", "coupon_restore", "batch_cancel", "batch_restore", "category_create", "category_update", "batch_update", "batch_delete", "redeem", "revert"];
        const action = body.auditAction == null || body.auditAction === "" ? null : String(body.auditAction);
        if (action !== null && !known.includes(action)) return response({ error: "invalid_coupon_payload" }, 400, origin);
        const limit = Number.isInteger(body.limit) ? Math.min(Math.max(body.limit, 1), 200) : 50;
        const offset = Number.isInteger(body.offset) ? Math.max(body.offset, 0) : 0;
        const { data, error } = await supabase.rpc("coupon_audit_v1", { p_limit: limit, p_offset: offset, p_action: action });
        if (error) return fail(error);
        return response(data, 200, origin);
      }

      if (body.action === "coupon_stats") {
        if (!couponStatsRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        const from = body.from == null ? null : validDay(body.from);
        const to = body.to == null ? null : validDay(body.to);
        if ((body.from != null && !from) || (body.to != null && !to)) return response({ error: "invalid_range" }, 400, origin);
        const { data, error } = await supabase.rpc("coupon_stats_v1", { p_from: from, p_to: to });
        if (error) return fail(error);
        return response({ stats: data }, 200, origin);
      }

      if (body.action === "coupon_categories") {
        if (!couponUseRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        const { data, error } = await supabase.rpc("coupon_categories_v1");
        if (error) return fail(error);
        return response({ categories: data }, 200, origin);
      }

      if (body.action === "coupon_category_save") {
        // เพิ่ม/แก้ชื่อ/เปิด-ปิดหมวดรหัส: ระดับเดียวกับการออกล็อต (ผู้ดูแลระบบ + หัวหน้าแอดมิน)
        if (!couponManageRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        const c = body.category;
        if (!c || typeof c !== "object" || Array.isArray(c) || typeof c.prefix !== "string" || typeof c.label !== "string") {
          return response({ error: "invalid_category" }, 400, origin);
        }
        const { data, error } = await supabase.rpc("coupon_category_save_v1", {
          p_prefix: c.prefix.slice(0, 10), p_label: c.label.slice(0, 120),
          p_active: typeof c.active === "boolean" ? c.active : null, p_create: c.create === true,
        });
        if (error) return fail(error);
        await audit(c.create === true ? "category_create" : "category_update", c.prefix.slice(0, 10).toUpperCase(), {
          label: c.label.slice(0, 120), active: typeof c.active === "boolean" ? c.active : null,
        });
        return response({ categories: data }, 200, origin);
      }

      if (body.action === "coupon_counters") {
        if (!couponManageRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        const { data, error } = await supabase.rpc("coupon_counters_v1");
        if (error) return fail(error);
        return response({ counters: data }, 200, origin);
      }

      if (body.action === "coupon_generate") {
        if (!couponManageRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        const g = body.batch;
        if (!g || typeof g !== "object" || Array.isArray(g)) return response({ error: "invalid_coupon_payload" }, 400, origin);
        const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
        const expiryDate = validDay(text(g.expiryDate, 10));
        if (!expiryDate) return response({ error: "invalid_expiry" }, 400, origin);
        const { data, error } = await supabase.rpc("coupon_generate_v1", {
          p_actor_staff_id: staffId,
          p_name: text(g.name, 120), p_category: text(g.category, 60),
          // คูปอง 1 ใบใช้ได้ 1 ครั้งเสมอ — ไม่รับค่าจากเบราว์เซอร์
          p_price: Number(g.price ?? 0), p_total_uses: 1,
          p_expiry_date: expiryDate, p_quantity: Number(g.quantity ?? 0),
          p_prefix: text(g.prefix, 12),
          p_customer_name: text(g.customerName, 120) || null,
          p_customer_phone: text(g.customerPhone, 30) || null,
          p_note: text(g.note, 200) || null,
          p_start_after: Number.isInteger(g.startAfter) ? g.startAfter : null,
        });
        if (error) return fail(error);
        await audit("generate", `${data?.firstCode ?? ""} – ${data?.lastCode ?? ""}`, {
          batchId: data?.batchId ?? null, count: data?.count ?? null, name: text(g.name, 120), price: Number(g.price ?? 0), expiryDate,
        });
        return response(data, 200, origin);
      }

      return response({ error: "invalid_coupon_payload" }, 400, origin);
    }

    if (typeof body?.action === "string" && body.action.startsWith("deposit_")) {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      const role = String(current.user.role ?? "");
      const staffId = String(current.user.id);
      // ผู้จัดการสาขา/แคชเชีย: เห็น/บันทึก/จองได้เฉพาะสาขาตัวเอง — ไม่เชื่อสาขาที่เบราว์เซอร์ส่งมา
      const branchScoped = role === "branch_manager" || role === "cashier";
      const ownBranch = branchScoped ? String(current.user.branchId ?? "") : null;
      if (branchScoped && !ownBranch) return response({ error: "forbidden" }, 403, origin);
      const fail = (error: { message?: string }) => {
        const code = String(error?.message ?? "");
        if (depositErrors.has(code)) {
          return response({ error: code }, code === "deposit_not_found" || code === "queue_not_found" ? 404 : code.startsWith("invalid_") ? 400 : 409, origin);
        }
        throw error;
      };

      if (body.action === "deposit_stats") {
        if (!depositUseRoles.has(role) && !depositAllStatsRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        const from = body.from == null ? null : validDay(body.from);
        const to = body.to == null ? null : validDay(body.to);
        if ((body.from != null && !from) || (body.to != null && !to) || (from && to && from > to)) return response({ error: "invalid_range" }, 400, origin);
        const all = depositAllStatsRoles.has(role);
        const statsArgs = {
          p_from: from, p_to: to,
          p_branch_id: all && isUuidValue(body.branchId) ? body.branchId : null,
          p_recorder: all ? null : staffId,
        };
        // cells = ยอดต่อ คน × สาขา × โปร (ดูแยกตามโปร/สาขา) — อ่านไม่ได้ก็ยังส่งยอดรายคนตามเดิม หน้าเว็บซ่อนปุ่มแยกเอง
        const [{ data, error }, breakdown] = await Promise.all([
          supabase.rpc("deposit_stats_v1", statsArgs),
          supabase.rpc("deposit_breakdown_v1", statsArgs),
        ]);
        if (error) return fail(error);
        if (breakdown.error) console.error("deposit_breakdown_v1 failed", breakdown.error.message);
        return response({ stats: data, cells: breakdown.error ? null : breakdown.data, scope: all ? "all" : "self" }, 200, origin);
      }

      if (!depositUseRoles.has(role) && !(body.action === "deposit_cancel" && depositCancelRoles.has(role))) {
        return response({ error: "forbidden" }, 403, origin);
      }

      if (body.action === "deposit_list") {
        const status = String(body.status ?? "all");
        const from = body.from == null || body.from === "" ? null : validDay(body.from);
        const to = body.to == null || body.to === "" ? null : validDay(body.to);
        if ((body.from && !from) || (body.to && !to)) return response({ error: "invalid_range" }, 400, origin);
        const branchId = ownBranch ?? (isUuidValue(body.branchId) ? body.branchId : null);
        const { data, error } = await supabase.rpc("deposit_list_v1", {
          p_branch_id: branchId,
          p_search: typeof body.search === "string" ? body.search.slice(0, 80) : null,
          p_status: status, p_from: from, p_to: to,
          p_limit: Number.isInteger(body.limit) ? body.limit : 50,
          p_offset: Number.isInteger(body.offset) ? body.offset : 0,
        });
        if (error) return fail(error);
        return response(data, 200, origin);
      }

      if (body.action === "deposit_create") {
        const d = body.deposit;
        if (!d || typeof d !== "object" || Array.isArray(d)) return response({ error: "invalid_deposit_payload" }, 400, origin);
        const branchId = ownBranch ?? (isUuidValue(d.branchId) ? d.branchId : "");
        if (!isUuidValue(branchId)) return response({ error: "invalid_branch" }, 400, origin);
        if (!isUuidValue(d.promoId)) return response({ error: "invalid_promo" }, 400, origin);
        const recordDate = validDay(d.recordDate);
        if (!recordDate) return response({ error: "invalid_date" }, 400, origin);
        const slip = decodeSlip(d.slipBase64);
        if (!slip) return response({ error: "invalid_slip" }, 400, origin);
        const path = `${recordDate.slice(0, 7)}/${crypto.randomUUID()}.${slip.ext}`;
        const { error: uploadError } = await supabase.storage.from("deposit-slips").upload(path, slip.bytes, { contentType: slip.type, upsert: false });
        if (uploadError) throw uploadError;
        const { data, error } = await supabase.rpc("deposit_create_v1", {
          p_actor_staff_id: staffId, p_branch_id: branchId,
          p_customer_name: String(d.customerName ?? "").slice(0, 200),
          p_customer_phone: String(d.customerPhone ?? "").slice(0, 30),
          p_promo_id: d.promoId, p_amount: Number(d.amount),
          p_record_date: recordDate,
          p_note: typeof d.note === "string" ? d.note.slice(0, 300) : null,
          p_slip_path: path,
        });
        if (error) {
          // บันทึกไม่ผ่าน = ไม่ทิ้งไฟล์สลิปกำพร้าไว้ใน bucket
          await supabase.storage.from("deposit-slips").remove([path]).catch(() => {});
          return fail(error);
        }
        return response({ deposit: data }, 200, origin);
      }

      if (body.action === "deposit_link") {
        if (!isUuidValue(body.depositId) || !isUuidValue(body.queueId)) return response({ error: "invalid_deposit_payload" }, 400, origin);
        const { data, error } = await supabase.rpc("deposit_link_v1", {
          p_actor_staff_id: staffId, p_deposit_id: body.depositId, p_queue_id: body.queueId, p_branch_id: ownBranch,
        });
        if (error) return fail(error);
        return response({ deposit: data }, 200, origin);
      }

      // แก้โปร/หัตถการที่เลือกผิด — เฉพาะโปร (ยอดโอนผูกกับค่าคอม จึงไม่ให้แก้) เก็บประวัติทุกครั้งในฐานข้อมูล
      if (body.action === "deposit_update_promo") {
        if (!isUuidValue(body.depositId)) return response({ error: "invalid_deposit_payload" }, 400, origin);
        if (!isUuidValue(body.promoId)) return response({ error: "invalid_promo" }, 400, origin);
        const { data, error } = await supabase.rpc("deposit_update_promo_v1", {
          p_actor_staff_id: staffId, p_deposit_id: body.depositId, p_promo_id: body.promoId, p_branch_id: ownBranch,
        });
        if (error) return fail(error);
        return response({ deposit: data }, 200, origin);
      }

      if (body.action === "deposit_cancel") {
        if (!depositCancelRoles.has(role)) return response({ error: "forbidden" }, 403, origin);
        if (!isUuidValue(body.depositId)) return response({ error: "invalid_deposit_payload" }, 400, origin);
        const { data, error } = await supabase.rpc("deposit_cancel_v1", {
          p_actor_staff_id: staffId, p_deposit_id: body.depositId,
          p_reason: typeof body.reason === "string" ? body.reason.slice(0, 200) : "",
        });
        if (error) return fail(error);
        return response({ deposit: data }, 200, origin);
      }

      if (body.action === "deposit_slip_url") {
        if (!isUuidValue(body.depositId)) return response({ error: "invalid_deposit_payload" }, 400, origin);
        const { data: path, error } = await supabase.rpc("deposit_slip_path_v1", { p_deposit_id: body.depositId, p_branch_id: ownBranch });
        if (error) return fail(error);
        if (!path) return response({ error: "deposit_not_found" }, 404, origin);
        const { data: signed, error: signError } = await supabase.storage.from("deposit-slips").createSignedUrl(String(path), 60);
        if (signError) throw signError;
        return response({ url: signed.signedUrl }, 200, origin);
      }

      // สลิปหลายใบ (PR แนบสลิปเพิ่ม 29 พ.ย. 2569) — ใบแรกยังอยู่ transfer_deposits.slip_path ตามเดิม
      // ใบที่ 2 เป็นต้นไปอยู่ transfer_deposit_slips รวมสูงสุด 5 ใบ; เติมสลิปไม่เปลี่ยนยอดโอน
      if (body.action === "deposit_slip_urls") {
        if (!isUuidValue(body.depositId)) return response({ error: "invalid_deposit_payload" }, 400, origin);
        const { data: info, error } = await supabase.rpc("deposit_slip_paths_v1", { p_deposit_id: body.depositId, p_branch_id: ownBranch });
        if (error) return fail(error);
        const paths = Array.isArray(info?.paths) ? info.paths.map(String) : [];
        if (paths.length === 0) return response({ error: "deposit_not_found" }, 404, origin);
        const { data: signed, error: signError } = await supabase.storage.from("deposit-slips").createSignedUrls(paths, 60);
        if (signError) throw signError;
        return response({ urls: (signed ?? []).map((s) => s.signedUrl ?? null), cancelled: info?.cancelled === true }, 200, origin);
      }

      if (body.action === "deposit_slip_add") {
        if (!isUuidValue(body.depositId)) return response({ error: "invalid_deposit_payload" }, 400, origin);
        const slip = decodeSlip(body.slipBase64);
        if (!slip) return response({ error: "invalid_slip" }, 400, origin);
        const month = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 7);
        const path = `${month}/${crypto.randomUUID()}.${slip.ext}`;
        const { error: uploadError } = await supabase.storage.from("deposit-slips").upload(path, slip.bytes, { contentType: slip.type, upsert: false });
        if (uploadError) throw uploadError;
        const { data, error } = await supabase.rpc("deposit_slip_add_v1", {
          p_actor_staff_id: staffId, p_deposit_id: body.depositId, p_branch_id: ownBranch, p_slip_path: path,
        });
        if (error) {
          await supabase.storage.from("deposit-slips").remove([path]).catch(() => {});
          return fail(error);
        }
        return response({ slipCount: Number(data?.slipCount ?? 0) }, 200, origin);
      }

      return response({ error: "invalid_deposit_payload" }, 400, origin);
    }

    if (body?.action === "online_booking_settings" || body?.action === "online_booking_save") {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      if (!onlineBookingRoles.has(String(current.user.role ?? ""))) return response({ error: "forbidden" }, 403, origin);

      if (body.action === "online_booking_save") {
        const isUuid = (v: unknown) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
        const branches = Array.isArray(body.branches) ? body.branches : null;
        const promoIds = Array.isArray(body.promoIds) ? body.promoIds : null;
        if (!branches || !promoIds || promoIds.length > MAX_ONLINE_PROMOS
          || !branches.every((b: Record<string, unknown>) => b && isUuid(b.branchId) && typeof b.active === "boolean")
          || !promoIds.every(isUuid)) {
          return response({ error: "invalid_online_booking_payload" }, 400, origin);
        }
        // สาขา: ส่งมาเฉพาะสาขาที่แก้ (upsert ทีละแถว) — สาขาที่ไม่ได้ส่งมาไม่ถูกแตะ
        if (branches.length > 0) {
          const { error } = await supabase.from("online_booking_branches").upsert(
            branches.map((b: Record<string, unknown>) => ({ branch_id: b.branchId, active: b.active, updated_at: new Date().toISOString() })),
            { onConflict: "branch_id" },
          );
          if (error) throw error;
        }
        // บริการ: ส่งมาทั้งรายการ = รายการใหม่ทั้งหมด (เพิ่มที่ขาด ลบที่ไม่อยู่ในรายการ)
        const wanted = [...new Set(promoIds as string[])];
        const { data: existing, error: readError } = await supabase.from("online_booking_promos").select("promo_id");
        if (readError) throw readError;
        const have = new Set((existing ?? []).map((row) => String(row.promo_id)));
        const toAdd = wanted.filter((id) => !have.has(id));
        const toRemove = [...have].filter((id) => !wanted.includes(id));
        if (toAdd.length > 0) {
          const { error } = await supabase.from("online_booking_promos").insert(toAdd.map((id) => ({ promo_id: id })));
          if (error) throw error;
        }
        if (toRemove.length > 0) {
          const { error } = await supabase.from("online_booking_promos").delete().in("promo_id", toRemove);
          if (error) throw error;
        }
      }

      const [{ data: branchRows, error: branchError }, { data: promoRows, error: promoError }] = await Promise.all([
        supabase.from("online_booking_branches").select("branch_id,active"),
        supabase.from("online_booking_promos").select("promo_id"),
      ]);
      if (branchError) throw branchError;
      if (promoError) throw promoError;
      return response({
        branches: (branchRows ?? []).map((row) => ({ branchId: row.branch_id, active: row.active === true })),
        promoIds: (promoRows ?? []).map((row) => row.promo_id),
      }, 200, origin);
    }

    if (body?.action === "queue_source_page_save") {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      if (!queueSourcePageRoles.has(String(current.user.role ?? ""))) return response({ error: "forbidden" }, 403, origin);
      const page = body.page ?? {};
      const name = typeof page.name === "string" ? page.name.trim() : "";
      if (!queueSourcePageChannels.has(page.channel) || !name || name.length > 120 || typeof page.active !== "boolean"
        || (page.branchId && !uuidPattern.test(String(page.branchId))) || (page.id && !uuidPattern.test(String(page.id)))) {
        return response({ error: "invalid_page_payload" }, 400, origin);
      }
      const row = { channel: page.channel, name, branch_id: page.branchId || null, active: page.active, updated_at: new Date().toISOString() };
      const query = page.id
        ? supabase.from("queue_source_pages").update(row).eq("id", page.id)
        : supabase.from("queue_source_pages").insert(row);
      const { data, error } = await query.select("id,channel,name,branch_id,active").single();
      if (error?.code === "23505") return response({ error: "duplicate_page" }, 409, origin);
      if (error) throw error;
      return response({ page: data }, 200, origin);
    }

    if (body?.action === "session") {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      return response({ user: current.user, expiresAt: current.session.expires_at }, 200, origin);
    }

    if (body?.action === "logout") {
      if (typeof body.token === "string") {
        const tokenHash = await sha256(body.token);
        await supabase.from("app_sessions").update({ revoked_at: new Date().toISOString() }).eq("token_hash", tokenHash);
      }
      return response({ ok: true }, 200, origin);
    }

    if (body?.action === "create_queue_v1") {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      if (!authenticatedRoles.has(String(current.user.role ?? ""))) {
        return response({ error: "forbidden" }, 403, origin);
      }
      if (typeof body.requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.requestId) || !body.queue || typeof body.queue !== "object" || Array.isArray(body.queue)) {
        return response({ error: "invalid_queue_payload" }, 400, origin);
      }

      const { data, error } = await supabase.rpc("create_queue_v1", {
        p_actor_staff_id: current.user.id,
        p_actor_session_id: current.session.id,
        p_request_id: body.requestId,
        p_payload: body.queue,
      });
      if (error) {
        const errorCode = String(error.message ?? "");
        if (queueCreateErrors.has(errorCode)) {
          const status = errorCode === "room_conflict" ? 409 : errorCode.endsWith("forbidden") || errorCode === "forbidden" ? 403 : 400;
          return response({ error: errorCode }, status, origin);
        }
        throw error;
      }
      // ช่องทาง/เพจ (20261229120000) เขียนตามหลัง ไม่แก้ create_queue_v1 — ล้มแล้วคิวยังอยู่ ห้ามตอบว่าบันทึกไม่สำเร็จ
      const source = queueSourcePatch(body.queue);
      if (source && data?.id && !data.source_channel) {
        const { data: patched, error: sourceSaveError } = await supabase.from("queues").update(source).eq("id", data.id).select().single();
        if (sourceSaveError) console.error("queue source save failed", sourceSaveError.message);
        else return response({ queue: patched }, 200, origin);
      }
      return response({ queue: data }, 200, origin);
    }

    if (body?.action === "client_diagnostics") {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      if (!observabilityEnabled) return response({ enabled: false, accepted: 0 }, 200, origin);

      const events = Array.isArray(body.events) ? body.events.slice(0, 20) : [];
      const safeEvents = events.map(sanitizeDiagnostic).filter((event): event is Record<string, unknown> => Boolean(event));
      if (safeEvents.length > 0) {
        const { error } = await supabase.from("client_diagnostics").insert(safeEvents);
        if (error) throw error;
      }
      return response({ enabled: true, accepted: safeEvents.length }, 200, origin);
    }

    if (body?.action === "release_status") {
      const current = await findSession(body.token);
      if (!current) return response({ error: "invalid_session" }, 401, origin);
      const refreshRequired = controlledRefreshEnabled
        && validRelease(requiredClientRelease)
        && validRelease(body.release)
        && body.release !== requiredClientRelease;
      return response({ refreshRequired }, 200, origin);
    }

    if (body?.action !== "login" || typeof body.staffId !== "string" || !/^\d{4}$/.test(body.pin ?? "")) {
      return response({ error: "invalid_credentials" }, 401, origin);
    }

    const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    const attemptKey = await sha256(`${body.staffId}:${clientIp}`);
    const { data: attempt } = await supabase.from("app_login_attempts").select("failures,locked_until").eq("identifier_hash", attemptKey).maybeSingle();
    if (attempt?.locked_until && new Date(attempt.locked_until) > new Date()) return response({ error: "try_later" }, 429, origin);

    const { data: staff, error } = await supabase.from("staff").select("id,name,nickname,branch_id,role,active,pin").eq("id", body.staffId).maybeSingle();
    if (error) throw error;
    if (!staff || !staff.active || !constantTimeEqual(String(staff.pin ?? ""), body.pin)) {
      const failures = (attempt?.failures ?? 0) + 1;
      const lockedUntil = failures >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      await supabase.from("app_login_attempts").upsert({ identifier_hash: attemptKey, failures, locked_until: lockedUntil, updated_at: new Date().toISOString() });
      return response({ error: "invalid_credentials" }, 401, origin);
    }

    await supabase.from("app_login_attempts").delete().eq("identifier_hash", attemptKey);
    const session = await createSession(staff.id);
    return response({ user: publicStaff(staff), session }, 200, origin);
  } catch (error) {
    console.error("staff-session error", error);
    return response({ error: "service_unavailable" }, 500, origin);
  }
});
