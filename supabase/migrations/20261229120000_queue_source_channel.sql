-- ช่องทาง + ชื่อเพจ ตอนลงคิว (เจ้าของสั่ง 28 ธ.ค. 2569)
--
-- โจทย์: รู้ว่าคิวมาจากช่องทาง/เพจไหน เพื่อเทียบกับจำนวนแชทของเพจแล้วคิด % ปิดได้
--
-- เพิ่มอย่างเดียว:
--   - คอลัมน์ว่างได้ 3 ช่องบน queues (ไม่มีค่าเริ่มต้น = ไม่เขียนแถวเก่าสักแถว)
--   - ตารางรายชื่อเพจ queue_source_pages: หน้าเว็บอ่านได้อย่างเดียว เขียนผ่าน staff-session เท่านั้น
--   - trigger เล็ก ๆ ใส่ "online" ให้คิวที่ลูกค้าจองเอง (ไม่แก้ฟังก์ชันจองออนไลน์ที่ใช้งานอยู่)
-- การบังคับกรอกอยู่ที่ฟอร์ม ไม่ใช่ที่ฐานข้อมูล — แท็บรุ่นเก่าที่ยังไม่รีเฟรช บอท และการเลื่อนนัด ต้องลงคิวได้เหมือนเดิม
-- ถอยกลับ: ปิดสวิตช์ VITE_ENABLE_QUEUE_SOURCE แล้ว deploy ใหม่ (คอลัมน์ทิ้งไว้ได้) หรือ supabase/rollback ชื่อเดียวกัน

set local lock_timeout = '3s';

alter table public.queues
  add column if not exists source_channel text,
  add column if not exists source_page_id uuid,
  add column if not exists source_page_name text;

comment on column public.queues.source_channel is 'facebook | line | tiktok | instagram | phone | walkin | other | online — ดู src/utils/queueSource.js';
comment on column public.queues.source_page_id is 'queue_source_pages.id (ไม่ผูก FK: ห้ามให้การจัดการรายชื่อเพจไปล็อก/ล้มตารางคิว) ว่าง = เพจไม่มีในรายการ';
comment on column public.queues.source_page_name is 'ชื่อเพจ ณ ตอนลงคิว';

