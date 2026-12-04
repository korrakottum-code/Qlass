-- ลูกค้าโอนแล้ว รอจองคิว: แท็บยอดรวม ดูแยกตามโปร / สาขา ได้ (เจ้าของขอ 4 ธ.ค. 2569)
-- คืนยอดต่อ คนบันทึก × สาขา × โปร ให้หน้าเว็บรวมตามมุมที่เลือก — เกณฑ์นับเดียวกับ deposit_stats_v1 ทุกข้อ (ไม่แก้ตัวเดิม)
-- ไม่มีชื่อ/เบอร์ลูกค้า อ่านอย่างเดียว เรียกได้เฉพาะ service_role ผ่าน staff-session deposit_stats
-- ย้อน: supabase/rollback/20261204120000_deposit_breakdown.sql

create or replace function public.deposit_breakdown_v1(p_from date, p_to date, p_branch_id uuid, p_recorder uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with base as (
    select d.recorded_by, d.branch_id, d.amount,
           coalesce(nullif(d.promo_name, ''), nullif(d.procedure_name, ''), 'ไม่ระบุโปร') as promo,
           (select q.status from public.queues q where q.id = public.deposit_current_queue(d.queue_id)) as q_status
      from public.transfer_deposits d
     where d.cancelled_at is null
       and (p_from is null or d.record_date >= p_from)
       and (p_to is null or d.record_date <= p_to)
       and (p_branch_id is null or d.branch_id = p_branch_id)
       and (p_recorder is null or d.recorded_by = p_recorder)
  ), per as (
    select recorded_by, branch_id, promo,
           count(*)::int as count, sum(amount) as amount,
           count(*) filter (where q_status is not null and q_status not in ('cancelled', 'no_show', 'rescheduled'))::int as booked_count,
           coalesce(sum(amount) filter (where q_status is not null and q_status not in ('cancelled', 'no_show', 'rescheduled')), 0) as booked_amount,
           count(*) filter (where q_status = 'done')::int as done_count,
           coalesce(sum(amount) filter (where q_status = 'done'), 0) as done_amount
      from base group by recorded_by, branch_id, promo
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'staffId', per.recorded_by,
           'staffName', coalesce(nullif(s.nickname, ''), s.name, ''),
           'branchId', per.branch_id,
           'branchName', coalesce(b.name, ''),
           'promoName', per.promo,
           'count', per.count, 'amount', per.amount,
           'bookedCount', per.booked_count, 'bookedAmount', per.booked_amount,
           'doneCount', per.done_count, 'doneAmount', per.done_amount
         )), '[]'::jsonb)
    from per
    left join public.staff s on s.id = per.recorded_by
    left join public.branches b on b.id = per.branch_id;
$$;

revoke all on function public.deposit_breakdown_v1(date, date, uuid, uuid) from public, anon, authenticated;
grant execute on function public.deposit_breakdown_v1(date, date, uuid, uuid) to service_role;
