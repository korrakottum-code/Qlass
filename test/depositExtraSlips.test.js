import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const sql = read("supabase/migrations/20261129120000_deposit_extra_slips.sql");
const sqlCode = sql.replace(/^\s*--.*$/gm, "");
const fn = read("supabase/functions/staff-session/index.ts");
const page = read("src/pages/DepositPage.jsx");
const mock = read("scripts/screenshot/mockDepositApi.js");
const { MAX_DEPOSIT_SLIPS } = await import("../src/utils/deposits.js");

test("สลิปเพิ่ม: ไม่แตะตาราง/ฟังก์ชันเดิม", () => {
  assert.ok(!/alter table public\.transfer_deposits\b/.test(sqlCode), "ห้ามแก้ตาราง transfer_deposits");
  for (const old of ["deposit_create_v1", "deposit_slip_path_v1", "deposit_json", "deposit_list_v1"]) {
    assert.ok(!new RegExp(`function public\\.${old}\\b`).test(sqlCode), `ห้ามแก้ ${old}`);
  }
  assert.ok(!/update public\.transfer_deposits/.test(sqlCode), "เติมสลิปต้องไม่แก้ยอด/รายการ");
});

test("สลิปเพิ่ม: รวม 5 ใบ ล็อกแถว กันยกเลิก กันสาขา", () => {
  assert.equal(MAX_DEPOSIT_SLIPS, 5);
  assert.match(sqlCode, /where id = p_deposit_id for update;/);
  assert.match(sqlCode, /if v_extra >= 4 then raise exception 'slip_limit'/);
  assert.match(sqlCode, /if v_row\.cancelled_at is not null then raise exception 'deposit_cancelled'/);
  assert.match(sqlCode, /p_branch_id is not null and v_row\.branch_id <> p_branch_id/);
  assert.match(sqlCode, /on delete cascade/);
});

test("สลิปเพิ่ม: ปิดจากคีย์หน้าเว็บ เปิดเฉพาะ service_role", () => {
  assert.match(sql, /alter table public\.transfer_deposit_slips enable row level security;/);
  assert.match(sql, /revoke all on table public\.transfer_deposit_slips from public, anon, authenticated;/);
  for (const f of ["deposit_slip_add_v1\\(uuid, uuid, uuid, text\\)", "deposit_slip_paths_v1\\(uuid, uuid\\)"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${f} from public, anon, authenticated;`));
    assert.match(sql, new RegExp(`grant execute on function public\\.${f} to service_role;`));
  }
  assert.match(sql, /set search_path = ''/);
});

test("staff-session: action ใหม่ ใช้สาขาจากเซสชัน ตรวจไฟล์ และลบไฟล์เมื่อบันทึกไม่ผ่าน", () => {
  const add = fn.slice(fn.indexOf('body.action === "deposit_slip_add"'), fn.indexOf('return response({ error: "invalid_deposit_payload" }, 400, origin);\n    }\n\n    if (body?.action === "online_booking_settings"'));
  assert.match(add, /decodeSlip\(body\.slipBase64\)/);
  assert.match(add, /p_branch_id: ownBranch/);
  assert.match(add, /remove\(\[path\]\)/);
  assert.match(fn, /"deposit_slip_paths_v1", \{ p_deposit_id: body\.depositId, p_branch_id: ownBranch \}/);
  assert.match(fn, /"slip_limit",/);
  // ของเดิมยังอยู่ (หน้าเว็บรุ่นเก่ายังใช้)
  assert.match(fn, /body\.action === "deposit_slip_url"/);
  assert.match(fn, /"deposit_create_v1"/);
});

test("หน้าจอ: ใบแรกบันทึกแบบเดิม ใบที่เหลือเติมทีหลัง และถอยไปแบบเดิมถ้าเซิร์ฟเวอร์รุ่นเก่า", () => {
  assert.match(page, /slipBase64: form\.slipBase64/);
  assert.match(page, /addDepositSlip\(token, created\.id, slip\.base64\)/);
  assert.match(page, /ห้ามบันทึกซ้ำ/);
  assert.match(page, /code === "invalid_deposit_payload"[\s\S]{0,80}fetchDepositSlipUrl\(token, deposit\.id\)/);
  assert.match(page, /type="file" accept="image\/\*" multiple/);
  assert.match(mock, /export async function addDepositSlip/);
  assert.match(mock, /export async function fetchDepositSlipUrls/);
});
