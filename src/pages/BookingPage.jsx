import { useState, useMemo, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { CUSTOMER_TYPES, QUEUE_STATUSES, WORK_START_BLOCK, WORK_END_BLOCK, roomTypeMeta } from "../utils/constants";
import { isPastPlacement } from "../utils/backdateRule";
import { WORK_BLOCKS, blockToTime, formatRecorderLabel, formatThaiDate, getEmptyBookingForm, getTodayStr, isActiveQueueStatus, requiresRecorderNote } from "../utils/helpers";
import { proceduresForRoom, isRoomConfigured, roomLockLabel } from "../utils/roomProcedures";
import { areasForProcedure, durationFromAreas, keepValidAreaIds, areaNamesText } from "../utils/procedureAreas";
import SmartParseBox from "../components/SmartParseBox";
import QueueSourceFields from "../components/QueueSourceFields";
import { QUEUE_SOURCE_ENABLED, sourceLabel } from "../utils/queueSource";
import HnLookup from "../components/HnLookup";
import { useSubmissionLock } from "../hooks/useSubmissionLock";

function StatusBadge({ status }) {
  const s = QUEUE_STATUSES.find((x) => x.value === (status || "pending"));
  if (!s) return null;
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 4,
      padding: "2px 8px", borderRadius: 20, fontSize: 11, fontWeight: 700,
      background: s.bg, color: s.color, whiteSpace: "nowrap",
    }}>
      {s.emoji} {s.label}
    </span>
  );
}

