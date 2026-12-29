import { formatThaiDate, getTodayStr } from "../utils/helpers";

const PAGE_TITLES = {
  "ceo-dashboard": "👑 CEO Dashboard",
  booking: "📝 บันทึกคิว",
  "booking-edit": "✏️ แก้ไขคิว",
  "queue-table": "📋 ตารางคิว",
  "waiting-queue": "⏳ คิวรอ (Waiting Queue)",
  timeline: "🗓️ Timeline คิว",
  export: "📥 Export ข้อมูล",
  tickets: "🎫 แจ้งปัญหาระบบ",
  coupons: "🎟️ คูปอง",
  deposits: "💸 ลูกค้าโอนแล้ว รอจองคิว",
  "online-booking": "🌐 จองออนไลน์ (ลูกค้า)",
  "queue-pages": "📣 เพจ / ช่องทาง",
  "activity-log": "🔍 ประวัติการลบ",
  branches: "🏢 จัดการสาขา",
  procedures: "💉 จัดการหัตถการ",
  promos: "🏷️ จัดการโปร/แพ็กเกจ",
  rooms: "🚪 จัดการห้องหัตถการ",
  "room-schedule": "📅 ตารางห้อง/เครื่อง",
  summary: "📊 สรุปประจำวัน",
  capacity: "🟢 คิวว่าง (Capacity)",
  commission: "💰 ค่าคอมมิชชั่น",
  staff: "👥 จัดการพนักงาน",
  manual: "📖 คู่มือการใช้งาน",
};

export default function TopBar({ page, isEditing, supabaseError }) {
  const titleKey = page === "booking" && isEditing ? "booking-edit" : page;
  return (
    <div className="top-bar">
      <h2>{PAGE_TITLES[titleKey] || page}</h2>
      <div className="top-bar-right">
        {supabaseError && (
          <span style={{
            fontSize: 11, color: "#22c55e", background: "rgba(34, 197, 94, 0.1)",
            padding: "4px 8px", borderRadius: 4, marginRight: 8,
          }}>
            🎯 โหมดตัวอย่าง
          </span>
        )}
        <span style={{ fontSize: 12, color: "var(--text3)" }}>
          {formatThaiDate(getTodayStr())}
        </span>
      </div>
    </div>
  );
}
