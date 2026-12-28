// Vite config สำหรับโหมดถ่ายภาพประกอบคู่มือ: แทน Supabase ด้วยข้อมูลสาธิตในหน่วยความจำ
//   npx vite --config scripts/screenshot/vite.config.js --port 5199
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");

export default defineConfig({
  root,
  plugins: [react()],
  define: {
    "import.meta.env.VITE_ENABLE_COUPONS": JSON.stringify("true"), // เดโม/ถ่ายรูปคู่มือ ต้องเห็นเมนูคูปอง
    "import.meta.env.VITE_ENABLE_DEPOSITS": JSON.stringify("true"), // และเมนู "ลูกค้าโอนแล้ว รอจองคิว"
    "import.meta.env.VITE_ENABLE_QUEUE_SOURCE": JSON.stringify("true"), // และช่อง "ช่องทาง/เพจ" ตอนลงคิว
  },
  envDir: here, // อ่านเฉพาะ .env ในโฟลเดอร์นี้ ไม่แตะ .env จริงของโปรเจกต์
  resolve: {
    alias: [
      { find: /^(.*\/)?utils\/supabaseService(\.js)?$/, replacement: path.join(here, "mockSupabaseService.js") },
      // ไม่ผูกกับ "utils/" เพราะ sessionAuth.js import แบบ "./supabaseClient" — ถ้าหลุดไปตัวจริงจะพัง/ต่อ Supabase จริง
      { find: /^(.*\/)?supabaseClient(\.js)?$/, replacement: path.join(here, "mockSupabaseClient.js") },
      { find: /^(.*\/)?utils\/couponApi(\.js)?$/, replacement: path.join(here, "mockCouponApi.js") },
      { find: /^(.*\/)?utils\/onlineBookingApi(\.js)?$/, replacement: path.join(here, "mockOnlineBookingApi.js") },
      { find: /^(.*\/)?utils\/depositApi(\.js)?$/, replacement: path.join(here, "mockDepositApi.js") },
      { find: /^(.*\/)?utils\/queueSourceApi(\.js)?$/, replacement: path.join(here, "mockQueueSourceApi.js") },
    ],
  },
});
