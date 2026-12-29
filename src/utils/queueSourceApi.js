// รายชื่อเพจ: อ่านตรงได้ (ไม่ใช่ข้อมูลลูกค้า) เขียนผ่าน staff-session เท่านั้น — โหมดเดโมสลับเป็น scripts/screenshot/mockQueueSourceApi.js
import { supabase } from "./supabaseClient";
import { getServerSessionToken, saveQueueSourcePage } from "./sessionAuth";
import { mapSourcePageRow } from "./queueSource";

export async function fetchSourcePages() {
  const { data, error } = await supabase.from("queue_source_pages").select("id,channel,name,branch_id,active").order("name");
  if (error) throw error;
  return (data || []).map(mapSourcePageRow);
}

export async function saveSourcePage(page) {
  const { page: row } = await saveQueueSourcePage(getServerSessionToken(), page);
  return mapSourcePageRow(row);
}
