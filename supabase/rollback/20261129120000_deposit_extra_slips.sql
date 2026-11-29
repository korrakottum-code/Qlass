-- ย้อน 20261129120000_deposit_extra_slips.sql
-- ทำหลังเอาหน้าเว็บ/staff-session รุ่นก่อนกลับไปแล้ว (รุ่นเก่าไม่เรียกฟังก์ชันพวกนี้)
-- ไม่แตะ transfer_deposits (สลิปใบแรกอยู่ครบ) — แต่ลบรายชื่อสลิปใบที่ 2+ ทิ้ง
-- ไฟล์รูปใน bucket deposit-slips ยังอยู่ ถ้าต้องการเก็บรายชื่อไว้ ให้ export ตารางก่อนรัน

drop function if exists public.deposit_slip_add_v1(uuid, uuid, uuid, text);
drop function if exists public.deposit_slip_paths_v1(uuid, uuid);
drop table if exists public.transfer_deposit_slips;
