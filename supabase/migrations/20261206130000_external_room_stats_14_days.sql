-- external_room_stats: ลดเพดานช่วงวันที่จาก 31 เหลือ 14 วัน
--
-- ทำไม: ลง 20261206120000 บน production แล้ววัดเวลาจริง (explain analyze อ่านอย่างเดียว)
--   30 วัน = 4.2-5.3 วินาที ใกล้เพดาน statement_timeout 8 วินาทีของ PostgREST ที่ Edge Function เรียกผ่าน
--   14 วัน = 1.5 วินาที, 7 วัน = 1 วินาที
-- เครื่องฐานข้อมูลเล็ก (work_mem 3.5MB) และ room_schedules มีราว 5 หมื่นแถว ลองเขียนใหม่แบบเซ็ตแล้วไม่เร็วขึ้น
-- จึงจำกัดช่วงแทน 14 วันพอสำหรับเทียบเสาร์อาทิตย์สองรอบ ช่วงยาวกว่านั้นให้ผู้เรียกแบ่งขอเป็นช่วง ๆ
--
-- เปลี่ยนแค่ตัวเลขเพดาน ตรรกะอื่นเหมือน 20261206120000 ทุกบรรทัด Edge Function ยังไม่เคย deploy จึงไม่มีผู้เรียกที่พัง
--
-- Rollback: ลง 20261206120000_external_room_stats.sql ซ้ำ (เพดาน 31 วัน)

