// รายชื่อเพจจำลองในหน่วยความจำ (โหมดเดโม)
const pages = [
  { id: "pg1", channel: "facebook", name: "Class Clinic - สาขาขอนแก่น", branchId: "b1", active: true },
  { id: "pg2", channel: "facebook", name: "Class Clinic - สาขาสยาม", branchId: "b2", active: true },
  { id: "pg3", channel: "facebook", name: "Class Clinic คลาสคลินิก", branchId: "", active: true },
  { id: "pg7", channel: "facebook", name: "Class Clinic เลเซอร์กำจัดขน", branchId: "", active: true },
  { id: "pg4", channel: "tiktok", name: "classclinic.official", branchId: "", active: true },
  { id: "pg5", channel: "line", name: "Class ธรรมดา", branchId: "", active: true },
  { id: "pg6", channel: "line", name: "Class Go", branchId: "", active: true },
];
export async function fetchSourcePages() { return pages.map((p) => ({ ...p })); }
export async function saveSourcePage(p) {
  if (pages.some((x) => x.id !== p.id && x.channel === p.channel && x.name.trim().toLowerCase() === p.name.trim().toLowerCase())) throw new Error("duplicate_page");
  const row = { ...p, name: p.name.trim(), id: p.id || `pg${pages.length + 1}` };
  const i = pages.findIndex((x) => x.id === row.id);
  if (i >= 0) pages[i] = row; else pages.push(row);
  return { ...row };
}
