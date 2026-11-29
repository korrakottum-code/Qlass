-- ลูกค้าโอนแล้ว รอจองคิว: แนบสลิปได้มากกว่า 1 ใบ (เจ้าของขอ 29 พ.ย. 2569 "ทั้งสองแบบ")
--   แบบที่ 1: ตอนบันทึก แนบหลายใบ (หน้าเว็บบันทึกรายการด้วยใบแรกตามเดิม แล้วส่งใบที่เหลือทีละใบ)
--   แบบที่ 2: กลับมาเติมสลิปให้รายการเดิมทีหลัง (เช่นลูกค้าโอนส่วนที่เหลือ) — เติมสลิปไม่เปลี่ยนยอดโอน (ยอดผูกค่าคอม)
--
-- ไม่แตะของเดิม: transfer_deposits.slip_path (ใบแรก) อยู่ที่เดิม, deposit_create_v1 / deposit_slip_path_v1 / deposit_json ไม่เปลี่ยน
-- หน้าเว็บรุ่นเก่ายังเปิดสลิปใบแรกได้ตามเดิม
-- สลิปใบที่ 2 เป็นต้นไปเก็บในตารางใหม่ transfer_deposit_slips (ไฟล์อยู่ bucket deposit-slips เดิม)
-- รวมสูงสุด 5 ใบต่อรายการ (ใบแรก + เพิ่มได้ 4)
--
-- สิทธิ์: ตารางปิดจากคีย์หน้าเว็บ (RLS เปิด ไม่มี policy + ถอนสิทธิ์) ฟังก์ชัน service_role เท่านั้น ผ่าน staff-session
-- ย้อน: supabase/rollback/20261129120000_deposit_extra_slips.sql

create table if not exists public.transfer_deposit_slips (
  id          uuid primary key default gen_random_uuid(),
  deposit_id  uuid not null references public.transfer_deposits(id) on delete cascade,
  slip_path   text not null unique check (slip_path ~ '^[0-9]{4}-[0-9]{2}/[0-9a-f-]{36}\.(jpg|png|webp)$'),
  added_by    uuid references public.staff(id) on delete set null,
  added_at    timestamptz not null default now()
);
create index if not exists transfer_deposit_slips_deposit_idx on public.transfer_deposit_slips (deposit_id, added_at);
alter table public.transfer_deposit_slips enable row level security;
revoke all on table public.transfer_deposit_slips from public, anon, authenticated;

comment on table public.transfer_deposit_slips is
  'สลิปใบที่ 2 เป็นต้นไปของ transfer_deposits — ปิดจากคีย์หน้าเว็บ อ่าน/เขียนผ่าน staff-session deposit_slip_* เท่านั้น';

-- เติมสลิป: รายการต้องมีอยู่ (บทบาทระดับสาขา = สาขาตัวเอง) ยังไม่ยกเลิก และรวมแล้วไม่เกิน 5 ใบ
-- ล็อกแถวรายการก่อนนับ กันสองเครื่องกดเติมพร้อมกันจนเกิน 5
create or replace function public.deposit_slip_add_v1(
  p_actor_staff_id uuid, p_deposit_id uuid, p_branch_id uuid, p_slip_path text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.transfer_deposits%rowtype;
  v_extra int;
begin
  if p_actor_staff_id is null or p_slip_path is null then raise exception 'invalid_deposit_payload'; end if;
  select * into v_row from public.transfer_deposits where id = p_deposit_id for update;
  if not found or (p_branch_id is not null and v_row.branch_id <> p_branch_id) then raise exception 'deposit_not_found'; end if;
  if v_row.cancelled_at is not null then raise exception 'deposit_cancelled'; end if;
  select count(*) into v_extra from public.transfer_deposit_slips where deposit_id = p_deposit_id;
  if v_extra >= 4 then raise exception 'slip_limit'; end if;
  insert into public.transfer_deposit_slips (deposit_id, slip_path, added_by)
  values (p_deposit_id, p_slip_path, p_actor_staff_id);
  return jsonb_build_object('slipCount', v_extra + 2);
end;
$$;

-- สลิปทุกใบของรายการ (ใบแรกก่อน แล้วตามลำดับที่เติม) — null = ไม่พบ/ไม่ใช่สาขาตัวเอง
create or replace function public.deposit_slip_paths_v1(p_deposit_id uuid, p_branch_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'paths', jsonb_build_array(d.slip_path) || coalesce((
      select jsonb_agg(s.slip_path order by s.added_at, s.id)
        from public.transfer_deposit_slips s where s.deposit_id = d.id
    ), '[]'::jsonb),
    'cancelled', d.cancelled_at is not null
  )
    from public.transfer_deposits d
   where d.id = p_deposit_id and (p_branch_id is null or d.branch_id = p_branch_id);
$$;

revoke all on function public.deposit_slip_add_v1(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.deposit_slip_paths_v1(uuid, uuid) from public, anon, authenticated;
grant execute on function public.deposit_slip_add_v1(uuid, uuid, uuid, text) to service_role;
grant execute on function public.deposit_slip_paths_v1(uuid, uuid) to service_role;
