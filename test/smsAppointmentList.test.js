import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const fn = readFileSync(
  new URL("../supabase/functions/sms-appointment-list/index.ts", import.meta.url),
  "utf8"
);
const fnCode = fn.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const sql = readFileSync(
  new URL("../supabase/migrations/20261228120000_sms_appointment_list.sql", import.meta.url),
  "utf8"
);
const sqlCode = sql.replace(/^\s*--.*$/gm, "");

// ชื่อ + เบอร์ส่งได้ (เจ้าของสั่ง เพื่อส่ง SMS ยืนยันนัด) แต่ราคา หมายเหตุ และข้อมูลพนักงานยังห้ามออก
const FORBIDDEN = ["price", "effective_price", "note", "status_note", "recorded_by", "recorded_note", "customer_type", "room_id", "promo_id", "request_id"];

test("SMS: ส่งชื่อ เบอร์ สาขา เวลา หัตถการ สถานะ เท่านั้น", () => {
  for (const column of FORBIDDEN) {
    assert.ok(!new RegExp(`q\\.${column}\\b`).test(sqlCode), `ต้องไม่อ่าน queues.${column}`);
  }
  assert.ok(!/q\.\*/.test(sqlCode), "ห้าม select q.*");
  assert.ok(!/'(id|queueId|branchId|procedureId|staffId)'/.test(sqlCode), "ต้องไม่ส่ง id ใด ๆ");
  for (const key of ["name", "phone", "branchName", "time", "appointments", "procedure", "status"]) {
    assert.match(sqlCode, new RegExp(`'${key}',`), `ต้องมีช่อง ${key}`);
  }
});

test("SMS: เอาเฉพาะนัดที่ยังต้องมา ไม่เอาคิวที่ถูกเก็บ", () => {
  assert.match(sqlCode, /q\.status in \('pending', 'follow1', 'follow2', 'follow3', 'confirmed', 'rescheduled_in'\)/);
  for (const status of ["cancelled", "no_show", "rescheduled", "done", "waiting_queue"]) {
    assert.ok(!sqlCode.includes(`'${status}'`), `ต้องไม่เลือกสถานะ ${status}`);
  }
  assert.match(sqlCode, /q\.archived_at is null/);
  assert.match(sqlCode, /where q\.date = v_date/);
});

test("SMS: ดูได้แค่วันนี้/พรุ่งนี้ตามเวลาไทย และจำกัดครั้งต่อชั่วโมง", () => {
  assert.match(sqlCode, /v_today date := \(now\(\) at time zone 'Asia\/Bangkok'\)::date;/);
  assert.match(sqlCode, /if p_day = 'today' then\s+v_date := v_today;/);
  assert.match(sqlCode, /elsif p_day = 'tomorrow' then\s+v_date := v_today \+ 1;/);
  assert.match(sqlCode, /raise exception 'invalid_day'/);
  assert.match(sqlCode, /sms_appointment_list_calls where at > now\(\) - interval '1 hour'\) >= 60/);
});

test("SMS: ตัดเบอร์ที่ไม่ใช่มือถือ และรวมคิวของคนเดียวกันเป็น 1 รายการ", () => {
  assert.match(sqlCode, /regexp_replace\(coalesce\(q\.phone, ''\), '\\D', '', 'g'\)/);
  assert.match(sqlCode, /'\^66\[689\]\[0-9\]\{8\}\$'/);
  assert.match(sqlCode, /n\.phone_norm ~ '\^0\[689\]\[0-9\]\{8\}\$' and n\.phone_norm !~ '\^0\[689\]\(\[0-9\]\)\\1\{7\}\$'/);
  assert.match(sqlCode, /where c\.phone_ok/);
  assert.match(sqlCode, /'invalidPhone', \(select count\(\*\) from checked c where not c\.phone_ok\)/);
  assert.match(sqlCode, /group by i\.phone_norm, i\.branch_id/);
});

test("SMS: RPC และตารางบันทึกการเรียก เปิดเฉพาะ service_role", () => {
  assert.match(sql, /security definer/);
  assert.match(sql, /set search_path = ''/);
  for (const role of ["public", "anon", "authenticated"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.sms_appointment_list_v1\\(text\\) from ${role};`));
  }
  assert.match(sql, /grant execute on function public\.sms_appointment_list_v1\(text\) to service_role;/);
  assert.match(sql, /alter table public\.sms_appointment_list_calls enable row level security;/);
  assert.match(sql, /revoke all on table public\.sms_appointment_list_calls from public, anon, authenticated;/);
});

test("SMS: คีย์ของตัวเอง ≥32 ตัว ห้ามซ้ำคีย์ช่องอื่น และ fail closed", () => {
  assert.match(fn, /Deno\.env\.get\("QLASS_SMS_API_KEY"\)/);
  for (const other of ["QLASS_EXTERNAL_API_KEY", "QLASS_DEPOSIT_STATS_API_KEY", "QLASS_BOOKING_API_KEY", "QLASS_BOOKING_API_SANDBOX_KEY"]) {
    assert.match(fn, new RegExp(`Deno\\.env\\.get\\("${other}"\\)`), `ต้องเทียบกับ ${other}`);
  }
  assert.match(fn, /apiKey\.length >= MIN_KEY_LENGTH && !otherKeys\.includes\(apiKey\)/);
  assert.match(fn, /if \(!apiKeyReady\) return response\(\{ error: "api_not_configured" \}, 503\);/);
  assert.match(fn, /constantTimeEqual\(token, apiKey\)/);
});

test("SMS: อ่านอย่างเดียว server-to-server เรียกแค่ RPC รายชื่อนัด", () => {
  assert.match(fn, /if \(req\.method !== "GET"\) return response\(\{ error: "method_not_allowed" \}, 405\);/);
  assert.ok(!/Access-Control-Allow-Origin/.test(fnCode));
  for (const write of [".insert(", ".update(", ".upsert(", ".delete(", ".from("]) {
    assert.ok(!fnCode.includes(write), `ต้องไม่มี ${write}`);
  }
  assert.match(fn, /supabase\.rpc\("sms_appointment_list_v1"/);
  assert.match(fn, /const ALLOWED_DAYS = \["today", "tomorrow"\];/);
  assert.ok(!/error: error\.message/.test(fnCode));
});
