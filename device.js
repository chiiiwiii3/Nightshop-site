/* One phone at a time: the newest sign-in owns the account; any older phone is signed out when it next checks. */
import { supabase } from "./supabase-client.js";
const KEY = "lulounge-device";
export function deviceId() {
  try { let d = localStorage.getItem(KEY); if (!d) { d = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()); localStorage.setItem(KEY, d); } return d; }
  catch { return "volatile"; }
}
export async function claimDevice(userId) {                       // called right after a fresh sign-in
  try { await supabase.from("device_sessions").upsert({ user_id: userId, device: deviceId(), updated_at: new Date().toISOString() }, { onConflict: "user_id" }); } catch { /* ignore */ }
}
export async function checkDevice(userId) {                      // "ok" | "other" | "error"
  try {
    const { data, error } = await supabase.from("device_sessions").select("device").eq("user_id", userId).maybeSingle();
    if (error) return "error";
    if (!data) { await claimDevice(userId); return "ok"; }       // nobody has claimed yet: this phone does
    return data.device === deviceId() ? "ok" : "other";
  } catch { return "error"; }
}
