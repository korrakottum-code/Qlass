import { useState, useEffect, useMemo, useCallback, useRef, lazy, Suspense } from "react";
import { PROCEDURE_CATEGORIES, ROLES } from "./utils/constants";

import { getEmptyBookingForm, getTodayStr, formatThaiDate, canViewAllBranches, filterByUserBranch, blockToTime, isRoomRangeClosed, buildOverdueMoveNote, roleAtLeast, isActiveQueueStatus, requiresRecorderNote } from "./utils/helpers";
import { findUncoveredRanges, mergeRanges, addDays } from "./utils/queueRanges";
import { retryLoad } from "./utils/retryLoad";
import { mergeSnapshot } from "./utils/mergeSnapshot";

// ขอบบนของช่วงที่ "ไม่มีวันหมด" — การโหลดที่ไม่ใส่ untilDate จะได้คิวล่วงหน้าทุกวันมาด้วย
const FUTURE_DATE = "9999-12-31";
// เปิดแอป 2 จังหวะ (21 ธ.ค. 2569): เมื่อวาน+วันนี้+ล่วงหน้าก่อน (~22,000 คิว) ให้เข้าใช้ได้เลย แล้วค่อยเติมย้อนหลังถึง 30 วัน
// เบื้องหลัง — เดิมรอครบ ~100,000 คิวก่อนถึงจะเข้าได้ (กลาง 12.6 วิ) ข้อมูลที่ได้ตอนจบเท่าเดิม
const OPENING_PAST_DAYS = 1;
const HISTORY_PAST_DAYS = 30;
// ตารางเตียงโหลดย้อนกว่าคิวนิดหน่อยตั้งแต่แรก (เพิ่มแค่ ~2,500 แถว) หน้าที่ดู 7 วันที่ผ่านมาจะเห็นเตียงปิดถูกต้องทันที
// และใช้เป็นเส้นแบ่งก้อนย้อนหลัง: 8 วันล่าสุดมาก่อน (หน้าผู้บริหาร/สรุปใช้บ่อย) แล้วค่อยที่เหลือ
const RECENT_PAST_DAYS = 8;
// งานเบื้องหลังที่ล้มซ้ำ ๆ พักยาวขึ้น — ไม่ซ้ำเติมฐานข้อมูลตอนช้า
const BACKGROUND_RETRY_MAX_MS = 60000;
// โหลดตอนเปิดนานเกินนี้ = ตารางเตียงที่ได้มาตอนต้นอาจเก่าแล้ว
const SLOW_CORE_LOAD_MS = 2 * 60 * 1000;
// ปุ่ม Backup รอก้อนย้อนหลังได้นานสุดเท่านี้ แล้วถามว่าจะเอาเท่าที่มีไหม
const BACKUP_HISTORY_WAIT_MS = 2 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// <input type="date"> ยิง onChange ทุกตัวอักษรที่พิมพ์ในช่องปี ("0002-…", "0020-…", "0202-…") — ถ้าไม่กัน
// จะกลายเป็นขอ "ตั้งแต่ปี 2 ถึงวันนี้" = ทั้งตาราง คำขอที่ from เก่ากว่านี้จึงถูกข้าม (ข้อมูลจริงไม่มีก่อนปีนี้)
const MIN_RANGE_DATE = "2000-01-01";
import {
  getAllStaff, getAllBranches, getAllProcedures, getAllPromos, getAllRooms, getAllRoomSchedules, getAllQueues,
  getAllRoomProcedures, setRoomProcedures as setRoomProceduresDB,
  mapRoomScheduleRow, mapRoomProcedureRow, deleteBedSwitchClosures,
  createBranch, updateBranch, deleteBranch as deleteBranchDB,
  createProcedure, updateProcedure, deleteProcedure as deleteProcedureDB,
  getAllProcedureAreas, createProcedureArea, updateProcedureArea, deleteProcedureArea as deleteProcedureAreaDB,
  createPromo, updatePromo, deletePromo as deletePromoDB,
  createRoom, updateRoom, deleteRoom as deleteRoomDB,
  createRoomSchedule, updateRoomSchedule, deleteRoomSchedule as deleteRoomScheduleDB,
  createStaff, updateStaff, deleteStaff as deleteStaffDB,
  createQueue, updateQueue, updateQueueStatus as updateQueueStatusDB, deleteQueue as deleteQueueDB,
  getAllCategories, createCategory as createCategoryDB, deleteCategory as deleteCategoryDB,
  fetchTickets, createTicketDB, updateTicketDB, deleteTicketDB,
  createActivityLog,
  mapQueueRow, fetchQueuesForRoomDate, fetchWaitingQueues, searchQueues,
  fetchQueuesChangedSince, fetchDeletedQueueIdsSince
} from "./utils/supabaseService";
import { supabase } from "./utils/supabaseClient";
import { learnFromCorrection } from "./utils/smartParser";
import { checkFreshRoomBookingConflict } from "./utils/bookingConflict";
import { shouldUseServerQueueCreate, createQueueOnServer } from "./utils/serverQueueCreate";
import { extractQueueCreateErrorCode, queueCreateErrorMessage } from "./utils/queueCreateGate";
import { fetchAuthenticatedStaff, fetchLoginDirectory, getReleaseStatus, getServerSessionToken, loginWithPin, restoreServerSession, revokeServerSession, useServerSession, flushClientDiagnostics, createStaffServer, updateStaffServer, deleteStaffServer, createBranchServer, updateBranchServer, deleteBranchServer, fetchBranchBookingCodes } from "./utils/sessionAuth";
import { serverErrorCode } from "./utils/sessionApi";
import { recordClientDiagnostic } from "./utils/clientDiagnostics";
import { controlledRefreshEnabled, getControlledRefreshStatus, serverDiagnosticsEnabled, flushClientDiagnostics as flushDiagnostics } from "./utils/clientObservability";
import { reconcileRealtimeQueue, reconcileRealtimeById, reconcileRealtimeRoomProcedure } from "./utils/realtimeQueueState";
import { applyQueueCatchUp, createRealtimeCatchUpController, createPeriodicRefreshController } from "./utils/realtimeCatchUp";
import { CATCH_UP_MAX_REMOVALS } from "./utils/realtimeCatchUp";
import { getBedSwitchState, buildBedSwitchClosure, listQueuesOnBed, isSamePlacement } from "./utils/bedSwitch";
import { BACKDATE_MESSAGE, isPastPlacement } from "./utils/backdateRule";
import { buildRescheduledQueue } from "./utils/rescheduleQueue";
import { QUEUE_SOURCE_ENABLED, sourceError } from "./utils/queueSource";
import { fetchSourcePages } from "./utils/queueSourceApi";
import { buildRoomProcedureIndex, isProcedureAllowedInRoom, shouldEnforceOnSave, procedureRoomBlockMessage } from "./utils/roomProcedures";
import { buildProcedureAreaIndex } from "./utils/procedureAreas";
import { planPromoReorder } from "./utils/promoReorder";

import Sidebar from "./components/Sidebar";
import TopBar from "./components/TopBar";
import Toast from "./components/Toast";
import Modal from "./components/Modal";
import LoginScreen from "./components/LoginScreen";
import LoadingScreen from "./components/LoadingScreen";

import BranchModal from "./components/modals/BranchModal";
import ProcedureModal from "./components/modals/ProcedureModal";
import PromoModal from "./components/modals/PromoModal";
import RoomModal from "./components/modals/RoomModal";
import ScheduleModal from "./components/modals/ScheduleModal";
import StatusModal from "./components/modals/StatusModal";
import StaffModal from "./components/modals/StaffModal";
import BedSwitchModal from "./components/modals/BedSwitchModal";

import BookingPage from "./pages/BookingPage";
import QueueTablePage from "./pages/QueueTablePage";
import WaitingQueuePage from "./pages/WaitingQueuePage";
import BranchesPage from "./pages/BranchesPage";
import ProceduresPage from "./pages/ProceduresPage";
import PromosPage from "./pages/PromosPage";
import RoomsPage from "./pages/RoomsPage";
import RoomSchedulePage from "./pages/RoomSchedulePage";
import SummaryPage from "./pages/SummaryPage";
import CapacityPage from "./pages/CapacityPage";
import TimelinePage from "./pages/TimelinePage";
import StaffPage from "./pages/StaffPage";
import CommissionPage from "./pages/CommissionPage";
import ExportPage from "./pages/ExportPage";
import TicketPage from "./pages/TicketPage";
import ActivityLogPage from "./pages/ActivityLogPage";
import CeoDashboardPage from "./pages/CeoDashboardPage";
import ManualPage from "./pages/ManualPage";
import { linkDepositQueue, getServerSessionToken as getDepositToken } from "./utils/depositApi";
import { depositToBookingForm, shouldLinkDeposit, phonesMatch } from "./utils/deposits";
import { shouldCheckTiktokBedRule, tiktokBedRuleCheck, tiktokBedRuleMessage, tiktokBedRuleCodeFromError } from "./utils/tiktokBedRule";
// หน้าคูปองโหลดเมื่อเปิดเมนูเท่านั้น และไม่เก็บข้อมูลคูปองใน state ของ App (ค้นจากเซิร์ฟเวอร์เป็นรายใบ)
const CouponPage = lazy(() => import("./pages/CouponPage"));
const DepositPage = lazy(() => import("./pages/DepositPage"));
// ตั้งค่าลูกค้าจองเอง (/#book): สาขาที่เปิด + บริการที่ให้จอง — ข้อมูลอยู่ฝั่งเซิร์ฟเวอร์ (staff-session online_booking_*)
const QueueSourcePagesPage = lazy(() => import("./pages/QueueSourcePagesPage"));
const OnlineBookingSettingsPage = lazy(() => import("./pages/OnlineBookingSettingsPage"));

