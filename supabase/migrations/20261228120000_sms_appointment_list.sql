-- API ภายนอก: รายชื่อลูกค้าที่มีนัด "วันนี้" หรือ "พรุ่งนี้" ให้ทีมส่ง SMS ยืนยันนัด
-- (เจ้าของขอ 28 ธ.ค. 2569: ส่ง 10:00 สำหรับนัดวันนี้ และ 17:00 สำหรับนัดพรุ่งนี้)
--
-- คนละคีย์กับ API สถิติ (QLASS_EXTERNAL_API_KEY ซึ่งไม่มีข้อมูลลูกค้าเลย) — คีย์ของช่องนี้คือ QLASS_SMS_API_KEY
-- ลบ secret นั้น = ปิดช่องนี้ทันที ไม่กระทบ API อื่น และไม่กระทบการล็อกอินของพนักงาน
--
-- ส่ง: ชื่อลูกค้า, เบอร์ (ทำให้เป็น 0xxxxxxxxx แล้ว), สาขา, เวลานัด, หัตถการ, สถานะ
-- ไม่ส่ง: ราคา, หมายเหตุ, ผู้บันทึก, ประเภทลูกค้า, ห้อง/เตียง, id ใด ๆ
--
-- เลือกเฉพาะนัดที่ยังต้องมา: รอยืนยัน / โทรตาม ×1–3 / ยืนยันแล้ว / เลื่อนมา (ใหม่)
-- ไม่เอา: ยกเลิก / ไม่มา / เลื่อนออก / มาแล้ว-เสร็จ / คิวรอ / คิวที่ถูกเก็บ (archived)
-- เบอร์ที่ไม่ใช่มือถือไทย 10 หลัก (ว่าง, เลขสั้น, เลขซ้ำทั้งเบอร์) ตัดออกและนับไว้ใน skipped.invalidPhone
-- ลูกค้าคนเดียวมีหลายคิวในสาขาเดียวกันวันเดียวกัน = 1 รายการ (ส่ง SMS ครั้งเดียว) เวลาคือคิวแรก
--
-- กันในฐานข้อมูล: ดูได้แค่วันนี้กับพรุ่งนี้ (เวลาไทย), 60 ครั้ง/ชม., บันทึกทุกครั้งที่เรียก (เวลา วัน จำนวน — ไม่มีข้อมูลลูกค้า)
-- สิทธิ์: service_role เท่านั้น ผ่าน Edge Function sms-appointment-list ที่ตรวจคีย์ QLASS_SMS_API_KEY
-- ย้อน: supabase/rollback/20261228120000_sms_appointment_list.sql

create table if not exists public.sms_appointment_list_calls (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  day text not null,
  appointment_date date not null,
  customer_count integer not null default 0
);
create index if not exists sms_appointment_list_calls_at_idx on public.sms_appointment_list_calls (at);
alter table public.sms_appointment_list_calls enable row level security;
revoke all on table public.sms_appointment_list_calls from public, anon, authenticated;

create or replace function public.sms_appointment_list_v1(p_day text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_date date;
  v_result jsonb;
  v_count integer;
begin
  if p_day = 'today' then
    v_date := v_today;
  elsif p_day = 'tomorrow' then
    v_date := v_today + 1;
  else
    raise exception 'invalid_day';
  end if;

  if (select count(*) from public.sms_appointment_list_calls where at > now() - interval '1 hour') >= 60 then
    raise exception 'rate_limited';
  end if;

  with base as (
    select q.name, q.date, q.time_block, q.status, q.branch_id, q.procedure_id,
           regexp_replace(coalesce(q.phone, ''), '\D', '', 'g') as digits
      from public.queues q
     where q.date = v_date
       and q.archived_at is null
       and q.status in ('pending', 'follow1', 'follow2', 'follow3', 'confirmed', 'rescheduled_in')
  ), normalized as (
    select b.*,
           case when b.digits ~ '^66[689][0-9]{8}$' then '0' || substr(b.digits, 3) else b.digits end as phone_norm
      from base b
  ), checked as (
    select n.*,
           (n.phone_norm ~ '^0[689][0-9]{8}$' and n.phone_norm !~ '^0[689]([0-9])\1{7}$') as phone_ok
      from normalized n
  ), items as (
    select c.phone_norm, c.branch_id,
           btrim(coalesce(c.name, '')) as name,
           c.time_block,
           case when c.time_block is null then null
                else lpad(((c.time_block * 5) / 60)::text, 2, '0') || ':' || lpad(((c.time_block * 5) % 60)::text, 2, '0')
           end as time_text,
           coalesce((select p.name from public.procedures p where p.id = c.procedure_id), '') as procedure_name,
           c.status
      from checked c
     where c.phone_ok
  ), customers as (
    select i.phone_norm, i.branch_id,
           (array_agg(i.name order by i.time_block nulls last))[1] as name,
           (array_agg(i.time_text order by i.time_block nulls last))[1] as first_time,
           min(i.time_block) as first_block,
           jsonb_agg(jsonb_build_object(
             'time',      i.time_text,
             'procedure', i.procedure_name,
             'status',    i.status
           ) order by i.time_block nulls last) as appointments
      from items i
     group by i.phone_norm, i.branch_id
  )
  select jsonb_build_object(
    'date', v_date,
    'day', p_day,
    'total', count(*),
    'customers', coalesce(jsonb_agg(jsonb_build_object(
      'name',         cu.name,
      'phone',        cu.phone_norm,
      'branchName',   coalesce((select br.name from public.branches br where br.id = cu.branch_id), ''),
      'time',         cu.first_time,
      'appointments', cu.appointments
    ) order by (select br.name from public.branches br where br.id = cu.branch_id), cu.first_block nulls last, cu.name), '[]'::jsonb),
    'skipped', jsonb_build_object(
      'invalidPhone', (select count(*) from checked c where not c.phone_ok)
    )
  ), count(*)
  into v_result, v_count
  from customers cu;

  insert into public.sms_appointment_list_calls (day, appointment_date, customer_count)
  values (p_day, v_date, v_count);
  delete from public.sms_appointment_list_calls where at < now() - interval '90 days';

  return v_result;
end;
$$;

-- ฟังก์ชันทดลองที่สร้างไว้ตอนหาสาเหตุที่ตัวติดตั้งค้าง (29 ธ.ค. 2569) — ไม่ได้ใช้ ลบทิ้ง
drop function if exists public.sms_appointment_list_probe();

revoke all on function public.sms_appointment_list_v1(text) from public;
revoke all on function public.sms_appointment_list_v1(text) from anon;
revoke all on function public.sms_appointment_list_v1(text) from authenticated;
grant execute on function public.sms_appointment_list_v1(text) to service_role;
