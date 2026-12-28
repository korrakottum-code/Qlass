import { supabase } from "./supabaseClient";
import { createSessionApi } from "./sessionApi";

export const useServerSession = import.meta.env.VITE_USE_SERVER_SESSION === "true";

export function getServerSessionToken() {
  try {
    return localStorage.getItem("qlass_session") || "";
  } catch {
    return "";
  }
}

const sessionApi = createSessionApi((name, options) => supabase.functions.invoke(name, options));
export const { fetchLoginDirectory, fetchAuthenticatedStaff, loginWithPin, createQueueV1, createStaffServer, updateStaffServer, deleteStaffServer, createBranchServer, updateBranchServer, deleteBranchServer, fetchBranchBookingCodes, fetchOnlineBookingSettings, saveOnlineBookingSettings, saveQueueSourcePage, lookupCoupon, listCoupons, listCouponBatches, redeemCoupon, revertCouponRedemption, cancelCoupon, generateCoupons, fetchCouponCounters, fetchCouponCategories, saveCouponCategory, cancelCouponBatch, updateCouponBatch, deleteCouponBatch, fetchCouponAudit, fetchCouponStats, listDeposits, createDeposit, linkDepositQueue, updateDepositPromo, cancelDeposit, fetchDepositSlipUrl, fetchDepositSlipUrls, addDepositSlip, fetchDepositStats, flushClientDiagnostics, getReleaseStatus, restoreServerSession, revokeServerSession } = sessionApi;
