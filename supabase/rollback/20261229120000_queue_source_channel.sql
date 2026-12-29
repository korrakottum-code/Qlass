-- ถอย 20261229120000: ปิด VITE_ENABLE_QUEUE_SOURCE และ deploy หน้าเว็บก่อนเสมอ ไม่งั้นหน้าเว็บจะบันทึกคิวไม่ได้
-- ข้อมูลช่องทาง/เพจที่ลงไว้จะหายถาวร — ปกติปิดสวิตช์อย่างเดียวพอ
set local lock_timeout = '3s';
drop trigger if exists queues_fill_online_source on public.queues;
drop function if exists public.queues_fill_online_source();
drop table if exists public.queue_source_pages;
alter table public.queues
  drop column if exists source_channel,
  drop column if exists source_page_id,
  drop column if exists source_page_name;