export default function BookingPage({
  form, setForm, editingQueueId, setEditingQueueId, onAbandonDraft,
  depositBooking = null, onCancelDepositBooking,
  branches, rooms, procedures, promos,
  roomSchedules, queues, roomProcedureIndex, procedureAreaIndex,
  onSubmit, onQuickAddPromo, onSmartApply, onBulkBooking, parseHints, todayStats,
  currentUser, showToast, sourcePages = [],
}) {
  const [showQuickPromo, setShowQuickPromo] = useState(false);
  // ค้น HN เจอ = ขึ้นคำใบ้ว่าเคยมีประวัติ แต่ไม่เลือกประเภทให้
  const [hnMatched, setHnMatched] = useState(false);
  const [qpName, setQpName] = useState("");
  const [qpPrice, setQpPrice] = useState("");
  const [qpProcedureId, setQpProcedureId] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  // ลงคิวรอ (Waiting Queue): ยังไม่ระบุห้อง/เวลา — derived straight from form.status
  // so it can never drift out of sync after a save resets the form.
  const isWaitingQueueMode = form.status === "waiting_queue";
  // ปุ่มลงคิวรอ แสดงเฉพาะตอนสร้างใหม่ หรือกำลังแก้ไขคิวที่ "เป็นคิวรอ" อยู่แล้ว
  // (กันไม่ให้เผลอเปลี่ยนคิวที่ยืนยัน/เสร็จแล้วกลับไปเป็นคิวรอผ่านฟอร์มนี้)
  const [waitingQueueToggleAllowed, setWaitingQueueToggleAllowed] = useState(
    () => !editingQueueId || form.status === "waiting_queue"
  );
  useEffect(() => {
    setWaitingQueueToggleAllowed(!editingQueueId || form.status === "waiting_queue");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingQueueId]);
  // ช่อง "ชื่อผู้บันทึกจริง" — ขึ้นเฉพาะคิวที่บัญชีนี้เป็นเจ้าของ (ลงใหม่ หรือแก้ของตัวเอง)
  const editingOriginal = editingQueueId ? queues.find((q) => q.id === editingQueueId) : null;
  const showRecorderNote = requiresRecorderNote(currentUser, editingOriginal);
  const { isSaving: isBookingSaving, run: runBookingSubmit } = useSubmissionLock();
  const { isSaving: isQuickPromoSaving, run: runQuickPromoSave } = useSubmissionLock();
  // Rooms for selected branch
  const branchRooms = useMemo(() => {
    if (!form.branchId) return [];
    return rooms.filter((r) => r.branchId === form.branchId);
  }, [form.branchId, rooms]);

  // Procedures filtered by selected room's type (M or T)
  const selectedRoom = useMemo(() => {
    if (!form.roomId) return null;
    return rooms.find((r) => r.id === form.roomId) || null;
  }, [form.roomId, rooms]);

  // เตียงที่ตั้งค่าแล้วจะเหลือเฉพาะหัตถการที่เตียงนั้นรับ ส่วนเตียงที่ยังไม่ตั้งค่า
  // จะได้ผลเท่ากับกติกาเดิม M/T (กติกาอยู่ใน roomProcedures.js ที่เดียว)
  const filteredProcedures = useMemo(() => {
    if (!selectedRoom) return procedures;
    return proceduresForRoom(roomProcedureIndex, selectedRoom, procedures);
  }, [selectedRoom, procedures, roomProcedureIndex]);

  const roomIsConfigured = !!selectedRoom && isRoomConfigured(roomProcedureIndex, selectedRoom.id);

  // จองจากรายการ "ลูกค้าโอนแล้ว": เลือกห้องแล้วฟอร์มล้างหัตถการ/โปร (พฤติกรรมเดิม) — ใส่โปรที่ลูกค้าโอนกลับให้
  // ถ้าเตียงนั้นรับหัตถการนี้ ทำเฉพาะตอนมีรายการโอนอยู่เท่านั้น การจองปกติไม่เปลี่ยนอะไร
  // ใส่คืนครั้งเดียวต่อการเลือกห้องหนึ่งครั้ง — ถ้าพนักงานล้างหัตถการเองทีหลัง ต้องไม่เด้งกลับมา
  const depositPromo = depositBooking ? promos.find((p) => p.id === depositBooking.promoId && p.active !== false) : null;
  const depositRefillRoomRef = useRef(null);
  useEffect(() => {
    if (!depositPromo || editingQueueId || !form.roomId || form.procedureId) return;
    if (depositRefillRoomRef.current === form.roomId) return;
    if (!filteredProcedures.some((p) => p.id === depositPromo.procedureId)) return;
    depositRefillRoomRef.current = form.roomId;
    setForm((f) => (f.procedureId ? f : { ...f, procedureId: depositPromo.procedureId, promoId: depositPromo.id, price: depositPromo.price }));
  }, [depositPromo, editingQueueId, form.roomId, form.procedureId, filteredProcedures, setForm]);

  // Filtered promos by selected procedure
  // รวมโปรที่ผูกกับหัตถการนี้ + โปรที่ใช้ได้ทุกหัตถการ (procedureId ว่าง) — ตอนนี้ยัง
  // ไม่มีโปรแบบหลังในระบบเลยสักตัว (ธุรกิจนี้ทุกโปรผูกหัตถการเฉพาะ) แต่ Timeline
  // (availablePromos) กรองแบบนี้อยู่แล้วตั้งแต่แรก แก้ให้ตรงกันเผื่ออนาคตมีโปรแบบนี้
  const filteredPromos = useMemo(() => {
    if (!form.procedureId) return promos.filter((p) => p.active);
    return promos.filter((p) => p.active && (p.procedureId === form.procedureId || !p.procedureId));
  }, [form.procedureId, promos]);

  // Auto-fill price when promo changes
  useEffect(() => {
    if (form.promoId) {
      const p = promos.find((x) => x.id === form.promoId);
      if (p) setForm((f) => ({ ...f, price: p.price }));
    }
  }, [form.promoId, promos, setForm]);

  // หา note ของ room schedule ที่ตรงกับห้อง + วันที่เลือก (รองรับหลาย note)
  const scheduleNotes = useMemo(() => {
    if (!form.roomId || !form.date) return [];

    const exactNotes = (roomSchedules || [])
      .filter((s) => s.roomId === form.roomId && s.date === form.date && s.note)
      .map((s) => s.note);

    if (exactNotes.length > 0) return exactNotes;

    return (roomSchedules || [])
      .filter((s) => s.roomId === form.roomId && !s.date && s.note)
      .map((s) => s.note);
  }, [form.roomId, form.date, roomSchedules]);

  // Selected procedure's block count
  const selectedProcBlocks = useMemo(() => {
    if (!form.procedureId) return 0;
    const p = procedures.find((x) => x.id === form.procedureId);
    return p ? p.blocks : 0;
  }, [form.procedureId, procedures]);

  // เลือกประเภทลูกค้าแล้วหรือยัง — ตัวเปิด/ปิดครึ่งล่างของฟอร์มทั้งหมด
  // คิวเก่าที่เปิดมาแก้มีประเภทครบทุกคิวอยู่แล้ว จึงกางให้เองโดยไม่ต้องกดซ้ำ
  const typeChosen = !!form.customerType;

  // ในส่วนที่หุบมีค่าอยู่แล้วหรือยัง — เกิดจากการวางข้อความให้ระบบแยกให้
  // ถ้าไม่บอก แอดมินจะเห็นว่า "เติมข้อมูลให้ 8 ช่อง" แล้วมองไม่เห็นสักช่องเพราะโดนหุบ
  // จงใจไม่บอกเป็นตัวเลข เพราะกล่องวิเคราะห์นับรวมชื่อ/เบอร์/วันที่ที่อยู่นอกส่วนที่หุบด้วย
  // เลขสองที่จะไม่ตรงกัน แล้วคนอ่านจะสงสัยว่าอีกสองช่องหายไปไหน
  const prefilledBelowCount = useMemo(() => {
    const filled = [form.branchId, form.roomId, form.procedureId, form.promoId, form.note]
      .filter((v) => v !== "" && v !== null && v !== undefined).length;
    return filled + (form.timeBlock !== null ? 1 : 0) + (form.price !== "" && form.price != null ? 1 : 0);
  }, [form.branchId, form.roomId, form.procedureId, form.promoId, form.note, form.timeBlock, form.price]);

  // ─── บริเวณของหัตถการ (Diode: รักแร้ / แขน / ขา / hollywood ...) ───
  // หัตถการที่ยังไม่ตั้งค่าบริเวณ → [] → ไม่มีอะไรโผล่ ฟอร์มเหมือนเดิมทุกอย่าง
  const selectedAreas = useMemo(
    () => areasForProcedure(procedureAreaIndex, form.procedureId),
    [procedureAreaIndex, form.procedureId]
  );

  // ตัดบริเวณของหัตถการเก่าที่ค้างในฟอร์มทิ้งเสมอ กันเวลาเพี้ยนตอนสลับหัตถการ
  const pickedAreaIds = useMemo(
    () => keepValidAreaIds(procedureAreaIndex, form.procedureId, form.areaIds),
    [procedureAreaIndex, form.procedureId, form.areaIds]
  );

  // กดบริเวณ = เขียนเวลารวมลง durationBlocks ช่องเดิม (ช่องเดียวกับที่ปุ่ม +/- ใช้)
  // ไม่เลือกบริเวณเลย → null → ตกไปใช้ค่าปกติของหัตถการเหมือนเดิม
  // areaNames เป็นแค่ข้อความไว้แสดงผลว่าคิวนี้เลือกบริเวณไหนไปบ้าง ไม่มีผลต่อการคำนวณเวลา
  // (durationBlocks ทำหน้าที่นั้นอยู่แล้ว) — เก็บคู่กันเพื่อให้แก้ไขคิวทีหลังยังเห็นว่าเลือกอะไรไว้
  function toggleArea(areaId) {
    setForm((f) => {
      const current = keepValidAreaIds(procedureAreaIndex, f.procedureId, f.areaIds);
      const next = current.includes(areaId)
        ? current.filter((id) => id !== areaId)
        : [...current, areaId];
      return {
        ...f,
        areaIds: next,
        durationBlocks: durationFromAreas(procedureAreaIndex, f.procedureId, next),
        areaNames: areaNamesText(procedureAreaIndex, f.procedureId, next),
      };
    });
  }

  // เวลารวมของบริเวณที่ติ๊กไว้ — แยกจาก activeDur เพราะแอดมินยังกด +/- ทับทีหลังได้
  // ถ้าสองค่านี้ไม่ตรงกันแปลว่าปรับเอง ต้องบอกให้เห็น ไม่งั้นตัวเลขบนจอขัดกันเงียบ ๆ
  const areaSumBlocks = useMemo(
    () => durationFromAreas(procedureAreaIndex, form.procedureId, pickedAreaIds) ?? 0,
    [procedureAreaIndex, form.procedureId, pickedAreaIds]
  );

  // Effective duration (override หรือ default จาก procedure) — 0 เมื่อไม่มี procedure
  const activeDur = selectedProcBlocks > 0 ? (form.durationBlocks ?? selectedProcBlocks) : 0;

  // Blocks occupied by existing queues in same room+date (ยกเว้นคิวที่กำลังแก้ไข)
  const occupiedBlocks = useMemo(() => {
    const occupied = new Set();
    if (!form.roomId || !form.date) return occupied;
    queues
      .filter((q) => q.roomId === form.roomId && q.date === form.date && q.id !== editingQueueId && isActiveQueueStatus(q.status))
      .forEach((q) => {
        if (q.timeBlock !== null) {
          const proc = procedures.find((p) => p.id === q.procedureId);
          const dur = q.durationBlocks ?? proc?.blocks ?? 1;
          for (let i = 0; i < dur; i++) occupied.add(q.timeBlock + i);
        }
      });
    return occupied;
  }, [form.roomId, form.date, queues, editingQueueId, procedures]);

  // ช่วงเวลาที่ห้องเปิด (union ของเวลาปกติห้อง + schedules ที่เปิดพิเศษ) ลบด้วย schedules ที่ปิด
  const availableBlocks = useMemo(() => {
    const openB = selectedRoom?.openBlock ?? WORK_START_BLOCK;
    const closeB = selectedRoom?.closeBlock ?? WORK_END_BLOCK;

    if (!form.roomId || !form.date) {
      return WORK_BLOCKS.filter((b) => b.block >= openB && b.block < closeB);
    }

    const schedules = roomSchedules.filter(
      (s) => s.roomId === form.roomId && (s.date === form.date || s.date === "")
    );

    // ปิดทั้งวัน (available=false, ไม่มี block range) → ไม่มี slot เลย
    const isClosedAllDay = schedules.some((s) => !s.available && !s.noteOnly && s.startBlock === null);
    if (isClosedAllDay) return [];

    // Open ranges: default ห้อง + schedules ที่เปิด (union → ต่อเวลาได้)
    const openRanges = [{ start: openB, end: closeB }];
    schedules.forEach((s) => {
      if (s.available && !s.noteOnly && s.startBlock !== null && s.endBlock !== null) {
        openRanges.push({ start: s.startBlock, end: s.endBlock });
      }
    });

    // Block ranges: schedules ที่ปิดเฉพาะช่วง
    const blockRanges = schedules
      .filter((s) => !s.available && !s.noteOnly && s.startBlock !== null && s.endBlock !== null)
      .map((s) => ({ start: s.startBlock, end: s.endBlock }));

    return WORK_BLOCKS.filter((b) => {
      const isOpen = openRanges.some((r) => b.block >= r.start && b.block < r.end);
      if (!isOpen) return false;
      const isBlocked = blockRanges.some((r) => b.block >= r.start && b.block < r.end);
      return !isBlocked;
    });
  }, [form.roomId, form.date, roomSchedules, selectedRoom]);

  // ช่วงเวลาที่จะแสดงในตารางเลือกเวลา (effective open range รวม schedule ที่ต่อเวลา)
  const displayBlocks = useMemo(() => {
    const openB = selectedRoom?.openBlock ?? WORK_START_BLOCK;
    const closeB = selectedRoom?.closeBlock ?? WORK_END_BLOCK;
    let effStart = openB;
    let effEnd = closeB;
    if (form.roomId && form.date) {
      const schedules = roomSchedules.filter(
        (s) => s.roomId === form.roomId && (s.date === form.date || s.date === "")
      );
      schedules.forEach((s) => {
        if (s.available && !s.noteOnly && s.startBlock !== null && s.endBlock !== null) {
          if (s.startBlock < effStart) effStart = s.startBlock;
          if (s.endBlock > effEnd) effEnd = s.endBlock;
        }
      });
    }
    return WORK_BLOCKS.filter((b) => b.block >= effStart && b.block < effEnd);
  }, [form.roomId, form.date, roomSchedules, selectedRoom]);

  // ตรวจสอบ slot ที่เลือกชนกับคิวอื่น
  const hasConflict = useMemo(() => {
    if (form.timeBlock === null || activeDur === 0) return false;
    for (let i = 0; i < activeDur; i++) {
      if (occupiedBlocks.has(form.timeBlock + i)) return true;
    }
    return false;
  }, [form.timeBlock, activeDur, occupiedBlocks]);

  async function handleQuickPromoSave() {
    const trimmed = qpName.trim();
    if (!trimmed) return;
    const duplicate = promos.find((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase());
    if (duplicate) {
      // auto-select โปรซ้ำแทนการสร้างใหม่
      setForm((f) => ({ ...f, promoId: duplicate.id, price: duplicate.price }));
      setShowQuickPromo(false);
      setQpName(""); setQpPrice("");
      return;
    }
    let newPromo;
    try {
      const submission = await runQuickPromoSave(() => onQuickAddPromo({
        name: trimmed,
        procedureId: qpProcedureId || "",
        price: parseInt(qpPrice) || 0,
        active: true,
      }));
      if (!submission.started) return;
      newPromo = submission.result;
    } catch (error) {
      console.error("Quick promo save failed:", error);
      showToast?.("error", "เพิ่มโปรไม่สำเร็จ ข้อมูลยังอยู่ครบ กรุณาลองอีกครั้ง");
      return;
    }
    if (newPromo) {
      // ถ้า procedureId ใน form ยังว่าง ให้เลือกด้วย
      setForm((f) => ({
        ...f,
        procedureId: f.procedureId || qpProcedureId || f.procedureId,
        promoId: newPromo.id,
        price: newPromo.price,
      }));
    }
    setShowQuickPromo(false);
    setQpName(""); setQpPrice(""); setQpProcedureId("");
  }

  function handleClear() {
    // Goal 13: a cleared draft is abandoned, not retried — a stale request ID
    // left over from a failed attempt must not be reused for whatever the
    // operator types next (see fix/goal13-request-id-reset-on-cancel).
    onAbandonDraft?.();
    setForm(getEmptyBookingForm());
    setEditingQueueId(null);
  }

  // 5 รายการล่าสุดที่ account นี้เป็นคนบันทึก — ไว้เช็คว่าข้อมูลลงถูกมั้ยหลังกดบันทึก
  const myRecentQueues = useMemo(() => {
    if (!currentUser) return [];
    return queues
      .filter((q) => q.recordedBy === currentUser.id)
      .slice()
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 5);
  }, [queues, currentUser]);

  return (
    <div>
      <SmartParseBox
        branches={branches}
        rooms={rooms}
        procedures={procedures}
        promos={promos}
        hints={parseHints || { branchAliases: {}, procedureAliases: {}, promoAliases: {}, roomAliases: {}, procedureToRoom: {} }}
        roomProcedureIndex={roomProcedureIndex}
        onApply={onSmartApply}
        onBulkApply={onBulkBooking}
      />

      {depositBooking && !editingQueueId && (
        <div className="card" style={{ marginBottom: 12, padding: "10px 14px", borderColor: "var(--accent)", background: "var(--accent-soft)" }}>
          <div style={{ fontWeight: 800, color: "var(--accent)" }}>💸 กำลังจองให้ลูกค้าที่โอนแล้ว: {depositBooking.customerName}</div>
          <div style={{ fontSize: 12, marginTop: 2 }}>
            {depositBooking.promoName || depositBooking.procedureName} · โอน {Number(depositBooking.amount).toLocaleString("th-TH")} บาท
            {!depositPromo && " · โปรนี้ปิดใช้งานแล้ว กรุณาเลือกโปรเอง"}
            {" "}— เลือกห้อง วัน เวลา และประเภทลูกค้า แล้วกดบันทึก ระบบจะขึ้น “จองแล้ว” ในรายการโอนให้เอง (อย่าเปลี่ยนเบอร์)
          </div>
          <button type="button" className="btn btn-sm btn-secondary" style={{ marginTop: 6 }} onClick={onCancelDepositBooking}>ยกเลิก กลับไปรายการโอน</button>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <h3>📝 ข้อมูลลูกค้า</h3>
          {editingQueueId && (
            <button className="btn btn-sm btn-secondary" onClick={handleClear}>
              ✕ ยกเลิกแก้ไข
            </button>
          )}
        </div>
        <div className="card-body">
          <div className="form-grid">
            {/* ชื่อ + เบอร์โทร */}
            <div className="form-group">
              <label className="form-label"><span className="req">*</span> ชื่อลูกค้า</label>
              <input
                placeholder="เช่น คุณสมหญิง"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div className="form-group">
              <label className="form-label"><span className="req">*</span> เบอร์โทร</label>
              <input
                placeholder="08x-xxx-xxxx"
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              />
            </div>

            {/* บัญชีผู้จัดการสาขาใช้ร่วมกันหลายคนหน้าร้าน — บังคับพิมพ์ชื่อผู้บันทึกจริง
                ตอนลงคิวใหม่ และตอนแก้คิวที่บัญชีตัวเองลงไว้เอง (เห็นเฉพาะบทบาทนี้ บัญชีอื่น
                ไม่มีช่องนี้ ไม่มีอะไรเปลี่ยน) ค่านี้ไม่กระทบผู้ได้ค่าคอม/สถิติ — ยังนับรวม
                เป็นบัญชีผู้จัดการเหมือนเดิมทุกจุด
                แก้คิวที่บัญชีอื่นลงไว้จะไม่มีช่องนี้ และชื่อเดิมบนคิวไม่ถูกเขียนทับ */}
            {showRecorderNote && (
              <div className="form-group full">
                <label className="form-label">
                  <span className="req">*</span> ชื่อผู้บันทึกจริง
                  <span style={{ fontWeight: 400, color: "var(--text3)", marginLeft: 6, fontSize: 11 }}>
                    — บัญชีนี้ใช้ร่วมกันหลายคน ต้องระบุทุกครั้งว่าใครเป็นคนบันทึก
                  </span>
                </label>
                <input
                  placeholder="เช่น โย"
                  value={form.recordedNote || ""}
                  onChange={(e) => setForm((f) => ({ ...f, recordedNote: e.target.value }))}
                />
              </div>
            )}

            {/* HN Lookup — full width row */}
            <div className="form-group full">
              <HnLookup
                phone={form.phone}
                name={form.name}
                onSelect={(c) => {
                  const fullName = `${c.firstname} ${c.lastname}`.trim();
                  // ไม่เลือกประเภทให้ — เคยเลือก "ลูกค้าเก่า" อัตโนมัติ แต่คนมี HN แล้วมาใช้คอร์ส
                  // ก็เยอะ ค่าที่ระบบเลือกให้ยังไงก็โดนกดผ่าน (ข้อมูล มิ.ย.-ก.ย. 2026: คิวที่
                  // ไม่ใช่ครั้งแรกของเบอร์นั้น 22% ยังติ๊กว่า "ลูกค้าใหม่") บอกใบ้ได้ แต่ห้ามเลือกแทน
                  setHnMatched(true);
                  setForm((f) => ({
                    ...f,
                    name: fullName || f.name,
                    phone: c.telephone || f.phone,
                  }));
                }}
              />
            </div>

            {/* ประเภทลูกค้า — ต้องเลือกเองเสมอ ระบบไม่เลือกให้ ส่วนที่เหลือของฟอร์มหุบอยู่จนกว่าจะเลือก */}
            <div className="form-group full">
              <label className="form-label">
                <span className="req">*</span> ประเภทลูกค้า
                {!typeChosen && (
                  <span style={{ fontWeight: 600, color: "var(--amber)", marginLeft: 6, fontSize: 11 }}>
                    — ยังไม่ได้เลือก
                  </span>
                )}
              </label>
              {hnMatched && !typeChosen && (
                <div style={{ fontSize: 11, color: "var(--text3)", marginBottom: 6 }}>
                  🔎 เบอร์นี้เคยมีประวัติในระบบ — เลือกเองว่าเป็น ลูกค้าเก่า หรือ ใช้คอร์ส
                </div>
              )}
              <div className="type-options">
                {CUSTOMER_TYPES.map((ct) => (
                  <button
                    key={ct.value}
                    className={`type-option ${form.customerType === ct.value ? "selected" : ""}`}
                    onClick={() => setForm((f) => ({ ...f, customerType: ct.value }))}
                  >
                    {ct.emoji} {ct.label}
                  </button>
                ))}
              </div>
            </div>

            {/* ─── ตั้งแต่ตรงนี้ลงไปหุบไว้จนกว่าจะเลือกประเภทลูกค้า ───
                กันการรูดผ่านค่าที่ระบบเลือกให้ ซึ่งไปผูกกับเรตค่าคอมมิชชั่นและตัวเลข
                "ต้นทุนต่อลูกค้าใหม่" ในหน้า CEO — เตือนตอนกดบันทึกไม่พอ เพราะกรอกจนจบ
                แล้วค่อยโดนตีกลับคือเสียงานเปล่า ๆ */}
            {!typeChosen && (
              <div className="form-group full" style={{
                border: "1.5px dashed var(--border2)", borderRadius: "var(--radius-sm)",
                background: "var(--surface2)", padding: "14px 16px", textAlign: "center",
              }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text2)" }}>
                  👆 เลือกประเภทลูกค้าก่อน แล้วส่วนที่เหลือจะเปิดให้กรอก
                </div>
                {prefilledBelowCount > 0 && (
                  <div style={{ fontSize: 11, color: "var(--amber)", fontWeight: 600, marginTop: 6 }}>
                    ข้อมูลที่กรอกไว้แล้วยังอยู่ครบ — เลือกประเภทเพื่อดูและแก้ไข
                  </div>
                )}
              </div>
            )}

            {typeChosen && (<>
            {/* ลงคิวรอ (Waiting Queue) */}
            {waitingQueueToggleAllowed && (
              <div className="form-group full">
                <button
                  type="button"
                  onClick={() => {
                    // ล้างห้อง/เวลาเท่านั้น — ความยาวคิวคือสิ่งที่ลูกค้าจองไว้ ไม่ใช่ตำแหน่งบนตาราง
                    // ล้างด้วยแล้วสลับกลับ คิวที่เลือกบริเวณไว้ 50 นาทีจะเหลือ 15 นาทีเงียบ ๆ
                    // ทั้งที่ปุ่มบริเวณยังติ๊กค้างอยู่ (ดู moveToWaitingQueue ใน App.jsx — จุดเดียวกัน)
                    setForm((f) => f.status === "waiting_queue"
                      ? { ...f, status: "pending" }
                      : { ...f, status: "waiting_queue", roomId: "", timeBlock: null }
                    );
                  }}
                  style={{
                    display: "flex", alignItems: "center", gap: 8, width: "100%",
                    padding: "10px 14px", borderRadius: "var(--radius-sm)",
                    border: `1.5px solid ${isWaitingQueueMode ? "#d97706" : "var(--border2)"}`,
                    background: isWaitingQueueMode ? "rgba(217,119,6,0.15)" : "var(--surface2)",
                    color: isWaitingQueueMode ? "#d97706" : "var(--text2)",
                    fontWeight: 700, fontSize: 13, cursor: "pointer",
                  }}
                >
                  ⏳ ลงคิวรอ (Waiting Queue) — ยังไม่ระบุห้อง/เวลา
                </button>
                {isWaitingQueueMode && (
                  <div style={{ marginTop: 6, fontSize: 11, color: "#b45309", fontWeight: 600 }}>
                    จะไม่ระบุห้อง/เวลา — ไปที่หน้า "คิวรอ" เพื่อเรียกลูกค้าเข้ารับบริการเมื่อมีคิวว่าง
                  </div>
                )}
              </div>
            )}

            {/* สาขา + ห้อง */}
            <div className="form-group">
              <label className="form-label"><span className="req">*</span> สาขา</label>
              <select
                value={form.branchId}
                onChange={(e) => setForm((f) => ({ ...f, branchId: e.target.value, roomId: "", procedureId: "", promoId: "", price: "" }))}
              >
                <option value="">-- เลือกสาขา --</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            {!isWaitingQueueMode && (
              <div className="form-group">
                <label className="form-label">ห้องหัตถการ</label>
                <select
                  value={form.roomId}
                  onChange={(e) => setForm((f) => ({ ...f, roomId: e.target.value, procedureId: "", promoId: "", price: "" }))}
                >
                  <option value="">-- เลือกห้อง --</option>
                  {branchRooms.map((r) => {
                    return <option key={r.id} value={r.id}>[{r.type}] {r.name}{r.tiktokOnly ? " · TikTok" : ""}</option>;
                  })}
                </select>
                {roomIsConfigured && (
                  <div style={{ marginTop: 5, fontSize: 11, fontWeight: 700, color: "var(--accent)", lineHeight: 1.5 }}>
                    🔒 เตียงนี้รับ: {roomLockLabel(roomProcedureIndex, selectedRoom, procedures)}
                  </div>
                )}
                {selectedRoom?.tiktokOnly && (
                  <div style={{ marginTop: 5, fontSize: 11, fontWeight: 700, color: "var(--accent)", lineHeight: 1.5 }}>
                    🎵 เตียง TikTok — รับเฉพาะคิวโปร TikTok
                  </div>
                )}
                {selectedRoom?.notes && (
                  <div style={{ marginTop: 5, fontSize: 11, fontWeight: 700, color: "#dc2626", lineHeight: 1.5 }}>
                    ⚠️ {selectedRoom.notes}
                  </div>
                )}
                {scheduleNotes.length > 0 && (
                  <div style={{ marginTop: 4, display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {scheduleNotes.map((note, idx) => (
                      <span key={`${note}_${idx}`} style={{ fontSize: 11, fontWeight: 700, color: "#b45309", lineHeight: 1.5, background: "#fef3c7", borderRadius: 5, padding: "3px 8px" }}>
                        📅 {note}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {QUEUE_SOURCE_ENABLED && (
              <QueueSourceFields form={form} setForm={setForm} pages={sourcePages} required={!editingQueueId} />
            )}

            {/* หัตถการ + โปร */}
            <div className="form-group">
              <label className="form-label">หัตถการหลักที่สนใจ{!editingQueueId && !isWaitingQueueMode && <span style={{ color: "var(--red)" }}> *</span>}</label>
              <select
                value={form.procedureId}
                onChange={(e) => setForm((f) => ({ ...f, procedureId: e.target.value, promoId: "", price: "", durationBlocks: null, areaIds: [], areaNames: "", timeBlock: null }))}
              >
                <option value="">-- เลือกหัตถการ --</option>
                {filteredProcedures.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({p.blocks * 5} นาที)</option>
                ))}
              </select>
              {selectedRoom && (
                <span style={{ fontSize: 11, color: roomTypeMeta(selectedRoom.type).color, fontStyle: "italic", fontWeight: 600 }}>
                  {roomIsConfigured
                    ? `แสดงเฉพาะหัตถการที่ ${selectedRoom.name} รับ (${filteredProcedures.length} รายการ)`
                    : `แสดงเฉพาะหัตถการประเภท ${selectedRoom.type === "T" ? "T (ห้องเครื่อง/ทรีตเมนต์)" : `${selectedRoom.type} (${roomTypeMeta(selectedRoom.type).short})`}`}
                </span>
              )}
            </div>
            <div className="form-group">
              <label className="form-label" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span>
                  โปร/แพ็กเกจที่เลือก
                  {/* บังคับเลือกเฉพาะคิวใหม่ที่เลือกหัตถการแล้วและไม่ใช่คิวรอ — ให้ตรงกับ
                      เงื่อนไขจริงใน App.jsx handleBookingSubmit เป๊ะ ๆ ไม่งั้นดาวโชว์ผิดจังหวะ */}
                  {!editingQueueId && !isWaitingQueueMode && form.procedureId && (
                    <span style={{ color: "var(--red)" }}> *</span>
                  )}
                </span>
                {["superadmin", "head_admin"].includes(currentUser?.role) && (
                  <button
                    type="button"
                    onClick={() => { setShowQuickPromo((v) => !v); setQpName(""); setQpPrice(""); setQpProcedureId(form.procedureId || ""); }}
                    style={{
                      fontSize: 11, fontWeight: 600, padding: "2px 8px",
                      borderRadius: 6, border: "1.5px solid var(--accent)",
                      background: showQuickPromo ? "var(--accent)" : "transparent",
                      color: showQuickPromo ? "#fff" : "var(--accent)",
                      cursor: "pointer", lineHeight: 1.4,
                    }}
                  >
                    {showQuickPromo ? "✕ ยกเลิก" : "➕ เพิ่มโปรด่วน"}
                  </button>
                )}
              </label>
              <select
                value={form.promoId}
                onChange={(e) => setForm((f) => ({ ...f, promoId: e.target.value }))}
              >
                <option value="">-- เลือกโปร --</option>
                {filteredPromos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — ฿{p.price.toLocaleString()}
                  </option>
                ))}
              </select>

              {/* Quick add promo inline form */}
              {showQuickPromo && (
                <div style={{
                  marginTop: 8, padding: "10px 12px", borderRadius: "var(--radius-sm)",
                  border: "1.5px solid var(--accent)", background: "var(--surface2)",
                  display: "flex", flexDirection: "column", gap: 8,
                }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)" }}>
                    ➕ เพิ่มโปรใหม่ด่วน
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {/* หัตถการที่ผูก */}
                    <select
                      value={qpProcedureId}
                      onChange={(e) => setQpProcedureId(e.target.value)}
                      style={{ flex: "2 1 150px", minWidth: 0 }}
                    >
                      <option value="">-- หัตถการที่สนใจ --</option>
                      {filteredProcedures.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                    <input
                      autoFocus
                      placeholder="ชื่อโปร/แพ็กเกจ *"
                      value={qpName}
                      onChange={(e) => setQpName(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleQuickPromoSave()}
                      style={{ flex: "2 1 130px", minWidth: 0 }}
                    />
                    <input
                      type="number"
                      placeholder="ราคา (฿)"
                      value={qpPrice}
                      onChange={(e) => setQpPrice(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleQuickPromoSave()}
                      style={{ flex: "1 1 90px", minWidth: 0 }}
                    />
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={handleQuickPromoSave}
                      disabled={!qpName.trim() || isQuickPromoSaving}
                    >
                      {isQuickPromoSaving ? "กำลังบันทึก..." : "บันทึก"}
                    </button>
                  </div>
                  {/* ตรวจโปรซ้ำ live */}
                  {qpName.trim() && (() => {
                    const dup = promos.find((p) => p.name.trim().toLowerCase() === qpName.trim().toLowerCase());
                    return dup ? (
                      <div style={{ fontSize: 11, color: "var(--amber)", fontWeight: 600 }}>
                        ⚠️ มีโปร "{dup.name}" อยู่แล้ว — กด บันทึก เพื่อเลือกโปรนี้แทน
                      </div>
                    ) : null;
                  })()}
                </div>
              )}
            </div>

            {/* บริเวณที่ทำ — โผล่เฉพาะหัตถการที่ตั้งค่าบริเวณไว้แล้ว
                หัตถการที่ยังไม่ตั้งค่า ฟอร์มเหมือนเดิมทุกอย่าง (ดู src/utils/procedureAreas.js) */}
            {selectedAreas.length > 0 && (
              <div className="form-group full">
                <label className="form-label">
                  บริเวณที่ทำ
                  <span style={{ fontWeight: 400, color: "var(--text3)", marginLeft: 6, fontSize: 11 }}>
                    เลือกได้หลายจุด ระบบบวกเวลาให้เอง — ไม่เลือกก็ได้ จะใช้เวลาปกติ {selectedProcBlocks * 5} นาที
                  </span>
                </label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {selectedAreas.map((a) => {
                    const on = pickedAreaIds.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => toggleArea(a.id)}
                        style={{
                          display: "inline-flex", alignItems: "center", gap: 6,
                          padding: "6px 12px", borderRadius: 20, cursor: "pointer",
                          border: `1.5px solid ${on ? "var(--accent)" : "var(--border2)"}`,
                          background: on ? "var(--accent)" : "var(--surface2)",
                          color: on ? "#fff" : "var(--text)",
                          fontSize: 13, fontWeight: 600,
                        }}
                      >
                        {on ? "✓ " : ""}{a.name}
                        <span style={{
                          fontSize: 10, fontFamily: "var(--mono)", fontWeight: 700,
                          opacity: 0.85,
                        }}>
                          {a.blocks * 5}น
                        </span>
                      </button>
                    );
                  })}
                </div>
                {pickedAreaIds.length > 0 && (
                  <span style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)", marginTop: 6, display: "inline-block" }}>
                    ⏱ รวม {areaSumBlocks * 5} นาที ({pickedAreaIds.length} บริเวณ)
                    {areaSumBlocks !== activeDur && (
                      <span style={{ color: "var(--amber)" }}> · ปรับเองเป็น {activeDur * 5} นาที</span>
                    )}
                  </span>
                )}
              </div>
            )}

            {/* ราคา + วันที่ */}
            <div className="form-group">
              <label className="form-label">ราคา (บาท)</label>
              <div className="price-display">
                {form.price ? `฿${Number(form.price).toLocaleString()}` : "—"}
                <span>{form.promoId ? "Auto" : "เลือกโปรเพื่อแสดงราคา"}</span>
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">วันที่</label>
              <input
                type="date"
                value={form.date}
                min={!editingQueueId ? getTodayStr() : undefined}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
              />
            </div>

            {/* เลือกเวลา */}
            {!isWaitingQueueMode && (
            <div className="form-group full">
              <label className="form-label">
                เวลานัด (บล็อค 5 นาที)
                {selectedProcBlocks > 0 && (
                  <span style={{ fontWeight: 400, color: "var(--accent)", marginLeft: 8, display: "inline-flex", alignItems: "center", gap: 5 }}>
                    • ใช้
                    <button type="button"
                      onClick={() => setForm(f => ({ ...f, durationBlocks: Math.max(1, (f.durationBlocks ?? selectedProcBlocks) - 1) }))}
                      style={{ padding: "1px 7px", borderRadius: 4, border: "1.5px solid var(--border2)", background: "var(--surface2)", cursor: "pointer", fontWeight: 800, fontSize: 14, lineHeight: 1 }}>−</button>
                    <span style={{ fontWeight: 700, minWidth: 24, textAlign: "center" }}>{activeDur}</span>
                    <button type="button"
                      onClick={() => setForm(f => ({ ...f, durationBlocks: (f.durationBlocks ?? selectedProcBlocks) + 1 }))}
                      style={{ padding: "1px 7px", borderRadius: 4, border: "1.5px solid var(--border2)", background: "var(--surface2)", cursor: "pointer", fontWeight: 800, fontSize: 14, lineHeight: 1 }}>+</button>
                    บล็อค ({activeDur * 5} นาที)
                    {form.durationBlocks !== null && form.durationBlocks !== selectedProcBlocks && (
                      <button type="button" onClick={() => setForm(f => ({ ...f, durationBlocks: null }))}
                        style={{ fontSize: 10, padding: "1px 6px", borderRadius: 4, border: "1.5px solid var(--border2)", background: "transparent", cursor: "pointer", color: "var(--text3)" }}>reset</button>
                    )}
                  </span>
                )}
              </label>
              {form.timeBlock !== null && activeDur > 0 && (
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ color: hasConflict ? "var(--red)" : "var(--green)" }}>
                    {hasConflict ? "⚠️ ชนกับคิวอื่น!" : `⏱ ${blockToTime(form.timeBlock)} — ${blockToTime(form.timeBlock + activeDur)}`}
                  </span>
                  {form.durationBlocks !== null && form.durationBlocks !== selectedProcBlocks && (
                    <span style={{ fontSize: 11, fontWeight: 600, color: "var(--amber)", display: "flex", alignItems: "center", gap: 4 }}>
                      ⚡ ระยะเวลา override: {activeDur} บล็อค ({activeDur * 5} นาที) — ค่าปกติ {selectedProcBlocks} บล็อค ({selectedProcBlocks * 5} นาที)
                    </span>
                  )}
                </div>
              )}
              {/* Legend */}
              {form.roomId && (
                <div style={{ display: "flex", gap: 10, fontSize: 11, marginBottom: 6, flexWrap: "wrap" }}>
                  <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 2, background: "var(--accent)", display: "inline-block" }} />
                    เวลาที่เลือก
                  </span>
                  <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 2, background: "#e8c5bb", display: "inline-block" }} />
                    มีคิวแล้ว
                  </span>
                  <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 2, background: "var(--surface3)", display: "inline-block" }} />
                    ปิด / ไม่พร้อม
                  </span>
                </div>
              )}
              <div className="time-grid">
                {displayBlocks.map((b) => {
                  const isStart = form.timeBlock === b.block;
                  const isInRange = form.timeBlock !== null && activeDur > 0
                    && b.block > form.timeBlock && b.block < form.timeBlock + activeDur;
                  const isOccupied = occupiedBlocks.has(b.block);
                  const isClosed = !availableBlocks.find((ab) => ab.block === b.block);
                  const isPast = !isStart && isPastPlacement(form.date, b.block);
                  const isDisabled = isOccupied || isClosed || isPast;
                  return (
                    <div
                      key={b.block}
                      className={`time-block ${isStart ? "selected" : ""} ${isInRange ? "in-range" : ""} ${isDisabled ? "disabled" : ""}`}
                      style={
                        isInRange
                          ? {}
                          : isOccupied && !isStart
                          ? { background: "#e8c5bb", borderColor: "#c8957e", color: "var(--accent)", opacity: 0.7 }
                          : isClosed || isPast
                          ? { background: "var(--surface3)", borderColor: "var(--border2)", color: "var(--text3)" }
                          : {}
                      }
                      title={isOccupied && !isStart ? "เวลานี้มีคิวแล้ว" : isClosed ? "ห้องปิด/ไม่พร้อม" : isPast ? "ผ่านไปแล้ว" : ""}
                      onClick={() => {
                        if (isOccupied && !isStart) {
                          showToast?.("error", `⚠️ ${b.time} มีคิวอยู่แล้ว กรุณาเลือกเวลาอื่น`);
                          return;
                        }
                        if (isPast) {
                          showToast?.("error", `⚠️ ${b.time} ผ่านไปแล้ว ลงคิวย้อนหลังไม่ได้`);
                          return;
                        }
                        if (!isDisabled) setForm((f) => ({ ...f, timeBlock: b.block }));
                      }}
                    >
                      {b.time}
                    </div>
                  );
                })}
              </div>
            </div>
            )}

            {/* หมายเหตุ */}
            <div className="form-group full">
              <label className="form-label">หมายเหตุ</label>
              <textarea
                placeholder="เช่น สนใจ Filler ปากด้วย / ลูกค้า VIP / แพ้ยาชา / คอร์สเหลือ 2 ครั้ง..."
                value={form.note}
                onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              />
            </div>
            </>)}
          </div>

          {typeChosen && (
          <div style={{ display: "flex", gap: 10, marginTop: 20, justifyContent: "flex-end", alignItems: "center", flexWrap: "wrap" }}>
            {currentUser && !editingQueueId && (
              <span style={{ fontSize: 12, color: "var(--text2)", marginRight: "auto", display: "flex", alignItems: "center", gap: 5 }}>
                📝 บันทึกโดย:
                <span style={{ fontWeight: 700, color: "var(--accent)" }}>
                  {formatRecorderLabel(currentUser, form.recordedNote)}
                </span>
              </span>
            )}
            <button className="btn btn-secondary" onClick={handleClear} disabled={isBookingSaving}>ล้างฟอร์ม</button>
            <button className="btn btn-primary" onClick={() => setConfirmOpen(true)} disabled={isBookingSaving}>
              {editingQueueId ? "💾 บันทึกการแก้ไข" : "✅ บันทึกคิว"}
            </button>
          </div>
          )}
        </div>
      </div>

      {/* ── Confirm Booking Popup ── */}
      {confirmOpen && (() => {
        const branch = branches.find((b) => b.id === form.branchId);
        const room = rooms.find((r) => r.id === form.roomId);
        const procedure = procedures.find((p) => p.id === form.procedureId);
        const promo = promos.find((p) => p.id === form.promoId);
        return createPortal(
          <div
            style={{ position: "fixed", inset: 0, zIndex: 9999, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", justifyContent: "center" }}
            onClick={() => setConfirmOpen(false)}
          >
            <div
              style={{ background: "var(--surface)", borderRadius: 16, padding: "24px 28px", minWidth: 320, maxWidth: 420, boxShadow: "0 8px 40px rgba(0,0,0,0.36)", width: "90%" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 16, color: "var(--accent)" }}>✅ ยืนยันการบันทึกคิว</div>
              {isWaitingQueueMode && (
                <div style={{
                  marginBottom: 14, padding: "6px 12px", borderRadius: 20, display: "inline-flex",
                  fontSize: 12, fontWeight: 700, color: "#d97706", background: "rgba(217,119,6,0.15)",
                }}>
                  ⏳ คิวรอ (Waiting Queue) — ยังไม่ระบุห้อง/เวลา
                </div>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13, marginBottom: 20 }}>
                {[
                  ["👤 ชื่อ",        form.name || "—"],
                  ["📞 เบอร์",       form.phone || "—"],
                  ["🏢 สาขา",      branch?.name || "—"],
                  ["🚪 ห้อง",       room ? `[${room.type}] ${room.name}` : "—"],
                  ["📅 วันที่",     form.date || "—"],
                  ["⏰ เวลา",       form.timeBlock !== null
                    ? `${blockToTime(form.timeBlock)} — ${blockToTime(form.timeBlock + (form.durationBlocks ?? procedure?.blocks ?? 0))} (${(form.durationBlocks ?? procedure?.blocks ?? 0) * 5} นาที${form.durationBlocks !== null && form.durationBlocks !== procedure?.blocks ? " ⚡ override" : ""})`
                    : "—"],
                  ["💉 หัตถการ",  procedure?.name || "—"],
                  ["🏷️ โปร/แพ็ก",  promo?.name || "—"],
                  ["💰 ราคา",      form.price ? `฿${Number(form.price).toLocaleString()}` : "—"],
                  ...(QUEUE_SOURCE_ENABLED ? [["📣 ช่องทาง", sourceLabel(form) || "—"]] : []),
                  ["📝 Note",       form.note || "—"],
                ].map(([label, value]) => (
                  <div key={label} style={{ display: "flex", gap: 8 }}>
                    <span style={{ color: "var(--text3)", minWidth: 90 }}>{label}</span>
                    <span style={{ fontWeight: value === "—" ? 400 : 600, color: value === "—" ? "var(--text3)" : "var(--text1)" }}>{value}</span>
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                <button className="btn btn-secondary" onClick={() => setConfirmOpen(false)} disabled={isBookingSaving}>แก้ไข</button>
                <button
                  className="btn btn-primary"
                  disabled={isBookingSaving}
                  onClick={async () => {
                    const submission = await runBookingSubmit(() => onSubmit());
                    if (submission.started && submission.result) setConfirmOpen(false);
                  }}
                >
                  {isBookingSaving ? "กำลังบันทึก..." : editingQueueId ? "💾 ยืนยันแก้ไข" : "✅ ยืนยันบันทึก"}
                </button>
              </div>
            </div>
          </div>,
          document.body
        );
      })()}

      {currentUser && myRecentQueues.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-header">
            <h3>🕘 รายการที่บันทึกล่าสุดของฉัน</h3>
          </div>
          <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {myRecentQueues.map((q) => {
              const room = rooms.find((r) => r.id === q.roomId);
              const proc = procedures.find((p) => p.id === q.procedureId);
              return (
                <div
                  key={q.id}
                  style={{
                    display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
                    padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)",
                    background: "var(--surface2)", fontSize: 12,
                  }}
                >
                  <span style={{ fontWeight: 700, color: "var(--text1)" }}>{q.name || "—"}</span>
                  <span style={{ color: "var(--text3)" }}>{proc?.name || "—"}</span>
                  <span style={{ color: "var(--text3)" }}>
                    {room ? `[${room.type}] ${room.name}` : "—"}
                  </span>
                  <span style={{ color: "var(--text3)" }}>
                    {q.date ? formatThaiDate(q.date) : "—"}
                    {q.timeBlock !== null && q.timeBlock !== undefined ? ` ${blockToTime(q.timeBlock)}` : ""}
                  </span>
                  {q.price ? (
                    <span style={{ color: "var(--text3)" }}>฿{Number(q.price).toLocaleString()}</span>
                  ) : null}
                  <span style={{ marginLeft: "auto" }}>
                    <StatusBadge status={q.status} />
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Quick stats */}
      <div className="stats-row">
        <div className="stat-box">
          <div className="num" style={{ color: "var(--accent)" }}>{todayStats.total}</div>
          <div className="lbl">คิววันนี้</div>
        </div>
        <div className="stat-box">
          <div className="num" style={{ color: "var(--green)" }}>{todayStats.new}</div>
          <div className="lbl">ลูกค้าใหม่</div>
        </div>
        <div className="stat-box">
          <div className="num" style={{ color: "var(--blue)" }}>{todayStats.old}</div>
          <div className="lbl">ลูกค้าเก่า</div>
        </div>
        <div className="stat-box">
          <div className="num" style={{ color: "var(--amber)" }}>{todayStats.course}</div>
          <div className="lbl">ใช้คอร์ส</div>
        </div>
      </div>
    </div>
  );
}
