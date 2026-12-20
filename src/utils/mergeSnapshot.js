// รวมข้อมูลก้อนที่โหลดมา (snapshot) เข้ากับของที่ Realtime ส่งมาระหว่างโหลด — ฟังก์ชันล้วน
//   prev       — state ปัจจุบัน (แถวที่มีอยู่ = มาจาก Realtime ระหว่างโหลด สดกว่า snapshot เสมอ)
//   rows       — ก้อนที่โหลดมา
//   deletedIds — id ที่ถูกลบระหว่างโหลด ห้ามโผล่กลับมา
export function mergeSnapshot(prev, rows, deletedIds = new Set()) {
  const live = new Map(prev.map((x) => [x.id, x]));
  const out = [];
  for (const row of rows || []) {
    if (deletedIds.has(row.id)) continue;
    out.push(live.get(row.id) ?? row);
    live.delete(row.id);
  }
  return [...out, ...live.values()];
}