create or replace function public.external_room_stats(
  p_since date,
  p_until date
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with days as (
    select d::date as date, extract(isodow from d)::int >= 6 as weekend
    from generate_series(p_since::timestamp, p_until::timestamp, interval '1 day') d
    where p_until - p_since <= 13
  ),
  rm as (
    select r.id, r.branch_id,
      case when r.type in ('M', 'N') then r.type else 'T' end as rtype,
      coalesce(r.open_block, 132) as ob, coalesce(r.close_block, 240) as cb
    from public.rooms r
  ),
  rules as (
    select s.room_id, s.date, s.available, s.start_block, s.end_block
    from public.room_schedules s
    where (s.date is null or s.date between p_since and p_until)
      and not (s.available is true and s.start_block is null and s.end_block is null)
  ),
  room_day as (
    select rm.id as room_id, rm.branch_id, rm.rtype, rm.ob, rm.cb, d.date, d.weekend,
      least(rm.ob, coalesce(min(ru.start_block) filter (
        where ru.available is true and ru.start_block is not null and ru.end_block is not null), rm.ob)) as lo,
      greatest(rm.cb, coalesce(max(ru.end_block) filter (
        where ru.available is true and ru.start_block is not null and ru.end_block is not null), rm.cb)) as hi,
      -- ru.room_id is not null: แถวว่างจาก left join (ห้องไม่มีกฎ) ต้องไม่ถูกนับเป็นปิดทั้งวัน
      bool_or(ru.room_id is not null and ru.available is not true and ru.start_block is null) as closed_all_day
    from rm
    cross join days d
    left join rules ru on ru.room_id = rm.id and (ru.date = d.date or ru.date is null)
    group by rm.id, rm.branch_id, rm.rtype, rm.ob, rm.cb, d.date, d.weekend
  ),
  open_blocks as (
    select rd.room_id, rd.branch_id, rd.rtype, rd.date, rd.weekend, b
    from room_day rd
    cross join lateral generate_series(rd.lo, rd.hi - 1) b
    where rd.closed_all_day is not true
      and (
        (b >= rd.ob and b < rd.cb)
        or exists (
          select 1 from rules ru
          where ru.room_id = rd.room_id and (ru.date = rd.date or ru.date is null)
            and ru.available is true and ru.start_block is not null and ru.end_block is not null
            and b >= ru.start_block and b < ru.end_block)
      )
      and not exists (
        select 1 from rules ru
        where ru.room_id = rd.room_id and (ru.date = rd.date or ru.date is null)
          and ru.available is not true and ru.start_block is not null and ru.end_block is not null
          and b >= ru.start_block and b < ru.end_block)
  ),
  qs as (
    select q.room_id, q.date, q.time_block, coalesce(q.status, 'pending') as status, q.customer_type,
      coalesce(q.duration_blocks, p.blocks, 1) as dur
    from public.queues q
    left join public.procedures p on p.id = q.procedure_id
    where q.date between p_since and p_until and q.room_id is not null
      and p_until - p_since <= 13
  ),
  active_blocks as (
    select distinct qs.room_id, qs.date, qs.time_block + g as b
    from qs cross join lateral generate_series(0, qs.dur - 1) g
    where qs.time_block is not null and qs.status not in ('cancelled', 'no_show', 'rescheduled')
  ),
  lost_blocks as (
    select distinct qs.room_id, qs.date, qs.time_block + g as b
    from qs cross join lateral generate_series(0, qs.dur - 1) g
    where qs.time_block is not null and qs.status in ('cancelled', 'no_show')
  ),
  per_block as (
    select o.branch_id, o.rtype, o.weekend,
      (a.b is not null) as used,
      (a.b is null and l.b is not null) as lost
    from open_blocks o
    left join active_blocks a on a.room_id = o.room_id and a.date = o.date and a.b = o.b
    left join lost_blocks l on l.room_id = o.room_id and l.date = o.date and l.b = o.b
  ),
  cap as (
    select branch_id, rtype,
      count(*)::int as capacity,
      count(*) filter (where used)::int as booked,
      count(*) filter (where lost)::int as lost,
      count(*) filter (where weekend)::int as weekend_capacity,
      count(*) filter (where weekend and used)::int as weekend_booked
    from per_block
    group by branch_id, rtype
  ),
  beds as (
    select branch_id, rtype, count(*)::int as beds from rm group by branch_id, rtype
  ),
  qcount as (
    select r.branch_id, case when r.type in ('M', 'N') then r.type else 'T' end as rtype,
      count(*)::int as total,
      count(*) filter (where qs.status = 'done')::int as done,
      count(*) filter (where qs.status = 'no_show')::int as no_show,
      count(*) filter (where qs.status = 'cancelled')::int as cancelled,
      count(*) filter (where qs.customer_type = 'new')::int as new_customers,
      count(*) filter (where qs.customer_type = 'course')::int as course_customers
    from qs join public.rooms r on r.id = qs.room_id
    group by r.branch_id, case when r.type in ('M', 'N') then r.type else 'T' end
  ),
  cells as (
    select bd.branch_id, bd.rtype, bd.beds,
      coalesce(c.capacity, 0) as capacity, coalesce(c.booked, 0) as booked, coalesce(c.lost, 0) as lost,
      coalesce(c.weekend_capacity, 0) as weekend_capacity, coalesce(c.weekend_booked, 0) as weekend_booked,
      coalesce(qc.total, 0) as total, coalesce(qc.done, 0) as done, coalesce(qc.no_show, 0) as no_show,
      coalesce(qc.cancelled, 0) as cancelled, coalesce(qc.new_customers, 0) as new_customers,
      coalesce(qc.course_customers, 0) as course_customers
    from beds bd
    left join cap c on c.branch_id is not distinct from bd.branch_id and c.rtype = bd.rtype
    left join qcount qc on qc.branch_id is not distinct from bd.branch_id and qc.rtype = bd.rtype
  )
  select case when p_until < p_since or p_until - p_since > 13 then
    jsonb_build_object('error', 'range_invalid')
  else jsonb_build_object(
    'since', p_since,
    'until', p_until,
    'unit', 'block = 5 นาที',
    'branches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'branchId', x.branch_id,
        'name', coalesce(b.name, 'ไม่ระบุสาขา'),
        'roomTypes', x.types
      ) order by coalesce(b.name, 'ไม่ระบุสาขา'))
      from (
        select branch_id, jsonb_object_agg(rtype, jsonb_build_object(
          'beds', beds,
          'capacityBlocks', capacity,
          'bookedBlocks', booked,
          'lostBlocks', lost,
          'weekendCapacityBlocks', weekend_capacity,
          'weekendBookedBlocks', weekend_booked,
          'queues', total, 'done', done, 'noShow', no_show, 'cancelled', cancelled,
          'newCustomers', new_customers, 'courseCustomers', course_customers
        )) as types
        from cells group by branch_id
      ) x
      left join public.branches b on b.id = x.branch_id
    ), '[]'::jsonb)
  ) end;
$$;

comment on function public.external_room_stats(date, date) is
  'สถิติความจุ/การใช้ห้องแยกสาขาและประเภทห้อง (M/T/N) แบบรวมยอด ไม่มีข้อมูลลูกค้า สำหรับ Edge Function external-room-stats';

revoke all on function public.external_room_stats(date, date) from public;
revoke all on function public.external_room_stats(date, date) from anon;
revoke all on function public.external_room_stats(date, date) from authenticated;
grant execute on function public.external_room_stats(date, date) to service_role;
