import { channelOptions, pageFieldLabel, pagesForChannel, pageSelection, UNLISTED_PAGE, UNLISTED_PAGE_NAME } from "../utils/queueSource";

// ช่องทาง + ชื่อเพจ ใช้ร่วมกันทั้งหน้าบันทึกคิวและป๊อปอัป Timeline
// required = คิวใหม่ (คิวเก่าที่ไม่เคยมีข้อมูลนี้แก้ได้โดยไม่ต้องเติม)
export default function QueueSourceFields({ form, setForm, pages, required, groupClass = "form-group", labelProps = { className: "form-label" }, selectStyle }) {
  const { own, shared, others } = pagesForChannel(pages, form.sourceChannel, form.branchId);
  // เพจที่ปิดใช้ไปแล้วแต่คิวนี้เคยเลือกไว้ ต้องยังเห็นชื่อเดิม
  const listed = [...own, ...shared, ...others].some((p) => p.id === form.sourcePageId);
  const showPage = own.length + shared.length + others.length > 0 || !!form.sourcePageName;
  const pageValue = form.sourcePageId || (form.sourcePageName ? UNLISTED_PAGE : "");
  const star = required && <span style={{ color: "var(--red)" }}>* </span>;
  const option = (p) => <option key={p.id} value={p.id}>{p.name}</option>;
  return (
    <>
      <div className={groupClass}>
        <label {...labelProps}>{star}ช่องทางที่ลูกค้าติดต่อมา</label>
        <select
          aria-label="ช่องทางที่ลูกค้าติดต่อมา"
          style={selectStyle}
          value={form.sourceChannel || ""}
          onChange={(e) => setForm((f) => ({ ...f, sourceChannel: e.target.value, sourcePageId: "", sourcePageName: "" }))}
        >
          <option value="">-- เลือกช่องทาง --</option>
          {channelOptions(form.sourceChannel).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </div>
      {showPage && (
        <div className={groupClass}>
          <label {...labelProps}>{star}{pageFieldLabel(form.sourceChannel)}</label>
          <select
            aria-label={pageFieldLabel(form.sourceChannel)}
            style={selectStyle}
            value={pageValue}
            onChange={(e) => setForm((f) => ({ ...f, ...pageSelection(e.target.value, pages) }))}
          >
            <option value="">-- เลือก{pageFieldLabel(form.sourceChannel)} --</option>
            {form.sourcePageId && !listed && <option value={form.sourcePageId}>{form.sourcePageName} (ปิดใช้แล้ว)</option>}
            {own.length > 0 && <optgroup label="เพจของสาขานี้">{own.map(option)}</optgroup>}
            {shared.length > 0 && <optgroup label={form.sourceChannel === "line" ? "ใช้ทุกสาขา" : "เพจกลาง (ใช้ทุกสาขา)"}>{shared.map(option)}</optgroup>}
            {others.length > 0 && <optgroup label={form.branchId ? "เพจสาขาอื่น" : "เพจรายสาขา"}>{others.map(option)}</optgroup>}
            {(form.sourceChannel !== "line" || pageValue === UNLISTED_PAGE) && <option value={UNLISTED_PAGE}>{UNLISTED_PAGE_NAME}</option>}
          </select>
        </div>
      )}
    </>
  );
}
