import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeSnapshot } from "../src/utils/mergeSnapshot.js";
import { createPeriodicRefreshController, CATCH_UP_MARGIN_MS } from "../src/utils/realtimeCatchUp.js";
import { retryLoad, retryDelay, RETRY_MAX_MS } from "../src/utils/retryLoad.js";

const sleep = async () => {};
const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");

test("ล้มหลายรอบแล้วสำเร็จ: คืนผลโดยผู้ใช้ไม่ต้องทำอะไร", async () => {
  let n = 0;
  const out = await retryLoad(async () => { n += 1; if (n < 8) throw new Error("57014"); return "ok"; }, { sleep });
  assert.equal(out, "ok");
  assert.equal(n, 8);
});

test("ครบ maxAttempts แล้วโยน error ตัวสุดท้าย", async () => {
  let n = 0;
  await assert.rejects(retryLoad(async () => { n += 1; throw new Error(`e${n}`); }, { sleep, maxAttempts: 3 }), /e3/);
  assert.equal(n, 3);
});

test("ปิดหน้าแล้วเลิกลอง", async () => {
  let n = 0;
  await assert.rejects(retryLoad(async () => { n += 1; throw new Error("x"); }, { sleep, isCancelled: () => n >= 2 }));
  assert.equal(n, 2);
});

test("คำขอที่ค้างไม่ตอบถูกตัดแล้วลองใหม่", async () => {
  let n = 0;
  const out = await retryLoad(() => { n += 1; return n === 1 ? new Promise(() => {}) : Promise.resolve("ok"); }, { sleep, timeouts: [10, 1000] });
  assert.equal(out, "ok");
});

test("ช่วงพักเพิ่มขึ้นแต่ไม่เกินเพดาน", () => {
  assert.ok(retryDelay(0, () => 1) < retryDelay(3, () => 1));
  assert.equal(retryDelay(50, () => 1), RETRY_MAX_MS);
});

test("App: เข้าแอปได้ทางเดียวคือข้อมูลหลักมาครบ", () => {
  assert.equal((app.match(/setIsDataReady\(true\)/g) || []).length, 1);
  for (const f of ["getAllBranches", "getAllProcedures", "getAllPromos", "getAllRooms"]) assert.ok(app.includes(`must(${f})`), f);
});

test("App: ตัวเลขข้างเมนูไม่โชว์จนกว่าย้อนหลังจะครบ", () => {
  assert.match(app, /queueCount=\{!historyReady \? 0 : filteredQueues\.filter/);
});

test("shouldRetry=false โยนออกทันที (เช่นเซสชันถูกปฏิเสธ)", async () => {
  let n = 0;
  await assert.rejects(retryLoad(async () => { n += 1; throw new Error("401"); }, { sleep, shouldRetry: () => false }), /401/);
  assert.equal(n, 1);
});

test("App: เด้งออกจากระบบเฉพาะเมื่อเซิร์ฟเวอร์ตอบ 401 ไม่ใช่เน็ตสะดุด", () => {
  assert.match(app, /const isSessionRejected = \(error\) => error\?\.context\?\.status === 401;/);
  assert.match(app, /if \(!isSessionRejected\(error\)\) throw error;[^\n]*\n\s*localStorage\.removeItem\("qlass_session"\);/);
});

test("App: เปิดคิวจากผลค้นหาต้องใส่คิวเข้าเครื่องก่อนแก้/เลื่อน", () => {
  assert.equal((app.match(/ensureQueueInState\(q\);/g) || []).length, 4);
});

test("หมดเวลา = ยกเลิกคำขอเดิมจริง", async () => {
  const signals = [];
  await retryLoad((signal) => { signals.push(signal); return signals.length === 1 ? new Promise(() => {}) : "ok"; }, { sleep, timeouts: [10, 1000] });
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
});

test("mergeSnapshot: ของที่ Realtime ส่งมาระหว่างโหลดชนะ ของที่ลบไม่โผล่กลับ ไม่มีแถวซ้ำ", () => {
  const out = mergeSnapshot(
    [{ id: "a", v: "live" }, { id: "new", v: "live" }],
    [{ id: "a", v: "old" }, { id: "b", v: "old" }, { id: "gone", v: "old" }],
    new Set(["gone"]),
  );
  assert.deepEqual(out, [{ id: "a", v: "live" }, { id: "b", v: "old" }, { id: "new", v: "live" }]);
  assert.deepEqual(mergeSnapshot([], null), []);
});

test("โหลดลากยาว: ตัวดึงเป็นระยะตามตั้งแต่จุดเริ่มโหลด ไม่ใช่จุดที่โหลดเสร็จ", () => {
  const c = createPeriodicRefreshController({ run: async () => null, now: () => 10_000_000, setTimer: () => 1, clearTimer: () => {} });
  c.setReady(true, 4_000_000);
  assert.equal(c._state().watermarkMs, 4_000_000 - CATCH_UP_MARGIN_MS);
  assert.equal(c._state().lastSuccessAt, 4_000_000);
});

test("App: แถวที่รู้ว่าถูกลบแล้วต้องไม่ถูกใส่กลับจากผลค้นหา", () => {
  assert.match(app, /if \(q\?\.id && !deletedQueueIdsRef\.current\.has\(q\.id\)\) setQueues/);
});

test("ปี 5 หลักแถวเดียวต้องไม่ทำให้เปิดแอปไม่ขึ้น: ทุกคำขอตามวันที่ถูกตัดที่ปี 9999", () => {
  const src = readFileSync(new URL("../src/utils/supabaseService.js", import.meta.url), "utf8");
  assert.match(src, /const untilDate = opts\.untilDate \|\| MAX_QUEUE_DATE;/);
  assert.match(src, /gte\("date", sinceDate\)\.lte\("date", untilDate\)\.order\("date", \{ ascending \}\)/);
});

test("หน้าคิวว่าง: ย้อนหลังยังไม่ครบ ห้ามโชว์คำตัดสินโปรฟรีและแถบเทียบกับปกติ", () => {
  const page = readFileSync(new URL("../src/pages/CapacityPage.jsx", import.meta.url), "utf8");
  assert.match(page, /const pastReady = pastLoaded && pastSchedulesReady;/);
  assert.match(page, /\{pastReady && <PaceStrip/);
  assert.match(page, /\{readiness && pastReady && \(/);
  assert.match(app, /<CapacityPage[\s\S]*?pastSchedulesReady=\{pastSchedulesReady\}[\s\S]*?\/>/);
});
