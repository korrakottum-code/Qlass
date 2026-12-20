// โหลดข้อมูลแบบ "ล้มแล้วลองต่อเอง" — pure logic (ฉีด sleep/random เข้ามาทดสอบได้)
//
// ทำไม: ตอนเปิดแอป ถ้าคำขอเดียวล้ม (ฐานข้อมูลตัดที่ 3 วิ / เน็ตมือถือสะดุด) ของเดิมทิ้งข้อมูลทั้งก้อน
// แล้วปล่อยเข้าแอปทั้งที่ไม่มีชื่อสาขา/โปร/หัตถการ (31 ต.ค. และ 20 ธ.ค. 2569) เจ้าของต้องการให้แอปโหลดต่อเอง
// โดยพนักงานไม่ต้องกดอะไร

export const RETRY_BASE_MS = 800;
export const RETRY_MAX_MS = 15000;
// คำขอที่ค้างไม่ตอบ (พบจริงบนมือถือ: ค้าง 3–10 นาที) ต้องถือว่าล้ม แต่รอบถัดไปให้เวลานานขึ้น
// ไม่งั้นเครื่องที่เน็ตช้าจริง ๆ จะถูกตัดซ้ำที่จุดเดิมจนไม่มีวันโหลดจบ
export const ATTEMPT_TIMEOUTS_MS = [30000, 60000, 120000];

// เน็ตกลับมาเมื่อไหร่ลองทันที ไม่ต้องรอครบช่วงพัก
const defaultSleep = (ms) => new Promise((resolve) => {
  const target = typeof window !== "undefined" && window.addEventListener ? window : null;
  const done = () => { clearTimeout(timer); target?.removeEventListener("online", done); resolve(); };
  const timer = setTimeout(done, ms);
  target?.addEventListener("online", done);
});

export function retryDelay(attempt, random = Math.random, maxDelayMs = RETRY_MAX_MS) {
  const ceiling = Math.min(maxDelayMs, RETRY_BASE_MS * 2 ** Math.min(attempt, 10));
  // กระจายเวลา ไม่ให้ทุกเครื่องกลับมายิงพร้อมกันตอนฐานข้อมูลเพิ่งฟื้น
  return Math.round(ceiling * (0.5 + random() * 0.5));
}

// หมดเวลา = ยกเลิกคำขอเดิมด้วย ไม่งั้นเน็ตช้าจะโหลดของเก่าที่ทิ้งแล้วแย่งกับรอบใหม่
function withTimeout(run, ms) {
  const controller = typeof AbortController === "undefined" ? null : new AbortController();
  const promise = Promise.resolve(run(controller?.signal));
  if (!ms) return promise;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`load attempt timed out after ${ms}ms`));
      controller?.abort();
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * เรียก fn(signal) จนสำเร็จ หรือครบ maxAttempts แล้วโยน error ตัวสุดท้าย
 *   timeouts    — เวลาสูงสุดต่อรอบ (รอบเกินลิสต์ใช้ค่าท้าย); null = ไม่จำกัด (ใช้เมื่อ fn คุมเวลาข้างในเอง)
 *   maxDelayMs  — เพดานช่วงพัก (งานเบื้องหลังใช้ยาวขึ้น ไม่ซ้ำเติมฐานข้อมูลตอนล่ม)
 *   shouldRetry — false = error นี้ลองใหม่ก็ไม่หาย โยนออกเลย
 *   isCancelled — true = เลิกลองต่อ โยน error ตัวสุดท้าย
 */
export async function retryLoad(fn, {
  maxAttempts = Infinity, timeouts = ATTEMPT_TIMEOUTS_MS, isCancelled = () => false,
  maxDelayMs = RETRY_MAX_MS, shouldRetry = () => true,
  onError = () => {}, sleep = defaultSleep, random = Math.random,
} = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const ms = timeouts ? timeouts[Math.min(attempt, timeouts.length - 1)] : null;
      return await withTimeout(fn, ms);
    } catch (error) {
      onError(error, attempt);
      if (attempt + 1 >= maxAttempts || isCancelled() || !shouldRetry(error)) throw error;
      await sleep(retryDelay(attempt, random, maxDelayMs));
      if (isCancelled()) throw error;
    }
  }
}
