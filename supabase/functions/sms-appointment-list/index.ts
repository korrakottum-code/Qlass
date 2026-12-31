import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/**
 * API ภายนอก: รายชื่อลูกค้าที่มีนัด วันนี้ / พรุ่งนี้ ให้ทีมส่ง SMS ยืนยันนัด — อ่านอย่างเดียว
 *
 * GET /functions/v1/sms-appointment-list?day=today      (ทีมเรียกตอน 10:00)
 * GET /functions/v1/sms-appointment-list?day=tomorrow   (ทีมเรียกตอน 17:00)
 * Header: Authorization: Bearer <QLASS_SMS_API_KEY>
 *
 * - คีย์แยกจาก API สถิติ (QLASS_EXTERNAL_API_KEY ไม่มีข้อมูลลูกค้า) ถ้าคีย์ซ้ำกับคีย์อื่นถือว่ายังไม่ได้ตั้ง
 *   ลบ secret QLASS_SMS_API_KEY = ปิดช่องนี้ทันที
 * - server-to-server: ไม่มี CORS
 * - ส่งแค่ ชื่อ เบอร์ สาขา เวลา หัตถการ สถานะ — เลือกคอลัมน์ใน SQL public.sms_appointment_list_v1
 * - ดูได้แค่วันนี้กับพรุ่งนี้ (เวลาไทย), 60 ครั้ง/ชม. — กันทั้งที่นี่และใน SQL
 * - deploy ด้วย --no-verify-jwt เพราะตรวจคีย์เอง
 */

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("QLASS_SUPABASE_SECRET_KEY")
  ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const MIN_KEY_LENGTH = 32;
const apiKey = (Deno.env.get("QLASS_SMS_API_KEY") ?? "").trim();
// คีย์ของช่องอื่น — ห้ามใช้คีย์เดียวกัน ไม่งั้นคนที่ถือคีย์สถิติจะได้รายชื่อลูกค้าไปด้วย
const otherKeys = [
  Deno.env.get("QLASS_EXTERNAL_API_KEY"),
  Deno.env.get("QLASS_DEPOSIT_STATS_API_KEY"),
  Deno.env.get("QLASS_BOOKING_API_KEY"),
  Deno.env.get("QLASS_BOOKING_API_SANDBOX_KEY"),
].map((key) => (key ?? "").trim()).filter((key) => key.length > 0);
const apiKeyReady = apiKey.length >= MIN_KEY_LENGTH && !otherKeys.includes(apiKey);

const ALLOWED_DAYS = ["today", "tomorrow"];

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const jsonHeaders = { "Content-Type": "application/json", "Cache-Control": "private, no-store" };

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let result = 0;
  for (let i = 0; i < left.length; i += 1) result |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return result === 0;
}

function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

const SQL_ERRORS: Record<string, [number, string]> = {
  rate_limited: [429, "rate_limited"],
  invalid_day: [400, "invalid_day"],
};

Deno.serve(async (req) => {
  if (req.method !== "GET") return response({ error: "method_not_allowed" }, 405);
  if (!apiKeyReady) return response({ error: "api_not_configured" }, 503);

  const token = bearerToken(req);
  if (!token || !constantTimeEqual(token, apiKey)) return response({ error: "unauthorized" }, 401);

  const day = new URL(req.url).searchParams.get("day") ?? "";
  if (!ALLOWED_DAYS.includes(day)) {
    return response({ error: "invalid_day", detail: "ใส่ day=today (นัดวันนี้) หรือ day=tomorrow (นัดพรุ่งนี้)" }, 400);
  }

  const { data, error } = await supabase.rpc("sms_appointment_list_v1", { p_day: day });
  if (error) {
    const known = Object.keys(SQL_ERRORS).find((code) => (error.message ?? "").includes(code));
    if (known) {
      const [status, code] = SQL_ERRORS[known];
      return response({ error: code }, status);
    }
    console.error("[sms-appointment-list] rpc failed:", error.message);
    return response({ error: "query_failed" }, 500);
  }

  return response({ ...data, asOf: new Date().toISOString() });
});
