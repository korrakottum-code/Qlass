import { useMemo, useState } from "react";
import { PAGE_CHANNELS, channelLabel } from "../utils/queueSource";
import { saveSourcePage } from "../utils/queueSourceApi";
import { useSubmissionLock } from "../hooks/useSubmissionLock";

// รายชื่อเพจที่ให้เลือกตอนลงคิว (superadmin / head_admin) — ไม่มีปุ่มลบ: คิวเก่าอ้างเพจอยู่ ให้ปิดใช้แทน
const EMPTY = { id: "", channel: "facebook", name: "", branchId: "", active: true };

function saveErrorText(error) {
  const status = error?.context?.status;
  if (status === 401 || error?.message === "invalid_session") return "การเข้าสู่ระบบหมดอายุ — ออกจากระบบแล้วเข้าใหม่";
  if (status === 409 || error?.message === "duplicate_page") return "มีเพจชื่อนี้ในช่องทางนี้แล้ว";
  return "บันทึกไม่สำเร็จ กรุณาลองอีกครั้ง";
}

export default function QueueSourcePagesPage({ pages, branches, onSaved, onToast }) {
  const [draft, setDraft] = useState(EMPTY);
  const [search, setSearch] = useState("");
  const { isSaving, run } = useSubmissionLock();
  const branchName = useMemo(() => Object.fromEntries((branches || []).map((b) => [b.id, b.name])), [branches]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (pages || [])
      .filter((p) => !q || `${p.name} ${branchName[p.branchId] || ""} ${channelLabel(p.channel)}`.toLowerCase().includes(q))
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, "th"));
  }, [pages, search, branchName]);

  async function save(page) {
    await run(async () => {
      try {
        onSaved(await saveSourcePage({ ...page, name: page.name.trim() }));
        setDraft(EMPTY);
        onToast("success", "บันทึกเพจแล้ว");
      } catch (error) {
        console.error("Save source page failed:", error);
        onToast("error", saveErrorText(error));
      }
    });
  }

  return (
    <div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header"><h3>{draft.id ? "✏️ แก้ไขเพจ" : "➕ เพิ่มเพจ"}</h3></div>
        <div className="card-body">
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">ช่องทาง</label>
              <select aria-label="ช่องทางของเพจ" value={draft.channel} onChange={(e) => setDraft((d) => ({ ...d, channel: e.target.value }))}>
                {PAGE_CHANNELS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label"><span className="req">*</span> ชื่อเพจ / บัญชี</label>
              <input aria-label="ชื่อเพจหรือบัญชี" maxLength={120} value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} />
            </div>
            <div className="form-group">
              <label className="form-label">สาขาของเพจ</label>
              <select aria-label="สาขาของเพจ" value={draft.branchId} onChange={(e) => setDraft((d) => ({ ...d, branchId: e.target.value }))}>
                <option value="">เพจกลาง (ไม่ผูกสาขา)</option>
                {(branches || []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
            {draft.id && <button className="btn btn-secondary" disabled={isSaving} onClick={() => setDraft(EMPTY)}>ยกเลิก</button>}
            <button className="btn btn-primary" disabled={isSaving || !draft.name.trim()} onClick={() => save(draft)}>
              {isSaving ? "กำลังบันทึก..." : draft.id ? "บันทึกการแก้ไข" : "เพิ่มเพจ"}
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h3>📣 เพจทั้งหมด ({(pages || []).length})</h3></div>
        <div className="card-body">
          <input aria-label="ค้นหาเพจ" placeholder="ค้นหาชื่อเพจหรือสาขา" value={search} onChange={(e) => setSearch(e.target.value)} style={{ marginBottom: 12 }} />
          <div style={{ overflowX: "auto" }}>
            <table className="data-table">
              <thead><tr><th>ช่องทาง</th><th>ชื่อเพจ</th><th>สาขา</th><th>สถานะ</th><th>จัดการ</th></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} style={{ opacity: p.active ? 1 : 0.55 }}>
                    <td>{channelLabel(p.channel)}</td>
                    <td style={{ fontWeight: 600 }}>{p.name}</td>
                    <td>{branchName[p.branchId] || "เพจกลาง"}</td>
                    <td>{p.active ? "ใช้งาน" : "ปิดใช้"}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button className="btn btn-sm btn-secondary" disabled={isSaving} onClick={() => { setDraft(p); window.scrollTo({ top: 0, behavior: "smooth" }); }}>แก้ไข</button>
                        <button className="btn btn-sm btn-secondary" disabled={isSaving} onClick={() => save({ ...p, active: !p.active })}>{p.active ? "ปิดใช้" : "เปิดใช้"}</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <div style={{ padding: 16, textAlign: "center", color: "var(--text3)" }}>ไม่พบเพจ</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