export default function App() {

  // ─── Master data from Supabase only ───
  const [branches, setBranches] = useState([]);
  const [procedures, setProcedures] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [promos, setPromos] = useState([]);
  const [isReorderingPromos, setIsReorderingPromos] = useState(false);
  const [roomSchedules, setRoomSchedules] = useState([]);
  // [{ roomId, procedureId }] — เตียงไหนรับหัตถการอะไร. เตียงที่ไม่มีแถวเลย = ยังไม่ตั้งค่า
  // ให้ใช้กติกาเดิม M/T (ดู src/utils/roomProcedures.js)
  const [roomProcedures, setRoomProcedures] = useState([]);
  // [{ id, procedureId, name, blocks, ... }] — บริเวณของหัตถการ (Diode: รักแร้/แขน/ขา/hollywood)
  // หัตถการที่ไม่มีแถวเลย = ยังไม่ตั้งค่า ต้องทำงานเหมือนเดิมทุกอย่าง (ดู src/utils/procedureAreas.js)
  const [procedureAreas, setProcedureAreas] = useState([]);
  const [sourcePages, setSourcePages] = useState([]); // รายชื่อเพจที่ให้เลือกตอนลงคิว
  const [queues, setQueues] = useState([]);
  const [categories, setCategories] = useState(PROCEDURE_CATEGORIES);
  const [staff, setStaff] = useState([]);
  const [tickets, setTickets] = useState([]);
  const promoReorderInFlightRef = useRef(false);

  // ─── Auth (persist across refresh) ───
  const [currentUser, setCurrentUser] = useState(() => {
    if (useServerSession) return null;
    try {
      const saved = localStorage.getItem('qlass_user');
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });

  // ─── UI state ───
  // สถานะหุบไซด์บาร์อยู่ที่นี่ ไม่ใช่ในไซด์บาร์ เพราะ .main ต้องรู้ด้วยว่าจะขยายเต็มพื้นที่เมื่อไหร่
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const toggleSidebar = useCallback(() => setSidebarCollapsed(v => !v), []);
  const [page, setPage] = useState(() => {
    try { return localStorage.getItem("qlass_page") || "booking"; } catch { return "booking"; }
  });
  const navigateTo = useCallback((p) => {
    try { localStorage.setItem("qlass_page", p); } catch { /* บันทึกหน้าที่เปิดไม่ได้ (เช่นโหมดส่วนตัว) — ข้าม ไม่กระทบการใช้งาน */ }
    setPage(p);
  }, []);
  const [toast, setToast] = useState(null);
  const [modal, setModal] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isDataReady, setIsDataReady] = useState(false);
  const [supabaseError, setSupabaseError] = useState(null);
  // ช่วงวันที่ของ queues ที่อยู่ใน state แล้ว — เปิดแอปโหลด 30 วันล่าสุด หน้าที่ต้องการเก่ากว่านั้น
  // (ค่าคอม/Export/CEO/สรุป/Capacity หรือเลือกวันเก่าในตารางคิว) เรียก ensureQueueRange → ดึงเฉพาะช่องว่าง
  // สถานะการดึงช่วงเพิ่ม: { loading: {from,to}|null, failed: {from,to}|null } — banner บนสุดของ .content
  const [rangeLoadStatus, setRangeLoadStatus] = useState({ loading: null, failed: null });
  // id ของคิวที่ถูกลบ (local/realtime) ระหว่างที่มีการดึงช่วงอยู่ — ตอน merge ต้องไม่ให้ snapshot จาก DB
  // ดึงคิวที่เพิ่งลบไปแล้วเด้งกลับมา (Set ขณะมี load ค้าง, null เมื่อไม่มี)
  const deletedDuringHistoryLoadRef = useRef(null);
  // กัน in-flight ซ้ำ: key "from|to" → Promise
  const rangeInFlightRef = useRef(new Map());
  // ก้อนย้อนหลังที่ตามมาหลังเข้าแอปแล้ว: งานที่เริ่มแล้ว { chunks: [{from,to,done}], schedulesBefore, schedules, all } + ขอบช่วง
  const historyJobRef = useRef(null);
  const historyWindowRef = useRef(null);
  const [historyReady, setHistoryReady] = useState(false);
  const [backlogReady, setBacklogReady] = useState(false);
  const [pastSchedulesReady, setPastSchedulesReady] = useState(false);
  const [loadingRanges, setLoadingRanges] = useState([]); // ทุกช่วงที่หน้าจอขอแล้วยังไม่ครบ → แถบ "กำลังโหลด" ค้างจนครบทุกช่วง
  const deletedSchedulesRef = useRef(null); // ตารางเตียงที่ถูกลบระหว่างเติมย้อนหลัง (แบบเดียวกับคิว)
  const unmountedRef = useRef(false);
  const coreLoadStartedAtRef = useRef(null);
  const deletedQueueIdsRef = useRef(new Set()); // คิวที่รู้ว่าถูกลบแล้วตลอดเซสชัน (ผลค้นหาที่ค้างจอยังโชว์แถวที่ลบไปแล้วได้)
  const loadedRangesRef = useRef([]); // [{from,to}] เรียงแล้ว ไม่ซ้อน — เก็บใน ref เพราะไม่มี UI อ่านโดยตรง
  // state คิวล่าสุด (ไว้ให้ตัวตามข้อมูลหลัง Realtime หลุดถ่าย "ภาพก่อนเริ่มดึง") + ตัวคุมจังหวะการตาม
  const queuesRef = useRef([]);
  const catchUpControllerRef = useRef(null);
  const periodicRefreshRef = useRef(null);
  const isDataReadyRef = useRef(false);
  const [refreshRequired, setRefreshRequired] = useState(false);

  // ─── Booking form ───
  const [form, setForm] = useState(getEmptyBookingForm);
  const [editingQueueId, setEditingQueueId] = useState(null);

  // ─── Smart parser learning ───
  const [parseHints, setParseHints] = useState({ branchAliases: {}, procedureAliases: {} });
  const [lastParseSnapshot, setLastParseSnapshot] = useState(null);

  // รายชื่อเพจโหลดหลังเข้าแอปแล้ว ไม่ถ่วงการเปิด ล้ม = ลองใหม่เองเงียบ ๆ (ระหว่างนั้นไม่บังคับเลือกเพจ ดู sourceError)
  useEffect(() => {
    if (!QUEUE_SOURCE_ENABLED || !isDataReady) return undefined;
    let cancelled = false;
    retryLoad(fetchSourcePages, { isCancelled: () => cancelled, maxDelayMs: BACKGROUND_RETRY_MAX_MS })
      .then((data) => { if (!cancelled) setSourcePages(data); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isDataReady]);

  // ─── Load data from Supabase on initial mount ───
  useEffect(() => {
    async function loadFromSupabase() {
      // Phase 1: Load staff only (fast, small table) — unblocks login screen
      // ล้มเพราะเน็ต/เซิร์ฟเวอร์สะดุด = ลองใหม่เอง; เด้งออกจากระบบเฉพาะเมื่อเซิร์ฟเวอร์ตอบชัดว่าเซสชันใช้ไม่ได้แล้ว (401)
      // เดิมล้มด้วยเหตุใดก็เด้งออก พนักงานต้องใส่รหัสใหม่ทั้งที่เซสชันยังดีอยู่
      const staffLoadStartedAt = performance.now();
      const isSessionRejected = (error) => error?.context?.status === 401;
      const persist = (fn) => retryLoad(fn, {
        isCancelled: () => cancelled, shouldRetry: (error) => !isSessionRejected(error),
        onError: (error) => console.error("Error loading staff, retrying:", error),
      });
      try {
        setIsLoading(true);
        let staffData;
        if (useServerSession) {
          const token = localStorage.getItem("qlass_session");
          if (token) {
            try {
              const { user } = await persist(() => restoreServerSession(token));
              staffData = await persist(() => fetchAuthenticatedStaff(token));
              if (cancelled) return;
              setCurrentUser(user);
            } catch (error) {
              if (!isSessionRejected(error)) throw error; // ปิดหน้าไประหว่างลองใหม่ — ห้ามลบเซสชัน
              localStorage.removeItem("qlass_session");
              localStorage.removeItem("qlass_user");
              setCurrentUser(null);
              staffData = await persist(fetchLoginDirectory);
            }
          } else {
            staffData = await persist(fetchLoginDirectory);
          }
        } else {
          staffData = await persist(getAllStaff);
        }
        if (cancelled) return;
        setStaff(staffData || []);
        recordClientDiagnostic("initial_load", { stage: "staff", outcome: "succeeded", durationMs: performance.now() - staffLoadStartedAt });
      } catch (error) {
        if (cancelled) return;
        console.error('Error loading staff from Supabase:', error);
        setSupabaseError(error.message);
        recordClientDiagnostic("initial_load", { stage: "staff", outcome: "failed", durationMs: performance.now() - staffLoadStartedAt, error });
      } finally {
        if (!cancelled) setIsLoading(false);
      }

      // Phase 2a: ข้อมูลหลัก + คิวตั้งแต่เมื่อวานเป็นต้นไป — ครบแล้วถึงเข้าแอป
      // ห้ามเข้าแอปทั้งที่ข้อมูลหลักไม่มา: เดิมล้มตัวเดียวแล้วปล่อยเข้า หน้าจอไม่มีชื่อสาขา/โปร/หัตถการ
      // แต่ละก้อนลองใหม่เองจนได้ (ก้อนที่ได้แล้วไม่โหลดซ้ำ) พนักงานเห็นแค่หน้ากำลังโหลด ไม่ต้องกดอะไร
      const coreLoadStartedAt = performance.now();
      let failureReported = false;
      const onError = (error) => {
        console.error('Error loading core data from Supabase, retrying:', error);
        if (failureReported) return;
        failureReported = true;
        recordClientDiagnostic("initial_load", { stage: "core", outcome: "failed", durationMs: performance.now() - coreLoadStartedAt, error });
      };
      const must = (fn, opts = {}) => retryLoad(fn, { isCancelled: () => cancelled, onError, ...opts });
      // ตารางที่แบ่งหน้า: ลองใหม่เฉพาะหน้าที่ล้มจนได้ (หน้าที่ได้แล้วไม่โหลดซ้ำ)
      const pageRetry = { maxAttempts: Infinity, isCancelled: () => cancelled, onError };
      // ตารางเสริม: ลองซ้ำไม่กี่ครั้งแล้วเข้าแอปด้วยค่าสำรองก่อน ไม่ให้ทั้งแอปเข้าไม่ได้เพราะตารางเดียว
      // แล้วตามเก็บต่อทันทีจนได้ (เดิมล้มแล้วใช้ค่าสำรองไปทั้งวัน = ล็อกเตียง/บริเวณหายจนกว่าจะรีเฟรช)
      const optional = async (fn, fallback, applyLate) => {
        const box = { value: fallback, entered: false };
        try {
          box.value = await retryLoad(fn, { maxAttempts: 3, timeouts: [30000], isCancelled: () => cancelled });
        } catch {
          retryLoad(fn, { isCancelled: () => cancelled, maxDelayMs: BACKGROUND_RETRY_MAX_MS }).then((data) => {
            if (cancelled) return;
            if (box.entered) applyLate(data); else box.value = data;
          }).catch(() => {});
        }
        return box;
      };
      const enter = (box) => { box.entered = true; return box.value; };
      // มาช้า = รวมกับของที่เพิ่มในเครื่องไประหว่างนั้น ไม่ทับ
      const mergeLate = (setter, keyOf = (x) => x.id) => (data) => setter((prev) => {
        const have = new Set((data || []).map(keyOf));
        return [...(data || []), ...prev.filter((x) => !have.has(keyOf(x)))];
      });
      const applyCategories = (data) => { if (data?.length > 0) setCategories(data); };
      try {
        const today = getTodayStr();
        const sinceDate = addDays(today, -OPENING_PAST_DAYS);
        const schedulesFrom = addDays(today, -RECENT_PAST_DAYS);
        // Realtime ต่ออยู่แล้วระหว่างโหลด: จดจุดเริ่มโหลดและรายการที่ถูกลบไว้ ให้ของที่เปลี่ยนระหว่างนั้นไม่ถูกข้อมูลก้อนแรกทับ
        coreLoadStartedAtRef.current = Date.now();
        const deletedQueueIds = new Set();
        const deletedScheduleIds = new Set();
        deletedDuringHistoryLoadRef.current = deletedQueueIds;
        deletedSchedulesRef.current = deletedScheduleIds;
        const loadSchedules = () => must(() => getAllRoomSchedules({ sinceDate: schedulesFrom, retry: pageRetry }), { timeouts: null });

        const [branchData, procedureData, promoData, roomData, firstSchedules, recentQueues, categoryBox, ticketBox, roomProcedureBox, procedureAreaBox] = await Promise.all([
          must(getAllBranches),
          must(getAllProcedures),
          must(getAllPromos),
          must(getAllRooms),
          // สองตัวนี้คุมเวลา/ลองซ้ำรายหน้าข้างในแล้ว
          loadSchedules(),
          must(() => getAllQueues({ sinceDate, keyset: true, retry: pageRetry }), { timeouts: null }),
          optional(getAllCategories, null, applyCategories),
          optional(fetchTickets, null, mergeLate(setTickets)),
          // ได้ [] = ทุกเตียงถือว่ายังไม่ตั้งค่า → กติกาเดิม M/T. ยอมให้ล็อกหลุด
          // ดีกว่าปล่อยให้ทั้งแอปโหลดไม่ขึ้นเพราะตารางเดียว
          optional(getAllRoomProcedures, [], mergeLate(setRoomProcedures, (l) => `${l.roomId}|${l.procedureId}`)),
          // ได้ [] = ทุกหัตถการถือว่ายังไม่ตั้งค่าบริเวณ → ฟอร์มเหมือนเดิมเป๊ะ
          optional(getAllProcedureAreas, [], mergeLate(setProcedureAreas)),
        ]);
        if (cancelled) return;
        // โหลดลากยาว (เน็ตหลุด/เครื่องหลับกลางทาง) ตารางเตียงที่ได้มาอาจเก่าแล้ว และไม่มีตัวตามเก็บแบบคิว → ดึงใหม่ก่อนเข้า
        let scheduleData = firstSchedules;
        if (Date.now() - coreLoadStartedAtRef.current > SLOW_CORE_LOAD_MS) {
          setRoomSchedules([]); // ของที่ Realtime ส่งมาก่อนดึงใหม่อาจเก่ากว่า (เน็ตหลุดคั่นกลาง) เก็บเฉพาะที่มาหลังจากนี้
          scheduleData = await loadSchedules();
        }
        if (cancelled) return;
        const ticketData = enter(ticketBox);
        setBranches(branchData || []);
        setProcedures(procedureData || []);
        setPromos(promoData || []);
        setRooms(roomData || []);
        setRoomSchedules((prev) => mergeSnapshot(prev, scheduleData, deletedScheduleIds));
        setRoomProcedures(enter(roomProcedureBox) || []);
        setProcedureAreas(enter(procedureAreaBox) || []);
        setQueues((prev) => mergeSnapshot(prev, recentQueues, deletedQueueIds));
        historyWindowRef.current = {
          chunks: [
            { from: schedulesFrom, to: addDays(sinceDate, -1) },
            { from: addDays(today, -HISTORY_PAST_DAYS), to: addDays(schedulesFrom, -1) },
          ],
          schedulesBefore: schedulesFrom,
        };
        // Phase 2a ดึง sinceDate เป็นต้นไปโดยไม่จำกัดขอบบน → ครอบคลุมคิวล่วงหน้าทุกวันแล้ว
        const initialRange = [{ from: sinceDate, to: FUTURE_DATE }];
        loadedRangesRef.current = initialRange;
        applyCategories(enter(categoryBox));
        if (ticketData) {
          setTickets(ticketData);
        }
        setIsDataReady(true);
        recordClientDiagnostic("initial_load", { stage: "core", outcome: "succeeded", durationMs: performance.now() - coreLoadStartedAt });
      } catch (error) {
        // มาถึงนี่ได้เฉพาะตอนปิดหน้าไปแล้วระหว่างโหลด (ข้อมูลหลักลองใหม่ไม่จำกัด)
        if (!cancelled) console.error('Error loading core data from Supabase:', error);
      }

    }
    let cancelled = false;
    unmountedRef.current = false;
    loadFromSupabase();
    return () => { cancelled = true; unmountedRef.current = true; };
  }, []);

  // Goal 11D stays inert unless both browser build flags are explicitly enabled.
  // The server independently keeps both capabilities disabled by default.
  useEffect(() => {
    if (!useServerSession || !currentUser?.id || (!serverDiagnosticsEnabled && !controlledRefreshEnabled)) return undefined;
    let disposed = false;
    const checkOperationalStatus = async () => {
      const token = getServerSessionToken();
      if (!token) return;
      if (serverDiagnosticsEnabled) {
        try {
          await flushDiagnostics({ flushClientDiagnostics }, token);
        } catch {
          // Local diagnostics stay buffered and retry later. Never interrupt work.
        }
      }
      if (controlledRefreshEnabled) {
        try {
          const status = await getControlledRefreshStatus({ getReleaseStatus }, token);
          if (!disposed) setRefreshRequired(status.refreshRequired === true);
        } catch {
          // A failed check must not force users to refresh or log out.
        }
      }
    };
    checkOperationalStatus();
    const interval = window.setInterval(checkOperationalStatus, 5 * 60 * 1000);
    return () => {
      disposed = true;
      window.clearInterval(interval);
    };
  }, [currentUser?.id]);

  useEffect(() => { queuesRef.current = queues; }, [queues]);

  // ─── ตามข้อมูลให้ทัน หลัง Realtime หลุดแล้วต่อกลับ (25 ก.ย. 2569) ───
  // ตอนหลุด เหตุการณ์ที่เครื่องอื่นทำ (ลงคิว/เปลี่ยนสถานะ/ลบ) จะไม่ถูกส่งซ้ำ ของเดิมตอนต่อกลับแค่ log จึงตกหล่นจนกว่า
  // จะรีเฟรช — ตอนนี้ดึงเฉพาะสิ่งที่เปลี่ยนตั้งแต่ก่อนหลุด (ปกติไม่กี่สิบแถว) แล้วรวมด้วยกติกาที่ไม่ทับข้อมูลสดของเครื่อง
  // เหตุผลการออกแบบและกติกาทั้งหมดอยู่ที่หัวไฟล์ src/utils/realtimeCatchUp.js
  // ใช้กลไก deletedDuringHistoryLoadRef/rangeInFlightRef เดียวกับการโหลดช่วงอื่น: คิวที่ถูกลบระหว่างดึงต้องไม่โผล่กลับมา
  // ล้มเหลว = เงียบ (ตัวคุมลองใหม่เอง สูงสุด 3 ครั้ง) ห้ามรบกวนพนักงาน หน้าจอเหลือสภาพเดียวกับก่อนมีฟีเจอร์นี้
  // opts.deletedSinceIso  — ให้ประวัติการลบเริ่มคนละจุดกับ sinceIso (รอบเป็นระยะ: คิวที่เปลี่ยนใช้เวลาเซิร์ฟเวอร์ ส่วนประวัติการลบใช้นาฬิกาเครื่อง)
  // opts.skipIfBusy       — ถ้ามีรอบตามข้อมูล/โหลดช่วงอื่นค้างอยู่ ให้ข้าม (คืน null) แทนที่จะเกาะผลของรอบนั้น เพราะจุดเริ่มอาจไม่ตรงกัน
  // opts.quiet            — ไม่ log เมื่อไม่มีอะไรเปลี่ยน (รอบเป็นระยะรันทุก ~30 วินาที)
  // คืน { maxUpdatedAt } = updated_at สูงสุดที่เห็น ให้ตัวดึงเป็นระยะใช้เป็นจุดเริ่มรอบหน้า
  const runQueueCatchUp = useCallback(async (sinceIso, opts = {}) => {
    const key = "CATCHUP";
    if (rangeInFlightRef.current.has(key)) return opts.skipIfBusy ? null : rangeInFlightRef.current.get(key);
    const job = (async () => {
      const startQueues = queuesRef.current;
      const deletedIds = deletedDuringHistoryLoadRef.current ?? new Set();
      deletedDuringHistoryLoadRef.current = deletedIds;
      try {
        const [changed, removedIds] = await Promise.all([
          fetchQueuesChangedSince(sinceIso),
          fetchDeletedQueueIdsSince(opts.deletedSinceIso ?? sinceIso),
        ]);
        if (changed.truncated) console.warn("[Realtime] catch-up: changed rows exceeded the page cap, applied the first pages only");
        if (!opts.quiet || removedIds.length > 0) { // รอบเป็นระยะได้แถวซ้ำในช่วงเผื่อเวลาทุกรอบ ไม่ log ทุก 30 วินาที
          console.log("[Realtime] catch-up:", { since: sinceIso, changed: changed.rows.length, deleted: removedIds.length });
        }
        // ก้อนที่กำลังโหลดอยู่อาจอ่านแถวพวกนี้ไปก่อนถูกลบ → จดไว้ไม่ให้โผล่กลับมา (เพดานเดียวกับ applyQueueCatchUp)
        if (removedIds.length <= CATCH_UP_MAX_REMOVALS) removedIds.forEach((id) => { deletedIds.add(id); deletedQueueIdsRef.current.add(id); });
        setQueues((prev) => applyQueueCatchUp(prev, changed.rows, { startQueues, deletedIds, removedIds }));
        return { maxUpdatedAt: changed.maxUpdatedAt };
      } finally {
        rangeInFlightRef.current.delete(key);
        if (rangeInFlightRef.current.size === 0) deletedDuringHistoryLoadRef.current = null;
      }
    })();
    rangeInFlightRef.current.set(key, job);
    return job;
  }, []);

  useEffect(() => { catchUpControllerRef.current?.setReady(isDataReady); }, [isDataReady]);

  // ─── ตาข่ายชั้นสอง: ดึงของที่เปลี่ยนเป็นระยะ (25 ก.ย. 2569) ───
  // Realtime บางครั้งส่งเหตุการณ์ช้า 52–125 วินาทีทั้งที่ต่อปกติ (ไม่มีสถานะหลุดให้ตัวตามข้อมูลด้านบนจับ) จึงถามฐานข้อมูลเองทุก ~30 วินาที
  // เฉพาะแถวที่เปลี่ยนหลังรอบก่อน (ปกติ 0–3 แถว, ใช้ดัชนี updated_at) รวมด้วยกติกาเดียวกับตัวตามข้อมูล → ไม่ทับข้อมูลสดของเครื่อง
  // ปิดฉุกเฉินได้โดยตั้ง VITE_QUEUE_REFRESH_SECONDS=0 แล้ว redeploy (ค่าเริ่มต้น 30, ขั้นต่ำ 15)
  useEffect(() => {
    const raw = import.meta.env.VITE_QUEUE_REFRESH_SECONDS;
    const seconds = raw === undefined || raw === "" ? 30 : Number(raw);
    if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
    const periodic = createPeriodicRefreshController({
      run: ({ sinceIso, deletedSinceIso }) => runQueueCatchUp(sinceIso, { deletedSinceIso, skipIfBusy: true, quiet: true }),
      isVisible: () => typeof document === "undefined" || document.visibilityState !== "hidden",
      intervalMs: Math.max(15, seconds) * 1000,
    });
    periodicRefreshRef.current = periodic;
    const onVisibilityChange = () => periodic.onVisibilityChange();
    document.addEventListener("visibilitychange", onVisibilityChange);
    periodic.setReady(isDataReadyRef.current, coreLoadStartedAtRef.current);
    return () => {
      periodic.dispose();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (periodicRefreshRef.current === periodic) periodicRefreshRef.current = null;
    };
  }, [runQueueCatchUp]);
  useEffect(() => { isDataReadyRef.current = isDataReady; periodicRefreshRef.current?.setReady(isDataReady, coreLoadStartedAtRef.current); }, [isDataReady]);

  // ─── Realtime subscription for queues ───
  useEffect(() => {
    const catchUp = createRealtimeCatchUpController({
      run: runQueueCatchUp,
      // แท็บที่ซ่อนอยู่ (ต้นเหตุของการหลุดบ่อยสุด) ไม่ตาม รอกลับมาดูแล้วค่อยตาม
      isVisible: () => typeof document === "undefined" || document.visibilityState !== "hidden",
    });
    catchUpControllerRef.current = catchUp;
    const onVisibilityChange = () => catchUp.onVisibilityChange();
    document.addEventListener("visibilitychange", onVisibilityChange);

    const channel = supabase
      .channel("queues-realtime")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "queues" }, (payload) => {
        try {
          const newQueue = mapQueueRow(payload.new);
          setQueues((prev) => reconcileRealtimeQueue(prev, "INSERT", newQueue));
        } catch (e) { console.error("realtime INSERT error", e); }
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "queues" }, (payload) => {
        try {
          const updated = mapQueueRow(payload.new);
          setQueues((prev) => reconcileRealtimeQueue(prev, "UPDATE", updated));
        } catch (e) { console.error("realtime UPDATE error", e); }
      })
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "queues" }, (payload) => {
        try {
          if (payload.old?.id) { deletedDuringHistoryLoadRef.current?.add(payload.old.id); deletedQueueIdsRef.current.add(payload.old.id); }
          setQueues((prev) => reconcileRealtimeQueue(prev, "DELETE", payload.old));
        } catch (e) { console.error("realtime DELETE error", e); }
      })
      // ─── ล็อกเตียง↔หัตถการ: ตั้งค่าบนเครื่องหนึ่ง เครื่องอื่นต้องเห็นทันที ไม่งั้นยังลงผิดเตียง
      // ที่หน้าจอได้แล้วโดนเซิร์ฟเวอร์ปฏิเสธ (ตาราง PK ล้วน มีแค่ INSERT/DELETE)
      // ถ้า publication ยังไม่ได้เพิ่มตารางนี้ handler จะเงียบ = เหมือนไม่มี realtime เดิม
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "room_procedures" }, (payload) => {
        try {
          setRoomProcedures((prev) => reconcileRealtimeRoomProcedure(prev, "INSERT", mapRoomProcedureRow(payload.new)));
        } catch (e) { console.error("realtime room_procedures INSERT error", e); }
      })
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "room_procedures" }, (payload) => {
        try {
          setRoomProcedures((prev) => reconcileRealtimeRoomProcedure(prev, "DELETE", mapRoomProcedureRow(payload.old)));
        } catch (e) { console.error("realtime room_procedures DELETE error", e); }
      })
      // ─── ปิด/เปิดเตียงรายวัน: เตียงที่ปิดบนเครื่องหนึ่ง เครื่องอื่นต้องเห็นเป็นเทาภายในวินาที
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "room_schedules" }, (payload) => {
        try {
          setRoomSchedules((prev) => reconcileRealtimeById(prev, "INSERT", mapRoomScheduleRow(payload.new)));
        } catch (e) { console.error("realtime room_schedules INSERT error", e); }
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "room_schedules" }, (payload) => {
        try {
          setRoomSchedules((prev) => reconcileRealtimeById(prev, "UPDATE", mapRoomScheduleRow(payload.new)));
        } catch (e) { console.error("realtime room_schedules UPDATE error", e); }
      })
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "room_schedules" }, (payload) => {
        try {
          if (payload.old?.id) deletedSchedulesRef.current?.add(payload.old.id);
          setRoomSchedules((prev) => reconcileRealtimeById(prev, "DELETE", { id: payload.old?.id }));
        } catch (e) { console.error("realtime room_schedules DELETE error", e); }
      })
      .subscribe((status) => {
        console.log("[Realtime] status:", status);
        recordClientDiagnostic("realtime_status", { status });
        catchUp.onStatus(status);
        if (status === "CHANNEL_ERROR") {
          console.warn("Realtime channel error — will catch up once the channel is back");
        }
      });

    return () => {
      catchUp.dispose();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (catchUpControllerRef.current === catchUp) catchUpControllerRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [runQueueCatchUp]);

  // Note: All data is now stored in Supabase only, no localStorage

  // ─── Computed: allowed pages for currentUser ───
  const allowedPages = useMemo(() => {
    if (!currentUser) return [];
    return ROLES.find((r) => r.value === currentUser.role)?.pages || [];
  }, [currentUser]);

  // ─── Computed: filtered data by branch ───
  const filteredQueues = useMemo(() => {
    return filterByUserBranch(queues, currentUser, "branchId");
  }, [queues, currentUser]);

  const filteredRooms = useMemo(() => {
    return filterByUserBranch(rooms, currentUser, "branchId");
  }, [rooms, currentUser]);

  // Map<roomId, Set<procedureId>> — สร้างครั้งเดียวแล้วส่งต่อให้ทุกจุดที่ต้องตัดสินใจ
  const roomProcedureIndex = useMemo(
    () => buildRoomProcedureIndex(roomProcedures),
    [roomProcedures]
  );

  // Map<procedureId, area[]> — หัตถการที่ไม่มี key = ยังไม่ตั้งค่าบริเวณ = พฤติกรรมเดิม
  const procedureAreaIndex = useMemo(
    () => buildProcedureAreaIndex(procedureAreas),
    [procedureAreas]
  );

  const filteredRoomSchedules = useMemo(() => {
    const allowedRoomIds = new Set(filteredRooms.map((r) => r.id));
    return roomSchedules.filter((s) => allowedRoomIds.has(s.roomId));
  }, [roomSchedules, filteredRooms]);
  const roomSchedulesRef = useRef([]); // ให้ปุ่ม Backup หยิบชุดล่าสุดหลังรอโหลดจบ
  useEffect(() => { roomSchedulesRef.current = filteredRoomSchedules; }, [filteredRoomSchedules]);

  const filteredBranches = useMemo(() => {
    if (!currentUser) return [];
    if (canViewAllBranches(currentUser)) return branches;
    return branches.filter(b => b.id === currentUser.branchId);
  }, [branches, currentUser]);

  // ─── Hash-based navigation ───
  useEffect(() => {
    function handleHash() {
      const hash = window.location.hash.replace("#", "");
      if (hash && currentUser) {
        const allowed = ROLES.find((r) => r.value === currentUser.role)?.pages || [];
        if (allowed.includes(hash)) {
          navigateTo(hash);
        }
      }
    }
    handleHash();
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, [currentUser, navigateTo]);

  // ─── Redirect if current page not allowed ───
  useEffect(() => {
    if (!currentUser) return;
    if (allowedPages.length > 0 && !allowedPages.includes(page)) {
      const target = allowedPages[0] || "queue-table";
      try { localStorage.setItem("qlass_page", target); } catch { /* บันทึกหน้าที่เปิดไม่ได้ — ข้าม */ }
      setPage(target);
    }
  }, [currentUser, allowedPages, page]);

  // ─── Toast auto-dismiss ───
  useEffect(() => {
    if (toast) {
      // ข้อความ error ต้องอ่านแล้วลงมือแก้ 2.5 วิไม่พอ โดยเฉพาะข้อความยาวๆ ภาษาไทย
      const t = setTimeout(() => setToast(null), toast.type === "error" ? 6000 : 2500);
      return () => clearTimeout(t);
    }
  }, [toast]);

  const showToast = useCallback((type, msg) => setToast({ type, msg }), []);

  // ─── Today stats ───
  const todayStats = useMemo(() => {
    const today = filteredQueues.filter((q) => q.date === getTodayStr());
    return {
      total: today.length,
      new: today.filter((q) => q.customerType === "new").length,
      old: today.filter((q) => q.customerType === "old").length,
      course: today.filter((q) => q.customerType === "course").length,
    };
  }, [filteredQueues]);

  // ─── Login / Logout ───
  async function handleLogin(user, pin) {
    const authenticated = useServerSession ? await loginWithPin(user.id, pin) : { user };
    const verifiedUser = authenticated.user;
    // เก็บเฉพาะข้อมูลที่จำเป็น ไม่เก็บ PIN
    const safeUser = {
      id: verifiedUser.id,
      name: verifiedUser.name,
      nickname: verifiedUser.nickname,
      phone: verifiedUser.phone || "",
      branchId: verifiedUser.branchId,
      role: verifiedUser.role,
      active: verifiedUser.active,
      commissionRates: verifiedUser.commissionRates,
    };
    if (useServerSession) {
      const token = authenticated.session.token;
      try {
        const authenticatedStaff = await fetchAuthenticatedStaff(token);
        setStaff(authenticatedStaff);
        localStorage.setItem("qlass_session", token);
      } catch (error) {
        revokeServerSession(token);
        throw error;
      }
    }
    setCurrentUser(safeUser);
    localStorage.setItem('qlass_user', JSON.stringify(safeUser));
    const pages = ROLES.find((r) => r.value === verifiedUser.role)?.pages || [];
    navigateTo(pages[0] || "queue-table");
    showToast("success", `ยินดีต้อนรับ ${verifiedUser.nickname || verifiedUser.name} 👋`);
  }

  function handleLogout() {
    if (useServerSession) revokeServerSession(localStorage.getItem("qlass_session"));
    setCurrentUser(null);
    localStorage.removeItem('qlass_user');
    localStorage.removeItem("qlass_session");
    setModal(null);
    if (useServerSession) {
      setStaff((currentStaff) => currentStaff
        .filter((member) => member.active)
        .map(({ id, name, nickname, branchId, role, active }) => ({ id, name, nickname, branchId, role, active })));
      fetchLoginDirectory().then(setStaff).catch((error) => {
        console.error("Error restoring login directory:", error);
      });
    }
  }

  // ═══════ BOOKING ACTIONS ═══════
  // Goal 13: one request ID per logical booking attempt. Kept across transport
  // retries so create_queue_v1 stays idempotent; cleared on success or after a
  // server business rejection (nothing was written — the next attempt is new).
  const serverQueueRequestIdRef = useRef(null);
  // Separate ref for the Timeline mini-popup's own submit flow (independent
  // attempt lifecycle from the Booking page form above).
  const timelineServerQueueRequestIdRef = useRef(null);

  // ─── ลูกค้าโอนแล้ว รอจองคิว: ปุ่ม "เลือกวันที่" เปิดฟอร์มนี้พร้อมข้อมูล แล้วผูกคิวกลับไปที่รายการโอนหลังบันทึกสำเร็จ ───
  // depositBooking = รายการโอนที่กำลังจองให้ (null = จองคิวปกติ ไม่มีอะไรเปลี่ยน)
  // pendingDepositLink = คิวบันทึกแล้วแต่ผูกไม่สำเร็จ (เน็ตหลุด) → หน้ารายการโอนมีปุ่ม "ลองผูกอีกครั้ง" กันจองซ้ำ
  const [depositBookingRaw, setDepositBooking] = useState(null);
  // ใช้ได้เฉพาะตอนฟอร์มยังเป็นเบอร์ของรายการโอน — กด "ล้าง" หรือพิมพ์ลูกค้าคนอื่นแทน = ไม่ผูก ไม่ขึ้นแถบ
  const depositBooking = depositBookingRaw && phonesMatch(form.phone, depositBookingRaw.customerPhone) ? depositBookingRaw : null;
  // เก็บใน localStorage (เฉพาะ id ไม่เก็บชื่อ/เบอร์ลูกค้า) — รีเฟรช/ปิดแท็บแล้วปุ่ม "ลองผูกอีกครั้ง" ต้องยังอยู่
  // ไม่งั้นรายการโอนขึ้น "ยังไม่จอง" ทั้งที่มีคิวแล้ว → พนักงานจองซ้ำ
  const [pendingDepositLink, setPendingDepositLinkState] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("qlass_pending_deposit_link") || "null");
      return saved && typeof saved.depositId === "string" && typeof saved.queueId === "string" ? { depositId: saved.depositId, queueId: saved.queueId, customerName: "" } : null;
    } catch { return null; }
  });
  const setPendingDepositLink = useCallback((value) => {
    setPendingDepositLinkState(value);
    try {
      if (value) localStorage.setItem("qlass_pending_deposit_link", JSON.stringify({ depositId: value.depositId, queueId: value.queueId }));
      else localStorage.removeItem("qlass_pending_deposit_link");
    } catch { /* โหมดส่วนตัว — ยังมีใน state จนปิดแท็บ */ }
  }, []);
  const linkDepositWithRetry = useCallback(async (depositId, queueId) => {
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await linkDepositQueue(getDepositToken(), depositId, queueId);
        return { ok: true };
      } catch (err) {
        lastError = err;
        const code = (await serverErrorCode(err)) || err?.message;
        // เหตุผลทางธุรกิจ (เบอร์ไม่ตรง/ผูกไปแล้ว ฯลฯ) ลองซ้ำก็ไม่ผ่าน
        if (code && code !== "service_unavailable" && !/fetch|network|Failed/i.test(String(code))) return { ok: false, code };
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
    return { ok: false, code: lastError?.message || "network" };
  }, []);
  const startDepositBooking = useCallback((deposit) => {
    serverQueueRequestIdRef.current = null;
    setEditingQueueId(null);
    setForm(depositToBookingForm(deposit, { promos, procedures, emptyForm: getEmptyBookingForm() }));
    setDepositBooking(deposit);
    navigateTo("booking");
  }, [promos, procedures, navigateTo]);
  const retryPendingDepositLink = useCallback(async () => {
    if (!pendingDepositLink) return false;
    const r = await linkDepositWithRetry(pendingDepositLink.depositId, pendingDepositLink.queueId);
    if (r.ok) {
      setPendingDepositLink(null);
      showToast("success", "ผูกคิวกับรายการโอนแล้ว");
      return true;
    }
    // เหตุผลทางธุรกิจ (เช่น คิวถูกลบไปแล้ว / ผูกกับรายการอื่นแล้ว) ลองซ้ำก็ไม่ผ่าน — เลิกค้างปุ่มไว้
    if (r.code && r.code !== "network" && r.code !== "service_unavailable" && !/fetch|network|Failed/i.test(String(r.code))) {
      setPendingDepositLink(null);
      showToast("error", "ผูกไม่ได้ (คิวนั้นถูกลบ/แก้ไป หรือผูกกับรายการอื่นแล้ว) — ตรวจคิวของลูกค้าในตารางคิว แล้วกด “เลือกวันที่” ใหม่ถ้ายังไม่มีคิว");
      return true;
    }
    showToast("error", "ยังผูกไม่สำเร็จ ลองอีกครั้งภายหลัง");
    return false;
  }, [pendingDepositLink, linkDepositWithRetry, showToast, setPendingDepositLink]);
  // ออกจากหน้าบันทึกคิว = เลิกจองให้รายการโอนนั้น (กันไปผูกกับคิวคนอื่นที่ลงทีหลัง) และล้างฟอร์มที่กรอกไว้ให้
  // (ไม่ล้าง = กลับมากดบันทึกทีหลังจะได้คิวที่ไม่ผูกกับรายการโอน แล้วรายการยังขึ้น "ยังไม่จอง" → จองซ้ำ)
  const clearDepositBooking = useCallback(() => {
    if (!depositBookingRaw) return;
    const current = depositBookingRaw;
    setDepositBooking(null);
    setForm((f) => (phonesMatch(f.phone, current.customerPhone) ? getEmptyBookingForm() : f));
    serverQueueRequestIdRef.current = null;
  }, [depositBookingRaw]);
  useEffect(() => {
    if (page !== "booking") clearDepositBooking();
  }, [page, clearDepositBooking]);

  const handleBookingSubmit = useCallback(async () => {
    if (!form.name.trim() || !form.phone.trim()) {
      showToast("error", "กรุณากรอกชื่อและเบอร์โทร");
      return;
    }
    if (!form.branchId) {
      showToast("error", "กรุณาเลือกสาขา");
      return;
    }

    // ─── บัญชีผู้จัดการสาขาใช้ร่วมกันหลายคนหน้าร้าน (recorded_by ยังเป็นบัญชีเดิม
    // เสมอ ไม่กระทบค่าคอม/สถิติ) — บังคับพิมพ์ชื่อผู้บันทึกจริงตอนลงคิวใหม่ และตอนแก้
    // คิวที่บัญชีตัวเองลงไว้เอง เพื่อตรวจสอบย้อนหลังได้ว่าคิวนี้ใครเป็นคนทำจริง
    // แก้คิวที่บัญชีอื่นลงไว้ไม่ถาม (ดู requiresRecorderNote ใน helpers.js)
    const editingOriginal = editingQueueId ? queues.find((q) => q.id === editingQueueId) : null;
    const recorderNoteRequired = requiresRecorderNote(currentUser, editingOriginal);
    if (recorderNoteRequired && !form.recordedNote?.trim()) {
      showToast("error", "บัญชีนี้ใช้ร่วมกันหลายคน กรุณาระบุชื่อผู้บันทึกจริงก่อนบันทึก");
      return;
    }

    // ─── ตรวจสอบวันย้อนหลัง (คิวใหม่ ทุกบทบาท) ───
    // แก้คิวเดิมไม่ตรวจ (ไว้แก้ประวัติ) — กติกาเดียวกับ Timeline/วางข้อความ/เลื่อนนัด ดู backdateRule.js
    if (!editingQueueId && isPastPlacement(form.date, form.timeBlock)) {
      showToast("error", BACKDATE_MESSAGE);
      return;
    }

    // ─── คิวรอ → คิวจริง (แก้ไขคิวรอให้มีห้อง/เวลา) ───
    // กฎหัตถการ/โปรด้านล่างใช้เฉพาะคิวใหม่ แต่คิวรอไม่ต้องเลือกหัตถการ/โปรตอนลง (ตั้งใจ
    // ให้ลงได้ไว) พอแก้ไขเป็นคิวที่มีห้อง/เวลา คิวจึงกลายเป็นคิวจริงโดยไม่เคยผ่านด่านเลย
    // ต.ค. 2569 พบคิวหลุดแบบนี้เป็นหลักหลัง 17 ก.ย. (ห้องไม่ระบุ = ยังคิวรอ ไม่เข้าเงื่อนไข)
    const convertingWaitingToReal = editingOriginal?.status === "waiting_queue"
      && form.status !== "waiting_queue"
      && !!form.roomId;
    if (convertingWaitingToReal && !form.procedureId) {
      showToast("error", "กรุณาเลือกหัตถการก่อนบันทึกคิว");
      return;
    }
    if (convertingWaitingToReal && !form.promoId) {
      showToast("error", "กรุณาเลือกโปร/แพ็กเกจก่อนบันทึกคิว");
      return;
    }

    // ─── บังคับเลือกหัตถการ (คิวใหม่ ไม่ใช่คิวรอ) ───
    // กฎโปรด้านล่างทำงานเฉพาะตอนเลือกหัตถการแล้ว ถ้าข้ามหัตถการก็ข้ามโปรไปด้วย
    // ผลคือคิวหลุดเข้า "ไม่ระบุหัตถการ/ไม่ระบุโปร" ในหน้าสรุปทุกสัปดาห์ (ต.ค. 2569)
    if (!editingQueueId && form.status !== "waiting_queue" && !form.procedureId) {
      showToast("error", "กรุณาเลือกหัตถการก่อนบันทึกคิว");
      return;
    }

    // ─── บังคับเลือกโปร (16 ก.ย. 2569 เป็นต้นไปเท่านั้น ไม่ย้อนหลัง) ───
    // เจ้าของงานพบว่า ~500 คิว/เดือนพิมพ์ประเภทลูกค้าเป็น "ใช้คอร์ส" แต่ลืมติ๊กโปร
    // "ใช้คอร์ส" ทำให้ตกไปกอง "ไม่ระบุโปร" ในหน้าสรุปอย่างเงียบ ๆ จึงบังคับให้ต้อง
    // เลือกก่อนบันทึกเสมอ — เจ้าของงานยืนยันว่าธุรกิจนี้ทุกคิวผูกโปรจริงอยู่แล้ว
    // ไม่มีแนวคิด "ราคาปกติไม่มีส่วนลด" จึงไม่มีโปรสำรองให้เลือก ต้องเป็นโปรจริงเท่านั้น
    //
    // ผลข้างเคียงที่รู้ตัวและเจ้าของงานรับแล้ว (16 ก.ย. 2569): 2 หัตถการที่ยังไม่มีโปร
    // ผูกไว้เลยสักตัว (Go-Filler, Ulthera — ทั้งคู่มีคิวจองจริงอยู่) จะบันทึกคิวใหม่
    // ไม่ได้จนกว่าจะมีการเพิ่มโปรให้หัตถการนั้นในหน้า "จัดการโปร/แพ็กเกจ" — ไม่ใช่บั๊ก
    //
    // ขอบเขต: เฉพาะคิวใหม่ที่เลือกหัตถการแล้ว (ยังไม่บังคับกับคิวรอ — ตั้งใจให้ลงคิวรอ
    // ได้ไวเหมือนเดิม ยังไม่รู้รายละเอียดตอนแรกจับจอง) และไม่บังคับย้อนหลังกับคิวเก่า
    // ที่กำลังแก้ไข (เจ้าของงานยืนยันแล้วว่าเอาแค่จากนี้ไปพอ)
    if (!editingQueueId && form.status !== "waiting_queue" && form.procedureId && !form.promoId) {
      showToast("error", "กรุณาเลือกโปร/แพ็กเกจก่อนบันทึกคิว");
      return;
    }

    // ─── บังคับช่องทาง + ชื่อเพจ (คิวใหม่ทุกบัญชี ทุกประเภทลูกค้า รวมคิวรอ — เจ้าของสั่ง 28 ธ.ค. 2569) ───
    const sourceProblem = editingQueueId ? null : sourceError(form, sourcePages);
    if (sourceProblem) {
      showToast("error", sourceProblem);
      return;
    }

    // ─── ตรวจสอบเตียงรับหัตถการนี้ไหม ───
    // สกรีนเฉพาะการวางคิวใหม่: สร้างใหม่ตรวจเสมอ ส่วนคิวเดิมตรวจเมื่อย้ายเตียง/เปลี่ยน
    // หัตถการเท่านั้น (ส.ค. 2569 เป็นช่วงเปลี่ยนผ่าน คิวเก่ายังวางตามผังเดิมอยู่มาก)
    if (form.roomId && form.procedureId) {
      const original = editingQueueId ? queues.find((q) => q.id === editingQueueId) : null;
      if (shouldEnforceOnSave(original, form)) {
        const roomObj = rooms.find((r) => r.id === form.roomId);
        const procObj = procedures.find((p) => p.id === form.procedureId);
        if (!isProcedureAllowedInRoom(roomProcedureIndex, roomObj, procObj)) {
          showToast("error", procedureRoomBlockMessage(roomObj, procObj));
          return;
        }
      }
    }

    // ─── ตรวจสอบห้องปิดรับคิว ───
    // ข้ามเมื่อกำลังแก้คิวเดิมที่ยังอยู่ตำแหน่งเดิมทุกมิติ (เตียง/วัน/เวลา/ความยาว/หัตถการ)
    // ไม่งั้นปิดเตียงแล้วคิวที่จองไว้ก่อนหน้าจะแก้แม้แต่ชื่อหรือเบอร์ไม่ได้เลย
    // ถ้าย้ายเตียง เลื่อนเวลา หรือเปลี่ยนหัตถการ = วางคิวใหม่ ต้องตรวจตามปกติ
    const editingSamePlacement = editingQueueId
      && isSamePlacement(queues.find((q) => q.id === editingQueueId), form);
    if (form.roomId && form.date && !editingSamePlacement) {
      const roomObj = rooms.find((r) => r.id === form.roomId);
      const proc = procedures.find((p) => p.id === form.procedureId);
      const dur = form.durationBlocks ?? proc?.blocks ?? 1;

      const isClosed = form.timeBlock !== null
        ? isRoomRangeClosed(roomSchedules, form.roomId, form.date, form.timeBlock, dur, roomObj)
        : roomSchedules.some((s) => s.roomId === form.roomId && (s.date === form.date || s.date === "") && !s.available && !s.noteOnly && s.startBlock === null);

      if (isClosed) {
        showToast("error", "ห้องนี้ปิดรับคิวหรือปิดให้บริการในเวลาที่เลือก ไม่สามารถลงคิวได้");
        return;
      }
    }

    // ─── ตรวจสอบคิวซ้ำ (เบอร์ + วันที่ + หัตถการเดิม) ───
    if (!editingQueueId) {
      const duplicate = queues.find((q) =>
        q.phone.trim() === form.phone.trim() &&
        q.date === form.date &&
        (form.procedureId ? q.procedureId === form.procedureId : true)
      );
      if (duplicate) {
        showToast("error", `${duplicate.name} (${duplicate.phone}) มีคิววันนี้แล้ว (${duplicate.timeBlock !== null ? blockToTime(duplicate.timeBlock) : "ไม่ระบุเวลา"}) — ถ้าต้องการบันทึกจริง กรุณาตรวจสอบก่อน`);
        return;
      }
    }

    // ─── เตียง TikTok (ติ๊กรายเตียง 19 พ.ย. 2569) — กติกาจริงอยู่ที่ trigger ฐานข้อมูล ตรงนี้แค่บอกเหตุผลก่อน ───
    {
      const bedOriginal = editingQueueId ? queues.find((q) => q.id === editingQueueId) : null;
      if (shouldCheckTiktokBedRule(form, bedOriginal, { rooms, promos, procedures, roomProcedureIndex })) {
        const bedCode = tiktokBedRuleCheck(form, { rooms, promos, procedures, roomProcedureIndex });
        if (bedCode !== "ok") {
          showToast("error", tiktokBedRuleMessage(bedCode, { rooms, roomId: form.roomId }));
          return false;
        }
      }
    }

    // ─── ตรวจสอบเวลาชนกัน (ดึงจาก DB สด ป้องกัน race condition หลายเครื่อง) ───
    if (form.timeBlock !== null && form.roomId && form.procedureId) {
      const proc = procedures.find((p) => p.id === form.procedureId);
      const dur = form.durationBlocks ?? proc?.blocks ?? 0;
      // ดึงคิวห้องนี้ วันนี้ จาก DB สด ไม่ใช้ state (กัน 2 คนจองห้องเดียวกันพร้อมกัน)
      const roomCheck = await checkFreshRoomBookingConflict({
        fetchQueues: fetchQueuesForRoomDate,
        roomId: form.roomId,
        date: form.date,
        procedures,
        startBlock: form.timeBlock,
        durationBlocks: dur,
        excludeQueueId: editingQueueId,
      });
      if (!roomCheck.ok) {
        console.error("Fresh room conflict check failed:", roomCheck.error);
        showToast("error", "ตรวจสอบเวลาห้องไม่สำเร็จ ข้อมูลยังไม่ถูกบันทึก กรุณาลองอีกครั้ง");
        return false;
      }

      const conflict = roomCheck.conflict;

      if (conflict) {
        const cProc = procedures.find(p => p.id === conflict.procedureId);
        const cDur = conflict.durationBlocks ?? cProc?.blocks ?? 0;
        showToast("error", `เวลาชนกับคิวของ ${conflict.name} (${blockToTime(conflict.timeBlock)}–${blockToTime(conflict.timeBlock + cDur)})`);
        return;
      }
    }

    // ─── กำลังเรียกคิวรอเข้ารับบริการ แต่ยังไม่ได้เลือกห้อง/เวลา ───
    // อย่าปล่อยให้คิวหลุดออกจาก "คิวรอ" ไปเป็นสถานะอื่นที่ไม่มีห้อง/เวลา (จะหาไม่เจอทั้งสองหน้า)
    let submitForm = form;
    let revertedToWaitingQueue = false;
    if (editingQueueId) {
      const original = queues.find((q) => q.id === editingQueueId);
      if (original?.status === "waiting_queue" && form.status !== "waiting_queue" && !form.roomId) {
        submitForm = { ...form, status: "waiting_queue" };
        revertedToWaitingQueue = true;
      } else if (original?.status === "waiting_queue" && form.status === "pending" && form.roomId && form.date === getTodayStr()) {
        // เรียกเข้าวันนี้และเลือกห้องแล้ว — ลูกค้าอยู่หน้าร้าน ให้ "ยืนยันแล้ว" เลย
        // (กันไม่ให้คิวที่เพิ่งเรียกเข้าโดนธง "เลยเวลายืนยัน" ซ้ำทันทีหลัง 12:00)
        submitForm = { ...form, status: "confirmed" };
      }
    }

    // ─── คิวที่ลงวันเดียวกัน (walk-in) ให้ขึ้น "ยืนยันแล้ว" ทันที ไม่ต้องรอยืนยัน ───
    if (!editingQueueId && submitForm.status !== "waiting_queue" && submitForm.date === getTodayStr()) {
      submitForm = { ...submitForm, status: "confirmed" };
    }

    recordClientDiagnostic("write_outcome", { outcome: "started" });
    const useServerCreate = !editingQueueId && shouldUseServerQueueCreate(currentUser, submitForm);
    try {
      if (editingQueueId) {
        // ชื่อผู้บันทึกจริงเป็นของคิว ไม่ใช่ของคนที่เปิดฟอร์ม — คนที่ไม่มีสิทธิ์แก้ช่องนี้
        // (ดู requiresRecorderNote) ต้องส่งค่าเดิมกลับไปเสมอ ไม่ใช่ค่าว่างจากฟอร์ม
        await updateQueue(editingQueueId, recorderNoteRequired
          ? submitForm
          : { ...submitForm, recordedNote: editingOriginal?.recordedNote || "" });
        showToast(
          revertedToWaitingQueue ? "error" : "success",
          revertedToWaitingQueue
            ? "ยังไม่ได้เลือกห้อง/เวลา — คิวนี้จะยังอยู่ในคิวรอ (Waiting Queue)"
            : "แก้ไขคิวเรียบร้อย"
        );
        setEditingQueueId(null);
      } else {
        let newQueue;
        if (useServerCreate) {
          if (!serverQueueRequestIdRef.current) serverQueueRequestIdRef.current = crypto.randomUUID();
          newQueue = await createQueueOnServer({ requestId: serverQueueRequestIdRef.current, form: submitForm });
          serverQueueRequestIdRef.current = null;
        } else {
          newQueue = await createQueue({
            ...submitForm,
            createdAt: getTodayStr(),
            recordedBy: currentUser?.id || null,
          });
        }
        // อัปเดต state ทันที ไม่รอ Realtime (ป้องกันคิวไม่ขึ้นถ้า Realtime ช้า)
        if (newQueue) {
          setQueues((prev) => prev.some((q) => q.id === newQueue.id) ? prev : [...prev, newQueue]);
        }
        if (depositBooking) {
          // จองจากรายการโอน: ผูกคิวกลับ (คิวบันทึกแล้วไม่ว่าผูกได้หรือไม่ — ห้ามล้มทั้งการบันทึก)
          const deposit = depositBooking;
          setDepositBooking(null);
          if (!newQueue?.id) {
            showToast("error", "บันทึกคิวแล้ว แต่ไม่ได้รับเลขคิวกลับมา จึงยังไม่ได้ผูกกับรายการโอน — ตรวจในตารางคิวก่อนจองซ้ำ");
          } else if (shouldLinkDeposit(deposit, { newQueue, editing: false })) {
            const linked = await linkDepositWithRetry(deposit.id, newQueue.id);
            if (linked.ok) {
              showToast("success", `บันทึกคิวเรียบร้อย ✓ — รายการโอนของ ${deposit.customerName} ขึ้น “จองแล้ว”`);
            } else {
              setPendingDepositLink({ depositId: deposit.id, queueId: newQueue.id, customerName: deposit.customerName });
              showToast("error", "บันทึกคิวแล้ว แต่ผูกกับรายการโอนไม่สำเร็จ — ไปที่เมนู “ลูกค้าโอนแล้ว” กด “ลองผูกอีกครั้ง” (ห้ามจองซ้ำ)");
            }
          } else {
            showToast("error", "บันทึกคิวแล้ว แต่เบอร์ไม่ตรงกับรายการโอน จึงไม่ได้ผูก — รายการโอนยังขึ้น “ยังไม่จอง”");
          }
        } else {
          showToast("success", "บันทึกคิวเรียบร้อย ✓");
        }
      }

      if (lastParseSnapshot) {
        const updated = learnFromCorrection(
          parseHints, lastParseSnapshot.rawText,
          lastParseSnapshot.fields, form,
          { branches, procedures, promos, rooms }
        );
        setParseHints(updated);
        setLastParseSnapshot(null);
      }
      setForm(getEmptyBookingForm());
      recordClientDiagnostic("write_outcome", { outcome: "succeeded" });
      return true;
    } catch (error) {
      console.error("Booking save failed:", error);
      recordClientDiagnostic("write_outcome", { outcome: "failed", error });
      // Goal 13: after a server business rejection there is NO fallback to the
      // direct insert path. The server wrote nothing; show the reason and keep
      // the draft. A transport failure keeps the request ID so retrying the
      // same attempt cannot create a duplicate queue.
      const bedCode = tiktokBedRuleCodeFromError(error);
      const serverCode = !bedCode && useServerCreate ? await extractQueueCreateErrorCode(error) : null;
      if (bedCode) {
        showToast("error", tiktokBedRuleMessage(bedCode, { rooms, roomId: form.roomId }));
      } else if (serverCode) {
        serverQueueRequestIdRef.current = null;
        showToast("error", queueCreateErrorMessage(serverCode));
      } else {
        showToast("error", "บันทึกคิวไม่สำเร็จ ข้อมูลในฟอร์มยังอยู่ครบ กรุณาลองอีกครั้ง");
      }
      return false;
    }
  }, [form, editingQueueId, showToast, queues, procedures, parseHints, lastParseSnapshot, branches, promos, rooms, currentUser, roomProcedureIndex, depositBooking, linkDepositWithRetry, setPendingDepositLink]);

  // คิวที่เปิดจากผลค้นหาอาจยังไม่อยู่ในเครื่อง (เก่ากว่าช่วงที่โหลด/ก้อนย้อนหลังยังมาไม่ถึง) — ใส่ไว้ก่อน
  // ไม่งั้นตอนบันทึก/เลื่อนนัดจะหาคิวเดิมไม่เจอ แล้วตรวจกติกาผิดหรือเลื่อนไม่ได้
  const ensureQueueInState = useCallback((q) => {
    if (q?.id && !deletedQueueIdsRef.current.has(q.id)) setQueues((prev) => (prev.some((x) => x.id === q.id) ? prev : [...prev, q]));
  }, []);

  const editQueue = useCallback((q) => {
    ensureQueueInState(q);
    setDepositBooking(null);
    setForm({ ...q });
    setEditingQueueId(q.id);
    navigateTo("booking");
  }, [navigateTo, ensureQueueInState]);

  // เรียกคิวรอเข้ารับบริการ: เปิดฟอร์มพร้อมให้เลือกห้อง/เวลาทันที ไม่ต้องกดปุ่ม "ลงคิวรอ" อีกครั้ง
  const callInWaitingQueue = useCallback((q) => {
    ensureQueueInState(q);
    setDepositBooking(null);
    setForm({ ...q, status: "pending" });
    setEditingQueueId(q.id);
    navigateTo("booking");
  }, [navigateTo, ensureQueueInState]);

  // ย้ายคิวที่เลยเวลายืนยันเข้าคิวรอ (กดเอง ไม่ auto) — เคลียร์ห้อง/เวลาทิ้งเพื่อปล่อย slot ให้คิวอื่น
  // เก็บห้อง/เวลาเดิมไว้เป็นข้อความใน statusNote แทน ไม่เพิ่มคอลัมน์ใหม่
  //
  // ห้ามล้าง durationBlocks: สิ่งที่ปล่อย slot คือการล้างห้องกับเวลา ไม่ใช่ความยาวคิว
  // ล้างแล้ว trigger ฝั่ง DB จะเติมค่าเริ่มต้นของหัตถการกลับมาแทน คิว Diode ที่ลูกค้า
  // จอง Hollywood+ขา (50 นาที) จึงกลายเป็น 15 นาทีเงียบ ๆ พอเรียกกลับเข้ามา แอดมิน
  // จับลงช่อง 15 นาที แล้วหน้างานทำจริง 50 นาที = ล้นไปชนคิวถัดไป
  // ตอนไม่มีระบบบริเวณเรื่องนี้ไม่มีพิษภัยเพราะทุกคิวใช้ค่าเริ่มต้นเท่ากันหมด
  // ความยาวที่ค้างอยู่บนคิวรอไม่กินที่ใคร — ทุกจุดที่นับ slot ข้ามคิวที่ timeBlock เป็น null
  const moveToWaitingQueue = useCallback(async (q) => {
    const room = rooms.find((r) => r.id === q.roomId);
    try {
      const updated = await updateQueue(q.id, {
        ...q,
        status: "waiting_queue",
        roomId: "",
        timeBlock: null,
        statusNote: buildOverdueMoveNote(q, room),
      });
      setQueues((prev) => prev.map((x) => (x.id === q.id ? updated : x)));
      showToast("success", "ย้ายเข้าคิวรอเรียบร้อย — ช่วงเวลานี้ว่างให้ลงคิวอื่นได้แล้ว");
    } catch (error) {
      console.error("Move to waiting queue failed:", error);
      showToast("error", "ย้ายเข้าคิวรอไม่สำเร็จ กรุณาลองอีกครั้ง");
    }
  }, [rooms, showToast]);

  // ─── โหลดช่วงวันที่ที่ยังไม่มีใน state (เรียกจากหน้าที่ต้องการข้อมูลเก่ากว่า 30 วัน) ───
  // ดึงเฉพาะ "ช่องว่าง" ที่ยังไม่เคยโหลด, merge เข้า state โดยไม่ทับ realtime/optimistic ที่เข้ามาระหว่างนั้น
  // และไม่ดึงคิวที่ถูกลบระหว่างโหลดกลับมา (กลไกเดียวกับที่ใช้ตอนโหลดประวัติใน #148)
  const mergeFetchedQueues = useCallback((fetched, deletedIds) => {
    setQueues((prev) => {
      const byId = new Map();
      for (const q of fetched) if (!deletedIds.has(q.id)) byId.set(q.id, q);
      for (const q of prev) byId.set(q.id, q); // state ปัจจุบันทับ snapshot เสมอ
      return Array.from(byId.values());
    });
  }, []);

  // เติมย้อนหลังถึง 30 วันหลังเข้าแอปแล้ว — เรียกซ้ำได้ ได้งานชุดเดิม (null = ข้อมูลหลักยังไม่มา)
  // ล้ม = ลองใหม่เองเงียบ ๆ จนครบ ไม่ขึ้นปุ่มให้พนักงานกด
  const loadHistory = useCallback(() => {
    if (historyJobRef.current) return historyJobRef.current;
    const plan = historyWindowRef.current;
    if (!plan) return null;
    const retry = {
      maxAttempts: Infinity, maxDelayMs: BACKGROUND_RETRY_MAX_MS, isCancelled: () => unmountedRef.current,
      onError: (error) => console.error("loadHistory failed, retrying:", error),
    };
    const persist = (fn) => retryLoad(fn, { ...retry, timeouts: null });
    // ปิดหน้าไปแล้วเท่านั้นที่งานจะล้ม — คนที่รออยู่ไม่ต้องรู้
    const settle = (job) => job.catch((error) => { if (!unmountedRef.current) console.error("loadHistory failed:", error); });

    const deletedIds = deletedDuringHistoryLoadRef.current ?? new Set();
    deletedDuringHistoryLoadRef.current = deletedIds;
    let previous = Promise.resolve();
    const chunks = plan.chunks.map((chunk) => {
      const job = previous.then(async () => {
        const rows = await persist(() => getAllQueues({ sinceDate: chunk.from, untilDate: chunk.to, keyset: true, retry }));
        mergeFetchedQueues(rows, deletedIds);
        loadedRangesRef.current = mergeRanges([...loadedRangesRef.current, chunk]);
      });
      previous = job;
      return { ...chunk, done: settle(job) };
    });
    const queuesDone = settle(previous.then(() => setHistoryReady(true))).finally(() => {
      rangeInFlightRef.current.delete("HISTORY");
      if (rangeInFlightRef.current.size === 0) deletedDuringHistoryLoadRef.current = null;
    });
    // ลงทะเบียนทันที: งานอื่นที่จบก่อนจะได้ไม่ล้างรายการคิวที่ถูกลบซึ่งงานนี้ยังต้องใช้
    rangeInFlightRef.current.set("HISTORY", queuesDone);

    const deletedSchedules = deletedSchedulesRef.current ?? new Set();
    deletedSchedulesRef.current = deletedSchedules;
    const schedules = settle((async () => {
      const rows = await persist(() => getAllRoomSchedules({ beforeDate: plan.schedulesBefore, retry }));
      setRoomSchedules((prev) => {
        const have = new Set(prev.map((s) => s.id));
        // ของเก่าไว้หน้า; แถวที่มีอยู่แล้วในเครื่องสดกว่าเสมอ
        return [...rows.filter((s) => !have.has(s.id) && !deletedSchedules.has(s.id)), ...prev];
      });
      setPastSchedulesReady(true);
    })()).finally(() => { deletedSchedulesRef.current = null; });

    historyJobRef.current = { chunks, schedulesBefore: plan.schedulesBefore, schedules, all: Promise.all([queuesDone, schedules]) };
    return historyJobRef.current;
  }, [mergeFetchedQueues]);

  useEffect(() => { if (isDataReady) loadHistory(); }, [isDataReady, loadHistory]);

  const ensureQueueRange = useCallback(async (from, to) => {
    // date input ที่ถูกล้างจะส่ง "" หรือ "Invalid Da" มาได้ — กันที่จุดเดียว ไม่ยิง query พัง
    if (!DATE_RE.test(from || "") || !DATE_RE.test(to || "")) return;
    if (from < MIN_RANGE_DATE) return;
    let gaps = findUncoveredRanges(loadedRangesRef.current, from, to);
    const history = loadHistory();
    // หน้าที่ดูวันเก่าต้องรู้ด้วยว่าวันนั้นเตียงไหนปิด
    const schedules = history && from < history.schedulesBefore ? history.schedules : null;
    if (gaps.length === 0 && !schedules) return;
    // แถบสถานะผูกกับคำขอนี้จนครบ — งานช่วงอื่นที่จบก่อนต้องไม่ลบแถบของช่วงที่ยังโหลดไม่เสร็จ
    const request = { from, to };
    setLoadingRanges((list) => [...list, request]);
    const done = () => setLoadingRanges((list) => list.filter((r) => r !== request));

    const loadGaps = async () => {
      // ก้อนย้อนหลังกำลังมาอยู่แล้ว: รอก้อนนั้นแทนการดึงซ้ำ (ยกเว้นขอดูวันเดียว ดึงตรงเร็วกว่า)
      if (history && from !== to) {
        const waits = history.chunks.filter((c) => gaps.some((g) => g.from <= c.to && g.to >= c.from));
        if (waits.length > 0) {
          await Promise.all(waits.map((c) => c.done));
          gaps = findUncoveredRanges(loadedRangesRef.current, from, to);
        }
      }
      for (const gap of gaps) {
        const key = `${gap.from}|${gap.to}`;
        if (rangeInFlightRef.current.has(key)) { await rangeInFlightRef.current.get(key); continue; }
        const job = (async () => {
          const deletedIds = deletedDuringHistoryLoadRef.current ?? new Set();
          deletedDuringHistoryLoadRef.current = deletedIds;
          try {
            // ล้ม = ลองต่อเองเฉพาะหน้าที่ล้ม จนครบ
            const retry = {
              maxAttempts: Infinity, maxDelayMs: BACKGROUND_RETRY_MAX_MS, isCancelled: () => unmountedRef.current,
              onError: (error) => console.error(`ensureQueueRange ${key} failed, retrying:`, error),
            };
            const rows = await retryLoad(() => getAllQueues({ sinceDate: gap.from, untilDate: gap.to, retry }), { ...retry, timeouts: null });
            mergeFetchedQueues(rows, deletedIds);
            loadedRangesRef.current = mergeRanges([...loadedRangesRef.current, gap]);
          } catch (error) {
            if (!unmountedRef.current) console.error(`ensureQueueRange ${key} failed:`, error);
          } finally {
            rangeInFlightRef.current.delete(key);
            if (rangeInFlightRef.current.size === 0) deletedDuringHistoryLoadRef.current = null;
          }
        })();
        rangeInFlightRef.current.set(key, job);
        await job;
      }
    };
    // ผู้เรียก (เช่นปุ่ม Export) รอแค่คิว ส่วนแถบรอตารางเตียงด้วย
    const queuesDone = loadGaps();
    Promise.allSettled([queuesDone, schedules]).then(done);
    await queuesDone;
  }, [mergeFetchedQueues, loadHistory]);

  // ─── คิวรอที่ค้างมานานกว่าหน้าต่าง 30 วันตอนเปิดแอป ───
  // คิวรอไม่มีวันนัดจริง คอลัมน์ date คือวันที่ลงคิวไว้เฉย ๆ คนที่ลงคิวรอไว้เดือนก่อนจึงอยู่
  // นอกหน้าต่างที่โหลดตอนเปิด แล้วค้นหาไม่เจอทั้งที่ยังรออยู่ — ตามมาทีหลังแบบไม่บล็อกหน้าจอ
  // ไม่ mark loadedRanges: ก้อนนี้เลือกด้วยสถานะ ไม่ใช่ช่วงวัน คิวสถานะอื่นของวันเดียวกันยังไม่ได้โหลด
  const loadWaitingBacklog = useCallback(async () => {
    const key = "WAITING";
    if (rangeInFlightRef.current.has(key)) return rangeInFlightRef.current.get(key);
    const job = (async () => {
      const deletedIds = deletedDuringHistoryLoadRef.current ?? new Set();
      deletedDuringHistoryLoadRef.current = deletedIds;
      try {
        mergeFetchedQueues(await retryLoad(fetchWaitingQueues, { maxDelayMs: BACKGROUND_RETRY_MAX_MS, isCancelled: () => unmountedRef.current }), deletedIds);
        setBacklogReady(true);
      } catch (error) {
        // ล้มแล้วเงียบไว้: หน้าอื่นยังใช้ได้ครบ เสียแค่คิวรอเก่ากว่า 30 วันที่ยังค้นไม่เจอ
        console.error("loadWaitingBacklog failed:", error);
      } finally {
        rangeInFlightRef.current.delete(key);
        if (rangeInFlightRef.current.size === 0) deletedDuringHistoryLoadRef.current = null;
      }
    })();
    rangeInFlightRef.current.set(key, job);
    return job;
  }, [mergeFetchedQueues]);

  // ต้องรอให้ setQueues ของการโหลดหลักลงก่อน ไม่งั้นก้อนนั้นเขียนทับคิวรอที่ merge เข้ามาแล้ว
  useEffect(() => { if (isDataReady) loadWaitingBacklog(); }, [isDataReady, loadWaitingBacklog]);

  // ค้นหาคิวด้วยชื่อ/เบอร์ ทั้งตาราง ไม่ผูกช่วงวันที่ที่หน้าจอเปิดอยู่
  // ไม่ merge เข้า state หลัก — ผลค้นหาเป็นของชั่วคราวสำหรับหน้าที่เรียกเท่านั้น
  // กรองตามสิทธิ์สาขาก่อนส่งคืนเสมอ (ฐานข้อมูลคืนมาทุกสาขา)
  const searchQueuesForUser = useCallback(async (term) => {
    const rows = await searchQueues(term);
    return filterByUserBranch(rows, currentUser);
  }, [currentUser]);

  // ปุ่ม Backup: โหลดทั้งตาราง (keyset) ตอนกดเท่านั้น แล้ว mark ว่ามีครบทุกช่วง
  const loadAllQueues = useCallback(async () => {
    const key = "ALL";
    if (rangeInFlightRef.current.has(key)) return rangeInFlightRef.current.get(key);
    const job = (async () => {
      const deletedIds = deletedDuringHistoryLoadRef.current ?? new Set();
      deletedDuringHistoryLoadRef.current = deletedIds;
      const gap = { from: "0000-01-01", to: FUTURE_DATE };
      setRangeLoadStatus((s) => ({ ...s, loading: gap }));
      try {
        // ไฟล์สำรองต้องมีตารางเตียงครบด้วย — รอก้อนย้อนหลังให้จบก่อน
        let complete = true;
        const history = loadHistory();
        if (history) {
          const timeUp = new Promise((resolve) => setTimeout(() => resolve("timeout"), BACKUP_HISTORY_WAIT_MS));
          if (await Promise.race([history.all, timeUp]) === "timeout") complete = false;
        }
        const rows = await getAllQueues({ allowPartial: true, onResult: (r) => { complete = complete && r.complete; } });
        mergeFetchedQueues(rows, deletedIds);
        if (complete) {
          loadedRangesRef.current = mergeRanges([...loadedRangesRef.current, gap]);
        }
        setRangeLoadStatus({ loading: null, failed: complete ? null : gap });
        // คืน rows ให้ผู้เรียก (Backup ต้องใช้ทันที ไม่รอ state อัปเดต)
        // กรองตามสาขาของผู้ใช้เหมือน filteredQueues — branch_manager/cashier ต้องไม่ได้ข้อมูลสาขาอื่นติดไป
        return { complete, queues: filterByUserBranch(rows.filter((q) => !deletedIds.has(q.id)), currentUser), roomSchedules: roomSchedulesRef.current };
      } catch (error) {
        console.error("loadAllQueues failed:", error);
        setRangeLoadStatus({ loading: null, failed: gap });
        return { complete: false, queues: null };
      } finally {
        rangeInFlightRef.current.delete(key);
        if (rangeInFlightRef.current.size === 0) deletedDuringHistoryLoadRef.current = null;
      }
    })();
    rangeInFlightRef.current.set(key, job);
    return job;
  }, [mergeFetchedQueues, currentUser, loadHistory]);

  // บันทึกไว้ว่าใครลบอะไรไปเมื่อไหร่ — ของเดิมมีแค่ตอนลบคิว (createActivityLog เรียกตรง
  // จาก deleteQueue) ใช้งานได้จริงมาตั้งแต่เม.ย. 2569 (3,062 รายการ) ส่วนโปร/ห้องไม่เคย
  // ถูกบันทึกเลย ทำให้ตรวจย้อนหลังไม่ได้ว่าทำไม "ไม่ระบุโปร"/"ไม่ระบุห้อง" ในหน้าสรุป
  // ถึงเพิ่มขึ้น — ยกออกมาเป็นฟังก์ชันกลาง ใช้รูปแบบเดียวกับที่ deleteQueue ใช้อยู่แล้ว
  // best-effort เสมอ — บันทึกไม่สำเร็จต้องไม่บล็อกการลบจริง (ผู้ใช้กดลบไปแล้วรอผลอยู่)
  const logDeletion = useCallback(async (activityAction, targetType, targetId, detail) => {
    await createActivityLog({
      action: activityAction, targetType, targetId, detail: JSON.stringify(detail),
      performedBy: currentUser?.id || null, performedByName: currentUser?.nickname || currentUser?.name || null,
    });
  }, [currentUser]);

  const deleteQueue = useCallback(async (id, queueSnapshot) => {
    // บันทึกก่อนยิงลบ (กัน Phase 2b จบระหว่างรอ) แต่ถ้าลบล้ม ต้องถอนออก — แถวยังอยู่ใน DB จริง
    // ไม่งั้น merge จะข้ามแถวนี้จาก snapshot แล้วมันหายจากหน้าจอทั้งที่ยังมีอยู่
    const deletedSet = deletedDuringHistoryLoadRef.current;
    const addedByUs = deletedSet ? !deletedSet.has(id) : false;
    if (addedByUs) deletedSet.add(id);
    try {
      await deleteQueueDB(id);
      deletedQueueIdsRef.current.add(id);
    } catch (error) {
      // ถอนเฉพาะที่เราใส่เอง — ถ้า realtime DELETE เข้ามาใส่ไว้ก่อน แปลว่าลบสำเร็จฝั่ง DB แล้ว (แค่ response หาย)
      if (addedByUs) deletedSet.delete(id);
      throw error;
    }
    if (queueSnapshot) {
      await logDeletion("delete_queue", "queue", id, {
        name: queueSnapshot.name,
        phone: queueSnapshot.phone,
        date: queueSnapshot.date,
        timeBlock: queueSnapshot.timeBlock,
        roomId: queueSnapshot.roomId,
        procedureId: queueSnapshot.procedureId,
      });
    }
    showToast("success", "ลบคิวแล้ว");
  }, [showToast, logDeletion]);

  const updateQueueStatus = useCallback(async (id, payload) => {
    recordClientDiagnostic("write_outcome", { outcome: "started" });
    try {
      if (payload.status === "rescheduled") {
        // สร้างคิวใหม่ให้ได้ก่อน ค่อยปิดคิวเดิม — ปิดเดิมไปแล้วเพิ่งรู้ว่าไม่มีช่องใหม่
        // เท่ากับคิวหายจากตารางทั้งใบ ต้องตรวจให้จบก่อนแตะอะไรสักอย่าง
        const orig = queues.find((q) => q.id === id);
        const rescheduledQueue = buildRescheduledQueue(orig, payload, getTodayStr());
        if (rescheduledQueue && isPastPlacement(rescheduledQueue.date, rescheduledQueue.timeBlock)) {
          showToast("error", "เลื่อนนัดไปวันที่ผ่านไปแล้วไม่ได้ — เลือกวันใหม่");
          recordClientDiagnostic("write_outcome", { outcome: "rejected" });
          return;
        }
        if (!rescheduledQueue && (payload.date !== undefined || payload.timeBlock !== undefined)) {
          // เลื่อนไปช่องเดิมเป๊ะ ๆ = ไม่ได้เลื่อนจริง (ดู isSameRescheduleSlot) ปล่อยผ่านแล้ว
          // จะได้คู่แฝด "เลื่อนออก + เลื่อนมา" ที่ช่องเดียวกัน กินเตียงทั้งที่ไม่มีลูกค้า
          showToast("error", "ยังไม่ได้เปลี่ยนวันหรือเวลา — เลือกวันหรือเวลาใหม่ก่อนถึงจะเลื่อนได้");
          recordClientDiagnostic("write_outcome", { outcome: "rejected" });
          return;
        }

        // คิวเดิม: เปลี่ยนแค่ status + statusNote ไม่แตะ date/timeBlock
        await updateQueueStatusDB(id, {
          status: "rescheduled",
          statusNote: payload.statusNote || "",
        });
        if (rescheduledQueue) await createQueue(rescheduledQueue);
      } else {
        await updateQueueStatusDB(id, payload);
      }

      setModal(null);
      const st = payload.status;
      const labels = { confirmed: "ยืนยันแล้ว ✅", rescheduled: "เลื่อนออก 📤", rescheduled_in: "เลื่อนมา (ใหม่) 📥", no_show: "บันทึก: ไม่มาตามนัด 🚫", cancelled: "ยกเลิกแล้ว ❌", done: "เสร็จสิ้น 🎉", follow1: "บันทึก: โทรตาม ×1", follow2: "บันทึก: โทรตาม ×2", follow3: "บันทึก: โทรตาม ×3 📞" };
      showToast("success", labels[st] || "อัปเดตสถานะแล้ว");
      recordClientDiagnostic("write_outcome", { outcome: "succeeded" });
    } catch (error) {
      recordClientDiagnostic("write_outcome", { outcome: "failed", error });
      throw error;
    }
  }, [showToast, queues, currentUser]);

  // ═══════ CRUD HELPERS ═══════
  // รหัสที่บอทน้องคลาส (booking-api) ใช้เรียกสาขา: { [branchId]: { code, active } } — อยู่ในตารางที่ปิดจาก
  // คีย์หน้าเว็บ จึงอ่านผ่าน staff-session ได้เฉพาะผู้ดูแลระบบ (คนเดียวที่เห็นหน้าจัดการสาขา)
  // null = ยังไม่รู้ (ยังไม่โหลด/โหลดล้ม) → ซ่อนช่องรหัสในฟอร์ม ฟอร์มส่งแค่ชื่อ เซิร์ฟเวอร์ไม่แตะรหัสเดิม
  // ถ้าใช้ {} แทน ฟอร์มจะเห็นเป็น "ไม่มีรหัส" แล้วส่งค่าว่างไปลบรหัสจริงทิ้งแค่เพราะแก้ชื่อสาขา
  const [branchBookingCodes, setBranchBookingCodes] = useState(null);
  useEffect(() => {
    if (!useServerSession || currentUser?.role !== "superadmin") return undefined;
    let disposed = false;
    fetchBranchBookingCodes(getServerSessionToken())
      .then((codes) => {
        if (disposed) return;
        setBranchBookingCodes(Object.fromEntries(codes.map((c) => [c.branchId, { code: c.code, active: c.active === true }])));
      })
      .catch(() => {
        if (!disposed) showToast("error", "โหลดรหัส Booking API ของสาขาไม่สำเร็จ — ช่องรหัสจะไม่แสดงจนกว่าจะรีเฟรช");
      });
    return () => { disposed = true; };
  }, [currentUser?.id, currentUser?.role, showToast]);

  // การเขียนตาราง "สาขา" ย้ายไปฝั่งเซิร์ฟเวอร์แล้ว (แพทเทิร์นเดียวกับพนักงาน) เพื่อจะปิดสิทธิ์
  // เขียนของคีย์ที่ฝังอยู่ในหน้าเว็บได้ — คีย์นั้นใครเปิดหน้าเว็บก็อ่านได้ ถ้ายังเขียนได้อยู่
  // แปลว่าคนนอกสร้าง/แก้/ลบสาขาได้ด้วย
  const saveBranch = useCallback(async (data) => {
    // คำตอบจากเซิร์ฟเวอร์พ่วงรหัส Booking API มาด้วย — เก็บแยกจาก branches ให้คอลัมน์/ฟอร์มตรงทันที
    const rememberBooking = (b) => {
      if (!useServerSession || typeof b?.bookingApiCode !== "string") return;
      setBranchBookingCodes(prev => {
        if (prev === null) return prev; // ยังไม่รู้รหัสสาขาอื่น — เติมทีละสาขาจะทำให้ฟอร์มเปิดช่องรหัสทั้งที่ข้อมูลไม่ครบ
        const next = { ...prev };
        if (b.bookingApiCode) next[b.id] = { code: b.bookingApiCode, active: b.bookingApiActive === true };
        else delete next[b.id];
        return next;
      });
    };
    try {
      if (data.id) {
        const updated = useServerSession
          ? await updateBranchServer(getServerSessionToken(), data.id, data)
          : await updateBranch(data.id, data);
        setBranches(prev => prev.map(b => b.id === data.id ? updated : b));
        rememberBooking(updated);
      } else {
        const created = useServerSession
          ? await createBranchServer(getServerSessionToken(), data)
          : await createBranch(data);
        setBranches(prev => [...prev, created]);
        rememberBooking(created);
      }
    } catch (error) {
      // รหัสเหตุผลอยู่ใน body ของคำตอบ ไม่ใช่ error.message (ดู deleteBranch) — ไม่บอกให้ชัด
      // ผู้ใช้จะเห็นแค่ "ไม่สำเร็จ" แล้วลองรหัสเดิมซ้ำไม่จบ
      const serverCode = await serverErrorCode(error);
      if (serverCode === "booking_code_in_use") showToast("error", "รหัส Booking API นี้ถูกใช้กับสาขาอื่นแล้ว — เลือกรหัสอื่น");
      else if (serverCode === "invalid_booking_code") showToast("error", "รหัส Booking API ต้องเป็นตัวอักษร A–Z 2–6 ตัว");
      throw error;
    }
    setModal(null);
    showToast("success", "บันทึกสาขาเรียบร้อย");
  }, [showToast]);

  const saveProcedure = useCallback(async (data) => {
    if (data.id) {
      // ส่งประเภทห้องเฉพาะเมื่อผู้ใช้เปลี่ยนจริง — หน้าเว็บโหลดหัตถการครั้งเดียวตอนเปิด แท็บที่เปิดค้าง
      // อาจถือค่าเก่า (เช่น M ทั้งที่ฐานข้อมูลเป็น MN แล้ว) ถ้าส่งทุกครั้ง แก้แค่ชื่อก็เขียนประเภทกลับเป็นค่าเก่า
      const original = procedures.find((p) => p.id === data.id);
      const payload = original && original.roomType === data.roomType ? { ...data, roomType: undefined } : data;
      const updated = await updateProcedure(data.id, payload);
      setProcedures(prev => prev.map(p => p.id === data.id ? updated : p));
    } else {
      const created = await createProcedure(data);
      setProcedures(prev => [...prev, created]);
    }
    setModal(null);
    showToast("success", "บันทึกหัตถการเรียบร้อย");
  }, [showToast, procedures]);

  // ─── บริเวณของหัตถการ ───
  // ไม่แตะคิวที่ลงไปแล้ว: เวลาของคิวถูกตรึงไว้ในตัวคิวเองตั้งแต่ freeze_queue_duration
  // แก้/ลบบริเวณจึงมีผลกับคิวที่ลงใหม่เท่านั้น
  const saveProcedureArea = useCallback(async (data) => {
    const blocks = Number(data.blocks);
    if (!data.procedureId || !String(data.name || "").trim() || !(blocks >= 1 && blocks <= 48)) {
      showToast("error", "กรอกชื่อบริเวณ และเวลา 5–240 นาที");
      return false;
    }
    try {
      if (data.id) {
        const updated = await updateProcedureArea(data.id, { name: String(data.name).trim(), blocks });
        setProcedureAreas((prev) => prev.map((a) => (a.id === data.id ? updated : a)));
      } else {
        const sortOrder = (procedureAreas.filter((a) => a.procedureId === data.procedureId).length + 1) * 10;
        const created = await createProcedureArea({
          procedureId: data.procedureId,
          name: String(data.name).trim(),
          blocks,
          sortOrder,
        });
        setProcedureAreas((prev) => [...prev, created]);
      }
      showToast("success", "บันทึกบริเวณเรียบร้อย");
      return true;
    } catch (error) {
      console.error("saveProcedureArea failed:", error);
      showToast("error", error?.code === "23505" ? "มีบริเวณชื่อนี้ในหัตถการนี้แล้ว" : "บันทึกบริเวณไม่สำเร็จ");
      // คืน false ให้หน้าเก็บสิ่งที่พิมพ์ไว้ — บันทึกไม่ผ่านแล้วยังต้องพิมพ์ใหม่คือของหาย
      return false;
    }
  }, [procedureAreas, showToast]);

  const deleteProcedureArea = useCallback(async (id) => {
    try {
      await deleteProcedureAreaDB(id);
      setProcedureAreas((prev) => prev.filter((a) => a.id !== id));
      showToast("success", "ลบบริเวณแล้ว");
    } catch (error) {
      console.error("deleteProcedureArea failed:", error);
      showToast("error", "ลบบริเวณไม่สำเร็จ");
    }
  }, [showToast]);

  // สวิตช์ปิดฉุกเฉินของหัตถการหนึ่ง ๆ — ลบบริเวณทั้งชุดในคลิกเดียว
  // ต้องมีเป็นปุ่มเดียว ไม่ใช่ให้ไล่กดกากบาททีละอัน: ตอนหน้าร้านมีปัญหาแล้วต้องรีบปิด
  // การกด 9 ครั้งพร้อมยืนยัน 9 รอบคือของที่พังตอนที่ต้องใช้มากที่สุด
  const disableProcedureAreas = useCallback(async (procedureId) => {
    const targets = procedureAreas.filter((a) => a.procedureId === procedureId);
    if (targets.length === 0) return;
    try {
      // ลบทีละแถวแต่ยิงพร้อมกัน — ล้มบางแถวก็ยังลบที่เหลือได้ ไม่ค้างครึ่ง ๆ กลาง ๆ แบบเงียบ
      const results = await Promise.allSettled(targets.map((a) => deleteProcedureAreaDB(a.id)));
      const goneIds = new Set(targets.filter((_, i) => results[i].status === "fulfilled").map((a) => a.id));
      setProcedureAreas((prev) => prev.filter((a) => !goneIds.has(a.id)));
      const failed = targets.length - goneIds.size;
      if (failed > 0) {
        showToast("error", `ปิดได้ ${goneIds.size} จาก ${targets.length} บริเวณ — ที่เหลือลองอีกครั้ง`);
      } else {
        showToast("success", "ปิดบริเวณทั้งหมดแล้ว หน้าลงคิวกลับไปใช้เวลาปกติทันที");
      }
    } catch (error) {
      console.error("disableProcedureAreas failed:", error);
      showToast("error", "ปิดบริเวณไม่สำเร็จ");
    }
  }, [procedureAreas, showToast]);

  const savePromo = useCallback(async (data) => {
    if (data.id) {
      const updated = await updatePromo(data.id, data);
      setPromos(prev => prev.map(p => p.id === data.id ? updated : p));
    } else {
      const created = await createPromo(data);
      setPromos(prev => [...prev, created]);
    }
    setModal(null);
    showToast("success", "บันทึกโปรเรียบร้อย");
  }, [showToast]);

  const reorderPromo = useCallback(async (promoId, direction, procedureId = "all") => {
    if (promoReorderInFlightRef.current) return;
    const plan = planPromoReorder(promos, promoId, direction, procedureId);
    if (!plan) return;

    // Save before updating the screen. Normally this changes only two rows;
    // legacy duplicate sort orders are normalized once in guarded batches.
    const savedChanges = [];
    promoReorderInFlightRef.current = true;
    setIsReorderingPromos(true);
    try {
      const CHUNK = 50;
      for (let i = 0; i < plan.changes.length; i += CHUNK) {
        const chunk = plan.changes.slice(i, i + CHUNK);
        const results = await Promise.allSettled(
          chunk.map((change) => updatePromo(change.id, { sortOrder: change.sortOrder })),
        );
        results.forEach((result, index) => {
          if (result.status === "fulfilled") savedChanges.push(chunk[index]);
        });
        if (results.some((result) => result.status === "rejected")) {
          throw new Error("ไม่สามารถบันทึกลำดับโปรได้ครบ");
        }
      }
      setPromos(plan.nextPromos);
    } catch (error) {
      // Avoid leaving a partial order behind if a batch fails midway.
      await Promise.allSettled(
        savedChanges.map((change) => updatePromo(change.id, { sortOrder: change.previousSortOrder })),
      );
      console.error("reorderPromo failed:", error);
      showToast("error", "จัดลำดับโปรไม่สำเร็จ — ยังไม่ได้เปลี่ยนรายการ");
    } finally {
      promoReorderInFlightRef.current = false;
      setIsReorderingPromos(false);
    }
  }, [promos, showToast]);

  const reorderRoom = useCallback(async (roomId, direction) => {
    // หา branch ของห้องนี้ แล้ว reorder เฉพาะห้องใน branch เดียวกัน
    const room = rooms.find((r) => r.id === roomId);
    if (!room) return;
    const branchRooms = rooms.filter((r) => r.branchId === room.branchId);
    const idx = branchRooms.findIndex((r) => r.id === roomId);
    if (idx < 0) return;
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= branchRooms.length) return;

    // Swap in a local copy
    const reordered = [...branchRooms];
    [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];

    // Optimistic UI — update sort_order for all rooms (keep other branches' rooms intact)
    const otherRooms = rooms.filter((r) => r.branchId !== room.branchId);
    const updatedBranchRooms = reordered.map((r, i) => ({ ...r, sortOrder: i }));
    setRooms([...otherRooms, ...updatedBranchRooms].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || 0));

    // Persist to DB — only items whose sort_order changed
    const updateFns = [];
    for (let i = 0; i < reordered.length; i++) {
      if (reordered[i].sortOrder !== i) {
        const item = reordered[i];
        const newOrder = i;
        updateFns.push(() => updateRoom(item.id, { sortOrder: newOrder }));
      }
    }
    const CHUNK = 50;
    for (let i = 0; i < updateFns.length; i += CHUNK) {
      await Promise.all(updateFns.slice(i, i + CHUNK).map((fn) => fn()));
    }
  }, [rooms]);

  const quickAddPromo = useCallback(async (data) => {
    const newPromo = await createPromo(data);
    setPromos(prev => [...prev, newPromo]);
    showToast("success", `เพิ่มโปร "${newPromo.name}" แล้ว`);
    return newPromo;
  }, [showToast]);

  const saveRoom = useCallback(async (data) => {
    if (data.bulk) {
      // Bulk mode: สร้างห้องหลายสาขาพร้อมกัน
      const created = [];
      for (const item of data.items) {
        created.push(await createRoom(item));
      }
      setRooms(prev => [...prev, ...created]);
      setModal(null);
      showToast("success", `สร้าง ${data.items.length} ห้องเรียบร้อย 🚀`);
    } else if (data.id) {
      // เขียนรายการหัตถการ "ก่อน" ข้อมูลห้อง — ถ้าตาราง room_procedures ยังไม่มี (migration
      // ยังไม่รัน) จะล้มตั้งแต่ต้น ไม่เหลือสภาพครึ่ง ๆ กลาง ๆ ที่เวลา/หมายเหตุลงไปแล้วแต่ล็อกไม่ลง
      // procedureIds เป็น undefined = ผู้ใช้ไม่ได้แตะรายการหัตถการ อย่าเขียนทับ
      if (data.procedureIds !== undefined) {
        try {
          await setRoomProceduresDB(data.id, data.procedureIds);
        } catch (error) {
          // PGRST205 = PostgREST หาตารางไม่เจอ → migration ยังไม่ได้รัน บอกให้ตรงจุด
          if (error?.code === "PGRST205") {
            showToast("error", "ระบบล็อกเตียงยังไม่เปิดใช้ (ยังไม่ได้รัน migration room_procedures) — ยังไม่ได้บันทึกอะไร");
            return;
          }
          throw error;
        }
        setRoomProcedures((prev) => [
          ...prev.filter((link) => link.roomId !== data.id),
          ...data.procedureIds.map((procedureId) => ({ roomId: data.id, procedureId })),
        ]);
      }

      const updated = await updateRoom(data.id, data);
      setRooms(prev => prev.map(r => r.id === data.id ? updated : r));

      setModal(null);
      showToast("success", "บันทึกห้องเรียบร้อย");
    } else {
      const created = await createRoom(data);
      setRooms(prev => [...prev, created]);
      setModal(null);
      showToast("success", "บันทึกห้องเรียบร้อย");
    }
  }, [showToast]);

  const saveRoomSchedule = useCallback(async (data) => {
    if (data.id) {
      const { roomIds, dates, ...rest } = data;
      const sharedDate = dates?.[0] ?? rest.date ?? "";
      const updated = await updateRoomSchedule(data.id, { ...rest, roomId: roomIds[0], date: sharedDate });
      setRoomSchedules(prev => prev.map(s => s.id === data.id ? updated : s));
      const newItems = [];
      for (const roomId of roomIds.slice(1)) {
        newItems.push(await createRoomSchedule({ ...rest, roomId, date: sharedDate }));
      }
      // merge ตาม id ไม่ใช่ต่อท้ายตรง ๆ — พอ room_schedules มี realtime, echo อาจมาถึงก่อน
      // HTTP กลับ ต่อท้ายตรง ๆ จะได้แถวซ้ำ (โน้ตแดงโผล่ 2 อัน) ผลเท่าเดิมเมื่อไม่มี echo
      if (newItems.length > 0) setRoomSchedules(prev => newItems.reduce((acc, it) => reconcileRealtimeById(acc, "INSERT", it), prev));
      showToast("success", newItems.length > 0 ? `แก้ไขตารางเรียบร้อย (+${newItems.length} ห้องใหม่)` : "แก้ไขตารางเรียบร้อย");
    } else {
      const { roomIds, dates, ...rest } = data;
      const newItems = [];
      for (const roomId of roomIds) {
        for (const date of (dates || [""])) {
          newItems.push(await createRoomSchedule({ ...rest, roomId, date }));
        }
      }
      setRoomSchedules(prev => newItems.reduce((acc, it) => reconcileRealtimeById(acc, "INSERT", it), prev));
      showToast("success", `เพิ่มตาราง ${newItems.length} รายการเรียบร้อย 🗓️`);
    }
    setModal(null);
  }, [showToast]);

  // "เปิดเฉพาะช่วงเวลา" (scheduleOpenOnly.js) ทีละเตียง-วัน เรียงให้ล้มกลางทางแล้ว "เปิดน้อยกว่า" ไม่ใช่ "เปิดเกิน":
  //   1) ลบแถวเปิดต่อเวลาเดิม  2) สร้างแถวใหม่  3) ลบแถวปิดเดิม
  const applyOpenOnlySchedule = useCallback(async (plan) => {
    const beds = (plan?.beds || []).filter((b) => !b.blocked);
    const created = [];
    const removedIds = [];
    let failed = 0;
    for (const bed of beds) {
      try {
        const oldOpens = bed.remove.filter((r) => r.available);
        const oldCloses = bed.remove.filter((r) => !r.available);
        for (const old of oldOpens) {
          await deleteRoomScheduleDB(old.id);
          removedIds.push(old.id);
        }
        for (const row of bed.create) created.push(await createRoomSchedule(row));
        for (const old of oldCloses) {
          await deleteRoomScheduleDB(old.id);
          removedIds.push(old.id);
        }
      } catch (e) {
        console.error("open-only schedule failed", bed.roomId, bed.date, e);
        failed += 1;
      }
    }
    setRoomSchedules((prev) => {
      const withNew = created.reduce((acc, it) => reconcileRealtimeById(acc, "INSERT", it), prev);
      return removedIds.reduce((acc, id) => reconcileRealtimeById(acc, "DELETE", { id }), withNew);
    });
    if (failed > 0) {
      showToast("error", `บันทึกไม่ครบ ${failed} เตียง-วัน — เปิดหน้าตารางห้องตรวจอีกครั้ง แล้วลองบันทึกใหม่`);
    } else {
      showToast("success", `เปิดเฉพาะช่วงเวลา ${beds.length} เตียง-วัน เรียบร้อย 🗓️`);
    }
    setModal(null);
  }, [showToast]);

  // Goal 18: staff writes go through the server boundary when server sessions
  // are on, so the browser's direct staff grants can be revoked afterwards.
  const persistStaffCreate = useCallback((data) => (
    useServerSession ? createStaffServer(getServerSessionToken(), data) : createStaff(data)
  ), []);
  const persistStaffUpdate = useCallback((id, data) => (
    useServerSession ? updateStaffServer(getServerSessionToken(), id, data) : updateStaff(id, data)
  ), []);
  const persistStaffDelete = useCallback((id) => (
    useServerSession ? deleteStaffServer(getServerSessionToken(), id) : deleteStaffDB(id)
  ), []);

  const saveStaff = useCallback(async (data) => {
    if (data.id) {
      const updated = await persistStaffUpdate(data.id, data);
      setStaff(prev => prev.map(s => s.id === data.id ? updated : s));
      // อัปเดต currentUser ถ้าแก้ไขตัวเอง (ไม่เก็บ PIN)
      if (currentUser?.id === data.id) {
        const { pin: _pin, ...safeData } = data;
        setCurrentUser(safeData);
        localStorage.setItem('qlass_user', JSON.stringify(safeData));
      }
    } else {
      const created = await persistStaffCreate(data);
      setStaff(prev => [...prev, created]);
    }
    setModal(null);
    showToast("success", "บันทึกข้อมูลพนักงานเรียบร้อย");
  }, [showToast, currentUser, persistStaffCreate, persistStaffUpdate]);

  // ─── Delete helpers ───
  const deleteBranch = useCallback(async (id) => {
    try {
      if (useServerSession) await deleteBranchServer(getServerSessionToken(), id);
      else await deleteBranchDB(id);
    } catch (error) {
      // ฐานข้อมูลห้ามลบสาขาที่ยังมีคิว/ห้องอยู่ (migration 20260912150000) — เดิมลบตามทอด
      // คิวทั้งสาขาหายด้วยปุ่มเดียว ตอนนี้โดนปฏิเสธ ต้องบอกเหตุผลให้ชัด ไม่ใช่เงียบไปเฉย ๆ
      // ทางเซิร์ฟเวอร์ตอบ 409 พร้อมรหัส branch_in_use ส่วนทางตรงเป็นรหัส 23503 — ต้องรับทั้งคู่
      // ไม่งั้นพอสลับมาใช้ทางเซิร์ฟเวอร์ ข้อความจะเปลี่ยนเป็น "ลองอีกครั้ง" แล้วผู้ใช้กดวนไม่จบ
      // รหัสจากเซิร์ฟเวอร์อยู่ใน body ไม่ได้อยู่ใน error.message ต้องขุดออกมาด้วย serverErrorCode
      const serverCode = await serverErrorCode(error);
      if (error?.code === "23503" || serverCode === "branch_in_use") {
        showToast("error", "ลบสาขานี้ไม่ได้ — ยังมีคิวหรือห้องผูกอยู่ ต้องย้าย/ลบของพวกนั้นก่อน");
        return;
      }
      showToast("error", "ลบสาขาไม่สำเร็จ กรุณาลองอีกครั้ง");
      throw error;
    }
    setBranches(prev => prev.filter(b => b.id !== id));
    // แถวใน booking_api_branches หายตาม FK cascade — ลบออกจากแผนที่ให้คอลัมน์ไม่ค้าง
    setBranchBookingCodes(prev => { if (prev === null) return prev; const next = { ...prev }; delete next[id]; return next; });
    showToast("success", "ลบสาขาแล้ว");
  }, [showToast]);

  const deleteProcedure = useCallback(async (id) => {
    await deleteProcedureDB(id);
    setProcedures(prev => prev.filter(p => p.id !== id));
    // DB ลบให้อยู่แล้วด้วย on delete cascade — ล้าง state ตามไม่ให้ค้างเป็นบริเวณกำพร้า
    setProcedureAreas(prev => prev.filter(a => a.procedureId !== id));
    showToast("success", "ลบหัตถการแล้ว");
  }, [showToast]);

  const addCategory = useCallback(async (name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (categories.includes(trimmed)) return;
    try {
      const created = await createCategoryDB(trimmed);
      setCategories(prev => prev.includes(created) ? prev : [...prev, created]);
    } catch {
      // Fallback: just add locally
      setCategories((prev) => prev.includes(trimmed) ? prev : [...prev, trimmed]);
    }
  }, [categories]);

  const deleteCategory = useCallback(async (name) => {
    try {
      await deleteCategoryDB(name);
    } catch { /* ignore */ }
    setCategories(prev => prev.filter(c => c !== name));
    showToast("success", `ลบหมวด "${name}" แล้ว`);
  }, [showToast]);

  const deletePromo = useCallback(async (id) => {
    const promo = promos.find((p) => p.id === id);
    await deletePromoDB(id);
    setPromos(prev => prev.filter(p => p.id !== id));
    if (promo) logDeletion("delete_promo", "promo", id, { name: promo.name, price: promo.price, procedureId: promo.procedureId });
    showToast("success", "ลบโปรแล้ว");
  }, [showToast, promos, logDeletion]);

  const deleteRoom = useCallback(async (id) => {
    const room = rooms.find((r) => r.id === id);
    await deleteRoomDB(id);
    setRooms(prev => prev.filter(r => r.id !== id));
    if (room) logDeletion("delete_room", "room", id, { name: room.name, type: room.type, branchId: room.branchId });
    showToast("success", "ลบห้องแล้ว");
  }, [showToast, rooms, logDeletion]);

  // ─── ปุ่มปิด/เปิดเตียงรายวัน (หัวคอลัมน์ Timeline) ───
  // สิทธิ์เช็คซ้ำที่นี่แม้ UI จะซ่อนปุ่มให้แคชเชียร์แล้ว — defence in depth
  const closeBedForDay = useCallback(async ({ roomId, date, note }) => {
    if (!roleAtLeast(currentUser, "branch_manager")) {
      showToast("error", "เฉพาะผู้จัดการสาขาขึ้นไปที่ปิดเตียงได้");
      return false;
    }
    const st = getBedSwitchState(roomSchedules, roomId, date);
    if (st.state !== "open") {
      showToast("error", st.state === "closed_by_hand"
        ? "เตียงนี้ถูกปิดไว้จากหน้าตารางห้อง/เครื่อง — เปิดคืนที่นั่น"
        : "เตียงนี้ปิดอยู่แล้ว");
      setModal(null);
      return false;
    }
    let created;
    try {
      created = await createRoomSchedule(buildBedSwitchClosure({ roomId, date, note }));
    } catch (error) {
      // unique index บางส่วนใน migration 20260817200000: อีกคนกดปิดเตียงเดียวกันไปเสี้ยววินาทีก่อน
      if (error?.code === "23505") {
        showToast("error", "มีคนปิดเตียงนี้ไปแล้วเมื่อสักครู่");
        setModal(null);
        return false;
      }
      throw error; // ModalFooter จับแล้วโชว์ "บันทึกไม่สำเร็จ ข้อมูลยังอยู่ครบ"
    }
    setRoomSchedules((prev) => reconcileRealtimeById(prev, "INSERT", created));
    setModal(null);
    showToast("success", "ปิดเตียงวันนี้แล้ว");
    return true;
  }, [currentUser, roomSchedules, showToast]);

  const openBedForDay = useCallback(async ({ roomId, date }) => {
    if (!roleAtLeast(currentUser, "branch_manager")) {
      showToast("error", "เฉพาะผู้จัดการสาขาขึ้นไปที่เปิดเตียงคืนได้");
      return false;
    }
    // ลบที่ DB ด้วยเงื่อนไขครบ (source = bed_switch เท่านั้น) — ไม่พึ่ง id ใน local state
    // เผื่อมีสองแถวจาก race จะได้ลบครบ และไม่มีทางแตะแถวที่คนกรอกเอง
    const ids = await deleteBedSwitchClosures(roomId, date);
    setRoomSchedules((prev) => ids.reduce((acc, id) => reconcileRealtimeById(acc, "DELETE", { id }), prev));
    setModal(null);
    showToast("success", ids.length > 0 ? "เปิดเตียงคืนแล้ว" : "เตียงเปิดอยู่แล้ว");
    return true;
  }, [currentUser, showToast]);

  const deleteRoomSchedule = useCallback(async (id) => {
    await deleteRoomScheduleDB(id);
    setRoomSchedules(prev => prev.filter(s => s.id !== id));
    showToast("success", "ลบตารางแล้ว");
  }, [showToast]);

  const deleteStaff = useCallback(async (id) => {
    await persistStaffDelete(id);
    setStaff(prev => prev.filter(s => s.id !== id));
    showToast("success", "ลบพนักงานแล้ว");
  }, [showToast, persistStaffDelete]);

  const toggleStaffActive = useCallback(async (id) => {
    const staffMember = staff.find(s => s.id === id);
    if (staffMember) {
      const updated = await persistStaffUpdate(id, { ...staffMember, active: !staffMember.active });
      setStaff(prev => prev.map(s => s.id === id ? updated : s));
    }
  }, [staff, persistStaffUpdate]);

  // ═══════ TICKET ACTIONS ═══════
  const createTicket = useCallback(async (ticketData, _images) => {
    try {
      const newTicket = await createTicketDB(ticketData);
      setTickets(prev => [newTicket, ...prev]);
      showToast("success", "ส่งคำร้องเรียบร้อย");
      return true;
    } catch (err) {
      console.error("Create ticket error:", err);
      showToast("error", "ไม่สามารถสร้างคำร้องได้ ข้อมูลในฟอร์มยังอยู่ครบ กรุณาลองอีกครั้ง");
      return false;
    }
  }, [showToast]);

  const updateTicket = useCallback(async (id, updates) => {
    try {
      const updated = await updateTicketDB(id, updates);
      setTickets(prev => prev.map(t => t.id === id ? updated : t));
      showToast("success", "อัปเดตสถานะแล้ว");
      return true;
    } catch (err) {
      console.error("Update ticket error:", err);
      showToast("error", "ไม่สามารถอัปเดตได้");
      return false;
    }
  }, [showToast]);

  const deleteTicket = useCallback(async (id) => {
    try {
      await deleteTicketDB(id);
      setTickets(prev => prev.filter(t => t.id !== id));
      showToast("success", "ลบคำร้องแล้ว");
      return true;
    } catch (err) {
      console.error("Delete ticket error:", err);
      showToast("error", "ไม่สามารถลบได้");
      return false;
    }
  }, [showToast]);

  // ═══════ RENDER ═══════

  // login แล้ว แต่ข้อมูลเบื้องหลัง (queues ฯลฯ) ยังโหลดไม่เสร็จ → แสดง loading กันเห็นข้อมูลว่าง
  if (currentUser && !isDataReady) {
    return (
      <div style={{
        position: "fixed", inset: 0, zIndex: 9999,
        background: "linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)",
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
        gap: 16, color: "#fff",
      }}>
        <div style={{ fontSize: 40 }}>⏳</div>
        <div style={{ fontSize: 15, fontWeight: 600, color: "rgba(255,255,255,0.7)" }}>กำลังโหลดข้อมูล...</div>
      </div>
    );
  }

  // ยังโหลดข้อมูลอยู่ (และยังไม่มี currentUser จาก localStorage) → แสดง loading แทน
  if (isLoading && !currentUser) {
    return (
      <div style={{
        position: "fixed", inset: 0, zIndex: 9999,
        background: "linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)",
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
        gap: 16, color: "#fff",
      }}>
        <div style={{ fontSize: 40 }}>⏳</div>
        <div style={{ fontSize: 15, fontWeight: 600, color: "rgba(255,255,255,0.7)" }}>กำลังโหลดข้อมูล...</div>
      </div>
    );
  }

  if (!currentUser) {
    return <LoginScreen staff={staff} onLogin={handleLogin} supabaseError={supabaseError} serverSessionEnabled={useServerSession} />;
  }

  // หน้าที่โชว์ของเก่าโดยไม่ได้ขอช่วงวันที่ ต้องบอกว่ายังมาไม่ครบ
  const pageStillFilling = (page === "room-schedule" && !pastSchedulesReady)
    || (page === "waiting-queue" && !(backlogReady && historyReady))
    || (page === "queue-table" && !backlogReady);

  // เดือนปัจจุบันตามเวลาไทย ("YYYY-MM") — ใช้ร่วมกันทั้งสองตัวเลขข้างเมนู
  const thisMonthPrefix = getTodayStr().slice(0, 7);

  return (
    <div className="app">
      <Sidebar
        currentPage={page}
        onNavigate={navigateTo}
        branchCount={filteredBranches.length}
        // ตัวเลขข้างเมนูทั้งสองอันนับ "เดือนนี้" เหมือนกัน จะได้อ่านเทียบกันได้
        // ใช้ getTodayStr() (เวลาไทย) ไม่ใช่ toISOString() ที่เป็น UTC — ต้นเดือนก่อน 07:00
        // ตามเวลาไทย UTC ยังเป็นเดือนก่อน ตัวเลขจะเพี้ยนไปทั้งวันโดยไม่มีใครรู้
        // ระหว่างเติมย้อนหลังยังนับไม่ครบเดือน → 0 = ไม่โชว์ตัวเลข ดีกว่าโชว์เลขต่ำแล้วเด้งขึ้น
        queueCount={!historyReady ? 0 : filteredQueues.filter(q => (q.status || "pending") !== "waiting_queue" && q.date?.startsWith(thisMonthPrefix) && ["new", "old"].includes(q.customerType)).length}
        // คิวรอทั้งก้อนถูกโหลดมาครบตั้งแต่ #180 (รวมของเก่าหลายเดือน) — ตัวเลขตรงนี้จงใจ
        // นับเฉพาะเดือนนี้ ไม่ใช่ยอดค้างทั้งหมด ส่วนยอดค้างทั้งหมดดูได้ในหน้าคิวรอ/ตารางคิว
        waitingQueueCount={!backlogReady ? 0 : filteredQueues.filter(q => (q.status || "pending") === "waiting_queue" && q.date?.startsWith(thisMonthPrefix)).length}
        currentUser={currentUser}
        onLogout={handleLogout}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={toggleSidebar}
      />

      <div className={`main${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
        <div className="main-shell">
          {refreshRequired && (
            <div role="status" style={{
              margin: "10px 14px 0", padding: "10px 14px", borderRadius: 8,
              background: "#fff4d6", border: "1px solid #f1c75b", color: "#6b4e00",
              display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
            }}>
              <span>มีเวอร์ชันใหม่เพื่อความเข้ากันได้ของระบบ กรุณารีเฟรชเมื่อสะดวก</span>
              <button type="button" onClick={() => window.location.reload()} style={{
                border: 0, borderRadius: 6, padding: "6px 10px", cursor: "pointer", fontWeight: 600,
                background: "#c95e38", color: "#fff",
              }}>รีเฟรชตอนนี้</button>
            </div>
          )}
          <TopBar page={page} isEditing={!!editingQueueId} supabaseError={supabaseError} />

          <div className="content">
            {/* แถบสถานะตอนกำลังดึงช่วงวันที่เพิ่ม / ดึงไม่สำเร็จ — ขึ้นเฉพาะตอนมี load จริง */}
            {(rangeLoadStatus.loading || rangeLoadStatus.failed || loadingRanges.length > 0 || pageStillFilling) && (() => {
              const r = rangeLoadStatus.failed || rangeLoadStatus.loading || loadingRanges[loadingRanges.length - 1];
              const isFail = !!rangeLoadStatus.failed;
              const label = !r ? "ย้อนหลัง" : r.from === "0000-01-01" ? "ประวัติทั้งหมด" : `${formatThaiDate(r.from)} – ${formatThaiDate(r.to)}`;
              return (
                <div role="status" style={{
                  display: "flex", alignItems: "center", gap: 8, marginBottom: 12,
                  padding: "8px 14px", borderRadius: "var(--radius-sm)", fontSize: 13, fontWeight: 700,
                  border: `1.5px solid ${isFail ? "#d97706" : "var(--border2)"}`,
                  background: isFail ? "rgba(217,119,6,0.12)" : "var(--surface2)",
                  color: isFail ? "#b45309" : "var(--text2)",
                }}>
                  {isFail
                    ? <>⚠️ โหลดข้อมูล {label} ไม่สำเร็จ — ตัวเลขช่วงนี้อาจไม่ครบ
                        <button type="button" onClick={() => r.from === "0000-01-01" ? loadAllQueues() : ensureQueueRange(r.from, r.to)}
                          style={{ marginLeft: "auto", padding: "3px 10px", borderRadius: 6, border: "1.5px solid #d97706", background: "transparent", color: "#b45309", fontWeight: 700, cursor: "pointer" }}>
                          ลองใหม่
                        </button></>
                    : <>⏳ กำลังโหลดข้อมูล {label}…</>}
                </div>
              );
            })()}

            {page === "ceo-dashboard" && (
              <CeoDashboardPage
                queues={filteredQueues}
                allQueues={queues}
                branches={branches}
                rooms={rooms}
                procedures={procedures}
                promos={promos}
                staff={staff}
                currentUser={currentUser}
                onRangeNeeded={ensureQueueRange}
              />
            )}

            {page === "booking" && (
              <BookingPage
                sourcePages={sourcePages}
                form={form}
                setForm={setForm}
                editingQueueId={editingQueueId}
                setEditingQueueId={setEditingQueueId}
                onAbandonDraft={() => { serverQueueRequestIdRef.current = null; }}
                depositBooking={depositBooking}
                onCancelDepositBooking={() => { clearDepositBooking(); navigateTo("deposits"); }}
                branches={filteredBranches}
                rooms={filteredRooms}
                procedures={procedures}
                promos={promos}
                roomSchedules={filteredRoomSchedules}
                roomProcedureIndex={roomProcedureIndex}
                procedureAreaIndex={procedureAreaIndex}
                queues={filteredQueues}
                onSubmit={handleBookingSubmit}
                onQuickAddPromo={quickAddPromo}
                parseHints={parseHints || { branchAliases: {}, procedureAliases: {}, promoAliases: {}, roomAliases: {}, procedureToRoom: {} }}
                onSmartApply={(fields, rawText) => {
                  setForm((f) => ({ ...f, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== "")) }));
                  setLastParseSnapshot({ rawText, fields });
                }}
                onBulkBooking={async (allFields) => {
                  // ประเภทลูกค้าต้องมาจากข้อความจริง ๆ เท่านั้น — แถวไหนตัวแยกอ่านไม่ออก
                  // ให้ข้ามไป ไม่เดาเป็น "ลูกค้าใหม่" ให้ (เจ้าของเลือกแนวนี้ 2026-09-09)
                  // ที่บันทึกไปแล้วจึงเชื่อถือได้ทุกแถว ส่วนที่ข้ามจะบอกจำนวนให้ไปลงเองทีละคิว
                  //
                  // ตั้งใจไม่บังคับเลือกโปรในทางนี้ (ต่างจาก handleBookingSubmit/Timeline)
                  // เพราะเป็นการแยกข้อความอิสระ ไม่มีฟอร์มให้เลือก — ตัวแยกอ่านชื่อโปรจาก
                  // ข้อความได้ไม่แม่นเท่าคำสั้น ๆ อย่าง "ลูกค้าใหม่/เก่า/คอร์ส" ถ้าบังคับ
                  // ด้วยจะทำให้แทบทุกแถวถูกข้ามจนฟีเจอร์นี้ใช้ไม่ได้จริง
                  const VALID_TYPES = ["new", "old", "course"];
                  let created = 0;
                  let skippedNoType = 0;
                  let skippedPast = 0;
                  let skippedBed = 0;
                  for (const fields of allFields) {
                    if (!fields.name && !fields.phone) continue;
                    if (!VALID_TYPES.includes(fields.customerType)) {
                      skippedNoType++;
                      continue;
                    }
                    if (isPastPlacement(fields.date || getTodayStr(), fields.timeBlock ?? null)) {
                      skippedPast++;
                      continue;
                    }
                    try {
                      await createQueue({
                        name: fields.name || "",
                        phone: fields.phone || "",
                        branchId: fields.branchId || "",
                        roomId: fields.roomId || "",
                        procedureId: fields.procedureId || "",
                        promoId: fields.promoId || "",
                        price: fields.price || "",
                        note: fields.note || "",
                        customerType: fields.customerType,
                        date: fields.date || getTodayStr(),
                        timeBlock: fields.timeBlock ?? null,
                        status: "waiting",
                        statusNote: "",
                        createdAt: getTodayStr(),
                        recordedBy: currentUser?.id || null,
                      });
                      created++;
                    } catch (err) {
                      if (tiktokBedRuleCodeFromError(err)) skippedBed++;
                      console.error("Bulk booking error:", err);
                    }
                  }
                  const pastNote = (skippedPast > 0 ? ` — ข้าม ${skippedPast} คิวที่วันที่ผ่านไปแล้ว` : "")
                    + (skippedBed > 0 ? ` — ข้าม ${skippedBed} คิวที่ลงเตียงผิด (คิว TikTok ต้องลงเตียง TikTok และเตียง TikTok รับเฉพาะ TikTok) กรุณาลงเองทีละคิว` : "");
                  if (created > 0 && skippedNoType > 0) {
                    showToast("success", `สร้าง ${created} คิว — ข้าม ${skippedNoType} คิวที่ไม่รู้ประเภทลูกค้า กรุณาลงเองทีละคิว${pastNote}`);
                  } else if (created > 0) {
                    showToast("success", `สร้าง ${created} คิวเรียบร้อย!${pastNote}`);
                  } else if (skippedNoType > 0) {
                    showToast("error", `ไม่ได้สร้างสักคิว — ทั้ง ${skippedNoType} คิวไม่ได้ระบุประเภทลูกค้าในข้อความ (ลูกค้าใหม่ / เก่า / ใช้คอร์ส)${pastNote}`);
                  } else if (skippedPast > 0) {
                    showToast("error", `ไม่ได้สร้างสักคิว — ทั้ง ${skippedPast} คิวเป็นวันที่ผ่านไปแล้ว ลงย้อนหลังไม่ได้`);
                  } else if (skippedBed > 0) {
                    showToast("error", `ไม่ได้สร้างสักคิว${pastNote}`);
                  }
                }}
                todayStats={todayStats}
                currentUser={currentUser}
                showToast={showToast}
              />
            )}

            {page === "queue-table" && (
              <QueueTablePage
                queues={filteredQueues}
                branches={filteredBranches}
                rooms={filteredRooms}
                procedures={procedures}
                promos={promos}
                staff={staff}
                roomSchedules={filteredRoomSchedules}
                onEdit={editQueue}
                onDelete={deleteQueue}
                onUpdateStatus={(q) => { ensureQueueInState(q); setModal({ type: "status", data: q }); }}
                onMoveToWaitingQueue={moveToWaitingQueue}
                onRangeNeeded={ensureQueueRange}
                onSearchQueues={searchQueuesForUser}
              />
            )}

            {page === "waiting-queue" && (
              <WaitingQueuePage
                queues={filteredQueues}
                branches={filteredBranches}
                procedures={procedures}
                staff={staff}
                onCallIn={callInWaitingQueue}
                onUpdateStatus={(q) => { ensureQueueInState(q); setModal({ type: "status", data: q }); }}
                onDelete={deleteQueue}
                onRangeNeeded={ensureQueueRange}
              />
            )}

            {page === "branches" && (
              <BranchesPage
                branches={branches}
                rooms={rooms}
                bookingCodes={useServerSession ? branchBookingCodes : null}
                onAdd={() => setModal({ type: "branch", data: null })}
                onEdit={(b) => setModal({ type: "branch", data: b })}
                onDelete={deleteBranch}
              />
            )}

            {page === "procedures" && (
              <ProceduresPage
                procedures={procedures}
                categories={categories}
                onAdd={() => setModal({ type: "procedure", data: null })}
                onEdit={(p) => setModal({ type: "procedure", data: p })}
                onDelete={deleteProcedure}
                procedureAreas={procedureAreas}
                onSaveArea={saveProcedureArea}
                onDeleteArea={deleteProcedureArea}
                onDisableAreas={disableProcedureAreas}
                onAddCategory={addCategory}
                onDeleteCategory={deleteCategory}
              />
            )}

            {page === "promos" && (
              <PromosPage
                promos={promos}
                procedures={procedures}
                onAdd={() => setModal({ type: "promo", data: null })}
                onEdit={(p) => setModal({ type: "promo", data: p })}
                onDelete={deletePromo}
                onReorder={reorderPromo}
                isReordering={isReorderingPromos}
              />
            )}

            {page === "rooms" && (
              <RoomsPage
                branches={filteredBranches}
                rooms={filteredRooms}
                procedures={procedures}
                roomProcedureIndex={roomProcedureIndex}
                onAdd={(branchId) => setModal({ type: "room", data: null, defaultBranchId: branchId })}
                onBulkAdd={() => setModal({ type: "room", data: null, bulkMode: true })}
                onEdit={(r) => setModal({ type: "room", data: r })}
                onDelete={deleteRoom}
                onReorder={reorderRoom}
              />
            )}

            {page === "timeline" && (
              <TimelinePage
                sourcePages={sourcePages}
                queues={filteredQueues}
                branches={filteredBranches}
                rooms={filteredRooms}
                procedures={procedures}
                promos={promos}
                roomSchedules={filteredRoomSchedules}
                roomProcedureIndex={roomProcedureIndex}
                procedureAreaIndex={procedureAreaIndex}
                currentUser={currentUser}
                onToggleBedSwitch={(room, date) => setModal({ type: "bed-switch", data: { room, date } })}
                showToast={showToast}
                onAbandonDraft={() => { timelineServerQueueRequestIdRef.current = null; }}
                onSubmitBooking={async (bookingForm) => {
                  // ห้ามลงย้อนหลัง — กติกาเดียวกับหน้าบันทึกคิว (Timeline สร้างคิวใหม่เสมอ)
                  if (isPastPlacement(bookingForm.date, bookingForm.timeBlock)) {
                    showToast("error", BACKDATE_MESSAGE);
                    return false;
                  }
                  // บัญชีผู้จัดการสาขาใช้ร่วมกันหลายคนหน้าร้าน — กันเผื่อ (ปุ่มฝั่ง UI
                  // ก็ disabled ไว้แล้ว) กติกาเดียวกับหน้าบันทึกคิว ดู handleBookingSubmit
                  if (requiresRecorderNote(currentUser, null) && !bookingForm.recordedNote?.trim()) {
                    showToast("error", "บัญชีนี้ใช้ร่วมกันหลายคน กรุณาระบุชื่อผู้บันทึกจริงก่อนบันทึก");
                    return false;
                  }
                  // บังคับเลือกหัตถการ — Timeline สร้างคิวใหม่เสมอ ดู handleBookingSubmit
                  if (!bookingForm.procedureId) {
                    showToast("error", "กรุณาเลือกหัตถการก่อนบันทึกคิว");
                    return false;
                  }
                  // บังคับเลือกโปร — กติกาเดียวกับหน้าบันทึกคิว ดู handleBookingSubmit
                  // (ปุ่มฝั่ง UI ก็ disabled ไว้แล้ว นี่คือด่านสำรอง) Timeline สร้างคิวใหม่
                  // เสมอไม่มีคิวรอ จึงไม่ต้องเช็ค status แยกแบบหน้าบันทึกคิว
                  if (bookingForm.procedureId && !bookingForm.promoId) {
                    showToast("error", "กรุณาเลือกโปร/แพ็กเกจก่อนบันทึกคิว");
                    return false;
                  }
                  // บังคับช่องทาง + ชื่อเพจ — กติกาเดียวกับหน้าบันทึกคิว
                  const sourceProblem = sourceError(bookingForm, sourcePages);
                  if (sourceProblem) {
                    showToast("error", sourceProblem);
                    return false;
                  }
                  // เตียงรับหัตถการนี้ไหม — Timeline สร้างคิวใหม่เสมอ จึงตรวจทุกครั้ง
                  if (bookingForm.roomId && bookingForm.procedureId) {
                    const roomObj = rooms.find((r) => r.id === bookingForm.roomId);
                    const procObj = procedures.find((p) => p.id === bookingForm.procedureId);
                    if (!isProcedureAllowedInRoom(roomProcedureIndex, roomObj, procObj)) {
                      showToast("error", procedureRoomBlockMessage(roomObj, procObj));
                      return false;
                    }
                  }
                  // room schedule closure check
                  if (bookingForm.roomId && bookingForm.date) {
                    const roomObj = rooms.find((r) => r.id === bookingForm.roomId);
                    const proc = procedures.find((p) => p.id === bookingForm.procedureId);
                    const dur = bookingForm.durationBlocks ?? proc?.blocks ?? 1;

                    const isClosed = bookingForm.timeBlock !== null
                      ? isRoomRangeClosed(roomSchedules, bookingForm.roomId, bookingForm.date, bookingForm.timeBlock, dur, roomObj)
                      : roomSchedules.some((s) => s.roomId === bookingForm.roomId && (s.date === bookingForm.date || s.date === "") && !s.available && !s.noteOnly && s.startBlock === null);

                    if (isClosed) {
                      showToast("error", "ห้องนี้ปิดรับคิวหรือปิดให้บริการในเวลาที่เลือก ไม่สามารถลงคิวได้");
                      return false;
                    }
                  }

                  // duplicate check
                  const dup = queues.find((q) =>
                    q.phone.trim() === bookingForm.phone.trim() &&
                    q.date === bookingForm.date &&
                    (bookingForm.procedureId ? q.procedureId === bookingForm.procedureId : true)
                  );
                  if (dup) {
                    showToast("error", `${dup.name} (${dup.phone}) มีคิววันนี้แล้ว (${dup.timeBlock !== null ? blockToTime(dup.timeBlock) : "ไม่ระบุเวลา"})`);
                    return false;
                  }
                  // เตียง TikTok (ติ๊กรายเตียง) — กติกาเดียวกับหน้าบันทึกคิว
                  if (shouldCheckTiktokBedRule(bookingForm, null)) {
                    const bedCode = tiktokBedRuleCheck(bookingForm, { rooms, promos, procedures, roomProcedureIndex });
                    if (bedCode !== "ok") {
                      showToast("error", tiktokBedRuleMessage(bedCode, { rooms, roomId: bookingForm.roomId }));
                      return false;
                    }
                  }
                  // conflict check — ดึงจาก DB สด ป้องกัน race condition หลายเครื่อง
                  if (bookingForm.timeBlock !== null && bookingForm.roomId && bookingForm.procedureId) {
                    const proc = procedures.find((p) => p.id === bookingForm.procedureId);
                    const dur = bookingForm.durationBlocks ?? proc?.blocks ?? 0;

                    // ดึงคิวห้องนี้ วันนี้ จาก DB สด
                    const roomCheck = await checkFreshRoomBookingConflict({
                      fetchQueues: fetchQueuesForRoomDate,
                      roomId: bookingForm.roomId,
                      date: bookingForm.date,
                      procedures,
                      startBlock: bookingForm.timeBlock,
                      durationBlocks: dur,
                    });
                    if (!roomCheck.ok) {
                      console.error("Timeline fresh room conflict check failed:", roomCheck.error);
                      showToast("error", "ตรวจสอบเวลาห้องไม่สำเร็จ ข้อมูลยังไม่ถูกบันทึก กรุณาลองอีกครั้ง");
                      return false;
                    }

                    const conflict = roomCheck.conflict;
                    if (conflict) {
                      const cProc = procedures.find((p) => p.id === conflict.procedureId);
                      const cDur = conflict.durationBlocks ?? cProc?.blocks ?? 0;
                      showToast("error", `เวลาชนกับคิวของ ${conflict.name} (${blockToTime(conflict.timeBlock)}–${blockToTime(conflict.timeBlock + cDur)})`);
                      return false;
                    }
                  }
                  // คิวที่ลงวันเดียวกัน ให้ "ยืนยันแล้ว" ทันที — กฎเดียวกับหน้าบันทึกคิว
                  // (กันคิวที่เพิ่งจองผ่าน Timeline วันนี้ โดนธง "เลยเวลายืนยัน" ทันทีหลัง 12:00)
                  const sameDayConfirmed = (bookingForm.status || "pending") === "pending" && bookingForm.date === getTodayStr()
                    ? { ...bookingForm, status: "confirmed" }
                    : bookingForm;
                  const useServerCreate = shouldUseServerQueueCreate(currentUser, sameDayConfirmed);
                  try {
                    let newQueue;
                    if (useServerCreate) {
                      if (!timelineServerQueueRequestIdRef.current) timelineServerQueueRequestIdRef.current = crypto.randomUUID();
                      newQueue = await createQueueOnServer({ requestId: timelineServerQueueRequestIdRef.current, form: sameDayConfirmed });
                      timelineServerQueueRequestIdRef.current = null;
                    } else {
                      // บันทึกลง Supabase และอัปเดต state ทันที ไม่รอ Realtime
                      newQueue = await createQueue({ ...sameDayConfirmed, recordedBy: currentUser?.id || null });
                    }
                    if (newQueue) {
                      setQueues((prev) => prev.some((q) => q.id === newQueue.id) ? prev : [...prev, newQueue]);
                    }
                    showToast("success", "บันทึกคิวเรียบร้อย ✓");
                    return true;
                  } catch (error) {
                    console.error("Timeline booking save failed:", error);
                    // Goal 13: after a server business rejection there is NO fallback to
                    // the direct insert path — same rule as the Booking page.
                    const bedCode = tiktokBedRuleCodeFromError(error);
                    const serverCode = !bedCode && useServerCreate ? await extractQueueCreateErrorCode(error) : null;
                    if (bedCode) {
                      showToast("error", tiktokBedRuleMessage(bedCode, { rooms, roomId: bookingForm.roomId }));
                    } else if (serverCode) {
                      timelineServerQueueRequestIdRef.current = null;
                      showToast("error", queueCreateErrorMessage(serverCode));
                    } else {
                      showToast("error", "บันทึกคิวไม่สำเร็จ ข้อมูลในฟอร์มยังอยู่ครบ กรุณาลองอีกครั้ง");
                    }
                    return false;
                  }
                }}
                onEditQueue={(q) => { editQueue(q); }}
                onMoveToWaitingQueue={moveToWaitingQueue}
                onRangeNeeded={ensureQueueRange}
              />
            )}

            {page === "capacity" && (
              <CapacityPage
                queues={filteredQueues}
                branches={filteredBranches}
                rooms={filteredRooms}
                roomSchedules={filteredRoomSchedules}
                procedures={procedures}
                promos={promos}
                roomProcedureIndex={roomProcedureIndex}
                pastSchedulesReady={pastSchedulesReady}
                onRangeNeeded={ensureQueueRange}
              />
            )}

            {page === "summary" && (
              <SummaryPage
                queues={filteredQueues}
                allQueues={queues}
                branches={filteredBranches}
                allBranches={branches}
                rooms={filteredRooms}
                procedures={procedures}
                promos={promos}
                staff={staff}
                currentUser={currentUser}
                onRangeNeeded={ensureQueueRange}
              />
            )}

            {page === "room-schedule" && (
              <RoomSchedulePage
                roomSchedules={filteredRoomSchedules}
                rooms={filteredRooms}
                branches={filteredBranches}
                onAdd={() => setModal({ type: "schedule", data: null })}
                onEdit={(s) => setModal({ type: "schedule", data: s })}
                onDelete={deleteRoomSchedule}
              />
            )}

            {page === "staff" && (
              <StaffPage
                staff={staff}
                branches={branches}
                onAdd={() => setModal({ type: "staff", data: null })}
                onEdit={(s) => setModal({ type: "staff", data: s })}
                onToggleActive={toggleStaffActive}
                onDelete={deleteStaff}
              />
            )}

            {page === "commission" && (
              <CommissionPage
                queues={filteredQueues}
                staff={staff}
                branches={filteredBranches}
                procedures={procedures}
                promos={promos}
                onRangeNeeded={ensureQueueRange}
              />
            )}

            {page === "export" && (
              <ExportPage
                queues={filteredQueues}
                branches={filteredBranches}
                rooms={filteredRooms}
                procedures={procedures}
                promos={promos}
                staff={staff}
                roomSchedules={filteredRoomSchedules}
                onRangeNeeded={ensureQueueRange}
                onLoadAll={loadAllQueues}
              />
            )}

            {page === "tickets" && (
              <TicketPage
                tickets={tickets}
                branches={filteredBranches}
                staff={staff}
                currentUser={currentUser}
                onCreateTicket={createTicket}
                onUpdateTicket={updateTicket}
                onDeleteTicket={deleteTicket}
              />
            )}

            {page === "coupons" && (
              <Suspense fallback={<div style={{ padding: 24 }}>กำลังโหลด…</div>}>
                <CouponPage branches={filteredBranches} currentUser={currentUser} onToast={showToast} />
              </Suspense>
            )}

            {page === "deposits" && (
              <Suspense fallback={<div style={{ padding: 24 }}>กำลังโหลด…</div>}>
                <DepositPage
                  branches={filteredBranches}
                  promos={promos}
                  procedures={procedures}
                  staff={staff}
                  currentUser={currentUser}
                  onToast={showToast}
                  onBook={startDepositBooking}
                  pendingLink={pendingDepositLink}
                  onRetryLink={retryPendingDepositLink}
                  onDismissPendingLink={() => setPendingDepositLink(null)}
                />
              </Suspense>
            )}

            {page === "queue-pages" && (
              <Suspense fallback={<div style={{ padding: 24 }}>กำลังโหลด…</div>}>
                <QueueSourcePagesPage
                  pages={sourcePages}
                  branches={branches}
                  onSaved={(saved) => setSourcePages((prev) => [...prev.filter((p) => p.id !== saved.id), saved])}
                  onToast={showToast}
                />
              </Suspense>
            )}

            {page === "online-booking" && (
              <Suspense fallback={<div style={{ padding: 24 }}>กำลังโหลด…</div>}>
                <OnlineBookingSettingsPage branches={branches} promos={promos} procedures={procedures} rooms={rooms} onToast={showToast} />
              </Suspense>
            )}

            {page === "activity-log" && (
              <ActivityLogPage
                rooms={rooms}
                procedures={procedures}
              />
            )}

            {page === "manual" && (
              <ManualPage currentUser={currentUser} branches={branches} />
            )}
          </div>
        </div>
      </div>

      {/* ═══════ MODALS ═══════ */}
      {modal && (
        <Modal onClose={() => setModal(null)}>
          {modal.type === "branch" && (
            <BranchModal
              data={modal.data}
              booking={modal.data && branchBookingCodes ? branchBookingCodes[modal.data.id] : undefined}
              bookingEnabled={useServerSession && branchBookingCodes !== null}
              onSave={saveBranch}
              onClose={() => setModal(null)}
            />
          )}
          {modal.type === "procedure" && (
            <ProcedureModal data={modal.data} categories={categories} onSave={saveProcedure} onClose={() => setModal(null)} />
          )}
          {modal.type === "promo" && (
            <PromoModal data={modal.data} procedures={procedures} onSave={savePromo} onClose={() => setModal(null)} />
          )}
          {modal.type === "room" && (
            <RoomModal data={modal.data} branches={filteredBranches} rooms={filteredRooms} defaultBranchId={modal.defaultBranchId} bulkMode={modal.bulkMode} procedures={procedures} roomProcedureIndex={roomProcedureIndex} roomSchedules={filteredRoomSchedules} onSave={saveRoom} onClose={() => setModal(null)} />
          )}
          {modal.type === "schedule" && (
            <ScheduleModal data={modal.data} rooms={filteredRooms} branches={filteredBranches} queues={queues} procedures={procedures} roomSchedules={roomSchedules} onSave={saveRoomSchedule} onApplyOpenOnly={applyOpenOnlySchedule} onClose={() => setModal(null)} />
          )}
          {modal.type === "bed-switch" && (() => {
            // คำนวณสถานะ/รายชื่อคิวจาก state สด ตอน render — ถ้า realtime เปลี่ยนตอน modal เปิดอยู่จะเห็นทันที
            const { room, date } = modal.data;
            const bed = getBedSwitchState(roomSchedules, room.id, date);
            const queuesOnBed = listQueuesOnBed({ queues, roomId: room.id, date, isActiveQueueStatus });
            return (
              <BedSwitchModal
                room={room}
                date={date}
                bedState={bed.state}
                queuesOnBed={queuesOnBed}
                onClose={() => setModal(null)}
                onSave={(payload) => bed.state === "closed_by_switch"
                  ? openBedForDay({ roomId: room.id, date })
                  : closeBedForDay({ roomId: room.id, date, note: payload?.note })}
              />
            );
          })()}
          {modal.type === "status" && (
            <StatusModal data={modal.data} queue={modal.data} procedures={procedures} queues={queues} onSave={updateQueueStatus} onClose={() => setModal(null)} />
          )}
          {modal.type === "staff" && (
            <StaffModal data={modal.data} branches={branches} onSave={saveStaff} onClose={() => setModal(null)} />
          )}
        </Modal>
      )}

      <Toast toast={toast} />
    </div>
  );
}