create table if not exists public.queue_source_pages (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('facebook', 'line', 'tiktok', 'instagram')),
  name text not null check (btrim(name) <> '' and char_length(name) <= 120),
  branch_id uuid references public.branches(id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists queue_source_pages_channel_name_key
  on public.queue_source_pages (channel, lower(btrim(name)));

alter table public.queue_source_pages enable row level security;
revoke all on public.queue_source_pages from public, anon, authenticated;
grant select on public.queue_source_pages to anon, authenticated;
grant select, insert, update on public.queue_source_pages to service_role;
drop policy if exists "queue_source_pages readable" on public.queue_source_pages;
create policy "queue_source_pages readable" on public.queue_source_pages for select to anon, authenticated using (true);

create or replace function public.queues_fill_online_source()
returns trigger language plpgsql set search_path to '' as $$
begin
  new.source_channel := 'online';
  return new;
end;
$$;
revoke all on function public.queues_fill_online_source() from public, anon, authenticated;

-- บัญชี "จองออนไลน์ (ลูกค้าจองเอง)" จาก 20261103120000 — เงื่อนไขอยู่ที่ WHEN คิวของพนักงานจึงไม่เรียกฟังก์ชันนี้เลย
drop trigger if exists queues_fill_online_source on public.queues;
create trigger queues_fill_online_source
  before insert on public.queues
  for each row
  when (new.source_channel is null and new.recorded_by = '0b0c1a55-5e1f-4b00-8000-000000000001'::uuid)
  execute function public.queues_fill_online_source();

-- รายชื่อเพจตั้งต้น (Facebook) ชื่อตรงกับบัญชี Meta — สาขาที่ชื่อไม่ตรงได้ branch_id ว่าง ไม่ล้ม
insert into public.queue_source_pages (channel, name, branch_id)
select 'facebook', p.name, (select b.id from public.branches b where b.name = p.branch limit 1)
from (values
  ('Class Clinic - คลาสคลินิก อุดรธานี', 'Class อุดร'),
  ('Class Clinic - คลาสคลินิก สาขาหอกาญ ขอนแก่น', 'Class หอกาญ'),
  ('Class Clinic Buriram - คลาสคลินิก บุรีรัมย์', 'Class บุรีรัมย์'),
  ('Class Clinic - สาขา ร้อยเอ็ด', 'Class ร้อยเอ็ด'),
  ('Class Clinic KR. - คลาสคลินิก โคราช', 'Class โคราช'),
  ('Class Clinic Bangsaen - คลาส บางแสน คลินิกเวชกรรม', 'Class บางแสน'),
  ('Class Clinic mahasarakham - คลาสคลินิก มหาสารคาม', 'Class สารคาม'),
  ('Class Clinic - คลาสคลินิก อุบลราชธานี', 'Class อุบล'),
  ('Class Clinic - สาขา ชัยภูมิ', 'Class ชัยภูมิ'),
  ('Class Clinic - คลาสคลินิก สาขาอมตะ ชลบุรี', 'Class อมตะ'),
  ('Class Clinic - คลาสคลินิก อมตะ ชลบุรี', 'Class อมตะ'),
  ('Class Clinic - คลาสคลินิก ศรีสะเกษ', 'Class ศรีสะเกษ'),
  ('Class Clinic - คลาสคลินิกเชียงราย', 'Class เชียงราย'),
  ('Class Clinic - คลาสคลินิก สาขาลาดกระบัง กรุงเทพมหานคร', 'Class ลาดกระบัง'),
  ('Class Clinic - สาขาเครือสหพัฒน์', 'Class สหพัฒน์'),
  ('Class Clinic - คลาสคลินิก สาขาสุรินทร์', 'Class สุรินทร์'),
  ('Class Clinic - คลาสคลินิก สาขาหนองคาย', 'Class หนองคาย'),
  ('Class Clinic - คลาสคลินิก สกลนคร', 'Class สกลนคร'),
  ('Class Clinic - คลาสคลินิก นครพนม', 'Class นครพนม'),
  ('Class Clinic - สาขา อยุธยา', 'Class อยุธยา'),
  ('Class Clinic - คลาสคลินิก สาขาอยุธยา', 'Class อยุธยา'),
  ('Class Clinic คลาสระยองคลินิกเวชกรรม', 'Class ระยอง'),
  ('Class Clinic - คลาสคลินิก เลย', 'Class เลย'),
  ('Class Clinic - คลาสคลินิก สาขากาฬสินธุ์', 'Class กาฬสินธุ์'),
  ('Class Clinic - คลาสคลินิก สาขาหาดใหญ่', 'Class หาดใหญ่'),
  ('Class Clinic - คลาสคลินิก บ่อวิน ชลบุรี', 'Class บ่อวิน'),
  ('Class Clinic - สาขาจันทบุรี', 'Class จันทบุรี'),
  ('Class Clinic - สาขาพัทยา ชลบุรี', 'Class พัทยา'),
  ('Class Clinic - คลาสคลินิก สาขายูเนี่ยนมอลล์', 'Class ยูเนี่ยนมอลล์ลาดพร้าว'),
  ('Class Clinic - คลาสคลินิก ฟิวเจอร์พาร์ค รังสิต', 'Class ฟิวเจอร์พาร์ครังสิต'),
  ('Class Clinic - คลาสคลินิก สาขานครศรีธรรมราช', 'Class นครศรีธรรมราช'),
  ('Class Clinic - สาขามุกดาหาร', 'Class มุกดาหาร'),
  ('Class Clinic - คลาสคลินิก สาขาตรัง', 'Class ตรัง'),
  ('Class Clinic - คลาสคลินิก สาขาภูเก็ต', 'Class ภูเก็ต'),
  ('Class Clinic - คลาสคลินิก สาขาบางใหญ่', 'Class บางใหญ่'),
  ('Class Clinic - คลาสคลินิก ฉะเชิงเทรา', 'Class ฉะเชิงเทรา'),
  ('Class Clinic - คลาสคลินิก สาขาบ้านฉาง', 'Class บ้านฉาง'),
  ('Class Clinic - คลาสคลินิก ยโสธร', 'Class ยโสธร'),
  ('Class Clinic - คลาสคลินิก สาขาปลวกแดง', 'Class ปลวกแดง'),
  ('Class Go Clinic - คลาสโกคลินิก สาขาชุมแพขอนแก่น คลินิกไม่มีเซลล์', 'Class Go ชุมแพ'),
  ('Class Go Clinic - คลาสโกคลินิก สาขากังสดาล ขอนแก่น คลินิกไม่มีเซลล์', 'Class Go กังสดาล'),
  ('Class Go Clinic - คลาสโกคลินิก สาขาบางนา ติดเมกะบางนา คลินิกไม่มีเซลล์', 'Class Go บางนา'),
  ('Class Go Clinic - คลาสโกคลินิกสาขาโคราช', 'Class Go โคราช'),
  ('Class Go Clinic - คลาสโกคลินิก สาขาอุดรธานี คลินิกไม่มีเซลล์', 'Class Go อุดร'),
  ('Class Go Clinic - คลาสโกคลินิก สาขาสว่างแดนดิน สกลนคร คลินิกไม่มีเซลล์', 'Class Go สว่างดินแดน'),
  ('Class Go Clinic - คลาสโกคลินิก สาขาปากช่อง คลินิกไม่มีเซลล์', 'Class Go ปากช่อง'),
  ('Class Clinic คลาสคลินิก', null),
  ('Class Clinic เลเซอร์กำจัดขน', null)
) as p(name, branch)
on conflict do nothing;

-- LINE ไม่แยกสาขา มีบัญชีกลาง 2 บัญชี (เจ้าของแจ้ง 29 ธ.ค. 2569)
insert into public.queue_source_pages (channel, name)
values ('line', 'Class ธรรมดา'), ('line', 'Class Go')
on conflict do nothing;
