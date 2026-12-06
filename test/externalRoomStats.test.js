import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// API ภายนอกตัวใหม่ external-room-stats: ต้องปลอดภัยเท่า external-queue-stats และไม่แตะของเดิม
const fn = readFileSync(
  new URL("../supabase/functions/external-room-stats/index.ts", import.meta.url),
  "utf8"
);
const fnCode = fn.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const sql = readFileSync(
  new URL("../supabase/migrations/20261206120000_external_room_stats.sql", import.meta.url),
  "utf8"
);
const sqlCode = sql.replace(/--.*$/gm, "");
// migration ล่าสุดของฟังก์ชันนี้ (create or replace ทับตัวแรก) — เปลี่ยนแค่เพดานช่วงวันที่
const sqlLatest = readFileSync(
  new URL("../supabase/migrations/20261206130000_external_room_stats_14_days.sql", import.meta.url),
  "utf8"
);
const sqlLatestCode = sqlLatest.replace(/--.*$/gm, "");

const FORBIDDEN_COLUMNS = ["name", "phone", "note", "status_note", "price", "recorded_by", "id"];

test("SQL ไม่อ่านคอลัมน์ข้อมูลส่วนบุคคลหรือ id ของคิว", () => {
  for (const column of FORBIDDEN_COLUMNS) {
    assert.ok(!new RegExp(`\\bq\\.${column}\\b`).test(sqlCode), `ต้องไม่อ่าน queues.${column}`);
  }
});

test("migration สร้างฟังก์ชันใหม่ตัวเดียว ไม่แก้ฟังก์ชันหรือตารางเดิม", () => {
  const created = sqlCode.match(/create or replace function public\.(\w+)/g) || [];
  assert.deepEqual(created, ["create or replace function public.external_room_stats"]);
  assert.ok(!/\balter\s+table\b/i.test(sqlCode), "ห้าม alter table");
  assert.ok(!/\b(insert|update|delete)\s+(into|from)?\s*public\./i.test(sqlCode), "ห้ามเขียนข้อมูล");
  assert.ok(!/external_queue_stats/.test(sqlCode), "ต้องไม่แตะ external_queue_stats ที่แดชบอร์ด CEO ใช้");
  assert.match(sqlCode, /\bstable\b/);
});

test("RPC เป็น security definer ล็อก search_path และให้สิทธิ์เฉพาะ service_role", () => {
  assert.match(sql, /security definer/);
  assert.match(sql, /set search_path = ''/);
  for (const role of ["public", "anon", "authenticated"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.external_room_stats\\(date, date\\) from ${role};`));
  }
  assert.match(sql, /grant execute on function public\.external_room_stats\(date, date\) to service_role;/);
});

test("SQL ตัวล่าสุดกันช่วงเกิน 14 วันเอง ไม่พึ่ง Edge Function อย่างเดียว", () => {
  assert.match(sqlLatestCode, /p_until - p_since <= 13/);
  assert.ok(!/p_until - p_since <= 30/.test(sqlLatestCode));
  assert.match(sqlLatestCode, /'range_invalid'/);
});

test("migration เพดาน 14 วันเปลี่ยนแค่ตัวเลขเพดาน ตรรกะอื่นเหมือนตัวแรกทุกบรรทัด", () => {
  const body = (code) => code.slice(code.indexOf("create or replace function")).replace(/\s+/g, " ").trim();
  const first = body(sqlCode).replace(/<= 30/g, "<= 13").replace(/> 30/g, "> 13");
  assert.equal(body(sqlLatestCode), first);
});

test("กติกาความจุตรงกับหน้าคิวว่าง (capacity.js)", () => {
  // ห้องไม่ได้ตั้งเวลา = 132..240 และห้องที่ไม่ใช่ M/N นับเป็น T
  assert.match(sqlCode, /coalesce\(r\.open_block, 132\)/);
  assert.match(sqlCode, /coalesce\(r\.close_block, 240\)/);
  assert.match(sqlCode, /case when r\.type in \('M', 'N'\) then r\.type else 'T' end/);
  // สถานะที่ไม่ครองเวลา ตรงกับ INACTIVE_STATUSES
  assert.match(sqlCode, /qs\.status not in \('cancelled', 'no_show', 'rescheduled'\)/);
  // ระยะเวลาคิวสูตรเดียวกับทุกที่
  assert.match(sqlCode, /coalesce\(q\.duration_blocks, p\.blocks, 1\)/);
  // ห้องที่ไม่มีกฎเลย (แถวว่างจาก left join) ต้องไม่ถูกนับว่าปิดทั้งวัน — บั๊กนี้เคยทำให้ความจุเป็นศูนย์
  assert.match(sqlCode, /bool_or\(ru\.room_id is not null and ru\.available is not true and ru\.start_block is null\)/);
});

test("Edge Function ใช้คีย์และการตรวจแบบเดียวกับ external-queue-stats", () => {
  assert.match(fn, /const MIN_KEY_LENGTH = 32;/);
  assert.match(fn, /QLASS_EXTERNAL_API_KEY/);
  assert.match(fn, /constantTimeEqual\(token, externalApiKey\)/);
  assert.match(fn, /if \(!externalApiKeyReady\) return response\(\{ error: "external_api_not_configured" \}, 503\);/);
  assert.ok(!/Access-Control-Allow-Origin/.test(fnCode));
});

test("Edge Function รับเฉพาะ GET จำกัด 14 วัน อ่านอย่างเดียว และไม่ส่ง error ดิบ", () => {
  assert.match(fn, /if \(req\.method !== "GET"\) return response\(\{ error: "method_not_allowed" \}, 405\);/);
  assert.match(fn, /const MAX_RANGE_DAYS = 14;/);
  assert.match(fn, /supabase\.rpc\("external_room_stats"/);
  for (const write of [".insert(", ".update(", ".upsert(", ".delete("]) assert.ok(!fnCode.includes(write));
  assert.match(fn, /return response\(\{ error: "query_failed" \}, 500\);/);
});
