// คำตอบที่ไม่ใช่ 2xx จาก Edge Function มาถึงฝั่งเรียกเป็น FunctionsHttpError ซึ่ง message
// เป็นข้อความกลาง ๆ ว่า "non-2xx status code" ไม่ใช่รหัสเหตุผลที่เซิร์ฟเวอร์ส่งมา ตัวรหัสจริง
// อยู่ใน body ที่อ่านได้จาก error.context — ถ้าไม่ขุดออกมา หน้าจอจะขึ้นข้อความกลาง ๆ แทนเหตุผลจริง
// (แพทเทิร์นเดียวกับ extractQueueCreateErrorCode ใน queueCreateGate.js)
export async function serverErrorCode(error) {
  const res = error?.context;
  if (!res || typeof res.json !== "function") return null;
  try {
    const body = typeof res.clone === "function" ? await res.clone().json() : await res.json();
    return typeof body?.error === "string" ? body.error : null;
  } catch {
    return null;
  }
}

export function createSessionApi(invoke) {
  async function callSessionFunction(body) {
    const { data, error } = await invoke("staff-session", { body });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    return data;
  }

  return {
    async fetchLoginDirectory() {
      const data = await callSessionFunction({ action: "directory" });
      return data.staff || [];
    },
    async fetchAuthenticatedStaff(token) {
      const data = await callSessionFunction({ action: "staff-details", token });
      return data.staff || [];
    },
    loginWithPin(staffId, pin) {
      return callSessionFunction({ action: "login", staffId, pin });
    },
    createQueueV1(token, requestId, queue) {
      return callSessionFunction({ action: "create_queue_v1", token, requestId, queue });
    },
    async createStaffServer(token, staff) {
      const data = await callSessionFunction({ action: "staff_create", token, staff });
      return data.staff;
    },
    async updateStaffServer(token, staffId, staff) {
      const data = await callSessionFunction({ action: "staff_update", token, staffId, staff });
      return data.staff;
    },
    async deleteStaffServer(token, staffId) {
      await callSessionFunction({ action: "staff_delete", token, staffId });
    },
    async createBranchServer(token, branch) {
      const data = await callSessionFunction({ action: "branch_create", token, branch });
      return data.branch;
    },
    async updateBranchServer(token, branchId, branch) {
      const data = await callSessionFunction({ action: "branch_update", token, branchId, branch });
      return data.branch;
    },
    async deleteBranchServer(token, branchId) {
      await callSessionFunction({ action: "branch_delete", token, branchId });
    },
    // รหัส Booking API ของทุกสาขา (ตาราง booking_api_branches ปิดจากคีย์หน้าเว็บ) — คืน [{ branchId, code, active }]
    async fetchBranchBookingCodes(token) {
      const data = await callSessionFunction({ action: "branch_booking_list", token });
      return data.codes || [];
    },
    // ลูกค้าจองเอง: สาขาที่เปิด + บริการที่ให้จอง (ตาราง online_booking_* ปิดจากคีย์หน้าเว็บ) — คืน { branches, promoIds }
    fetchOnlineBookingSettings(token) {
      return callSessionFunction({ action: "online_booking_settings", token });
    },
    saveOnlineBookingSettings(token, branches, promoIds) {
      return callSessionFunction({ action: "online_booking_save", token, branches, promoIds });
    },
    // คูปอง: ทุกการอ่าน/เขียนผ่าน staff-session (ตารางปิดจากคีย์หน้าเว็บ) — คืน { coupon } หรือ { total, coupons }
    async lookupCoupon(token, code) {
      return (await callSessionFunction({ action: "coupon_lookup", token, code })).coupon;
    },
    listCoupons(token, { search = "", status = "all", limit = 50, offset = 0 } = {}) {
      return callSessionFunction({ action: "coupon_list", token, search, status, limit, offset });
    },
    listCouponBatches(token, { limit = 100, offset = 0 } = {}) {
      return callSessionFunction({ action: "coupon_batches", token, limit, offset });
    },
    async redeemCoupon(token, { code, branchId, note }) {
      return (await callSessionFunction({ action: "coupon_redeem", token, code, branchId, note })).coupon;
    },
    async revertCouponRedemption(token, redemptionId) {
      return (await callSessionFunction({ action: "coupon_revert", token, redemptionId })).coupon;
    },
    async cancelCoupon(token, code, cancel = true) {
      return (await callSessionFunction({ action: "coupon_cancel", token, code, cancel })).coupon;
    },
    fetchCouponAudit(token, { action = null, limit = 50, offset = 0 } = {}) {
      return callSessionFunction({ action: "coupon_audit", token, auditAction: action, limit, offset });
    },
    async fetchCouponStats(token, { from = null, to = null } = {}) {
      return (await callSessionFunction({ action: "coupon_stats", token, from, to })).stats;
    },
    cancelCouponBatch(token, batchId, cancel = true) {
      return callSessionFunction({ action: "coupon_cancel_batch", token, batchId, cancel });
    },
    updateCouponBatch(token, batchId, batch) {
      return callSessionFunction({ action: "coupon_batch_update", token, batchId, batch });
    },
    deleteCouponBatch(token, batchId) {
      return callSessionFunction({ action: "coupon_batch_delete", token, batchId });
    },
    async fetchCouponCategories(token) {
      return (await callSessionFunction({ action: "coupon_categories", token })).categories || [];
    },
    async saveCouponCategory(token, category) {
      return (await callSessionFunction({ action: "coupon_category_save", token, category })).categories || [];
    },
    async fetchCouponCounters(token) {
      return (await callSessionFunction({ action: "coupon_counters", token })).counters || {};
    },
    generateCoupons(token, batch) {
      return callSessionFunction({ action: "coupon_generate", token, batch });
    },
    // ลูกค้าโอนแล้ว รอจองคิว: ทุกการอ่าน/เขียนผ่าน staff-session (ตาราง+สลิปปิดจากคีย์หน้าเว็บ)
    listDeposits(token, { search = "", status = "all", branchId = null, from = null, to = null, limit = 50, offset = 0 } = {}) {
      return callSessionFunction({ action: "deposit_list", token, search, status, branchId, from, to, limit, offset });
    },
    async createDeposit(token, deposit) {
      return (await callSessionFunction({ action: "deposit_create", token, deposit })).deposit;
    },
    async linkDepositQueue(token, depositId, queueId) {
      return (await callSessionFunction({ action: "deposit_link", token, depositId, queueId })).deposit;
    },
    async updateDepositPromo(token, depositId, promoId) {
      return (await callSessionFunction({ action: "deposit_update_promo", token, depositId, promoId })).deposit;
    },
    async cancelDeposit(token, depositId, reason) {
      return (await callSessionFunction({ action: "deposit_cancel", token, depositId, reason })).deposit;
    },
    async fetchDepositSlipUrl(token, depositId) {
      return (await callSessionFunction({ action: "deposit_slip_url", token, depositId })).url;
    },
    // สลิปทุกใบ { urls: [...], cancelled } — ใบแรกก่อน
    fetchDepositSlipUrls(token, depositId) {
      return callSessionFunction({ action: "deposit_slip_urls", token, depositId });
    },
    async addDepositSlip(token, depositId, slipBase64) {
      return (await callSessionFunction({ action: "deposit_slip_add", token, depositId, slipBase64 })).slipCount;
    },
    fetchDepositStats(token, { from = null, to = null, branchId = null } = {}) {
      return callSessionFunction({ action: "deposit_stats", token, from, to, branchId });
    },
    // รายชื่อเพจที่ให้เลือกตอนลงคิว (superadmin / head_admin) — ไม่มี id = เพิ่มใหม่
    saveQueueSourcePage(token, page) {
      return callSessionFunction({ action: "queue_source_page_save", token, page });
    },
    flushClientDiagnostics(token, events) {
      return callSessionFunction({ action: "client_diagnostics", token, events });
    },
    getReleaseStatus(token, release) {
      return callSessionFunction({ action: "release_status", token, release });
    },
    restoreServerSession(token) {
      return callSessionFunction({ action: "session", token });
    },
    async revokeServerSession(token) {
      if (!token) return;
      try {
        await callSessionFunction({ action: "logout", token });
      } catch {
        // A failed revoke must not prevent the local logout path.
      }
    },
  };
}
