import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sourceError, sourceColumns, mapSourceRow, pagesForChannel, pageSelection, sourceLabel, channelOptions, UNLISTED_PAGE, SOURCE_CHANNELS, PAGE_CHANNELS, QUEUE_SOURCE_ENABLED } from "../src/utils/queueSource.js";
import { buildServerQueuePayload } from "../src/utils/queueCreateGate.js";
import { buildRescheduledQueue } from "../src/utils/rescheduleQueue.js";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const app = read("../src/App.jsx");
const migration = read("../supabase/migrations/20261229120000_queue_source_channel.sql");
const edge = read("../supabase/functions/staff-session/index.ts");
const PAGES = [
  { id: "a", channel: "facebook", name: "ก", branchId: "b2", active: true },
  { id: "b", channel: "facebook", name: "ข", branchId: "b1", active: true },
  { id: "c", channel: "line", name: "ปิดแล้ว", branchId: "b1", active: false },
];

test("ปิดสวิตช์ (ค่าเริ่มต้น): ไม่ตรวจ ไม่ส่งคอลัมน์ใหม่ — ลงคิวเหมือนเดิมแม้ migration ยังไม่ขึ้น", () => {
  assert.equal(QUEUE_SOURCE_ENABLED, false);
  assert.equal(sourceError({}, PAGES), null);
  assert.deepEqual(sourceColumns({ sourceChannel: "facebook" }), {});
  assert.ok(!("source_channel" in buildServerQueuePayload({ sourceChannel: "facebook" })));
});

test("คิวใหม่ต้องมีช่องทาง และเพจเมื่อช่องทางนั้นมีเพจที่เปิดใช้", () => {
  assert.match(sourceError({}, PAGES, true), /ช่องทาง/);
  assert.match(sourceError({ sourceChannel: "facebook" }, PAGES, true), /ชื่อเพจ/);
  assert.equal(sourceError({ sourceChannel: "facebook", sourcePageId: "a" }, PAGES, true), null);
  assert.equal(sourceError({ sourceChannel: "phone" }, PAGES, true), null);
});

test("ไม่มีเพจให้เลือก / รายชื่อโหลดไม่ขึ้น / เพจไม่มีในรายการ ต้องลงคิวได้", () => {
  assert.equal(sourceError({ sourceChannel: "line" }, PAGES, true), null);
  assert.equal(sourceError({ sourceChannel: "facebook" }, [], true), null);
  assert.equal(sourceError({ sourceChannel: "facebook", ...pageSelection(UNLISTED_PAGE, PAGES) }, PAGES, true), null);
});

test("เพจของสาขาที่เลือกขึ้นก่อน และไม่มีเพจที่ปิดใช้", () => {
  const pages = [...PAGES, { id: "g", channel: "facebook", name: "เลเซอร์กำจัดขน", branchId: "", active: true }];
  const ids = (branchId) => Object.values(pagesForChannel(pages, "facebook", branchId)).map((l) => l.map((p) => p.id));
  assert.deepEqual(ids("b1"), [["b"], ["g"], ["a"]]); // สาขานี้ → เพจกลาง → สาขาอื่น
  assert.deepEqual(ids(""), [[], ["g"], ["a", "b"]]); // ยังไม่เลือกสาขา: ทุกเพจต้องยังเห็นครบ
  assert.deepEqual(pagesForChannel(PAGES, "line", "b1"), { own: [], shared: [], others: [] });
});

test("LINE ไม่แยกสาขา: มีบัญชีกลาง 2 บัญชี และต้องเลือกบัญชี", () => {
  assert.match(migration, /values \('line', 'Class ธรรมดา'\), \('line', 'Class Go'\)/);
  const line = [{ id: "l1", channel: "line", name: "Class Go", branchId: "", active: true }];
  assert.match(sourceError({ sourceChannel: "line" }, line, true), /บัญชี LINE/);
  assert.equal(sourceError({ sourceChannel: "line", ...pageSelection("l1", line) }, line, true), null);
});

test("ผู้เรียกที่ไม่รู้จักช่องนี้ต้องไม่ล้างค่าเดิม", () => {
  assert.deepEqual(sourceColumns({ name: "x" }, true), {});
  assert.deepEqual(sourceColumns({ sourceChannel: "" }, true), { source_channel: null, source_page_id: null, source_page_name: null });
});

test("เลื่อนนัดแล้วช่องทาง/เพจตามไปด้วย", () => {
  const q = { id: "1", date: "2026-12-29", timeBlock: 140, ...mapSourceRow({ source_channel: "facebook", source_page_id: "a", source_page_name: "ก" }) };
  const moved = buildRescheduledQueue(q, { date: "2026-12-30", timeBlock: 150 }, "2026-12-28");
  assert.equal(sourceLabel(moved), "Facebook · ก");
});

test("จองออนไลน์: พนักงานเลือกเองไม่ได้ แต่คิวเดิมต้องเห็นค่า", () => {
  assert.ok(!SOURCE_CHANNELS.some((c) => c.value === "online"));
  assert.ok(channelOptions("online").some((c) => c.value === "online"));
  assert.equal(sourceLabel({ sourceChannel: "online" }), "จองออนไลน์");
  assert.equal(sourceLabel({}), "");
});

test("ทั้งหน้าบันทึกคิวและ Timeline ตรวจ และการแก้คิวเดิมไม่บังคับ", () => {
  assert.match(app, /editingQueueId \? null : sourceError\(form, sourcePages\)/);
  assert.match(app, /sourceError\(bookingForm, sourcePages\)/);
});

test("รายชื่อช่องทางตรงกันทุกชั้น", () => {
  const pageValues = PAGE_CHANNELS.map((c) => c.value);
  const list = (src, re) => [...src.match(re)[1].matchAll(/['"](\w+)['"]/g)].map((m) => m[1]);
  assert.deepEqual(list(migration, /channel in \(([^)]*)\)/), pageValues);
  assert.deepEqual(list(edge, /queueSourcePageChannels = new Set\(\[([^\]]*)\]/), pageValues);
  assert.deepEqual([...pageValues, ...list(edge, /\.\.\.queueSourcePageChannels,([^\]]*)\]/)], SOURCE_CHANNELS.map((c) => c.value));
});

test("migration เพิ่มอย่างเดียว ไม่เขียนแถวเก่า และหน้าเว็บเขียนรายชื่อเพจไม่ได้", () => {
  assert.ok(!/update public\.queues|not null default|set default/i.test(migration.split("create table")[0]));
  assert.match(migration, /revoke all on public\.queue_source_pages from public, anon, authenticated;/);
  assert.ok(!/grant[^;]*(insert|update|delete)[^;]*to anon/i.test(migration));
  assert.match(migration, /when \(new\.source_channel is null and new\.recorded_by = /);
});
