import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// ดัชนีคิวรอ (21 ธ.ค. 2569): ไม่มีดัชนี = โหลดรายชื่อคิวรอต้องไล่ทั้งตาราง queues แล้วโดนตัดที่ 3 วินาที
const sql = readFileSync(new URL("../supabase/migrations/20261221120000_queues_waiting_queue_index.sql", import.meta.url), "utf8");
const service = readFileSync(new URL("../src/utils/supabaseService.js", import.meta.url), "utf8");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

test("migration สร้างดัชนี partial ของคิวรอแบบ idempotent", () => {
  assert.match(code, /create index if not exists idx_queues_waiting_queue_id on public\.queues \(id\) where status = 'waiting_queue';/i);
});

test("ไม่มี CONCURRENTLY ในคำสั่งจริง และไม่มีคำสั่งอื่นแอบมาด้วย", () => {
  assert.ok(!/concurrently/i.test(code));
  const statements = code.split(";").map((s) => s.trim()).filter(Boolean);
  assert.equal(statements.length, 1);
});

test("เอกสารในไฟล์ระบุวิธีสร้างบนโปรดักชัน วิธีเช็คดัชนีเสีย และวิธีถอย", () => {
  assert.match(sql, /CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_queues_waiting_queue_id ON public\.queues \(id\) WHERE status = 'waiting_queue';/);
  assert.match(sql, /indisvalid/);
  assert.match(sql, /DROP INDEX CONCURRENTLY IF EXISTS public\.idx_queues_waiting_queue_id/);
});

test("คำขอคิวรอในแอปยังเป็นรูปที่ดัชนีนี้รองรับ (status = waiting_queue เรียงตาม id)", () => {
  const fn = service.slice(service.indexOf("export async function fetchWaitingQueues"));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  assert.match(body, /\.eq\("status", "waiting_queue"\)/);
  assert.match(body, /\.order\("id", \{ ascending: true \}\)/);
});
