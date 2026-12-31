-- ย้อน 20261228120000_sms_appointment_list.sql
-- ปิดเร็วที่สุดไม่ต้องย้อน: ลบ secret QLASS_SMS_API_KEY (ฟังก์ชันตอบ 503 ทันที)
-- ลบ Edge Function sms-appointment-list ก่อน/หลังก็ได้ ไม่แตะตาราง queues

drop function if exists public.sms_appointment_list_v1(text);
drop table if exists public.sms_appointment_list_calls;
