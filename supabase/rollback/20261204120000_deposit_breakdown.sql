-- ย้อน 20261204120000_deposit_breakdown.sql — ทำเมื่อไรก็ได้: staff-session ส่งยอดรายคนต่อได้ หน้าเว็บซ่อนปุ่มแยกโปร/สาขาเอง
drop function if exists public.deposit_breakdown_v1(date, date, uuid, uuid);
