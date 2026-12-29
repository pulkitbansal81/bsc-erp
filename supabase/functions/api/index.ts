// ============================================================================
// BSC ERP — API edge function (Code.gs ka Supabase port, v1)
// Frontend wahi hai; google.script.run ki jagah ye HTTP endpoint.
// Request:  POST { fn, args, auth }   →  Response: { ok:true, res } | { ok:false, err }
// Data: erp_rows (positional jsonb arrays, Sheets parity) — dekho migrations/0001_init.sql
// Props (WA_TOKEN, DECOY_KEY, TPL_* ...): kv table (Script Properties ka replacement)
// Bridge: B2B/IMS/Docs/Tasks/ledgerPdf abhi purane Apps Script ke paas (BRIDGE_URL/BRIDGE_KEY kv mein)
// ============================================================================
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { HEADERS, TABS, CORE_TABS, DEFER_TABS } from "./headers.ts";

const SB = createClient(
  Deno.env.get("SUPABASE_URL")!,
  (Deno.env.get("SB_SERVICE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"))!,
  { auth: { persistSession: false } },
);

// ---------- misc helpers ----------
const OFFICE_HOURS = { wk: ["08:30", "21:00"], sun: ["08:30", "14:30"] };
const ALERT_RULES: Record<string, number> = { ledger_open: 20, login_fail: 3, hours_block: 1 };
const ACCESSLOG_MAX = 10000;
const TOK_IDLE_MS = 2 * 60 * 60 * 1000;
const TOK_TOUCH_MS = 10 * 60 * 1000;
const SERVER_BUILD = "srv sb-v53 — Supabase (PM purchase edit, auto-SO off)";
const DECOY_REAL_TABS: Record<string, 1> = { Users: 1, Roles: 1, Branches: 1 };

function istParts(d = new Date()) {
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, weekday: "short",
  }).formatToParts(d);
  const g = (t: string) => f.find((p) => p.type === t)?.value || "";
  return { y: g("year"), mo: g("month"), d: g("day"), h: g("hour") === "24" ? "00" : g("hour"), mi: g("minute"), s: g("second"), wd: g("weekday") };
}
function nowIST(): string { const p = istParts(); return `${p.y}-${p.mo}-${p.d} ${p.h}:${p.mi}:${p.s}`; }
function todayIST(): string { return nowIST().slice(0, 10); }
function hoursOk(): boolean {
  const p = istParts();
  const w = p.wd === "Sun" ? OFFICE_HOURS.sun : OFFICE_HOURS.wk;
  const hm = `${p.h}:${p.mi}`;
  return hm >= w[0] && hm <= w[1];
}
const hoursMsg = () => "Office hours ke bahar ERP band rehta hai.";
const isAdminRole = (r: unknown) => /admin/i.test(String(r || ""));
const isSwitchRole = (r: unknown) => /switch/i.test(String(r || ""));
const S = (v: unknown) => String(v == null ? "" : v);
const low = (v: unknown) => S(v).trim().toLowerCase();

// per-isolate micro cache (sirf Users/Roles — 10s; token/tab reads hamesha live)
const MEM = new Map<string, { exp: number; v: unknown }>();
function memGet(k: string) { const e = MEM.get(k); if (e && e.exp > Date.now()) return e.v; MEM.delete(k); return undefined; }
function memSet(k: string, v: unknown, ms: number) { MEM.set(k, { exp: Date.now() + ms, v }); }

// ---------- kv (Script Properties) ----------
async function getProp(key: string): Promise<string> {
  const { data } = await SB.from("kv").select("value").eq("key", key).maybeSingle();
  return data ? String(data.value) : "";
}
async function setProp(key: string, value: string) {
  await SB.from("kv").upsert({ key, value, updated_at: new Date().toISOString() });
}
async function delProp(key: string) { await SB.from("kv").delete().eq("key", key); }

// ---------- row/tab layer ----------
type Values = unknown[][];
function headerOf(t: string): string[] { return HEADERS[t] || HEADERS[t.replace(/^Decoy_/, "")] || []; }
function padRow(vals: unknown[], n: number): unknown[] {
  if (vals.length >= n) return vals;
  const out = vals.slice(); while (out.length < n) out.push(""); return out;
}
async function readTabsRaw(tabs: string[]): Promise<Record<string, unknown[][]>> {
  if (!tabs.length) return {};
  const { data, error } = await SB.rpc("erp_read_tabs", { p_tabs: tabs });
  if (error) throw new Error("DB read: " + error.message);
  return (data || {}) as Record<string, unknown[][]>;
}
function toValues(t: string, rows: unknown[][] | undefined): Values {
  const hdr = headerOf(t);
  const out: Values = [hdr.slice()];
  (rows || []).forEach((r) => out.push(padRow(r as unknown[], hdr.length)));
  return out;
}
async function appendRowDB(tab: string, row: unknown[]): Promise<{ r: number; id: string; dup?: boolean }> {
  const { data, error } = await SB.rpc("erp_append_row", { p_tab: tab, p_vals: row });
  if (error) throw new Error(error.message.replace(/^[^:]*: /, ""));
  return data as { r: number; id: string; dup?: boolean };
}
async function appendSimple(tab: string, rows: unknown[][]) {
  if (!rows.length) return;
  const { error } = await SB.rpc("erp_append_rows_simple", { p_tab: tab, p_rows: rows });
  if (error) throw new Error(error.message);
}
async function updateCellsDB(tab: string, rid: number, changes: Record<string, unknown>, verifyId: string) {
  const { error } = await SB.rpc("erp_update_cells", { p_tab: tab, p_rid: rid, p_changes: changes, p_verify_id: verifyId || "" });
  if (error) throw new Error(error.message.replace(/^[^:]*: /, ""));
  return true;
}
async function findRidById(tab: string, id: string): Promise<number> {
  const { data } = await SB.from("erp_rows").select("rid").eq("tab", tab).eq("vals->>0", String(id));
  if (!data || data.length !== 1) throw new Error("Row not found: " + tab + " " + id);
  return Number(data[0].rid);
}

// ---------- v76: password hashing (PBKDF2-SHA256, 100k, per-user salt) ----------
const PW_ITER = 100000;
const b64e = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const b64d = (t: string): Uint8Array<ArrayBuffer> => { const a = atob(t); const u = new Uint8Array(new ArrayBuffer(a.length)); for (let i = 0; i < a.length; i++) u[i] = a.charCodeAt(i); return u; };
async function pbkdf2(p: string, salt: Uint8Array<ArrayBuffer>, iter: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(p), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, key, 256));
}
async function hashPw(p: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return "pbkdf2$" + PW_ITER + "$" + b64e(salt) + "$" + b64e(await pbkdf2(p, salt, PW_ITER));
}
const isHashed = (v: unknown) => S(v).startsWith("pbkdf2$");
async function verifyPw(p: string, stored: string): Promise<boolean> {
  if (!isHashed(stored)) return stored === p; // legacy plain (login par hash ho jayega)
  const [, it, sa, hh] = stored.split("$");
  const got = await pbkdf2(p, b64d(sa), Number(it) || PW_ITER); const want = b64d(hh);
  if (got.length !== want.length) return false;
  let d = 0; for (let i = 0; i < got.length; i++) d |= got[i] ^ want[i]; return d === 0;
}
async function setUserPw(username: string, hash: string) {
  const { data } = await SB.from("erp_rows").select("rid,vals").eq("tab", "Users");
  const hit = (data || []).find((r) => low((r.vals as unknown[])?.[2]) === low(username));
  if (!hit) throw new Error("User nahi mila: " + username);
  await updateCellsDB("Users", Number(hit.rid), { "3": hash }, "");
  MEM.delete("users");
}
async function hashAllPlain(): Promise<number> {
  const rows = await usersRows(); let n = 0;
  for (let i = 1; i < rows.length; i++) { const pw = S(rows[i][3]); if (pw && !isHashed(pw)) { await setUserPw(S(rows[i][2]), await hashPw(pw)); n++; } }
  return n;
}
// v77: forced password change — PW_FORCE_FROM (yyyy-mm-dd IST) se, jisne uske baad password nahi badla uske liye sirf pwChange chalega
const PW_FORCE_FROM = "2026-12-18";
async function pwMustChange(u: string): Promise<boolean> {
  if (todayIST() < PW_FORCE_FROM) return false;
  const k = "pwmust_" + u; const hit = memGet(k); if (hit !== undefined) return hit as boolean;
  const ch = S(await getProp("pwchanged_" + u)); const must = !(ch && ch.slice(0, 10) >= PW_FORCE_FROM);
  memSet(k, must, 60000); return must;
}
function pwPolicy(p: string) { if (S(p).length < 6) throw new Error("Password kam se kam 6 characters ka ho"); }

// ---------- users / roles ----------
async function usersRows(): Promise<unknown[][]> {
  const hit = memGet("users"); if (hit) return hit as unknown[][];
  const raw = await readTabsRaw(["Users"]);
  const v = toValues("Users", raw.Users);
  memSet("users", v, 10000);
  return v;
}
async function rolesRows(): Promise<unknown[][]> {
  const hit = memGet("roles"); if (hit) return hit as unknown[][];
  const raw = await readTabsRaw(["Roles"]);
  const v = toValues("Roles", raw.Roles);
  memSet("roles", v, 10000);
  return v;
}
async function userRec(u: string) {
  const rows = await usersRows(); const uu = low(u);
  for (let i = 1; i < rows.length; i++) {
    if (low(rows[i][2]) === uu) return { name: S(rows[i][1]) || uu, role: S(rows[i][4]), phone: S(rows[i][5]), branch: S(rows[i][9]).trim() };
  }
  return { name: uu, role: "", phone: "", branch: "" };
}
async function userByPhone(last10: string) {
  const rows = await usersRows();
  for (let i = 1; i < rows.length; i++) {
    const d = S(rows[i][5]).replace(/\D/g, "");
    if (d.slice(-10) === last10) return { name: S(rows[i][1]), username: S(rows[i][2]) };
  }
  return { name: "", username: "" };
}

// ---------- auth ----------
type Auth = { u?: string; p?: string; t?: string; dev?: { id?: string; ua?: string }; otp?: string; _ip?: string }; // v91: dev/otp login ke saath, _ip server bharta hai
type Ctx = { u: string; imp: string };

async function credOk(auth: Auth): Promise<string> {
  if (!auth || !auth.u || !auth.p) throw new Error("Invalid credentials");
  const rows = await usersRows();
  for (let i = 1; i < rows.length; i++) {
    if (low(rows[i][2]) === low(auth.u) && S(rows[i][7] || "Active") !== "Inactive") {
      if (!(await verifyPw(S(auth.p), S(rows[i][3])))) continue;
      if (!isHashed(rows[i][3])) { try { await setUserPw(S(rows[i][2]), await hashPw(S(auth.p))); } catch (_) { /* */ } } // v76: lazy upgrade
      return low(rows[i][2]);
    }
  }
  throw new Error("Invalid credentials");
}
// ---------- v91: device trust + OTP ----------
const DEV_TRUST_DAYS = 90;
function uaLabel(ua: string): string {
  ua = S(ua);
  const br = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  return br + (os ? " / " + os : "");
}
async function geoIp(ip: string): Promise<string> {
  if (!ip || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(ip)) return "";
  try {
    const c = new AbortController(); const t = setTimeout(() => c.abort(), 2500);
    const r = await fetch("http://ip-api.com/json/" + ip + "?fields=status,city,regionName,isp", { signal: c.signal }); clearTimeout(t);
    const j = await r.json(); if (j.status !== "success") return "";
    return [j.city, j.regionName].filter(Boolean).join(", ") + (j.isp ? " · " + S(j.isp).slice(0, 30) : "");
  } catch (_) { return ""; }
}
async function sha256Hex(t: string): Promise<string> { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)); return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join(""); }
async function deviceTrusted(u: string, devId: string): Promise<boolean> {
  const { data } = await SB.from("auth_devices").select("id,trusted_at,revoked").eq("username", u).eq("device_id", devId).maybeSingle();
  if (!data || data.revoked) return false;
  return Date.now() - Date.parse(S(data.trusted_at)) < DEV_TRUST_DAYS * 86400000;
}
async function adminAlert(msg: string) {
  let phone = await getProp("ALERT_PHONE");
  if (!phone) { const rows = await usersRows(); for (let i = 1; i < rows.length; i++) { if (isAdminRole(rows[i][4]) && S(rows[i][5]).replace(/\D/g, "").length >= 10) { phone = S(rows[i][5]); break; } } }
  if (phone) { try { await zivaSend(phone, msg, "Security alert"); } catch (_) { /* */ } }
}
async function otpIssue(u: string, devId: string, ur: { name: string; phone: string }, label: string): Promise<string> {
  const { data: ex } = await SB.from("auth_otps").select("created_at,sent_to").eq("username", u).eq("device_id", devId).maybeSingle();
  if (ex && Date.now() - Date.parse(S(ex.created_at)) < 45000) return S(ex.sent_to); // 45s mein dobara mat bhejo
  const code = String(Math.floor(100000 + Math.random() * 900000));
  let to = S(ur.phone).replace(/\D/g, ""); let viaAdmin = false;
  if (to.length < 10) { to = S(await getProp("ALERT_PHONE")).replace(/\D/g, ""); viaAdmin = true; }
  if (to.length < 10) throw new Error("OTP: aapka WhatsApp number Users mein nahi hai — Admin se set karwao");
  await SB.from("auth_otps").upsert({ username: u, device_id: devId, code_hash: await sha256Hex(code + "|" + devId), expires_at: new Date(Date.now() + 10 * 60000).toISOString(), attempts: 0, sent_to: to.slice(-10), created_at: new Date().toISOString() });
  const txt = "🔐 *ERP login OTP: " + code + "*\n" + (viaAdmin ? ur.name + " ke liye (unka number set nahi) — " : "") + "Naya device: " + label + ". 10 min valid.\n\nAapne login nahi kiya? To ye code kisi ko mat do aur Admin ko batao.";
  try { await zivaSend(to, txt, "ERP OTP"); }
  catch (e) {
    const msg = S((e as Error).message);
    // 24h window band → utility template (ref = code); phir bhi fail → Admin ke number par bhejo taaki wo bata sake
    let ok = false;
    if (/131047|re-engagement|24 hours|outside the allowed window|131026/i.test(msg)) { try { await waTemplateERP(to.length === 10 ? "91" + to : to, (await getProp("TPL_PENDING")) || "erp_document_ready", [ur.name.split(" ")[0] || "User", "ERP login OTP (" + label + ")", code]); ok = true; } catch (_) { /* */ } }
    if (!ok) { const ap = S(await getProp("ALERT_PHONE")).replace(/\D/g, ""); if (ap.length >= 10 && ap.slice(-10) !== to.slice(-10)) { try { await zivaSend(ap, "🔐 " + ur.name + " ka ERP OTP (unko WhatsApp nahi gaya — window band): *" + code + "* · " + label, "ERP OTP"); ok = true; viaAdmin = true; } catch (_) { /* */ } } }
    if (!ok) throw new Error("OTP bhej nahi paye (" + msg.slice(0, 80) + ") — Ziva ko 'Hi' bhej kar dobara try karo ya Admin se kaho");
  }
  return (viaAdmin ? "Admin:" : "") + to.slice(-10);
}
async function otpVerify(u: string, devId: string, code: string) {
  const { data } = await SB.from("auth_otps").select("*").eq("username", u).eq("device_id", devId).maybeSingle();
  if (!data) throw new Error("OTP: pehle OTP mangwao");
  if (Date.parse(S(data.expires_at)) < Date.now()) { await SB.from("auth_otps").delete().eq("username", u).eq("device_id", devId); throw new Error("OTP: samay khatam — dobara login karo, naya OTP aayega"); }
  if (Number(data.attempts) >= 5) { await SB.from("auth_otps").delete().eq("username", u).eq("device_id", devId); throw new Error("OTP: 5 baar galat — dobara login karo"); }
  if ((await sha256Hex(S(code).trim() + "|" + devId)) !== S(data.code_hash)) { await SB.from("auth_otps").update({ attempts: Number(data.attempts) + 1 }).eq("username", u).eq("device_id", devId); throw new Error("OTP galat hai (" + (4 - Number(data.attempts)) + " koshish baaki)"); }
  await SB.from("auth_otps").delete().eq("username", u).eq("device_id", devId);
}
async function login_(auth: Auth) {
  const uLow = low(auth?.u);
  const lockTill = Number(await getProp("lock_" + uLow) || 0);
  if (lockTill > Date.now()) throw new Error("Too many attempts: 5 baar galat password — 15 minute baad try karein");
  let u: string;
  try { u = await credOk(auth); } catch (e) {
    const n = Number(await getProp("fail_" + uLow) || 0) + 1;
    await setProp("fail_" + uLow, String(n));
    if (n >= 5) await setProp("lock_" + uLow, String(Date.now() + 900000));
    try { const urf = await userRec(uLow); await accessLog(uLow, urf.name || uLow, urf.role || "?", "login_fail", "galat password (" + n + ")", 1); } catch (_) { /* */ }
    throw e;
  }
  await delProp("fail_" + uLow); await delProp("lock_" + uLow);
  if (!(await getProp("pw_hash_done"))) { try { const n = await hashAllPlain(); await setProp("pw_hash_done", nowIST() + " n=" + n); } catch (_) { /* */ } } // v76: ek baar sab plain → hash
  const ur = await userRec(u);
  if (!isAdminRole(ur.role) && !isSwitchRole(ur.role) && !hoursOk()) {
    try { await accessLog(u, ur.name, ur.role, "hours_block", "login " + nowIST(), 1); } catch (_) { /* */ }
    throw new Error("HOURS: " + hoursMsg());
  }
  // v91: device trust — naya device → OTP (WhatsApp) → trusted 90 din; Admin ko alert
  const devId = S(auth.dev?.id).slice(0, 64); const label = uaLabel(S(auth.dev?.ua)); const ip = S(auth._ip);
  if (!devId) throw new Error("App purana hai — page refresh karke dobara login karo");
  if (!isSwitchRole(ur.role) && !(await deviceTrusted(u, devId))) {
    if (!auth.otp) { const to = await otpIssue(u, devId, ur, label); try { await accessLog(u, ur.name, ur.role, "otp_sent", label + " · ip " + ip, 1); } catch (_) { /* */ } return { otpRequired: true, to: "xxxxxx" + to.slice(-4), label }; }
    await otpVerify(u, devId, S(auth.otp));
    const geo = await geoIp(ip);
    await SB.from("auth_devices").upsert({ username: u, device_id: devId, label, ua: S(auth.dev?.ua).slice(0, 300), ip, geo, trusted_at: new Date().toISOString(), last_seen: new Date().toISOString(), revoked: false, revoked_by: "" }, { onConflict: "username,device_id" });
    const { count } = await SB.from("auth_devices").select("id", { count: "exact", head: true }).eq("username", u).eq("revoked", false);
    try { await accessLog(u, ur.name, ur.role, "new_device", label + " · " + geo + " · ip " + ip, 1); } catch (_) { /* */ }
    await adminAlert("⚠️ ERP: *" + ur.name + "* (" + ur.role + ") ne NAYE device se login kiya\n📱 " + label + "\n📍 " + (geo || "location nahi mili") + " · IP " + ip + "\n🕒 " + nowIST() + "\nAb " + (count || 1) + " trusted device. Shak ho to Admin → Devices → Revoke.");
  } else {
    const nowIso = new Date().toISOString();
    const { data: others } = await SB.from("auth_devices").select("device_id,ip,geo,label,last_seen").eq("username", u).eq("revoked", false).neq("device_id", devId);
    const par = (others || []).find((o) => o.ip && ip && o.ip !== ip && Date.now() - Date.parse(S(o.last_seen)) < 60 * 60000);
    const geo = par ? await geoIp(ip) : "";
    await SB.from("auth_devices").update({ last_seen: nowIso, ip, ...(geo ? { geo } : {}) }).eq("username", u).eq("device_id", devId);
    if (par && !isAdminRole(ur.role)) { try { await accessLog(u, ur.name, ur.role, "parallel_login", label + " ip " + ip + " vs " + par.label + " ip " + par.ip, 1); } catch (_) { /* */ } await adminAlert("🔴 ERP: *" + ur.name + "* ka account 1 ghante mein DO alag jagah se chala\n1) " + par.label + " · " + (par.geo || par.ip) + "\n2) " + label + " · " + (geo || ip) + " (abhi)\nAdmin → Devices check karo."); }
  }
  try { await accessLog(u, ur.name, ur.role, "login", label, 1); } catch (_) { /* */ }
  const tok = crypto.randomUUID();
  await setProp("tok_" + u, JSON.stringify({ t: tok, at: Date.now(), c: Date.now(), d: devId }));
  const wsp = await wsPermsOf(ur, u); // v58.4: menu mein Wholesale tab tabhi jab tabs hon
  const pwForce = await pwMustChange(u); const pwNotice = !pwForce && todayIST() < PW_FORCE_FROM && !(S(await getProp("pwchanged_" + u)).slice(0, 10) >= todayIST()); // v77
  return { token: tok, all: await readAll(CORE_TABS, { u, t: tok }, true, { u, imp: "" }), phase: 1, wsTabs: wsp.tabs, pwForce, pwNotice, pwForceFrom: PW_FORCE_FROM };
}
async function requireAuth(auth: Auth): Promise<Ctx> {
  if (!auth || !auth.u || !auth.t) throw new Error("SESSION: session nahi mila — dobara login karein");
  const u = low(auth.u);
  const impRaw = await getProp("imp_" + u);
  if (impRaw) {
    try {
      const impRec = JSON.parse(impRaw);
      if (String(impRec.t) === String(auth.t)) {
        if (Date.now() - (impRec.at || 0) > TOK_IDLE_MS) { await delProp("imp_" + u); throw new Error("SESSION: test session expire ho gaya — dobara Login as karein"); }
        return { u, imp: String(impRec.by || "admin") };
      }
    } catch (e) { if (String(e).includes("SESSION")) throw e; }
  }
  const raw = await getProp("tok_" + u);
  if (!raw) throw new Error("SESSION: session khatam ho gaya — dobara login karein");
  let rec: { t: string; at: number; c?: number };
  try { rec = JSON.parse(raw); } catch { rec = { t: raw, at: 0 }; }
  if (String(rec.t) !== String(auth.t)) throw new Error("SESSION: aap kisi doosre system par login ho gaye hain");
  const now = Date.now();
  if (!rec.at || now - rec.at > TOK_IDLE_MS) throw new Error("SESSION: 2 ghante se app idle tha — dobara login karein");
  if (now - rec.at > TOK_TOUCH_MS) await setProp("tok_" + u, JSON.stringify({ t: rec.t, at: now, c: rec.c || 0 }));
  const rows = await usersRows(); let ok = false;
  for (let i = 1; i < rows.length; i++) {
    if (low(rows[i][2]) === u) {
      if (S(rows[i][7] || "Active") === "Inactive") throw new Error("SESSION: user inactive kar diya gaya hai");
      if (!isSwitchRole(rows[i][4])) {
        const ep = Number(await getProp("DECOY_EPOCH") || 0);
        if (ep && (rec.c || 0) < ep) { await delProp("tok_" + u); throw new Error("SESSION: session refresh — dobara login karein"); }
      }
      if (!isAdminRole(rows[i][4]) && !isSwitchRole(rows[i][4]) && !hoursOk()) {
        try { await accessLog(u, S(rows[i][1]) || u, S(rows[i][4]), "hours_block", "session " + nowIST(), 1); } catch (_) { /* */ }
        throw new Error("SESSION: " + hoursMsg());
      }
      ok = true; break;
    }
  }
  if (!ok) throw new Error("SESSION: user nahi mila — dobara login karein");
  return { u, imp: "" };
}
async function requireOwner(ctx: Ctx) {
  const ur = await userRec(ctx.u);
  if (!isAdminRole(ur.role)) throw new Error("Not allowed");
  return ur;
}
async function requireSwitch(ctx: Ctx) {
  const ur = await userRec(ctx.u);
  if (!isSwitchRole(ur.role)) throw new Error("Not allowed");
  return ur;
}
async function requireRole(ctx: Ctx, re: RegExp, what: string) {
  const ur = await userRec(ctx.u);
  if (isAdminRole(ur.role) || re.test(S(ur.role))) return ur;
  throw new Error(what + " ke liye access nahi");
}
// ---- v57: wholesale rights (per-user row, warna role defaults) ----
const WS_ALL_TABS = ["dash","masters","sale","po","trips","purchase","sreturn","sorder","pending","payments","stock","expense","cashbook","ledger","cheques","approvals","rights","ims","analytics"]; // v102: ims · v105: analytics
const WS_ALL_RIGHTS = ["cat.add","cat.edit","cat.del","wh.add","wh.edit","item.add","item.edit","item.del","party.add","party.edit","party.del","stock.split","item.merge","sale.adjonly"]; // v58.1: granular · v78: stock.split · v83: item.merge · v86: sale.adjonly (sale sirf Stock Adj A/c ko)
const WS_ADJ_RE = /stock\s*adj/i; // v86: adjustment account party
function wsHasRight(rights: string[], key: string): boolean { const [k] = key.split("."); return rights.includes(key) || rights.includes(k); } // purana "item" = sab
function wsRoleDefaults(role: string): { tabs: string[]; rights: string[] } {
  const r = S(role);
  if (isAdminRole(r)) return { tabs: WS_ALL_TABS.slice(), rights: WS_ALL_RIGHTS.slice() };
  if (/(^|[,\s])EA([,\s]|$)/i.test(r)) return { tabs: WS_ALL_TABS.filter((t) => t !== "rights" && t !== "approvals" && t !== "analytics"), rights: WS_ALL_RIGHTS.slice() };
  if (/dispatch/i.test(r)) return { tabs: ["dash","sale","sreturn","sorder","pending","stock","masters"], rights: ["party.add"] };
  if (/purchase/i.test(r)) return { tabs: ["dash","po","trips","purchase","stock","masters","sale","ims"], rights: ["item.add","item.edit","cat.add","party.add","stock.split","item.merge","sale.adjonly"] };
  if (/wholesale/i.test(r) && /crm/i.test(r)) return { tabs: ["dash","sale","sreturn","sorder","pending","stock","ledger","cheques","payments","masters"], rights: ["party.add"] };
  return { tabs: [], rights: [] };
}
async function wsPermsOf(ur: { name: string; role: string }, username: string): Promise<{ tabs: string[]; rights: string[] }> {
  if (isAdminRole(ur.role)) return wsRoleDefaults(ur.role);
  const { data } = await SB.from("ws_user_perms").select("tabs,rights").eq("username", low(username)).maybeSingle();
  if (data) return { tabs: (data.tabs as string[]) || [], rights: (data.rights as string[]) || [] };
  return wsRoleDefaults(ur.role);
}
// fn → zaroori tab (write/sensitive routes); baaki routes sirf module access
const WS_FN_TAB: Record<string, string> = {
  wsLedgerMark: "ledger", wsBatchSplit: "stock", wsPicSend: "stock", wsPayEdit: "cashbook", wsExpEdit: "cashbook", wsRowGet: "cashbook", wsItemMerge: "masters", wsItemReviewOk: "masters", wsPpbSet: "masters", wsKitSet: "masters", wsDeadSet: "masters", wsItemPhoto: "masters", wsItemAttrs: "masters", wsPhotoPending: "masters", wsPhotoPendingSet: "masters", wsMasterSave: "masters", wsItemDelete: "masters", wsCatDelete: "masters", wsPricesSet: "masters", wsPartyDelete: "masters",
  wsHoldConvert: "sale", wsDispatch: "pending", wsSoTag: "sorder",
  wsPay: "payments", wsPayBatch: "payments", wsPayCancel: "payments",
  wsExp: "expense", wsExpCancel: "expense", wsListAdd: "expense",
  wsGpayReport: "payments", wsCashbook: "cashbook", wsCashbookRange: "cashbook", wsCashOpening: "cashbook",
  wsPartyLedger: "ledger",
  wsAnalytics: "analytics", // v105 (Admin)
  wsVoucherGet: "ledger", wsVouchersRange: "ledger", wsPartyVouchers: "ledger", wsCancelReqs: "sale", wsCancelDecide: "approvals", // v107 (ledger tab sabke paas; data = same vouchers)
  wsIms: "ims", wsImsSet: "ims", wsImsAdc: "ims", wsImsSnapshot: "ims", // v102
  wsPoCreate: "po", wsPoIssue: "po", wsPoFollowup: "po", wsPoReady: "po", wsPoCancel: "po", wsPoEditItems: "po", wsPoWeight: "po",
  wsTripCreate: "trips", wsTripPrice: "trips", wsTripBook: "trips", wsTripSlips: "trips", wsTripPrint: "trips", wsTripQc: "trips", wsTripProblem: "trips", wsTripClose: "trips", wsTripCancel: "trips", wsTripOtherItems: "trips",
  wsPermsList: "rights", wsPermsSet: "rights",
};
async function requireWholesale(ctx: Ctx, fn = "", args: unknown[] = []) {
  const ur = await userRec(ctx.u);
  const perms = await wsPermsOf(ur, ctx.u);
  if (!perms.tabs.length) throw new Error("Wholesale module ka access nahi hai — Admin se right lo");
  if (isAdminRole(ur.role)) return { ...ur, perms };
  let need = WS_FN_TAB[fn] || "";
  if (fn === "wsVoucher" || fn === "wsEdit" || fn === "wsCancel") {
    let vt = "";
    if (fn === "wsVoucher") vt = S((args?.[0] as Record<string, unknown>)?.vtype);
    else { const vno = S(args?.[0]); vt = vno.startsWith("PV") ? "PURCHASE" : vno.startsWith("SR") ? "SRETURN" : vno.startsWith("HO") ? "HOLD" : vno.startsWith("OP") ? "OPENING" : "SALE"; }
    need = vt === "PURCHASE" ? "purchase" : vt === "SRETURN" ? "sreturn" : vt === "HOLD" ? "sorder" : vt === "OPENING" ? "masters" : "sale";
  }
  if (need && !perms.tabs.includes(need)) throw new Error("Is kaam ka right nahi hai (" + need + ") — Admin se lo");
  if (need === "sale" && wsHasRight(perms.rights, "sale.adjonly") && (fn === "wsVoucher" || fn === "wsEdit" || fn === "wsCancel" || fn === "wsHoldConvert")) { // v86: sale sirf Stock Adj A/c par
    let pc = "";
    if (fn === "wsVoucher" || fn === "wsHoldConvert") pc = S((args?.[fn === "wsVoucher" ? 0 : 1] as Record<string, unknown>)?.party_code);
    else { const { data } = await SB.from("ws_vouchers").select("party_code").eq("vno", S(args?.[0])).maybeSingle(); pc = S(data?.party_code); }
    const { data: pr } = await SB.from("ws_parties").select("name").eq("code", pc).maybeSingle();
    if (!WS_ADJ_RE.test(S(pr?.name))) throw new Error("Tum sale voucher sirf Stock Adjustment A/c par bana/badal sakte ho (party naam mein 'Stock Adj' ho)");
  }
  if (fn === "wsMasterSave") { const k = S(args?.[0]); const isEdit = !!S((args?.[1] as Record<string, unknown>)?.code); const need2 = k + (isEdit ? ".edit" : ".add"); if (!wsHasRight(perms.rights, need2)) throw new Error("Master right nahi hai: " + need2); }
  if (fn === "wsItemDelete" && !wsHasRight(perms.rights, "item.del")) throw new Error("Item delete ka right nahi hai");
  if (fn === "wsCatDelete" && !wsHasRight(perms.rights, "cat.del")) throw new Error("Category delete ka right nahi hai");
  if (fn === "wsPartyDelete" && !wsHasRight(perms.rights, "party.del")) throw new Error("Party delete ka right nahi hai");
  if (fn === "wsBatchSplit" && !wsHasRight(perms.rights, "stock.split")) throw new Error("Batch split ka right nahi hai");
  if ((fn === "wsItemMerge" || fn === "wsItemReviewOk") && !wsHasRight(perms.rights, "item.merge")) throw new Error("Item merge ka right nahi hai");
  if (fn === "wsPpbSet" && !wsHasRight(perms.rights, S(args?.[0]) === "cat" ? "cat.edit" : "item.edit")) throw new Error("Edit ka right nahi hai");
  if ((fn === "wsKitSet" || fn === "wsDeadSet") && !wsHasRight(perms.rights, "item.edit")) throw new Error("Item edit ka right nahi hai");
  if ((fn === "wsItemPhoto" || fn === "wsItemAttrs" || fn === "wsPhotoPendingSet") && !wsHasRight(perms.rights, "item.edit")) throw new Error("Item edit ka right nahi hai");
  if (fn === "wsPricesSet") throw new Error("Price Excel upload sirf Admin ke liye hai");
  if (fn === "wsMasterSave" && S(args?.[0]) === "item" && (args?.[1] as Record<string, unknown>)?.purchase_price !== undefined) { const o = args?.[1] as Record<string, unknown>; delete o.purchase_price; } // non-admin purchase price nahi badal sakta
  if (fn === "wsMasterSave" && S(args?.[0]) === "party" && (args?.[1] as Record<string, unknown>)?.opening_balance !== undefined) { const o = args?.[1] as Record<string, unknown>; if (S(o.code)) delete o.opening_balance; } // v61: opening balance sirf Admin badle (naya party add par allowed)
  return { ...ur, perms };
}
async function requireAdminOrPM(ctx: Ctx): Promise<string> {
  const rows = await usersRows();
  for (let i = 1; i < rows.length; i++) {
    if (low(rows[i][2]) === ctx.u) {
      const role = S(rows[i][4]).trim().toUpperCase();
      if (role === "ADMIN") return "ADMIN";
      if (role.indexOf("PURCHASE") > -1) return "PM";
      break;
    }
  }
  throw new Error("IMS module sirf Admin / Purchase Manager ke liye hai");
}

// ---------- scoping (applyScope_ port — logic 1:1) ----------
function colIdx(values: Values, name: string, fb: number): number {
  if (values && values.length) { for (let i = 0; i < (values[0] as unknown[]).length; i++) { if (S(values[0][i]).trim() === name) return i; } }
  return fb;
}
function filterRows(values: Values, keep: (r: unknown[]) => boolean): Values {
  if (!values || values.length < 2) return values || [];
  const out: Values = [values[0]];
  for (let i = 1; i < values.length; i++) { if (keep(values[i] as unknown[])) out.push((values[i] as unknown[]).concat(["__r" + (i + 1)])); }
  return out;
}
// NOTE: filterRows "__r<frontend index>" nahi — asli rid chahiye. erp_read_tabs rows rid-order mein
// aate hain par delete kabhi nahi hota (sheets jaisa), isliye index+1 == rid NAHI guaranteed future mein.
// Isliye yahan values ke saath rid list bhi rakhte hain:
function filterRowsRid(values: Values, rids: number[], keep: (r: unknown[]) => boolean): Values {
  if (!values || values.length < 2) return values || [];
  const out: Values = [values[0]];
  for (let i = 1; i < values.length; i++) { if (keep(values[i] as unknown[])) out.push((values[i] as unknown[]).concat(["__r" + (rids[i - 1] || i + 1)])); }
  return out;
}
type Scope = { mode: string; branch?: string; names?: Record<string, 1>; cover?: unknown };
async function coverFor(uLow: string, rows: unknown[][]) {
  const out = { branch: "", all: false, names: [] as string[] };
  try {
    const raw = await readTabsRaw(["Substitutes"]);
    const v = (raw.Substitutes || []) as unknown[][];
    const today = todayIST();
    const k = (x: unknown) => S(x).slice(0, 10);
    for (let i = 0; i < v.length; i++) {
      if (low(v[i][3]) !== uLow) continue;
      if (S(v[i][10]) === "Cancelled") continue;
      if (k(v[i][5]) > today || k(v[i][6]) < today) continue;
      const absU = low(v[i][1]); let absRole = "", absBr = "";
      for (let r = 1; r < rows.length; r++) { if (low(rows[r][2]) === absU) { absRole = S(rows[r][4]); absBr = S(rows[r][9]).trim(); break; } }
      out.names.push(S(v[i][2]));
      if (/manager/i.test(absRole) && !/dispatch/i.test(absRole)) { if (absBr) out.branch = absBr; else out.all = true; }
      else if (/crm|admin|data entry/i.test(absRole)) out.all = true;
    }
  } catch (_) { /* */ }
  return out;
}
async function scopeInfo(ctx: Ctx): Promise<Scope> {
  const uLow = ctx.u;
  const rows = await usersRows();
  let me: unknown[] | null = null;
  for (let i = 1; i < rows.length; i++) { if (low(rows[i][2]) === uLow) { me = rows[i]; break; } }
  if (!me) return { mode: "all" };
  const myName = S(me[1]).trim();
  let branch = S(me[9]).trim();
  const cv = await coverFor(uLow, rows);
  if (cv.all) return { mode: "all", cover: cv };
  if (cv.branch && !branch) branch = cv.branch;
  const roles = S(me[4]).split(",").map((s) => s.trim()).filter(Boolean);
  const BUILTIN: Record<string, 1> = { "Admin": 1, "Manager": 1, "Salesman": 1, "Data Entry": 1, "CRM": 1 };
  let wantBranch = !!cv.branch, wantSelf = false;
  if (cv.branch) branch = cv.branch;
  let rrows: unknown[][] | null = null;
  for (const ro of roles) {
    if (ro === "Admin" || ro === "CRM" || ro === "Data Entry") return { mode: "all" };
    if (ro === "Manager") { wantBranch = true; continue; }
    if (ro === "Salesman") { wantSelf = true; continue; }
    if (!BUILTIN[ro]) {
      if (!rrows) rrows = await rolesRows();
      let found: unknown[] | null = null;
      for (let j = 1; j < rrows.length; j++) { if (S(rrows[j][0]).trim() === ro) { found = rrows[j]; break; } }
      if (!found || S(found[2]).trim() !== "Branch") return { mode: "all" };
      wantBranch = true;
    }
  }
  if (wantBranch) {
    if (!branch) return { mode: "all" };
    const names: Record<string, 1> = {};
    for (let k = 1; k < rows.length; k++) {
      const b = S(rows[k][9]).trim();
      if (b === "" || b === branch) names[S(rows[k][1]).trim().toUpperCase()] = 1;
    }
    return { mode: "branch", branch, names };
  }
  if (wantSelf) { const n: Record<string, 1> = {}; n[myName.toUpperCase()] = 1; return { mode: "self", names: n }; }
  return { mode: "all" };
}
// applyScope_ 1:1 port (filterRows yahan index-based hai; readAll rid arrays pass karta hai)
function applyScope(data: Record<string, Values>, rids: Record<string, number[]>, sc: Scope, loginMode: boolean, todayMs?: number) {
  const nowMs = todayMs || Date.now();
  const FR = (t: string, values: Values, keep: (r: unknown[]) => boolean) => filterRowsRid(values, rids[t] || [], keep);
  if (data.Users && data.Users.length) {
    const pc = colIdx(data.Users, "Password", 3);
    data.Users = data.Users.map((r, i) => { if (i === 0) return r; const c = (r as unknown[]).slice(); c[pc] = ""; return c; });
  }
  if (loginMode && data.DispatchHistory) delete data.DispatchHistory;
  if (data.Attendance && loginMode) {
    const dIdx = colIdx(data.Attendance, "Date", 3);
    const cut = new Date(nowMs - 45 * 24 * 3600 * 1000);
    const cutStr = cut.getFullYear() + "-" + ("0" + (cut.getMonth() + 1)).slice(-2) + "-" + ("0" + cut.getDate()).slice(-2);
    data.Attendance = FR("Attendance", data.Attendance, (r) => S(r[dIdx]).slice(0, 10) >= cutStr);
  }
  if (!sc || sc.mode === "all") { delete data.__rawEstimates; delete data.__rawCustomers; return data; }
  const NM = sc.names || {};
  const inN = (v: unknown) => NM[S(v).trim().toUpperCase()] === 1;
  if (data.Quotations) { const qsm = colIdx(data.Quotations, "Salesman", 6); data.Quotations = FR("Quotations", data.Quotations, (r) => inN(r[qsm])); }
  const leadIds: Record<string, 1> = {};
  if (data.Leads) {
    const lsm = colIdx(data.Leads, "Salesman", 5), lid = colIdx(data.Leads, "LeadID", 0);
    data.Leads = FR("Leads", data.Leads, (r) => inN(r[lsm]));
    for (let i = 1; i < data.Leads.length; i++) leadIds[S(data.Leads[i][lid])] = 1;
  }
  const eRaw = data.__rawEstimates || data.Estimates;
  const cRaw = data.__rawCustomers || data.Customers;
  const custIds: Record<string, 1> = {}, custNames: Record<string, 1> = {}, estIds: Record<string, 1> = {};
  if (eRaw && cRaw) {
    const esm = colIdx(eRaw, "Salesman", 7), ecu = colIdx(eRaw, "CustomerID", 3), eid = colIdx(eRaw, "EstimateID", 0);
    const cid = colIdx(cRaw, "CustomerID", 0), csm = colIdx(cRaw, "Salesman", 5), cnm = colIdx(cRaw, "Name", 1);
    for (let a = 1; a < eRaw.length; a++) { if (inN(eRaw[a][esm])) custIds[S(eRaw[a][ecu])] = 1; }
    for (let b = 1; b < cRaw.length; b++) {
      if (inN(cRaw[b][csm]) || custIds[S(cRaw[b][cid])]) {
        custIds[S(cRaw[b][cid])] = 1;
        custNames[low(cRaw[b][cnm])] = 1;
      }
    }
    for (let c2 = 1; c2 < eRaw.length; c2++) { if (inN(eRaw[c2][esm]) || custIds[S(eRaw[c2][ecu])]) estIds[S(eRaw[c2][eid])] = 1; }
    if (data.Customers) data.Customers = FR("Customers", data.Customers, (r) => custIds[S(r[cid])] === 1);
    if (data.Estimates) data.Estimates = FR("Estimates", data.Estimates, (r) => estIds[S(r[eid])] === 1);
  }
  if (data.EstimateItems) {
    const ie = colIdx(data.EstimateItems, "EstimateID", 1);
    data.EstimateItems = FR("EstimateItems", data.EstimateItems, (r) => estIds[S(r[ie])] === 1);
  }
  if (data.Payments) {
    const pcu = colIdx(data.Payments, "CustomerID", 2), prb = colIdx(data.Payments, "ReceivedBy", 8), pab = colIdx(data.Payments, "AcceptedBy", 12);
    data.Payments = FR("Payments", data.Payments, (r) => custIds[S(r[pcu])] === 1 || inN(r[prb]) || inN(r[pab]));
  }
  if (data.Followups) {
    const fl = colIdx(data.Followups, "LeadID", 1);
    data.Followups = FR("Followups", data.Followups, (r) => leadIds[S(r[fl])] === 1);
  }
  if (data.PayFollowups) {
    const pf = colIdx(data.PayFollowups, "CustomerID", 1);
    data.PayFollowups = FR("PayFollowups", data.PayFollowups, (r) => custIds[S(r[pf])] === 1);
  }
  if (data.Expenses) {
    const xeb = colIdx(data.Expenses, "EnteredBy", 6), xct = colIdx(data.Expenses, "Category", 3), xcd = colIdx(data.Expenses, "CategoryDetail", 4);
    data.Expenses = FR("Expenses", data.Expenses, (r) => {
      if (inN(r[xeb])) return true;
      return S(r[xct]) === "Customer Return" && custNames[low(r[xcd])] === 1;
    });
  }
  if (data.Attendance) {
    const anm = colIdx(data.Attendance, "Name", 1);
    // NOTE: login-window filter ke baad "__r" lag chuka ho sakta hai — dobara filter par bhi theek chalega
    data.Attendance = filterRows(data.Attendance, (r) => inN(r[anm]));
  }
  if (data.DispatchHistory) {
    const de = colIdx(data.DispatchHistory, "EstimateID", 1);
    data.DispatchHistory = FR("DispatchHistory", data.DispatchHistory, (r) => estIds[S(r[de])] === 1);
  }
  delete data.__rawEstimates; delete data.__rawCustomers;
  return data;
}

// ---------- readAll ----------
// PostgREST ek call mein max ~1000 rows deta hai — isliye HAMESHA page-by-page (warna bade tabs katt jaate hain)
async function selectAllRows(realTab: string): Promise<{ rid: number; vals: unknown[] }[]> {
  const out: { rid: number; vals: unknown[] }[] = [];
  const CH = 1000;
  let from = 0;
  for (;;) {
    const { data, error } = await SB.from("erp_rows").select("rid,vals").eq("tab", realTab).order("rid").range(from, from + CH - 1);
    if (error) throw new Error("DB read " + realTab + ": " + error.message);
    out.push(...(data || []) as { rid: number; vals: unknown[] }[]);
    if (!data || data.length < CH) break;
    from += CH;
  }
  return out;
}
async function tabReadWithRids(t: string, decoy: boolean): Promise<{ values: Values; rids: number[] }> {
  const realTab = decoy && !DECOY_REAL_TABS[t] ? "Decoy_" + t : t;
  const data = await selectAllRows(realTab);
  const hdr = headerOf(t);
  const values: Values = [hdr.slice()];
  const rids: number[] = [];
  data.forEach((r) => { values.push(padRow(r.vals as unknown[], hdr.length)); rids.push(Number(r.rid)); });
  return { values, rids };
}
async function readAll(tabs: string[] | null, auth: Auth, loginLike: boolean, ctx: Ctx) {
  const tAll = Date.now();
  const perf: Record<string, [number, number, number]> = {};
  const loginMode = !(tabs && tabs.length) || !!loginLike;
  const list = (tabs && tabs.length) ? tabs.filter((t) => TABS.indexOf(t) > -1) : TABS.slice();
  const decoy = (await getProp("DECOY_MODE")) === "1";
  const sc = auth ? await scopeInfo(ctx) : { mode: "all" };
  const wanted = list.filter((t) => !(loginMode && t === "DispatchHistory"));
  const extra: string[] = [];
  if (sc.mode !== "all") {
    const needSets = list.some((t) => ["Payments", "Expenses", "EstimateItems", "PayFollowups", "Followups", "DispatchHistory", "Estimates", "Customers"].indexOf(t) > -1);
    if (needSets && list.indexOf("Estimates") < 0) extra.push("__rawEstimates");
    if (needSets && list.indexOf("Customers") < 0) extra.push("__rawCustomers");
    if (needSets && list.indexOf("Leads") < 0 && list.indexOf("Followups") > -1) extra.push("Leads");
  }
  const out: Record<string, Values> = {};
  const rids: Record<string, number[]> = {};
  await Promise.all(wanted.concat(extra).map(async (t) => {
    const real = t === "__rawEstimates" ? "Estimates" : t === "__rawCustomers" ? "Customers" : t;
    const t0 = Date.now();
    const r = await tabReadWithRids(real, decoy);
    out[t] = r.values; rids[t === "__rawEstimates" ? "Estimates" : t === "__rawCustomers" ? "Customers" : t] = r.rids;
    if (t === "Leads" && extra.includes("Leads")) rids.Leads = r.rids;
    perf[real] = [r.values.length, Date.now() - t0, 0];
  }));
  const res = applyScope(out, rids, sc as Scope, loginMode) as Record<string, unknown>;
  res.__perf = { tabs: perf, ms: Date.now() - tAll, scope: (sc as Scope).mode || "all", srv: SERVER_BUILD };
  return res;
}

// ---------- access log + alerts ----------
async function accessLogRows(limit: number): Promise<unknown[][]> {
  const out: { rid: number; vals: unknown[] }[] = [];
  const CH = 1000;
  let from = 0;
  while (out.length < limit) {
    const { data } = await SB.from("erp_rows").select("rid,vals").eq("tab", "AccessLog").order("rid", { ascending: false }).range(from, from + Math.min(CH, limit - out.length) - 1);
    out.push(...(data || []) as { rid: number; vals: unknown[] }[]);
    if (!data || data.length < Math.min(CH, limit - out.length)) break;
    from += data.length;
  }
  return out.reverse().map((r) => r.vals as unknown[]);
}
async function accessLog(user: string, name: string, role: string, action: string, detail: string, count: number, imp = "") {
  if ((await getProp("DECOY_MODE")) === "1" || isSwitchRole(role)) return;
  if (imp) name = S(name) + " [Admin test: " + imp + "]";
  await appendSimple("AccessLog", [[nowIST(), S(user), S(name), S(role), S(action), S(detail).slice(0, 300), Number(count) || 1]]);
  if (Math.random() < 0.05) { try { await SB.rpc("erp_trim_tab", { p_tab: "AccessLog", p_keep: ACCESSLOG_MAX }); } catch (_) { /* */ } }
  if (ALERT_RULES[action] && !imp) { try { await alertCheck(user, name, action); } catch (_) { /* */ } }
}
async function todayCount(user: string, action: string): Promise<number> {
  const v = await accessLogRows(800);
  const today = todayIST(), uu = low(user); let c = 0;
  for (const r of v) {
    if (S(r[0]).slice(0, 10) === today && low(r[1]) === uu && S(r[4]) === action) c += Number(r[6]) || 1;
  }
  return c;
}
async function alertCheck(user: string, name: string, action: string) {
  const c = await todayCount(user, action);
  if (c < ALERT_RULES[action]) return;
  const key = "alert_" + todayIST().replace(/-/g, "") + "_" + low(user) + "_" + action;
  if (await getProp(key)) return;
  await setProp(key, nowIST());
  const msg = action === "ledger_open" ? "🔴 ERP ALERT: " + name + " ne aaj " + c + " customers ke ledger khole hain (limit " + ALERT_RULES.ledger_open + "). Access Log check karo."
    : action === "login_fail" ? "🔴 ERP ALERT: " + name + " ke account par aaj " + c + " galat-password login attempts."
    : "🔴 ERP ALERT: " + name + " ne office hours ke bahar ERP kholne ki koshish ki (" + nowIST() + ").";
  let phone = await getProp("ALERT_PHONE");
  if (!phone) {
    const rows = await usersRows();
    for (let i = 1; i < rows.length; i++) { if (isAdminRole(rows[i][4]) && S(rows[i][5]).replace(/\D/g, "").length >= 10) { phone = S(rows[i][5]); break; } }
  }
  if (phone) { try { await zivaSend(phone, msg, "Security alert"); } catch (e) { await appendSimple("AccessLog", [[nowIST(), "system", "ERP", "", "alert_fail", S((e as Error).message).slice(0, 200), 1]]); } }
}
async function logAccess(events: unknown[][], ctx: Ctx) {
  if (!events || !events.length) return true;
  const ur = await userRec(ctx.u);
  if ((await getProp("DECOY_MODE")) === "1" || isSwitchRole(ur.role)) return true;
  const rows: unknown[][] = []; const alertActs: Record<string, 1> = {};
  for (let i = 0; i < Math.min(50, events.length); i++) {
    const e = events[i] || [];
    const act = S(e[0]).slice(0, 40); if (!act) continue;
    rows.push([nowIST(), ctx.u, ur.name + (ctx.imp ? " [Admin test: " + ctx.imp + "]" : ""), ur.role, act, S(e[1]).slice(0, 300), Number(e[2]) || 1]);
    if (ALERT_RULES[act] && !ctx.imp) alertActs[act] = 1;
  }
  await appendSimple("AccessLog", rows);
  for (const a of Object.keys(alertActs)) { try { await alertCheck(ctx.u, ur.name, a); } catch (_) { /* */ } }
  return true;
}
async function readAccessLog(opts: { alertsOnly?: boolean }) {
  opts = opts || {};
  const { count } = await SB.from("erp_rows").select("rid", { count: "exact", head: true }).eq("tab", "AccessLog");
  const v = await accessLogRows(opts.alertsOnly ? 1500 : 3000);
  const today = todayIST();
  const rows: unknown[] = []; const sum: Record<string, Record<string, unknown>> = {}; const alerts: unknown[] = [];
  for (const row of v) {
    const ts = S(row[0]);
    const r = { t: ts, u: S(row[1]), n: S(row[2]), r: S(row[3]), a: S(row[4]), d: S(row[5]), c: Number(row[6]) || 1 };
    if (!opts.alertsOnly) rows.push(r);
    if (ts.slice(0, 10) === today) {
      const k = r.u;
      if (!sum[k]) sum[k] = { u: k, n: r.n, r: r.r, login: 0, login_fail: 0, hours_block: 0, ledger_open: 0, prints: 0, last: "" };
      const x = sum[k] as Record<string, number | string>;
      if (r.a === "login") (x.login as number) += r.c; else if (r.a === "login_fail") (x.login_fail as number) += r.c;
      else if (r.a === "hours_block") (x.hours_block as number) += r.c;
      else if (r.a === "ledger_open") (x.ledger_open as number) += r.c;
      else if (/^print_|^ledger_pdf$|^wa_ledger$/.test(r.a)) (x.prints as number) += r.c;
      if (ts > S(x.last)) x.last = ts;
    }
  }
  for (const u of Object.keys(sum)) {
    const x = sum[u] as Record<string, number | string>;
    if ((x.ledger_open as number) >= ALERT_RULES.ledger_open) alerts.push({ u, n: x.n, type: "ledger", msg: x.n + " ne aaj " + x.ledger_open + " ledgers khole" });
    if ((x.login_fail as number) >= ALERT_RULES.login_fail) alerts.push({ u, n: x.n, type: "fail", msg: x.n + " par " + x.login_fail + " galat-password attempts" });
    if ((x.hours_block as number) >= ALERT_RULES.hours_block) alerts.push({ u, n: x.n, type: "hours", msg: x.n + " ne office hours ke bahar " + x.hours_block + " baar koshish ki" });
  }
  return { rows: rows.reverse(), today: Object.values(sum), alerts, total: count || 0, rules: ALERT_RULES, hours: OFFICE_HOURS };
}

// ---------- WhatsApp ----------
async function waCreds() {
  const tok = await getProp("WA_TOKEN"), pid = await getProp("WA_PHONE_ID");
  if (!tok || !pid) throw new Error("Setup baaki: kv table mein WA_TOKEN aur WA_PHONE_ID add karo (bot project se copy karke)");
  return { tok, pid };
}
async function zivaSend(phone: string, text: string, by: string) {
  let ph = S(phone).replace(/\D/g, "");
  if (ph.length === 10) ph = "91" + ph;
  if (ph.length < 11) throw new Error("Number sahi nahi lag raha");
  text = S(text).trim();
  if (!text) throw new Error("Message khaali hai");
  const { tok, pid } = await waCreds();
  const res = await fetch("https://graph.facebook.com/v21.0/" + pid + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok },
    body: JSON.stringify({ messaging_product: "whatsapp", to: ph, type: "text", text: { body: text.slice(0, 4000) } }),
  });
  const j = await res.json().catch(() => ({}));
  if (j.error) throw new Error("WhatsApp: " + (j.error.message || "send fail"));
  await appendSimple("ZivaChats", [[nowIST(), ph.slice(-10), S(by) + " (ERP)", "out", "text", text.slice(0, 1200)]]);
  return { ok: true };
}
// v98: image by link (Storage URL) with caption
async function zivaSendImage(phone: string, link: string, caption: string, by: string) {
  let ph = S(phone).replace(/\D/g, ""); if (ph.length === 10) ph = "91" + ph;
  if (ph.length < 11) throw new Error("Number sahi nahi lag raha");
  const { tok, pid } = await waCreds();
  const res = await fetch("https://graph.facebook.com/v21.0/" + pid + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok },
    body: JSON.stringify({ messaging_product: "whatsapp", to: ph, type: "image", image: { link, caption: S(caption).slice(0, 1024) } }),
  });
  const j = await res.json().catch(() => ({}));
  if (j.error) throw new Error("WhatsApp: " + (j.error.message || "send fail"));
  await appendSimple("ZivaChats", [[nowIST(), ph.slice(-10), S(by) + " (ERP)", "out", "image", "[📷] " + S(caption).slice(0, 300)]]);
}
// v98: ERP stock screen → item photos to a WhatsApp number (own phone by default; dealer only inside 24h window)
async function wsPicSend(codes: string[], phone: string, ur: { name: string; phone: string }) {
  const list = (codes || []).map(S).filter(Boolean).slice(0, 30); if (!list.length) throw new Error("Koi item nahi");
  const to = S(phone).trim() || ur.phone; if (!to) throw new Error("Phone number do (Users mein aapka number nahi hai)");
  const [items, cats] = await Promise.all([wsSel("ws_items", "code", 5000), wsSel("ws_categories")]);
  const cn: Record<string, string> = {}; (cats as Record<string, unknown>[]).forEach((c) => { cn[S(c.code)] = S(c.name); });
  const by = new Map((items as Record<string, unknown>[]).map((i) => [S(i.code), i]));
  let sent = 0, skipped = 0, err = "";
  for (const c of list) {
    const i = by.get(c); if (!i || !S(i.photo_url)) { skipped++; continue; }
    try { await zivaSendImage(to, S(i.photo_url), S(i.name) + "\n" + (cn[S(i.category_code)] || "") + (S(i.finish) ? " · " + S(i.finish) : ""), ur.name); sent++; }
    catch (e) { err = S((e as Error).message); if (/24|re-engagement|131047|131026/i.test(err)) break; }
  }
  if (!sent && err) throw new Error(err + (/24|re-engagement|131047/i.test(err) ? " — is number ne Ziva ko 24 ghante mein message nahi kiya; pehle unse Ziva par 'hi' bhejwao, ya apne number par lekar forward karo" : ""));
  return { sent, skipped, err };
}
async function waTemplateERP(ph: string, name: string, params: string[]) {
  const { tok, pid } = await waCreds();
  const lang = (await getProp("TPL_LANG")) || "en";
  const comps = params && params.length ? [{ type: "body", parameters: params.map((v) => ({ type: "text", text: S(v).replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 240) || "-" })) }] : [];
  const res = await fetch("https://graph.facebook.com/v21.0/" + pid + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok },
    body: JSON.stringify({ messaging_product: "whatsapp", to: ph, type: "template", template: { name, language: { code: lang }, components: comps } }),
  });
  const j = await res.json().catch(() => ({}));
  if (j.error) throw new Error("Template: " + (j.error.message || "fail"));
  return j;
}
async function zivaSendOrQueue(phone: string, text: string, by: string, what: string) {
  let ph = S(phone).replace(/\D/g, ""); if (ph.length === 10) ph = "91" + ph;
  try { return await zivaSend(ph, text, by); } catch (e) {
    const msg = S((e as Error).message);
    if (!/131047|re-engagement|24 hours|outside the allowed window|131026/i.test(msg)) throw e;
    const ur = await userByPhone(ph.slice(-10));
    await appendSimple("PendingMsgs", [[ph.slice(-10), ur.name, S(text).slice(0, 4000), nowIST(), "Pending", S(what || "message"), ""]]);
    const p = istParts();
    const ref = S(what || "DOC").replace(/[^a-z]/gi, "").slice(0, 3).toUpperCase() + "-" + p.d + p.mo + p.y + "-" + p.h + p.mi;
    const tplName = (await getProp("TPL_PENDING")) || "erp_document_ready";
    try { await waTemplateERP(ph, tplName, [ur.name.split(" ")[0] || "User", S(what || "document"), ref]); } catch (e2) { return { queued: true, nudge: false, err: (e2 as Error).message }; }
    return { queued: true, nudge: true };
  }
}
async function custNotify(kind: string, d: Record<string, string>) {
  try {
    d = d || {};
    let ph = S(d.phone).replace(/\D/g, ""); if (ph.length === 10) ph = "91" + ph;
    if (ph.length < 12) return { ok: false, err: "Customer phone sahi nahi (" + S(d.phone) + ")" };
    const first = S(d.name || "Customer").trim().split(/\s+/)[0] || "Customer";
    let tpl: string, params: string[];
    if (kind === "promise") { tpl = (await getProp("TPL_PROMISE")) || "erp_order_promise"; params = [first, d.date, d.time]; }
    else if (kind === "revised") { tpl = (await getProp("TPL_REVISED")) || "erp_order_revised"; params = [first, d.date, d.time]; }
    else if (kind === "dispatched") { tpl = (await getProp("TPL_DISPATCHED")) || "erp_order_dispatched"; params = [first, d.auto || "Auto", d.autoPhone || "-"]; }
    else return { ok: false, err: "Unknown kind" };
    await waTemplateERP(ph, tpl, params.map((v) => S(v) === "" ? "-" : S(v)));
    try { await appendSimple("ZivaChats", [[nowIST(), ph.slice(-10), S(d.name || "Customer"), "out", "template", "ERP: " + kind + " " + S(d.est)]]); } catch (_) { /* */ }
    return { ok: true };
  } catch (e) { return { ok: false, err: S((e as Error).message).slice(0, 120) }; }
}
async function readZivaChats() {
  const { data } = await SB.from("erp_rows").select("vals").eq("tab", "ZivaChats").order("rid", { ascending: false }).limit(600);
  return (data || []).reverse().map((r) => padRow(r.vals as unknown[], 6));
}

// ---------- files (Supabase Storage — Drive replacement) ----------
const FILES_BUCKET = "erp-files";
function dataUrlParts(dataUrl: string) {
  const mime = dataUrl.substring(5, dataUrl.indexOf(";"));
  const b64 = dataUrl.split(",")[1] || "";
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return { mime: mime || "application/octet-stream", bin };
}
async function storageSave(folder: string, filename: string, dataUrl: string): Promise<string> {
  const { mime, bin } = dataUrlParts(dataUrl);
  const safe = filename.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120);
  const path = folder + "/" + Date.now() + "_" + safe;
  const { error } = await SB.storage.from(FILES_BUCKET).upload(path, bin, { contentType: mime, upsert: false });
  if (error) throw new Error("File save: " + error.message);
  const { data } = SB.storage.from(FILES_BUCKET).getPublicUrl(path);
  return data.publicUrl;
}
const PHOTO_BUCKET = "item-photos"; // v96: public bucket, items/<code>.webp
let _photoBucketOk = false;
async function photoBucket() {
  if (_photoBucketOk) return;
  const { error } = await SB.storage.createBucket(PHOTO_BUCKET, { public: true, fileSizeLimit: 2 * 1024 * 1024 });
  if (error && !/already exists|duplicate/i.test(error.message)) throw new Error("Photo bucket: " + error.message);
  _photoBucketOk = true;
}
async function wsItemPhoto(code: string, dataUrl: string, by: string) {
  if (!code) throw new Error("Item code?");
  const { data: it } = await SB.from("ws_items").select("code,photo_url").eq("code", code).maybeSingle();
  if (!it) throw new Error("Item nahi mila: " + code);
  await photoBucket();
  const path = "items/" + code.replace(/[^A-Za-z0-9_-]+/g, "_") + ".webp";
  if (!dataUrl) { // remove
    await SB.storage.from(PHOTO_BUCKET).remove([path]);
    await SB.from("ws_items").update({ photo_url: null }).eq("code", code);
    try { await accessLog(by, by, "", "item-photo", code + " removed", 1); } catch { /* ignore */ }
    return { url: null };
  }
  const { mime, bin } = dataUrlParts(dataUrl);
  if (!/^image\//.test(mime)) throw new Error("Sirf image");
  if (bin.length > 1.5 * 1024 * 1024) throw new Error("Photo 1.5 MB se badi hai — compress nahi hui?");
  const { error } = await SB.storage.from(PHOTO_BUCKET).upload(path, bin, { contentType: mime, upsert: true, cacheControl: "31536000" });
  if (error) throw new Error("Photo save: " + error.message);
  const url = SB.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl + "?v=" + Date.now().toString(36);
  await SB.from("ws_items").update({ photo_url: url }).eq("code", code);
  memSet("zstock", undefined, 0);
  try { await accessLog(by, by, "", "item-photo", code + " " + Math.round(bin.length / 1024) + "KB", 1); } catch { /* ignore */ }
  return { url };
}
// v96.2: Ziva item catalog (replaces old "item list" sheet) — all active items + stock total + attrs + photo
async function zivaItems() {
  const [items, stock, cats] = await Promise.all([wsSel("ws_items", "code", 5000), wsRpc("ws_stock", {}) as Promise<Record<string, unknown>[]>, wsSel("ws_categories")]);
  const cn: Record<string, string> = {}; (cats as Record<string, unknown>[]).forEach((c) => { cn[S(c.code)] = S(c.name); });
  const tot: Record<string, number> = {}; (stock || []).forEach((st) => { tot[S(st.item_code)] = (tot[S(st.item_code)] || 0) + Number(st.qty || 0); });
  const sz = (t: string) => { const m = t.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i); return m ? m[1] + "X" + m[2] : ""; };
  return (items as Record<string, unknown>[]).filter((i) => S(i.status) !== "Inactive").map((i) => {
    const cat = cn[S(i.category_code)] || ""; const name = S(i.name);
    return { code: S(i.code), name: (sz(name) || !sz(cat) ? "" : sz(cat) + " ") + name, size: sz(name) || sz(cat), company: cat, qty: Math.round((tot[S(i.code)] || 0) * 100) / 100, units: S(i.unit || "Box"),
      finish: S(i.finish), sqftBox: i.sqft_per_box == null ? null : Number(i.sqft_per_box), pcsBox: i.pcs_per_box == null ? "" : S(i.pcs_per_box), notes: S(i.notes), photo: S(i.photo_url) };
  });
}
// v96: Ziva pics — name/tag search → items with photo
async function zivaPics(q: string, limit = 6) {
  const [items, cats] = await Promise.all([wsSel("ws_items", "code", 5000), wsSel("ws_categories")]);
  const cn: Record<string, string> = {}; (cats as Record<string, unknown>[]).forEach((c) => { cn[S(c.code)] = S(c.name); });
  const list = (items as Record<string, unknown>[]).filter((i) => S(i.status) !== "Inactive" && S(i.photo_url));
  const hits = list.map((i) => [zScore(q, S(i.name) + " " + S(i.finish) + " " + (cn[S(i.category_code)] || ""), S(i.code)), i] as [number, Record<string, unknown>])
    .filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0] || S(a[1].name).localeCompare(S(b[1].name))).slice(0, limit).map((x) => x[1]);
  return hits.map((i) => ({ code: i.code, name: i.name, cat: cn[S(i.category_code)] || "", finish: S(i.finish), sqft: i.sqft_per_box, ppb: i.pcs_per_box, photo: S(i.photo_url) }));
}
// v96.1: photo/attrs import from old "item list" sheet (Apps Script POST ?fn=zpicimport&key=) — server-side item match
type PicRow = { name: string; finish?: string; sqft?: unknown; pcs?: unknown; notes?: string; b64?: string; mime?: string; row?: unknown };
type PendPic = { name: string; url: string; finish: string; sqft: string; pcs: string; notes: string; at: string };
function picStrip(t: string) { return zNorm(S(t).replace(/\(\s*\d+\s*pcs?\s*\)/ig, " ").replace(/^\s*\d+(\.\d+)?\s*[x×*]\s*\d+(\.\d+)?\s*/i, " ")); }
function picSize(t: string) { const m = S(t).match(/^\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i); return m ? (m[1] + "x" + m[2]).toLowerCase() : ""; }
async function picItems() {
  let D = memGet("picitems") as { code: string; name: string; cat: string; n: string; st: string; sz: string; photo: string }[] | undefined;
  if (D) return D;
  const [items, cats] = await Promise.all([wsSel("ws_items", "code", 5000), wsSel("ws_categories")]);
  const cn: Record<string, string> = {}; (cats as Record<string, unknown>[]).forEach((c) => { cn[S(c.code)] = S(c.name); });
  D = (items as Record<string, unknown>[]).filter((i) => S(i.status) !== "Inactive").map((i) => { const cat = cn[S(i.category_code)] || ""; return { code: S(i.code), name: S(i.name), cat, n: zNorm(S(i.name)), st: picStrip(S(i.name)), sz: picSize(S(i.name)) || picSize(cat), photo: S(i.photo_url) }; });
  memSet("picitems", D, 120000); return D;
}
function picMatch(name: string, items: Awaited<ReturnType<typeof picItems>>) {
  const n = zNorm(name); if (!n) return null;
  let h = items.filter((i) => i.n === n); if (h.length === 1) return h[0];
  const st = picStrip(name), sz = picSize(name);
  h = items.filter((i) => i.st === st && (!sz || !i.sz || i.sz === sz)); if (h.length === 1) return h[0];
  if (h.length > 1 && sz) { const h2 = h.filter((i) => i.sz === sz); if (h2.length === 1) return h2[0]; }
  return null;
}
async function picPendingGet(): Promise<PendPic[]> { try { return JSON.parse((await getProp("PHOTO_IMPORT_PENDING")) || "[]"); } catch { return []; } }
async function picPendingSet(l: PendPic[]) { await setProp("PHOTO_IMPORT_PENDING", JSON.stringify(l.slice(-2000))); }
async function picStore(path: string, b64: string, mime: string) {
  await photoBucket();
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const { error } = await SB.storage.from(PHOTO_BUCKET).upload(path, bin, { contentType: mime || "image/jpeg", upsert: true, cacheControl: "31536000" });
  if (error) throw new Error("Photo save: " + error.message);
  return SB.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl + "?v=" + Date.now().toString(36);
}
async function picApplyAttrs(code: string, r: { finish?: string; sqft?: unknown; pcs?: unknown; notes?: string }, url: string | null) {
  const u: Record<string, unknown> = {};
  if (S(r.finish).trim()) u.finish = S(r.finish).trim();
  if (Number(r.sqft) > 0) u.sqft_per_box = Number(r.sqft);
  if (S(r.notes).trim()) u.notes = S(r.notes).trim();
  if (url) u.photo_url = url;
  if (Object.keys(u).length) await SB.from("ws_items").update(u).eq("code", code);
  if (Number(r.pcs) > 0) await SB.from("ws_items").update({ pcs_per_box: Number(r.pcs) }).eq("code", code).is("pcs_per_box", null);
}
async function zivaPicImport(rows: PicRow[]) {
  const items = await picItems(); const out = { matched: 0, had: 0, pending: 0, attrs: 0, names: [] as string[] };
  const pend = await picPendingGet(); let pendDirty = false;
  for (const r of rows) {
    const name = S(r.name).trim(); if (!name) continue;
    const it = picMatch(name, items);
    if (it) {
      let url: string | null = null;
      if (r.b64) { if (it.photo) out.had++; else { url = await picStore("items/" + it.code.replace(/[^A-Za-z0-9_-]+/g, "_") + ".jpg", r.b64, S(r.mime)); it.photo = url; out.matched++; } }
      await picApplyAttrs(it.code, r, url); out.attrs++;
    } else if (r.b64) {
      const slug = name.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 80) + "_" + Date.now().toString(36);
      const url = await picStore("import/" + slug + ".jpg", r.b64, S(r.mime));
      pend.push({ name, url, finish: S(r.finish), sqft: S(r.sqft), pcs: S(r.pcs), notes: S(r.notes), at: nowIST() }); pendDirty = true; out.pending++; out.names.push(name);
    } else { out.names.push(name); }
  }
  if (pendDirty) await picPendingSet(pend);
  memSet("zstock", undefined, 0);
  return out;
}
// Admin/item.edit: pending photo → item
async function wsPhotoPendingSet(ix: number, code: string, by: string) {
  const pend = await picPendingGet(); const p = pend[ix]; if (!p) throw new Error("Pending entry nahi mila (refresh karo)");
  if (code) {
    const { data: it } = await SB.from("ws_items").select("code").eq("code", code).maybeSingle(); if (!it) throw new Error("Item nahi mila");
    const src = decodeURIComponent(p.url.split("/" + PHOTO_BUCKET + "/")[1] || "").split("?")[0];
    const dst = "items/" + code.replace(/[^A-Za-z0-9_-]+/g, "_") + ".jpg";
    const { data: blob, error } = await SB.storage.from(PHOTO_BUCKET).download(src); if (error || !blob) throw new Error("Import file nahi mili");
    const bin = new Uint8Array(await blob.arrayBuffer());
    const { error: e2 } = await SB.storage.from(PHOTO_BUCKET).upload(dst, bin, { contentType: "image/jpeg", upsert: true, cacheControl: "31536000" }); if (e2) throw new Error(e2.message);
    const url = SB.storage.from(PHOTO_BUCKET).getPublicUrl(dst).data.publicUrl + "?v=" + Date.now().toString(36);
    await picApplyAttrs(code, p, url);
    await SB.storage.from(PHOTO_BUCKET).remove([src]);
    try { await accessLog(by, by, "", "item-photo", code + " from import " + p.name, 1); } catch { /* */ }
  } else { const src = decodeURIComponent(p.url.split("/" + PHOTO_BUCKET + "/")[1] || "").split("?")[0]; await SB.storage.from(PHOTO_BUCKET).remove([src]); }
  pend.splice(ix, 1); await picPendingSet(pend); memSet("picitems", undefined, 0); return { n: pend.length };
}
// ===== v122: B2B native =====
const B2B_HDR: Record<string, string[]> = {
  Visits: ["VisitID", "Date", "DealerName", "MA", "PlanComments", "Status", "Review", "NextAction", "NextFollowupDate", "HelpRequired", "Reason", "DoneAt", "CreatedBy", "CreatedAt"],
  Sampling: ["SampID", "Date", "DealerName", "MA", "SamplesList", "Charges", "Comments", "TimeCommitDays", "Mode", "Status", "ApprovedBy", "ApprovedAt", "ListGivenBy", "ListGivenAt", "ReadyBy", "ReadyAt", "RTDBy", "RTDAt", "DispatchedBy", "DispatchedAt", "CreatedAt", "SheetItems", "SheetCreatedBy", "SheetCreatedAt", "SheetComments", "PartyCode"],
  DealerReturns: ["DRID", "Date", "DealerName", "ItemsList", "Comments", "PostedBy", "CreatedAt"],
  DealerList: ["Name", "Beat", "Potential", "Phone", "Notes", "CreatedBy", "CreatedAt"],
  beats: ["Beats"], SampleSheet: ["Company", "DesignName", "Rate"],
};
function b2bTab(t: string) { if (!B2B_HDR[t]) throw new Error("Unknown B2B tab: " + t); return "B2B_" + t; }
async function b2bVals(t: string): Promise<unknown[][]> { const hdr = B2B_HDR[t]; const rows = await selectAllRows("B2B_" + t); const out: unknown[][] = [hdr.slice()]; rows.forEach((r) => out.push(padRow(r.vals as unknown[], hdr.length))); return out; }
async function b2bRead() {
  const [visits, sampling, dreturns, dealers, beats, samplesheet] = await Promise.all([b2bVals("Visits"), b2bVals("Sampling"), b2bVals("DealerReturns"), b2bVals("DealerList"), b2bVals("beats"), b2bVals("SampleSheet")]);
  return { visits, sampling, dreturns, dealers, beats, samplesheet };
}
async function b2bAddDealer(name: string, beat: string, potential: string, phone: string, by: string) {
  name = name.trim(); beat = beat.trim().toUpperCase(); potential = potential.trim().toUpperCase();
  if (!name) throw new Error("Dealer name missing"); if (!beat) throw new Error("Beat missing");
  if (potential.length !== 1 || "ABCD".indexOf(potential) < 0) throw new Error("Potential A/B/C/D mein se chuno");
  const dl = await selectAllRows("B2B_DealerList");
  if (dl.some((r) => S((r.vals as unknown[])[0]).trim().toLowerCase() === name.toLowerCase())) throw new Error('Dealer "' + name + '" pehle se list mein hai');
  await appendSimple("B2B_DealerList", [[name, beat, potential, phone.trim(), "", by, nowIST()]]);
  const bt = await selectAllRows("B2B_beats"); let newBeat = false;
  if (!bt.some((r) => S((r.vals as unknown[])[0]).trim().toUpperCase() === beat)) { await appendSimple("B2B_beats", [[beat]]); newBeat = true; }
  return { ok: true, newBeat };
}
async function saveTaskFile(dataUrl: string, filename: string) {
  if (!dataUrl || dataUrl.indexOf(",") < 0) return { url: "" };
  return { url: await storageSave("task-attachments", filename || "file", dataUrl) };
}
async function saveAttendance(rec: Record<string, unknown>, imgB64: string) {
  const decoy = (await getProp("DECOY_MODE")) === "1";
  const tab = decoy ? "Decoy_Attendance" : "Attendance";
  if (decoy) await decoyNoteWrite("Attendance", S(rec.Name) + " " + S(rec.Type) + " " + S(rec.Date));
  const { data } = await SB.from("erp_rows").select("vals").eq("tab", tab).order("rid", { ascending: false }).limit(400);
  for (const r of (data || [])) {
    const v = r.vals as unknown[];
    if (low(v[2]) === low(rec.Username) && S(v[3]).slice(0, 10) === S(rec.Date).slice(0, 10) && S(v[5]) === S(rec.Type)) {
      throw new Error("Aaj ki " + S(rec.Type) + " attendance already marked hai");
    }
  }
  let url = "";
  if (imgB64 && imgB64.indexOf(",") > -1) {
    url = await storageSave("attendance-selfies", S(rec.Name) + "_" + S(rec.Date) + "_" + S(rec.Type) + ".jpg", imgB64);
  }
  await appendRowDB(tab, [rec.AttID, rec.Name, rec.Username, rec.Date, rec.Time, rec.Type, rec.Lat, rec.Lng, rec.DistanceM, url, rec.LateBy, rec.Timestamp]);
  return { url };
}

// ---------- Gemini slip reader ----------
async function aiReadSlip(dataUrl: string) {
  const key = await getProp("GEMINI_KEY");
  if (!key) throw new Error("AI setup pending: kv table mein GEMINI_KEY add karo (free key: aistudio.google.com/apikey)");
  const mime = dataUrl.substring(5, dataUrl.indexOf(";"));
  const b64 = dataUrl.split(",")[1];
  const prompt = 'You are reading a photo of a tile-shop sales slip (may be handwritten, Hindi or English or mixed). Extract whatever is present and return STRICT JSON only, no markdown, with exactly these keys: {"customer_name":"","phone":"","address":"","cartage":0,"unloading":0,"discount":0,"items":[{"name":"","qty":0,"price":0}]}. Rules: numbers must be plain numbers (no commas or currency symbols); if a field is not visible use empty string or 0; item name exactly as written on the slip; qty and price per item if written (price is per-unit rate, not amount). Phone must be digits only.';
  const body = {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime || "image/jpeg", data: b64 } }] }],
    generationConfig: { response_mime_type: "application/json", temperature: 0 },
  };
  const MODELS = ["gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-flash-latest"];
  let lastErr = "";
  for (const model of MODELS) {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + key, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (res.status === 200) {
      const txt = j.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!txt) throw new Error("AI returned no answer — try again");
      return JSON.parse(txt);
    }
    lastErr = j.error?.message || String(res.status);
    if (res.status !== 429 && res.status !== 404) break;
  }
  throw new Error("AI error: " + lastErr.split(".")[0] + " — thodi der baad try karo, ya key check karo.");
}

// ---------- stock replace ----------
async function replaceStock(rows: unknown[][], by: string) {
  if (!rows || !rows.length) throw new Error("File mein koi item nahi mila");
  const data: unknown[][] = [];
  for (const r of rows) {
    const n = S(r[0]).trim();
    if (!n) continue;
    data.push([n, r[1] == null ? "" : r[1], S(r[2])]);
  }
  if (!data.length) throw new Error("File mein koi valid item nahi mila");
  const ts = nowIST();
  const { error } = await SB.rpc("erp_replace_tab", { p_tab: "Stock", p_headers: HEADERS.Stock, p_rows: data, p_mode: "replace" });
  if (error) throw new Error(error.message);
  await SB.rpc("erp_replace_tab", { p_tab: "StockMeta", p_headers: HEADERS.StockMeta, p_rows: [[ts, S(by)]], p_mode: "replace" });
  return { count: data.length, at: ts };
}

// ---------- scheduler (OwnerTasks) ----------
async function readSched() {
  const r = await tabReadWithRids("OwnerTasks", false);
  return r.values;
}
async function appendSched(row: unknown[]) {
  const res = await appendRowDB("OwnerTasks", row);
  return { id: res.id };
}
async function updateSched(id: string, changes: Record<string, unknown>) {
  const rid = await findRidById("OwnerTasks", id);
  return await updateCellsDB("OwnerTasks", rid, changes, String(id));
}

// ---------- WHOLESALE (proper tables; Admin-only v1) ----------
// v75: voucher date rule — Admin: koi bhi date; baaki: sirf aaj ya kal (IST) issue, aur sirf aaj/future wale voucher edit
function wsDateOk(d: string): boolean { const t = todayIST(); const tm = new Date(Date.parse(t + "T00:00:00Z") + 86400000).toISOString().slice(0, 10); return d === t || d === tm; }
function wsGuardCreateDate(ur: { role: string }, v: Record<string, unknown>) {
  if (isAdminRole(ur.role)) return;
  const d = S(v.vdate || "").slice(0, 10) || todayIST();
  if (!wsDateOk(d)) throw new Error("Voucher sirf aaj ya kal ki date ka ban sakta hai (" + d + " nahi) — purani date ke liye Admin se kaho");
}
async function wsGuardEditDate(ur: { role: string }, vno: string, v: Record<string, unknown>) {
  if (isAdminRole(ur.role)) return;
  const { data } = await SB.from("ws_vouchers").select("vdate,vtype").eq("vno", vno).maybeSingle();
  if (S(data?.vtype) === "HOLD" && /dispatch|crm/i.test(ur.role)) return; // v109: Dispatch Manager / CRM — Sales Order kisi bhi date ka edit
  if (S(data?.vtype) === "PURCHASE" && /purchase/i.test(ur.role)) { const nd0 = S(v.vdate || "").slice(0, 10); if (nd0 && nd0 > todayIST()) throw new Error("Future date nahi"); return; } // v123: Purchase Manager — purchase voucher kisi bhi date ka edit
  const old = S(data?.vdate || "").slice(0, 10);
  if (old && old < todayIST()) throw new Error("Purani date (" + old + ") ka voucher edit nahi kar sakte — sirf Admin");
  const nd = S(v.vdate || "").slice(0, 10);
  if (nd && !wsDateOk(nd)) throw new Error("Date sirf aaj ya kal ki rakh sakte ho (" + nd + " nahi)");
}
async function wsRpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await SB.rpc(name, args);
  if (error) throw new Error(error.message.replace(/^[^:]*: /, ""));
  return data;
}
async function wsSel(table: string, order = "created_at", limit = 2000): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let from = 0;
  while (out.length < limit) {
    const ch = Math.min(1000, limit - out.length);
    const { data, error } = await SB.from(table).select("*").order(order, { ascending: true }).range(from, from + ch - 1);
    if (error) throw new Error(error.message);
    out.push(...(data || []) as Record<string, unknown>[]);
    if (!data || data.length < ch) break;
    from += data.length;
  }
  return out;
}
async function wsBootstrap() {
  const [cats, items, parties, whs, recent, stock, balances] = await Promise.all([
    wsSel("ws_categories"), wsSel("ws_items", "code", 5000), wsSel("ws_parties", "code", 5000), wsSel("ws_warehouses"),
    wsRpc("ws_recent", { p_vlimit: 400, p_plimit: 300 }), wsRpc("ws_stock", {}), wsRpc("ws_party_balances", {}),
  ]);
  const r = recent as Record<string, unknown>;
  return { cats, items, parties, whs, vouchers: r.vouchers, payments: r.payments, expenses: r.expenses, stock, balances, srv: SERVER_BUILD };
}
const WS_MASTER: Record<string, { table: string; prefix: string }> = {
  cat: { table: "ws_categories", prefix: "CAT" },
  item: { table: "ws_items", prefix: "ITM" },
  party: { table: "ws_parties", prefix: "PTY" },
  wh: { table: "ws_warehouses", prefix: "WH" },
};
async function wsMasterSave(kind: string, obj: Record<string, unknown>, by: string) {
  const m = WS_MASTER[kind];
  if (!m) throw new Error("Master kind galat: " + kind);
  const name = S(obj.name).trim();
  if (!name) throw new Error("Naam likhna zaroori hai");
  if (kind === "item" && !S(obj.category_code)) throw new Error("Category chunna zaroori hai");
  if (kind === "party") {
    if (!S(obj.phone).trim()) throw new Error("Phone zaroori hai");
    if (S(obj.credit) === "Yes" && (!Number(obj.credit_days) || !Number(obj.credit_limit))) {
      throw new Error("Credit Yes hai to Credit days aur Credit limit dono bharna zaroori hai");
    }
  }
  const row: Record<string, unknown> = { ...obj, name };
  delete row._new;
  let code = S(obj.code);
  if (!code) {
    code = (await wsRpc("ws_next_no", { p_prefix: m.prefix })) as string;
    row.code = code; row.created_by = by;
    const { error } = await SB.from(m.table).insert(row);
    if (error) throw new Error(/duplicate key.*name/i.test(error.message) ? "Is naam ka record pehle se hai" : error.message);
  } else {
    delete row.created_by; delete row.created_at;
    const { error } = await SB.from(m.table).update(row).eq("code", code);
    if (error) throw new Error(/duplicate key.*name/i.test(error.message) ? "Is naam ka record pehle se hai" : error.message);
  }
  return { code };
}
async function wsPaySave(obj: Record<string, unknown>, by: string) {
  if (!S(obj.party_code)) throw new Error("Party chuno");
  if (!(Number(obj.amount) > 0)) throw new Error("Amount sahi nahi");
  const { data: pt } = await SB.from("ws_parties").select("name").eq("code", S(obj.party_code)).maybeSingle();
  if (!pt) throw new Error("Party nahi mili");
  const pno = (await wsRpc("ws_next_no", { p_prefix: "WP" })) as string;
  const { error } = await SB.from("ws_payments").insert({
    pno, pdate: S(obj.pdate) || todayIST(), party_code: S(obj.party_code), party_name: S(pt.name),
    amount: Number(obj.amount), direction: S(obj.direction) === "OUT" ? "OUT" : "IN",
    source: S(obj.source) || "Cash", notes: S(obj.notes), created_by: by,
  });
  if (error) throw new Error(error.message);
  return { pno };
}
async function wsExpSave(obj: Record<string, unknown>, by: string) {
  if (!(Number(obj.amount) > 0)) throw new Error("Amount sahi nahi");
  if (!S(obj.category).trim()) throw new Error("Category/head likhna zaroori hai");
  const eno = (await wsRpc("ws_next_no", { p_prefix: "WE" })) as string;
  const { error } = await SB.from("ws_expenses").insert({
    eno, edate: S(obj.edate) || todayIST(), amount: Number(obj.amount), category: S(obj.category).trim(),
    detail: S(obj.detail), source: S(obj.source) || "Cash", notes: S(obj.notes), created_by: by,
  });
  if (error) throw new Error(error.message);
  return { eno };
}
// v87: Admin edit of payment / expense row (whitelisted cols), ws_audit mein before→after
async function wsRowEdit(table: string, keyCol: string, key: string, obj: Record<string, unknown>, cols: string[], by: string) {
  const { data: old } = await SB.from(table).select("*").eq(keyCol, key).maybeSingle();
  if (!old) throw new Error("Entry nahi mili: " + key);
  if (S(old.status) !== "Active") throw new Error("Cancelled entry edit nahi hoti");
  const upd: Record<string, unknown> = {};
  for (const c of cols) { if (obj[c] !== undefined && obj[c] !== null) upd[c] = obj[c]; }
  if (upd.amount !== undefined && !(Number(upd.amount) > 0)) throw new Error("Amount sahi nahi");
  if (upd.party_code !== undefined) {
    const { data: pt } = await SB.from("ws_parties").select("name").eq("code", S(upd.party_code)).maybeSingle();
    if (!pt) throw new Error("Party nahi mili"); upd.party_name = pt.name;
  }
  if (upd.direction !== undefined && !["IN","OUT","REBATE"].includes(S(upd.direction))) throw new Error("Direction galat");
  if (table === "ws_expenses" && upd.category !== undefined && !S(upd.category).trim()) throw new Error("Category khali");
  if (!Object.keys(upd).length) throw new Error("Kuch badla nahi");
  const { error } = await SB.from(table).update(upd).eq(keyCol, key);
  if (error) throw new Error(error.message);
  const diff = Object.keys(upd).filter((k) => S(old[k]) !== S(upd[k])).map((k) => k + ": " + S(old[k]) + " → " + S(upd[k])).join(" · ");
  await SB.from("ws_audit").insert({ by_: by, kind: table === "ws_payments" ? "pay-edit" : "exp-edit", ref: key, note: diff.slice(0, 500) });
  return { key, changed: diff };
}
async function wsRowCancel(table: string, keyCol: string, key: string, by: string) {
  const { error } = await SB.from(table).update({ status: "Cancelled" }).eq(keyCol, key).eq("status", "Active");
  if (error) throw new Error(error.message);
  return true;
}

// ---------- impersonate ----------
async function impersonate(target: string, ctx: Ctx) {
  const t = low(target); if (!t) throw new Error("User chuno");
  const rows = await usersRows(); let found = false;
  for (let i = 1; i < rows.length; i++) { if (low(rows[i][2]) === t) { found = true; break; } }
  if (!found) throw new Error("User nahi mila: " + t);
  const tok = crypto.randomUUID();
  await setProp("imp_" + t, JSON.stringify({ t: tok, at: Date.now(), by: ctx.u }));
  const ur = await userRec(ctx.u);
  try { await accessLog(ctx.u, ur.name, ur.role, "impersonate", "login as " + t, 1); } catch (_) { /* */ }
  const tur = await userRec(t); const wsp = await wsPermsOf(tur, t); // target user ke rights (Admin ke nahi)
  return { token: tok, all: await readAll(null, { u: t, t: tok }, false, { u: t, imp: ctx.u }), wsTabs: wsp.tabs };
}
async function impersonateEnd(target: string) {
  await delProp("imp_" + low(target));
  return true;
}

// ---------- v90: wholesale DECOY (kill mode) — deterministic dummy data; writes swallowed ----------
function dRng(seed: number) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; }; }
function dDate(daysAgo: number) { const d = new Date(Date.now() + 330 * 60000); d.setUTCDate(d.getUTCDate() - daysAgo); return d.toISOString().slice(0, 10); }
function decoyWsData() {
  const r = dRng(20261220);
  const catN = ["2X2 GVT", "2X4 GVT", "12X24 WALL", "12X18 WALL", "16X16 FLOOR", "4X6 SLAB", "ADHESIVE", "SANITARY"];
  const cats = catN.map((n, i) => ({ code: "CAT" + String(i + 1).padStart(3, "0"), name: n, status: "Active", pcs_per_box: [4, 2, 5, 6, 4, 1, 1, 1][i] }));
  const adj = ["ROYAL", "CLASSIC", "ONYX", "PEARL", "SILVER", "GOLDEN", "COTTON", "SAND", "FOREST", "OCEAN", "IVORY", "SMOKE"], col = ["CREMA", "GREY", "BEIGE", "WHITE", "BROWN", "BLACK", "BLUE", "NATURAL"];
  const items: Record<string, unknown>[] = [];
  for (let i = 0; i < 64; i++) { const c = cats[i % cats.length]; const nm = (c.name.split(" ")[0]) + " " + adj[i % adj.length] + " " + col[(i * 7) % col.length] + (i % 5 === 0 ? " LT" : i % 7 === 0 ? " DK" : "");
    const pp = Math.round(180 + r() * 900); items.push({ code: "ITM" + String(i + 1).padStart(4, "0"), name: nm, category_code: c.code, sp1: pp + 60, sp2: pp + 40, purchase_price: pp, status: "Active", special: false, unit: c.name === "ADHESIVE" ? "Bags" : "Box", pcs_per_box: null, review: false, created_by: "system", created_at: dDate(200) + "T10:00:00" }); }
  const pn = ["Shree Ram Traders", "Guru Nanak Ceramics", "New Punjab Sanitary", "Balaji Tiles House", "Jai Mata Di Marbles", "Modern Bath Studio", "Sai Kripa Tiles", "Ganpati Sanitation", "Lucky Ceramics", "Royal Tile Point", "Om Shanti Traders", "Dhillon Building Mart", "Bhagat Tiles", "Sunrise Sanitary", "Khalsa Hardware", "Apex Ceramic World", "Sharma Tile Depot", "Verma Bath Gallery", "Mahavir Traders", "Unique Tiles & Marbles", "Ambey Sanitary", "Shivam Ceramics", "Gill Tiles", "Deep Sanitary Store", "Bansal Branch Store"];
  const parties = pn.map((n, i) => ({ code: "P" + String(1001 + i), name: n, phone: "98" + String(10000000 + Math.floor(r() * 89999999)), ptype: i % 9 === 8 ? "SUPPLIER" : "CUSTOMER", credit: 0, price_list: i % 3 ? "P1" : "P2", opening_balance: Math.round(r() * 80000) - 20000, status: "Active" }));
  const whs = [{ code: "WH0001", name: "Main Godown", status: "Active" }, { code: "WH0002", name: "Godown 2", status: "Active" }];
  const vouchers: Record<string, unknown>[] = []; let sv = 1200, sr = 40, pv = 310, ho = 95;
  for (let d = 28; d >= 0; d--) {
    const n = 1 + Math.floor(r() * 4);
    for (let k = 0; k < n; k++) {
      const t = r(); const vt = t < 0.72 ? "SALE" : t < 0.8 ? "SRETURN" : t < 0.9 ? "PURCHASE" : "HOLD";
      const p = vt === "PURCHASE" ? parties[8] : parties[Math.floor(r() * 24)];
      const its: Record<string, unknown>[] = []; let tot = 0; const ni = 1 + Math.floor(r() * 4);
      for (let j = 0; j < ni; j++) { const it = items[Math.floor(r() * items.length)]; const q = 2 + Math.floor(r() * 30); const pr = vt === "PURCHASE" ? Number(it.purchase_price) : Number(it.sp1); its.push({ item_code: it.code, item_name: it.name, warehouse_code: "WH0001", batch: "B" + (10 + Math.floor(r() * 9)), qty: q, price: pr, amount: q * pr, unit: it.unit, retail_price: Number(it.sp1) + 80, narration: "", pcs: null }); tot += q * pr; }
      const cart = vt === "SALE" && r() < 0.4 ? 300 : 0; const gt = Math.round(tot + cart);
      const vno = vt === "SALE" ? "SV" + String(sv++).padStart(4, "0") : vt === "SRETURN" ? "SR" + String(sr++).padStart(4, "0") : vt === "PURCHASE" ? "PV" + String(pv++).padStart(4, "0") : "HO" + String(ho++).padStart(4, "0");
      vouchers.push({ vno, vtype: vt, vdate: dDate(d), party_code: p.code, party_name: p.name, cartage: cart, unloading: 0, items_total: tot, grand_total: gt, round_off: gt - tot - cart, disc_pct: 0, disc_amt: 0, delivery_address: "", delivery_phone: "", driver: ["Gurpreet", "Sonu", "Raju", ""][Math.floor(r() * 4)], notes: "", status: vt === "HOLD" ? "Open" : "Active", created_by: ["Piyush", "Arun", "Sudesh"][Math.floor(r() * 3)], created_at: dDate(d) + "T" + String(9 + Math.floor(r() * 9)).padStart(2, "0") + ":" + String(Math.floor(r() * 60)).padStart(2, "0") + ":00", dispatch_status: vt === "SALE" ? (d > 1 ? "Dispatched" : "Pending") : "", so_tag: vt === "HOLD" ? "Pending" : "", delivery_type: "Delivery", src_est: "", customer_name: "", customer_phone: "", items: its });
    }
  }
  const payments: Record<string, unknown>[] = []; let wp = 700;
  for (let d = 28; d >= 0; d--) { const n = Math.floor(r() * 3); for (let k = 0; k < n; k++) { const p = parties[Math.floor(r() * 24)]; const src = ["Cash", "Cash", "NEFT BSC", "GPay Others", "Cheque"][Math.floor(r() * 5)];
    payments.push({ pno: "WP" + String(wp++).padStart(4, "0"), pdate: dDate(d), party_code: p.code, party_name: p.name, amount: Math.round((2000 + r() * 48000) / 100) * 100, direction: r() < 0.9 ? "IN" : "OUT", source: src, source_detail: src === "Cheque" ? String(100000 + Math.floor(r() * 899999)) : "", notes: "", status: "Active", check_status: src === "Cheque" && d < 3 ? "Pending" : "Approved", created_by: ["Piyush", "Jaspreet"][Math.floor(r() * 2)], created_at: dDate(d) + "T12:00:00" }); } }
  const expenses: Record<string, unknown>[] = []; let we = 400; const heads = ["Cartage", "Vehicle Repair", "Tea / Refreshment", "Salary", "Stationery", "Loading", "Diesel", "Office Misc"];
  for (let d = 28; d >= 0; d--) { const n = Math.floor(r() * 2.4); for (let k = 0; k < n; k++) { expenses.push({ eno: "WE" + String(we++).padStart(4, "0"), edate: dDate(d), amount: Math.round(100 + r() * 2900), category: heads[Math.floor(r() * heads.length)], detail: "", source: r() < 0.85 ? "Cash" : "GPay", notes: "", status: "Active", created_by: "Piyush", created_at: dDate(d) + "T17:00:00" }); } }
  const stock: Record<string, unknown>[] = []; items.forEach((it, i) => { const nb = 1 + (i % 3); for (let b = 0; b < nb; b++) stock.push({ item_code: it.code, warehouse_code: b === 2 ? "WH0002" : "WH0001", batch: "B" + (11 + b), qty: Math.round(r() * 120) }); });
  const balances = parties.map((p) => ({ code: p.code, balance: Number(p.opening_balance) + vouchers.filter((v) => v.party_code === p.code && v.vtype === "SALE").reduce((a, v) => a + Number(v.grand_total), 0) - payments.filter((x) => x.party_code === p.code && x.direction === "IN").reduce((a, x) => a + Number(x.amount), 0) }));
  return { cats, items, parties, whs, vouchers, payments, expenses, stock, balances };
}
let _decoyWsCache: ReturnType<typeof decoyWsData> | null = null;
async function decoyWs(fn: string, args: unknown[], ctx: Ctx): Promise<unknown> {
  const D = _decoyWsCache || (_decoyWsCache = decoyWsData());
  const ur = await userRec(ctx.u); const perms = await wsPermsOf(ur, ctx.u);
  const hhmm = (s: unknown) => S(s).slice(11, 16);
  switch (fn) {
    case "wsBootstrap": return { ...D, srv: SERVER_BUILD, perms, me: ctx.u, items: isAdminRole(ur.role) ? D.items : D.items.map((i) => ({ ...i, purchase_price: null })) };
    case "estWsItems": return D.items.map((i) => ({ code: i.code, name: i.name, cat: i.category_code, sp1: i.sp1, sp2: i.sp2, special: false, unit: i.unit, review: false, ppb: 4 }));
    case "wsPartiesLite": return D.parties.map((p) => ({ code: p.code, name: p.name, ptype: p.ptype }));
    case "estWsCats": return D.cats.map((c) => ({ code: c.code, name: c.name, ppb: c.pcs_per_box }));
    case "estWsStockLite": return { cats: D.cats, whs: D.whs, stock: D.stock, items: D.items.map((i) => ({ code: i.code, name: i.name, category_code: i.category_code, unit: i.unit, status: "Active" })), parties: [], vouchers: [], payments: [], expenses: [], balances: [], perms: { tabs: ["stock"], rights: [] }, lite: true };
    case "estWsSoInfo": return [];
    case "wsCashbookRange": { const from = S(args?.[0]), to = S(args?.[1]);
      const entries = [...D.payments.filter((p) => p.source === "Cash" && S(p.pdate) >= from && S(p.pdate) <= to).map((p) => ({ d: p.pdate, t: hhmm(p.created_at), kind: p.direction, who: p.party_name, detail: p.notes, by: p.created_by, amount: p.amount, ref: p.pno, src: "ws_pay" })),
        ...D.expenses.filter((e) => e.source === "Cash" && S(e.edate) >= from && S(e.edate) <= to).map((e) => ({ d: e.edate, t: hhmm(e.created_at), kind: "OUT", who: e.category, detail: e.detail, by: e.created_by, amount: e.amount, ref: e.eno, src: "ws_exp" }))].sort((a, b) => S(a.d).localeCompare(S(b.d)) || S(a.t).localeCompare(S(b.t)));
      const bank = [...D.payments.filter((p) => p.source !== "Cash" && S(p.pdate) >= from && S(p.pdate) <= to).map((p) => ({ d: p.pdate, t: hhmm(p.created_at), kind: p.direction, who: p.party_name, source: p.source, detail: p.source_detail, by: p.created_by, amount: p.amount, ref: p.pno, check: p.check_status, src: "ws_pay" })),
        ...D.expenses.filter((e) => e.source !== "Cash" && S(e.edate) >= from && S(e.edate) <= to).map((e) => ({ d: e.edate, t: hhmm(e.created_at), kind: "OUT", who: e.category, source: e.source, detail: e.detail, by: e.created_by, amount: e.amount, ref: e.eno, check: "Approved", src: "ws_exp" }))];
      return { from, to, opening_at_from: 48250, open_from: dDate(60), entries, bank, openings: [{ date: dDate(60), amount: 48250, by: "Admin" }] }; }
    case "wsCashbook": return await decoyWs("wsCashbookRange", [args?.[0], args?.[0]], ctx);
    case "wsPartyLedger": { const pc = S(args?.[0]);
      return [...D.vouchers.filter((v) => v.party_code === pc && v.status === "Active" && ["SALE", "SRETURN", "PURCHASE"].includes(S(v.vtype))).map((v) => ({ ref: v.vno, kind: v.vtype, d: v.vdate, amt: v.grand_total, source: "", notes: "", created_at: v.created_at, check_status: "Approved", delta: v.vtype === "SALE" ? Number(v.grand_total) : -Number(v.grand_total), marked: false })),
        ...D.payments.filter((p) => p.party_code === pc).map((p) => ({ ref: p.pno, kind: p.direction === "IN" ? "RECEIPT" : "PAYMENT", d: p.pdate, amt: p.amount, source: p.source, notes: "", created_at: p.created_at, check_status: p.check_status, delta: p.check_status !== "Approved" ? 0 : (p.direction === "IN" ? -Number(p.amount) : Number(p.amount)), marked: false }))].sort((a, b) => S(a.d).localeCompare(S(b.d))); }
    case "wsItemLedger": { const ic = S(args?.[0]); const out: unknown[] = [];
      D.vouchers.forEach((v) => (v.items as Record<string, unknown>[]).forEach((i) => { if (i.item_code === ic) out.push({ vno: v.vno, vtype: v.vtype, vdate: v.vdate, party_name: v.party_name, status: v.status, created_at: v.created_at, notes: "", warehouse_code: i.warehouse_code, batch: i.batch, qty: i.qty, price: i.price, delta: v.vtype === "SALE" || (v.vtype === "HOLD") ? -Number(i.qty) : Number(i.qty) }); }));
      out.unshift({ vno: "OP0001", vtype: "OPENING", vdate: dDate(60), party_name: "", status: "Active", created_at: dDate(60) + "T09:00:00", notes: "", warehouse_code: "WH0001", batch: "B11", qty: 120, price: 0, delta: 120 }); return out; }
    case "wsExpCats": return ["Cartage", "Vehicle Repair", "Tea / Refreshment", "Salary", "Stationery", "Loading", "Diesel", "Office Misc"].map((n) => ({ name: n }));
    case "wsLists": return { VEHICLE: ["PB10 AB 1234", "PB10 CD 5678"], SALARY: ["Gurpreet", "Sonu", "Raju"], AUTO: ["Sachin", "Anil"] };
    case "wsExpSummary": return [];
    case "wsPoList": case "wsTripList": case "wsReadyList": case "wsSampMapAll": case "wsItemUsage": case "wsPermsList": case "wsPhotoPending": return [];
    case "wsPicSend": return { sent: 0, skipped: 0 };
    case "wsGpayReport": return [];
    case "wsVoucherGet": return null; case "wsVouchersRange": return []; case "wsPartyVouchers": return []; case "wsCancelReqs": return []; case "wsCancelDecide": return { ok: true };
    case "wsAnalytics": return { dealers: [], lines: [], months: [], dow: [], by_user: [], dormant: [], receipts_in: 0, payments_out: 0, outstanding: 0 };
    case "wsIms": return []; case "wsImsSet": case "wsImsAdc": case "wsImsSnapshot": case "wsDeadSet": return { n: 0 };
    case "wsPermsAll": return {};
    case "wsSoInfo": case "wsPoInfo": return null;
  }
  // koi bhi write / baaki: success dikhao, kuch mat karo
  const dec = (prefix: string) => prefix + String(1000 + Math.floor(Math.random() * 8999));
  try { await decoyNoteWrite("WS:" + fn, JSON.stringify(args || []).slice(0, 160), ctx.u); } catch (_) { /* */ }
  if (fn === "wsVoucher" || fn === "wsEdit" || fn === "wsHoldConvert") { const vt = S((args?.[fn === "wsVoucher" ? 0 : 1] as Record<string, unknown>)?.vtype || "SALE"); return { vno: dec(vt === "PURCHASE" ? "PV" : vt === "SRETURN" ? "SR" : vt === "HOLD" ? "HO" : "SV"), items_total: 0, grand_total: 0 }; }
  if (fn === "wsPay") return { pno: dec("WP") };
  if (fn === "wsExp") return { eno: dec("WE") };
  if (fn === "wsJournal") return { jno: dec("JV") };
  if (fn === "estWsSo" || fn === "sampWsSo") return { vno: dec("HO"), grand_total: 0 };
  if (fn === "estWsSpecial") return { code: dec("ITM"), name: S(args?.[0]) };
  return { ok: true };
}

// ---------- v92: Ziva STOCK — wholesale stock batchwise (GET ?fn=zstock&key=ZIVA_KEY&q=...) ----------
function zNorm(t: string) { return S(t).toLowerCase().replace(/(\d)\s*[x×*]\s*(\d)/g, "$1x$2").replace(/(\d)\s*(ft|feet|')/g, "$1ft").replace(/[^a-z0-9]+/g, " ").trim(); }
function zLev1(a: string, b: string) { if (a === b) return true; const la = a.length, lb = b.length; if (Math.abs(la - lb) > 1) return false; let i = 0, j = 0, ed = 0; while (i < la && j < lb) { if (a[i] === b[j]) { i++; j++; continue; } if (++ed > 1) return false; if (la > lb) i++; else if (lb > la) j++; else { i++; j++; } } return ed + (la - i) + (lb - j) <= 1; }
function zScore(q: string, name: string, code: string) {
  const nq = zNorm(q); if (!nq) return 0; const nn = zNorm(name), nc = S(code).toLowerCase(); const hay = nn + " " + nc; const nw = nn.split(" ");
  let sc = 0; for (const w of nq.split(" ")) { if (!w) continue; if (nw.includes(w) || nc === w) { sc += 3; continue; } if (hay.includes(w)) { sc += 2; continue; } if (w.length >= 3 && nw.some((x) => x.startsWith(w))) { sc += 1.5; continue; } if (w.length >= 4 && nw.some((x) => x.length >= 4 && zLev1(w, x))) { sc += 1; continue; } return 0; }
  if (nn === nq) sc += 20; else if (nn.startsWith(nq)) sc += 5; return sc;
}
async function zivaStock(q: string, limit = 8) {
  let D = memGet("zstock") as { items: Record<string, unknown>[]; stock: Record<string, unknown>[]; whs: Record<string, unknown>[] } | undefined;
  if (!D) {
    const [items, stock, whs, cats] = await Promise.all([wsSel("ws_items", "code", 5000), wsRpc("ws_stock", {}) as Promise<Record<string, unknown>[]>, wsSel("ws_warehouses"), wsSel("ws_categories")]);
    const cn: Record<string, string> = {}; (cats as Record<string, unknown>[]).forEach((c) => { cn[S(c.code)] = S(c.name); });
    D = { items: (items as Record<string, unknown>[]).filter((i) => S(i.status) !== "Inactive").map((i) => ({ ...i, cat: cn[S(i.category_code)] || "" })), stock: stock || [], whs: whs as Record<string, unknown>[] }; memSet("zstock", D, 60000);
  }
  const hits = D.items.map((i) => [zScore(q, S(i.name), S(i.code)), i] as [number, Record<string, unknown>]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0] || S(a[1].name).localeCompare(S(b[1].name))).slice(0, limit).map((x) => x[1]);
  const whName = (c: string) => S((D!.whs.find((w) => w.code === c) || {}).name || c);
  return hits.map((i) => {
    const lines = D!.stock.filter((st) => st.item_code === i.code && Math.abs(Number(st.qty)) > 0.0001).map((st) => ({ wh: whName(S(st.warehouse_code)), batch: S(st.batch) || "(no batch)", qty: Math.round(Number(st.qty) * 100) / 100 })).sort((a, b) => a.wh.localeCompare(b.wh) || a.batch.localeCompare(b.batch));
    const total = Math.round(lines.reduce((a, l) => a + l.qty, 0) * 100) / 100;
    return { code: i.code, name: i.name, cat: S(i.cat), unit: S(i.unit || "Box"), total, batches: lines };
  });
}
// ---------- decoy (kill switch) ----------
async function decoyNoteWrite(tab: string, detail: string, user = "?") {
  try {
    let w: unknown[] = [];
    try { w = JSON.parse((await getProp("DECOY_WRITES")) || "[]"); } catch { w = []; }
    w.push([nowIST(), user, S(tab), S(detail).slice(0, 160)]);
    if (w.length > 300) w = w.slice(w.length - 300);
    await setProp("DECOY_WRITES", JSON.stringify(w));
  } catch (_) { /* */ }
}
async function decoyStatus() {
  let w: unknown[] = [];
  try { w = JSON.parse((await getProp("DECOY_WRITES")) || "[]"); } catch { w = []; }
  return { on: (await getProp("DECOY_MODE")) === "1", last: await getProp("DECOY_LAST"), writes: w.slice().reverse(), writesCount: w.length };
}
async function decoySetFn(on: boolean, by: string) {
  const was = (await getProp("DECOY_MODE")) === "1";
  if (on) { await ensureDecoyTabs(false); await setProp("DECOY_MODE", "1"); }
  else await setProp("DECOY_MODE", "");
  if (was !== !!on) { await setProp("DECOY_EPOCH", String(Date.now())); await setProp("DECOY_LAST", (on ? "ON " : "OFF ") + nowIST() + " by " + S(by)); }
  if (on && !was) await setProp("DECOY_WRITES", "[]");
  return await decoyStatus();
}
async function decoyNames(): Promise<string[]> {
  const out: string[] = [];
  try {
    const rows = await usersRows();
    for (let i = 1; i < rows.length; i++) { const r = S(rows[i][4]); if (/salesman|manager/i.test(r) && S(rows[i][7] || "Active") !== "Inactive") out.push(S(rows[i][1])); }
  } catch (_) { /* */ }
  return out.length ? out : ["Ravi", "Amit"];
}
// decoyGen_ 1:1 port (dummy 2025 data)
function decoyGen(t: string, names: string[]): Record<string, unknown>[] {
  names = names && names.length ? names : ["Ravi", "Amit"];
  const N = (i: number) => names[i % names.length];
  const C = [["Rakesh Traders", "9812340011", "Model Town", N(0)], ["Sunita Devi", "9812340022", "Civil Lines", N(1)], ["Gupta Builders", "9812340033", "Dugri Road", N(2)], ["Harpreet Singh", "9812340044", "Sarabha Nagar", N(3)], ["Mehta Interiors", "9812340055", "Ferozepur Road", N(4)], ["Anil Kumar", "9812340066", "Haibowal", N(5)], ["Sharma Ji (Contractor)", "9812340077", "Pakhowal Road", N(6)], ["Deepak Enterprises", "9812340088", "Gill Road", N(7)]];
  const IT: [string, number][] = [["2X4 SPARTEN GLOSS", 1450], ["12X24 PANARA BEIGE", 620], ["2X2 VITRIFIED IVORY", 780], ["18X12 SUNRAJ WALL", 540], ["2X4 RENITE MATT", 1320], ["600X600 GVT GREY", 890], ["12X18 KITCHEN WALL", 480], ["2X4 DYNA BEIGE", 1390], ["4X4 PARKING TILE", 520], ["32X64 LETOZA CREMA", 2100]];
  const D = ["2025-03-12", "2025-04-03", "2025-04-21", "2025-05-08", "2025-06-15", "2025-07-02", "2025-07-27", "2025-08-19", "2025-09-05", "2025-10-14"];
  const ts = (d: string) => d + " 11:20:00";
  const pad = (p: string, n: number, w = 4) => { let s = String(n); while (s.length < w) s = "0" + s; return p + s; };
  const out: Record<string, unknown>[] = [];
  if (t === "Customers") C.forEach((c, i) => out.push({ CustomerID: pad("CUST", i + 1), Name: c[0], Phone: c[1], Address: c[2], CreatedFromLead: "", Salesman: c[3], CreatedBy: c[3], CreatedAt: ts(D[i]), OpeningBalance: 0 }));
  if (t === "Leads") C.slice(0, 6).forEach((c, i) => out.push({ LeadID: pad("L", i + 1), Date: D[i], Name: c[0], Phone: c[1], Address: c[2], Salesman: c[3], Source: i % 2 ? "Walk-in" : "Reference", SourceDetail: "", Comments: "2 room flooring ka kaam", Status: i < 4 ? "Won" : "Open", NextFollowupDate: i < 4 ? "" : "2025-11-05", DealAmount: "", LostReason: "", CreatedBy: c[3], CreatedAt: ts(D[i]) }));
  if (t === "Followups") C.slice(0, 6).forEach((c, i) => out.push({ FollowupID: pad("F", i + 1), LeadID: pad("L", i + 1), Date: D[i + 1], Comment: "Sample dikhaya, rate discuss hua", Outcome: i < 4 ? "Deal Won" : "Follow-up", NextFollowupDate: i < 4 ? "" : "2025-11-05", DoneBy: c[3], Timestamp: ts(D[i + 1]) }));
  if (t === "Estimates") C.forEach((c, i) => { const it = 12000 + i * 3700, ret = i === 5; const cart = ret ? 0 : 400, unl = ret ? 0 : 200; out.push({ EstimateID: pad("EST", i + 1), Type: ret ? "Return" : "Sale", Date: D[i], CustomerID: pad("CUST", i + 1), CustomerName: c[0], Phone: c[1], Address: c[2], Salesman: c[3], ItemsTotal: ret ? 3200 : it, Cartage: cart, Unloading: unl, Discount: ret ? 0 : 200, GrandTotal: ret ? 3200 : it + cart + unl - 200, SendLabor: "No", PaymentReceived: ret ? 0 : Math.round(it * 0.5), PaymentSource: ret ? "" : "Cash", PaymentSourceDetail: "", PaymentTerms: i % 3 === 0 ? "Credit" : "Full", TermsDetail: "", Status: "Confirmed", DispatchStatus: i < 6 ? "Dispatched" : "Pending", DispatchNotes: "", CreatedBy: c[3], CreatedAt: ts(D[i]), LastEditedBy: "", LastEditedAt: "", Notes: "", DeliveryType: "Regular", DeliveryAddress: c[2], CheckStatus: "", CheckedBy: "", CheckedAt: "", AutoPerson: "", SlipStatus: "Received", SlipReceivedAt: "", DeliveryPhone: "", HideFromCRM: "" }); });
  if (t === "EstimateItems") { let n = 1; C.forEach((c, i) => { const k = (i % 3) + 2; for (let j = 0; j < k; j++) { const item = IT[(i + j) % IT.length]; const q = 5 + ((i * 3 + j * 7) % 20); out.push({ RowID: pad("EI", n++, 5), EstimateID: pad("EST", i + 1), ItemName: item[0], Qty: q, Price: item[1], Amount: q * item[1], Src: "" }); } }); }
  if (t === "Payments") C.slice(0, 7).forEach((c, i) => { const src = ["Cash", "NEFT BSC", "GPay Others", "Cash", "Card Swipe", "Cash", "Cheque"][i]; out.push({ PaymentID: pad("PY", i + 1), Date: D[i + 1], CustomerID: pad("CUST", i + 1), CustomerName: c[0], Amount: 5000 + i * 1500, Source: src, SourceDetail: src === "GPay Others" ? "Office" : src === "Cheque" ? "Cheque #418822 dt 08/05/2025" : "", EstimateID: pad("EST", i + 1), ReceivedBy: c[3], Timestamp: ts(D[i + 1]), Comments: "", CashStatus: src === "Cash" ? "Accepted" : "", AcceptedBy: src === "Cash" ? "Manager" : "", AcceptedAt: src === "Cash" ? ts(D[i + 1]) : "", CheckStatus: "", CheckedBy: "", CheckedAt: "", BillingDetails: "", BillingItems: "", VoiceURL: "", FileURL: "" }); });
  if (t === "Expenses") ([["Tea & Snacks", "", 340], ["Fuel", "Activa", 1200], ["Salary", "Helper", 9000], ["Electricity", "", 4100], ["Cartage", "Tempo", 800], ["Stationery", "", 560], ["Repair", "Shutter", 1500], ["Misc", "", 250]] as [string, string, number][]).forEach((x, i) => out.push({ ExpenseID: pad("EXP", i + 1), Date: D[i], Amount: x[2], Category: x[0], CategoryDetail: x[1], Source: i % 4 === 1 ? "NEFT BSC" : "Cash", EnteredBy: N(i), Timestamp: ts(D[i]), Comments: "", CashStatus: "Accepted", AcceptedBy: "Manager", AcceptedAt: ts(D[i]) }));
  if (t === "ExpenseCategories") ["Tea & Snacks", "Fuel", "Salary", "Electricity", "Cartage", "Stationery", "Repair", "Misc"].forEach((n2, i) => out.push({ CategoryID: pad("EC", i + 1), Name: n2, RequiresDetail: "No", DetailLabel: "", CreatedBy: "Admin", CreatedAt: ts(D[0]) }));
  if (t === "PayFollowups") C.slice(0, 4).forEach((c, i) => out.push({ PFID: pad("PF", i + 1), CustomerID: pad("CUST", i + 1), CustomerName: c[0], Date: D[i + 2], Comment: "Agle hafte payment dega", NextFollowupDate: D[i + 3], PromisedAmount: 4000, DoneBy: c[3], Timestamp: ts(D[i + 2]) }));
  if (t === "Daybook") [0, 3, 6].forEach((i, k) => out.push({ Date: D[i], OpeningBalance: 8000 + k * 500, CashReceived: 6500, CashExpenses: 1540, ClosingBalance: 8000 + k * 500 + 6500 - 1540, ClosedBy: "Manager", ClosedAt: ts(D[i]), Branch: "" }));
  if (t === "Items") IT.forEach((it, i) => out.push({ ItemID: pad("IT", i + 1), Name: it[0], Price: it[1], AddedBy: "Admin", CreatedAt: ts(D[0]) }));
  if (t === "Stock") IT.forEach((it, i) => out.push({ ItemName: it[0], Qty: 12 + (i * 9) % 60, Remarks: "BOX" }));
  if (t === "StockMeta") out.push({ UpdatedAt: ts(D[8]), UpdatedBy: "Admin" });
  if (t === "GpayHeads") ["Office", "Counter"].forEach((n3) => out.push({ Name: n3, CreatedBy: "Admin", CreatedAt: ts(D[0]) }));
  if (t === "AutoPersons") ([["Gurmeet", "9812350001"], ["Sonu", "9812350002"]] as [string, string][]).forEach((a) => out.push({ Name: a[0], DriverNumber: a[1], CreatedBy: "Admin", CreatedAt: ts(D[0]) }));
  if (t === "DispatchHistory") C.slice(0, 6).forEach((c, i) => out.push({ HistoryID: pad("DH", i + 1), EstimateID: pad("EST", i + 1), Status: "Dispatched", Notes: "", ChangedBy: "Dispatch", Timestamp: ts(D[i + 1]) }));
  if (t === "Vendors") ([["Kajaria Depot", 1], ["Somany Agency", 2]] as [string, number][]).forEach((v) => out.push({ VendorID: pad("VD", v[1]), Name: v[0], CreatedBy: "Admin", CreatedAt: ts(D[0]) }));
  if (t === "Godowns") out.push({ GodownID: "GD0001", Name: "Main Godown", CreatedBy: "Admin", CreatedAt: ts(D[0]), Branch: "" });
  if (t === "Purchases") IT.slice(0, 4).forEach((it, i) => out.push({ RowID: pad("PRW", i + 1, 5), PurchID: pad("PUR", 1), Date: D[2], VendorID: "VD0001", VendorName: "Kajaria Depot", GodownID: "GD0001", SIID: pad("SI", i + 1), ItemName: it[0], Qty: 20, Rate: Math.round(it[1] * 0.8), Amount: 20 * Math.round(it[1] * 0.8), Notes: "", EnteredBy: "Manager", Timestamp: ts(D[2]) }));
  if (t === "StockItems") IT.slice(0, 4).forEach((it, i) => out.push({ SIID: pad("SI", i + 1), GodownID: "GD0001", Category: "Tiles", Name: it[0], OpeningStock: 30, CreatedBy: "Admin", CreatedAt: ts(D[0]) }));
  if (t === "StockCategories") out.push({ CatID: "SC0001", Name: "Tiles", CreatedBy: "Admin", CreatedAt: ts(D[0]) });
  return out;
}
async function ensureDecoyTabs(force: boolean) {
  const { count } = await SB.from("erp_rows").select("rid", { count: "exact", head: true }).eq("tab", "Decoy_Customers");
  if (!force && (count || 0) > 0) return;
  const names = await decoyNames();
  for (const t of TABS) {
    if (DECOY_REAL_TABS[t]) continue;
    const hdr = headerOf(t);
    const objs = decoyGen(t, names);
    const rows = objs.map((o) => hdr.map((h) => o[h] == null ? "" : o[h]));
    await SB.rpc("erp_replace_tab", { p_tab: "Decoy_" + t, p_headers: hdr, p_rows: rows, p_mode: "replace" });
  }
}
// decoyExternal_ port — ON ke dauran external fns ka behaviour
function decoyExternal(fn: string, args: unknown[]): unknown {
  const EMPTY_B2B = {
    visits: [["VisitID", "Date", "DealerName", "MA", "PlanComments", "Status", "Review", "NextAction", "NextFollowupDate", "HelpRequired", "Reason", "DoneAt", "CreatedBy", "CreatedAt"]],
    sampling: [["SampID", "Date", "DealerName", "MA", "SamplesList", "Charges", "Comments", "TimeCommitDays", "Mode", "Status", "ApprovedBy", "ApprovedAt", "ListGivenBy", "ListGivenAt", "ReadyBy", "ReadyAt", "RTDBy", "RTDAt", "DispatchedBy", "DispatchedAt", "CreatedAt", "SheetItems", "SheetCreatedBy", "SheetCreatedAt", "SheetComments"]],
    dreturns: [["DRID", "Date", "DealerName", "ItemsList", "Comments", "PostedBy", "CreatedAt"]],
    dealers: [], beats: [], samplesheet: [],
  };
  if (fn === "readB2B") return EMPTY_B2B;
  if (fn === "readDocs" || fn === "readTasks") return {};
  if (fn === "readIMSItems") return [];
  if (fn === "logAccess") return true;
  if (fn === "readSched" || fn === "readIMSDash" || fn === "readZivaChats" || fn === "readAccessLog") throw new Error("Server busy — thodi der baad try karein");
  const W: Record<string, 1> = { appendB2B: 1, updateB2B: 1, addB2BDealer: 1, appendVisitsBulk: 1, appendIMSEntries: 1, imsCreateIndent: 1, imsSetIndentStatus: 1, imsCreatePO: 1, imsRecalcClosing: 1, imsUpdateADC: 1, markTaskDone: 1, appendSched: 1, updateSched: 1, zivaSend: 1, replaceStock: 1 };
  if (W[fn]) {
    decoyNoteWrite(fn, JSON.stringify(args || []).slice(0, 160));
    return fn === "appendB2B" ? { id: (args && (args[1] as unknown[])?.[0]) || "" }
      : fn === "appendIMSEntries" ? { added: 0, dup: 0, recalced: false }
      : fn === "appendVisitsBulk" ? { ids: [] }
      : fn === "replaceStock" ? { count: 0, at: nowIST() } : true;
  }
  return undefined;
}

// ---------- bridge (purane Apps Script ke paas jo kaam abhi hai) ----------
const BRIDGE_FNS: Record<string, 1> = {
  readDocs: 1, readTasks: 1, markTaskDone: 1,
  readIMSItems: 1, appendIMSEntries: 1, readIMSDash: 1, imsCreateIndent: 1, imsSetIndentStatus: 1, imsCreatePO: 1, imsRecalcClosing: 1, imsUpdateADC: 1,
  ledgerPdf: 1,
};
async function bridgeCall(fn: string, args: unknown[]) {
  const url = await getProp("BRIDGE_URL"), key = await getProp("BRIDGE_KEY");
  if (!url || !key) throw new Error("Bridge setup baaki: kv table mein BRIDGE_URL + BRIDGE_KEY add karo (purane Apps Script wale)");
  const res = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key, call: fn, args: args || [] }),
    redirect: "follow",
  });
  const text = await res.text();
  let j: { ok?: boolean; res?: unknown; err?: string };
  try { j = JSON.parse(text); } catch { throw new Error("Bridge response samajh nahi aaya: " + text.slice(0, 120)); }
  if (!j.ok) throw new Error(j.err || "Bridge error");
  return j.res;
}

// ---------- append/update with decoy redirect ----------
async function appendRowAPI(tab: string, row: unknown[], ctx: Ctx) {
  if (tab === "Users" && row && !isHashed(row[3])) { pwPolicy(S(row[3])); row = row.slice(); row[3] = await hashPw(S(row[3])); MEM.delete("users"); } // v76
  if ((await getProp("DECOY_MODE")) === "1" && !DECOY_REAL_TABS[tab]) {
    await decoyNoteWrite(tab, JSON.stringify(row).slice(0, 160), ctx.u);
    return await appendRowDB("Decoy_" + tab, row);
  }
  return await appendRowDB(tab, row);
}
async function updateCellsAPI(tab: string, rowNum: number, changes: Record<string, unknown>, verify: { id?: unknown } | undefined, ctx: Ctx) {
  const verifyId = verify && verify.id != null ? String(verify.id) : "";
  if (tab === "Users" && changes && changes["3"] != null && !isHashed(changes["3"])) { pwPolicy(S(changes["3"])); changes = { ...changes, "3": await hashPw(S(changes["3"])) }; MEM.delete("users"); } // v76
  if ((await getProp("DECOY_MODE")) === "1" && !DECOY_REAL_TABS[tab]) {
    await decoyNoteWrite(tab, "row " + rowNum + " " + JSON.stringify(changes).slice(0, 140), ctx.u);
    return await updateCellsDB("Decoy_" + tab, Number(rowNum), changes, verifyId);
  }
  return await updateCellsDB(tab, Number(rowNum), changes, verifyId);
}

// ---------- router ----------
async function route(fn: string, args: unknown[], auth: Auth): Promise<unknown> {
  if (fn === "login") return await login_(auth);
  const ctx = await requireAuth(auth);
  if (fn !== "pwChange" && fn !== "logAccess" && !ctx.imp && await pwMustChange(ctx.u)) throw new Error("PWFORCE: Security update — pehle naya password set karo (sidebar 🔑 Password)"); // v77
  if (fn === "decoyStatus") { await requireSwitch(ctx); return await decoyStatus(); }
  if (fn === "pwChange") { // v76: apna password badlo (purana zaroori)
    const ur = await userRec(ctx.u); const rows = await usersRows(); const me = rows.find((r, i) => i > 0 && low(r[2]) === ctx.u);
    if (!me || !(await verifyPw(S(args?.[0]), S(me[3])))) throw new Error("Purana password galat hai");
    pwPolicy(S(args?.[1])); if (S(args?.[1]) === S(args?.[0])) throw new Error("Naya password purane jaisa nahi ho sakta");
    await setUserPw(ctx.u, await hashPw(S(args?.[1]))); await setProp("pwchanged_" + ctx.u, nowIST()); MEM.delete("pwmust_" + ctx.u);
    try { await accessLog(ctx.u, ur.name, ur.role, "pw_change", "", 1, ctx.imp); } catch (_) { /* */ }
    return { ok: true };
  }
  if (fn === "devList") { await requireOwner(ctx); const { data } = await SB.from("auth_devices").select("*").order("last_seen", { ascending: false }).limit(500); return data || []; } // v91
  if (fn === "devRevoke") { // v91: [id] ya ["user", username]
    const ur = await requireOwner(ctx);
    if (S(args?.[0]) === "user") { const un = low(args?.[1]); await SB.from("auth_devices").update({ revoked: true, revoked_by: ur.name }).eq("username", un); await delProp("tok_" + un); try { await accessLog(ctx.u, ur.name, ur.role, "dev_revoke", "all devices of " + un, 1); } catch (_) { /* */ } return { ok: true }; }
    const { data: d } = await SB.from("auth_devices").select("*").eq("id", Number(args?.[0])).maybeSingle(); if (!d) throw new Error("Device nahi mila");
    await SB.from("auth_devices").update({ revoked: true, revoked_by: ur.name }).eq("id", d.id);
    try { const raw = await getProp("tok_" + S(d.username)); if (raw && JSON.parse(raw).d === d.device_id) await delProp("tok_" + S(d.username)); } catch (_) { /* */ }
    try { await accessLog(ctx.u, ur.name, ur.role, "dev_revoke", S(d.username) + " · " + S(d.label), 1); } catch (_) { /* */ }
    return { ok: true };
  }
  if (fn === "pwReset") { // v76: Admin kisi ka bhi password set kare
    const ur = await requireOwner(ctx); pwPolicy(S(args?.[1])); await setUserPw(S(args?.[0]), await hashPw(S(args?.[1]))); await setProp("pwchanged_" + low(args?.[0]), nowIST()); MEM.delete("pwmust_" + low(args?.[0]));
    try { await accessLog(ctx.u, ur.name, ur.role, "pw_reset", S(args?.[0]), 1, ctx.imp); } catch (_) { /* */ }
    return { ok: true };
  }
  if (fn === "decoySet") { const ur = await requireSwitch(ctx); return await decoySetFn(!!args?.[0], ur.name); }
  if (fn === "decoyRegen") { await requireSwitch(ctx); await ensureDecoyTabs(true); return await decoyStatus(); }
  if (fn === "decoyClearWrites") { await requireSwitch(ctx); await setProp("DECOY_WRITES", "[]"); return await decoyStatus(); }
  if ((await getProp("DECOY_MODE")) === "1") {
    const dx = decoyExternal(fn, args);
    if (dx !== undefined) return dx;
    if (fn.startsWith("ws") || fn.startsWith("estWs") || fn === "sampWsSo") return await decoyWs(fn, (args || []) as unknown[], ctx); // v90: wholesale bhi dummy
  }
  if (fn === "logAccess") return await logAccess(args?.[0] as unknown[][], ctx);
  if (fn === "readAccessLog") { await requireOwner(ctx); return await readAccessLog(args?.[0] as { alertsOnly?: boolean }); }
  if (fn === "impersonate") { await requireOwner(ctx); return await impersonate(S(args?.[0]), ctx); }
  if (fn === "zivaSendOrQueue") { await requireOwner(ctx); return await zivaSendOrQueue(S(args?.[0]), S(args?.[1]), ctx.u, S(args?.[2])); }
  if (fn === "impersonateEnd") return await impersonateEnd(S(args?.[0]));
  if (fn === "ledgerPdf") {
    try { const ur0 = await userRec(ctx.u); await accessLog(ctx.u, ur0.name, ur0.role, "ledger_pdf", S(args?.[0]), 1, ctx.imp); } catch (_) { /* */ }
  }
  if (fn === "archiveSummary") { await requireOwner(ctx); return await wsRpc("sheet_archive_summary", {}); } // v121
  if (fn === "archiveRows") { await requireOwner(ctx); return await wsRpc("sheet_archive_rows", { p_sheet: S(args?.[0]), p_tab: S(args?.[1]), p_q: S(args?.[2]), p_limit: Number(args?.[3]) || 500, p_offset: Number(args?.[4]) || 0 }); }
  if (fn === "readSched" || fn === "appendSched" || fn === "updateSched") await requireOwner(ctx);
  // ---- Cheque Register (Admin / CRM / Accountant) ----
  if (fn === "chqRegister") { await requireRole(ctx, /crm|account|^ea$|executive/i, "Cheque Register"); return await wsRpc("cheque_register", { p_from: args?.[0] || null, p_to: args?.[1] || null }); }
  if (fn === "chqSet") {
    const action = S(args?.[2]);
    const ur = (action === "clear" || action === "bounce") ? await requireRole(ctx, /account/i, "Cheque clear/bounce (Accountant)") : await requireRole(ctx, /wholesale.*crm|crm.*wholesale/i, "Cheque send/re-present/tag/date/cancel (Wholesale CRM)"); // v111: tag, redate, cancel, uncancel bhi CRM
    const r = await wsRpc("cheque_set", { p_origin: S(args?.[0]), p_ref: S(args?.[1]), p_action: action, p_by: ur.name, p_note: S(args?.[3]) });
    try { await accessLog(ctx.u, ur.name, ur.role, "cheque_" + action, S(args?.[0]) + " " + S(args?.[1]), 1, ctx.imp); } catch (_) { /* */ }
    return r;
  }
  if (fn === "wsPayApprove") { const ur = await requireOwner(ctx); return await wsRpc("ws_approve_payment", { p_pno: S(args?.[0]), p_by: ur.name }); }
  // ---- v48: Retail estimate ↔ Wholesale Sales Order (har logged-in user; dealer = user ki branch se) ----
  if (fn.startsWith("estWs") || fn === "sampWsSo" || fn === "wsPartiesLite" || fn === "wsSampMapAll" || fn === "wsSampMapSet") { // v72.1: sampling → SO bhi yahin (har logged-in user)
    const ur = await userRec(ctx.u);
    const dealer = isAdminRole(ur.role) ? null : /civil/i.test(ur.branch) ? { code: "BSCL", name: "BS, CL" } : /hambran/i.test(ur.branch) ? { code: "BSHR", name: "BS, HR" } : null;
    switch (fn) {
      case "estWsItems": return await wsRpc("ws_items_lite", {});
      case "estWsSoInfo": return await wsRpc("ws_so_info", { p_ests: (args?.[0] || []) as string[] });
      case "estWsSpecial": { const r = await wsRpc("ws_special_item", { p_name: S(args?.[0]), p_cat: S(args?.[1]), p_by: ur.name }); try { await accessLog(ctx.u, ur.name, ur.role, "ws_special_item", S(args?.[0]), 1, ctx.imp); } catch (_) { /* */ } return r; }
      case "estWsSo": {
        if (!dealer) return { vno: null, skipped: "no-branch" };
        if ((await getProp("RETAIL_AUTO_SO")) !== "1") { // v123: BS HR / BS CL auto Sales Order BAND (kv RETAIL_AUTO_SO=1 se wapas chalu). Pehle se bana SO estimate edit par sync hota rahega.
          const { data: ex } = await SB.from("ws_vouchers").select("vno").eq("src_est", S(args?.[0])).eq("vtype", "HOLD").neq("status", "Cancelled").limit(1).maybeSingle();
          if (!ex) return { vno: null, skipped: "off" };
        }
        await wsRpc("ws_party_ensure", { p_code: dealer.code, p_name: dealer.name });
        const v = { ...((args?.[1] || {}) as Record<string, unknown>), created_by: ur.name };
        return await wsRpc("ws_so_from_estimate", { p_est: S(args?.[0]), p_party_code: dealer.code, p_v: v, p_items: args?.[2] || [] });
      }
      case "wsPartiesLite": return await wsRpc("ws_parties_lite", {}); // v72: koi bhi logged-in (sampling → SO dealer chunne ke liye)
      case "wsSampMapAll": return await wsRpc("ws_samp_map_all", {}); // v84
      case "estWsCats": return await wsRpc("ws_cats_lite", {}); // v94: sampling sheet category dropdown
      case "estWsStockLite": { // v119: staff (bina wholesale rights) ke liye stock view — naam + batchwise closing, koi rate/ledger nahi
        const [cats, items, whs, stock] = await Promise.all([wsSel("ws_categories"), wsSel("ws_items", "code", 5000), wsSel("ws_warehouses"), wsRpc("ws_stock", {})]);
        return { cats, whs, stock,
          items: (items as Record<string, unknown>[]).filter((i) => S(i.status) !== "Inactive").map((i) => ({ code: i.code, name: i.name, category_code: i.category_code, unit: i.unit, status: i.status, photo_url: i.photo_url, dead: i.dead, pcs_per_box: i.pcs_per_box, finish: i.finish })),
          parties: [], vouchers: [], payments: [], expenses: [], balances: [], perms: { tabs: ["stock"], rights: [] }, lite: true, srv: SERVER_BUILD };
      }
      case "wsSampMapSet": return await wsRpc("ws_samp_map_set", { p_rows: args?.[0] || [], p_by: ur.name });
      case "sampWsSo": { // v72: sampling sheet → wholesale Sales Order
        const v = { ...((args?.[2] || {}) as Record<string, unknown>), created_by: ur.name };
        const r = await wsRpc("ws_so_from_sampling", { p_samp: S(args?.[0]), p_party: S(args?.[1]), p_v: v, p_items: args?.[3] || [] });
        try { await accessLog(ctx.u, ur.name, ur.role, "samp_so", S(args?.[0]) + "→" + S((r as Record<string, unknown>)?.vno), 1, ctx.imp); } catch (_) { /* */ }
        return r;
      }
      case "estWsSoCancel": return await wsRpc("ws_so_cancel_by_est", { p_est: S(args?.[0]), p_by: ur.name });
    }
    throw new Error("Unknown API: " + fn);
  }
  if (fn.startsWith("ws")) { // Wholesale: Admin / EA / per-user rights (v57)
    const ur = await requireWholesale(ctx, fn, (args || []) as unknown[]);
    switch (fn) {
      case "wsBootstrap": { const b = await wsBootstrap(); if (!isAdminRole(ur.role)) { b.items = (b.items as Record<string, unknown>[]).map((i) => ({ ...i, purchase_price: null })); } return { ...b, perms: ur.perms, me: ctx.u }; } // v58.3: purchase price sirf Admin
      case "wsPermsList": { await requireOwner(ctx); const rows = await usersRows(); const users = rows.slice(1).filter((r) => S(r[1]) && !isAdminRole(S(r[4]))).map((r) => ({ name: S(r[1]), username: S(r[2]), role: S(r[4]), branch: S(r[9]), active: S(r[7] || "Active") !== "Inactive", defaults: wsRoleDefaults(S(r[4])) })); const saved = await wsRpc("ws_perms_all", {}); return { users, saved, tabs: WS_ALL_TABS.filter((t) => t !== "rights" && t !== "approvals"), rights: WS_ALL_RIGHTS }; }
      case "wsPermsSet": { await requireOwner(ctx); return await wsRpc("ws_perms_set", { p_user: S(args?.[0]), p_tabs: args?.[1] || [], p_rights: args?.[2] || [], p_by: ur.name }); }
      case "wsMasterSave": return await wsMasterSave(S(args?.[0]), (args?.[1] || {}) as Record<string, unknown>, ur.name);
      case "wsVoucher": { const v0 = (args?.[0] || {}) as Record<string, unknown>; wsGuardCreateDate(ur, v0); const r = await wsRpc("ws_post_voucher", { p_v: { ...v0, created_by: ur.name }, p_items: args?.[1] }); return r; }
      case "wsCancel": { // v120: non-admin → sirf request (reason zaroori); Admin → seedha cancel
        if (!isAdminRole(ur.role) && /^(SV|SR)/.test(S(args?.[0]))) return await wsRpc("ws_cancel_request", { p_vno: S(args?.[0]), p_reason: S(args?.[1]), p_by: ur.name }); // Sale / Sale Return → approval
        return await wsRpc("ws_cancel_voucher", { p_vno: S(args?.[0]), p_by: ur.name }); }
      case "wsCancelReqs": return await wsRpc("ws_cancel_requests_list", {});
      case "wsCancelDecide": { if (!isAdminRole(ur.role)) throw new Error("Sirf Admin"); return await wsRpc("ws_cancel_decide", { p_id: Number(args?.[0]), p_approve: !!args?.[1], p_by: ur.name, p_note: S(args?.[2]) }); }
      case "wsEdit": { const v1 = (args?.[1] || {}) as Record<string, unknown>; await wsGuardEditDate(ur, S(args?.[0]), v1); return await wsRpc("ws_edit_voucher", { p_vno: S(args?.[0]), p_v: { ...v1 }, p_items: args?.[2] }); }
      case "wsDispatch": return await wsRpc("ws_set_dispatch", { p_vno: S(args?.[0]), p_status: S(args?.[1]), p_auto: S(args?.[2]), p_notes: S(args?.[3]) });
      case "wsHoldConvert": { const v1 = (args?.[1] || {}) as Record<string, unknown>; wsGuardCreateDate(ur, v1); return await wsRpc("ws_convert_hold", { p_hold: S(args?.[0]), p_v: { ...v1, created_by: ur.name }, p_items: args?.[2] }); }
      case "wsPay": return await wsPaySave((args?.[0] || {}) as Record<string, unknown>, ur.name);
      case "wsPayBatch": { const rows = ((args?.[0] || []) as Record<string, unknown>[]).map((x) => ({ ...x, created_by: ur.name })); return await wsRpc("ws_post_payments", { p_rows: rows }); }
      case "wsPayCancel": return await wsRowCancel("ws_payments", "pno", S(args?.[0]), ur.name);
      case "wsRowGet": { await requireOwner(ctx); const t = S(args?.[0]); if (t !== "ws_payments" && t !== "ws_expenses") throw new Error("bad table"); const { data } = await SB.from(t).select("*").eq(t === "ws_payments" ? "pno" : "eno", S(args?.[1])).maybeSingle(); return data; }
      case "wsPayEdit": { await requireOwner(ctx); return await wsRowEdit("ws_payments", "pno", S(args?.[0]), (args?.[1] || {}) as Record<string, unknown>, ["pdate","party_code","amount","direction","source","source_detail","notes"], ur.name); } // v87 Admin
      case "wsExpEdit": { await requireOwner(ctx); return await wsRowEdit("ws_expenses", "eno", S(args?.[0]), (args?.[1] || {}) as Record<string, unknown>, ["edate","amount","category","detail","source","notes"], ur.name); }
      case "wsExp": return await wsExpSave((args?.[0] || {}) as Record<string, unknown>, ur.name);
      case "wsExpCancel": return await wsRowCancel("ws_expenses", "eno", S(args?.[0]), ur.name);
      case "wsGpayReport": { // v103: GPay Others payments, head-wise (client groups)
        const { data, error } = await SB.from("ws_payments").select("pno,pdate,party_name,amount,direction,source_detail,notes,created_by").eq("source", "GPay Others").eq("status", "Active").order("pdate", { ascending: false }).limit(5000);
        if (error) throw new Error(error.message); return data || []; }
      case "wsCashbook": return await wsRpc("ws_cashbook", { p_date: S(args?.[0]) || new Date().toISOString().slice(0, 10) }); // v49
      case "wsCashbookRange": return await wsRpc("ws_cashbook_range", { p_from: S(args?.[0]), p_to: S(args?.[1]) });
      case "wsCashOpening": { await requireOwner(ctx); return await wsRpc("ws_cash_set_opening", { p_date: S(args?.[0]), p_amount: Number(args?.[1] || 0), p_by: ur.name }); }
      case "wsExpCats": return await wsRpc("ws_retail_exp_cats", {});
      case "wsLists": return await wsRpc("ws_lists", {}); // v50: vehicles / salary people
      case "wsPartyOpening": { await requireOwner(ctx); return await wsRpc("ws_party_opening_set", { p_code: S(args?.[0]), p_amount: Number(args?.[1] || 0), p_by: ur.name, p_note: S(args?.[2]) }); } // v61
      case "wsBatchSplit": return await wsRpc("ws_batch_split", { p: args?.[0] || {}, p_by: ur.name }); // v66 Admin · v78: right stock.split
      case "wsJournal": { await requireOwner(ctx); return await wsRpc("ws_journal_post", { p_v: args?.[0] || {}, p_by: ur.name }); } // v64 Admin
      case "wsJournalCancel": { await requireOwner(ctx); return await wsRpc("ws_journal_cancel", { p_jno: S(args?.[0]), p_by: ur.name }); }
      case "wsItemUsage": return await wsRpc("ws_item_usage", { p_code: S(args?.[0]) }); // v82
      case "wsKitSet": return await wsRpc("ws_kit_set", { p_rows: args?.[0] || [], p_by: ur.name }); // v94 (item.edit)
      case "wsDeadSet": return await wsRpc("ws_dead_set", { p_rows: args?.[0] || [], p_by: ur.name }); // v116 (item.edit)
      case "wsItemPhoto": return await wsItemPhoto(S(args?.[0]), S(args?.[1]), ur.name); // v96: item photo → Storage (null/"" = remove)
      case "wsPhotoPending": return await picPendingGet(); // v96.1
      case "wsPhotoPendingSet": return await wsPhotoPendingSet(Number(args?.[0]), S(args?.[1]), ur.name);
      case "wsItemAttrs": return await wsRpc("ws_item_attrs_set", { p_rows: args?.[0] || [], p_by: ur.name }); // v96 bulk attrs
      case "wsPpbSet": return await wsRpc("ws_ppb_set", { p_kind: S(args?.[0]), p_code: S(args?.[1]), p_ppb: Number(args?.[2]) || 0, p_by: ur.name }); // v84.1 inline pcs/box
      case "wsItemMerge": return await wsRpc("ws_item_merge", { p_src: S(args?.[0]), p_dst: S(args?.[1]), p_by: ur.name }); // v83
      case "wsItemReviewOk": return await wsRpc("ws_item_review_clear", { p_code: S(args?.[0]), p_by: ur.name });
      case "wsPartyPhonesSet": { await requireOwner(ctx); return await wsRpc("ws_parties_phones_set", { p_rows: args?.[0] || [], p_by: ur.name }); } // v93
      case "wsPartyDelete": return await wsRpc("ws_party_delete", { p_code: S(args?.[0]), p_by: ur.name });
      case "wsSoTag": return await wsRpc("ws_set_so_tag", { p_vno: S(args?.[0]), p_tag: S(args?.[1]), p_by: ur.name }); // v56
      case "wsItemDelete": return await wsRpc("ws_item_delete", { p_code: S(args?.[0]), p_by: ur.name }); // v55
      case "wsCatDelete": return await wsRpc("ws_category_delete", { p_code: S(args?.[0]), p_by: ur.name });
      case "wsPricesSet": return await wsRpc("ws_items_prices_set", { p_rows: args?.[0] || [], p_by: ur.name });
      // v52: Purchase Orders (FMS step 0–3)
      case "wsPoList": return await wsRpc("ws_po_list", { p_limit: 300 });
      case "wsAnalytics": { if (!isAdminRole(ur.role)) throw new Error("Sirf Admin"); return await wsRpc("ws_analytics", { p_from: S(args?.[0]), p_to: S(args?.[1]) }); }
      case "wsIms": return await wsRpc("ws_ims_data", {}); // v102 IMS
      case "wsImsSet": { if (!isAdminRole(ur.role)) throw new Error("Sirf Admin"); return await wsRpc("ws_ims_set", { p_rows: args?.[0] || [], p_by: ur.name }); }
      case "wsImsAdc": { if (!isAdminRole(ur.role)) throw new Error("Sirf Admin"); return await wsRpc("ws_ims_adc_auto", { p_days: Number(args?.[0]) || 90, p_apply: !!args?.[1], p_by: ur.name }); }
      case "wsImsSnapshot": return await wsRpc("ws_ims_snapshot", {});
      case "wsPoCreate": { const v = { ...((args?.[0] || {}) as Record<string, unknown>), created_by: ur.name }; const r = await wsRpc("ws_po_create", { p_v: v, p_items: args?.[1] || [] }); try { await accessLog(ctx.u, ur.name, ur.role, "ws_po_create", S((r as Record<string, unknown>)?.pono), 1, ctx.imp); } catch (_) { /* */ } return r; }
      case "wsPoIssue": return await wsRpc("ws_po_issue", { p_pono: S(args?.[0]), p_lead: Number(args?.[1]), p_by: ur.name });
      case "wsPoFollowup": return await wsRpc("ws_po_followup", { p_pono: S(args?.[0]), p_note: S(args?.[1]), p_next: S(args?.[2]) || null, p_by: ur.name });
      case "wsPoReady": return await wsRpc("ws_po_ready", { p_pono: S(args?.[0]), p_status: S(args?.[1]), p_ready: args?.[2] || [], p_note: S(args?.[3]), p_by: ur.name });
      case "wsPoCancel": return await wsRpc("ws_po_cancel", { p_pono: S(args?.[0]), p_by: ur.name });
      case "wsPoEditItems": return await wsRpc("ws_po_edit_items", { p_pono: S(args?.[0]), p_items: args?.[1] || [], p_by: ur.name, p_note: S(args?.[2]) });
      // v53: FMS-2 trips (ready → delivery)
      case "wsTripList": return await wsRpc("ws_trip_list", { p_limit: 200 });
      case "wsReadyList": return await wsRpc("ws_ready_list", {});
      case "wsPoWeight": return await wsRpc("ws_po_weight", { p_pono: S(args?.[0]), p_weight: Number(args?.[1]), p_by: ur.name }); // v53.3: PO-wise
      case "wsTripCreate": return await wsRpc("ws_trip_create", { p_v: args?.[0] || {}, p_by: ur.name });
      case "wsTripPrice": return await wsRpc("ws_trip_price", { p_tno: S(args?.[0]), p_note: S(args?.[1]), p_by: ur.name });
      case "wsTripBook": return await wsRpc("ws_trip_book", { p_tno: S(args?.[0]), p_v: args?.[1] || {}, p_by: ur.name });
      case "wsTripSlips": return await wsRpc("ws_trip_slips", { p_tno: S(args?.[0]), p_note: S(args?.[1]), p_by: ur.name });
      case "wsTripPrint": return await wsRpc("ws_trip_print", { p_tno: S(args?.[0]), p_by: ur.name });
      case "wsTripQc": return await wsRpc("ws_trip_qc", { p_tno: S(args?.[0]), p_result: S(args?.[1]), p_note: S(args?.[2]), p_by: ur.name });
      case "wsTripProblem": return await wsRpc("ws_trip_problem", { p_tno: S(args?.[0]), p_note: S(args?.[1]), p_by: ur.name });
      case "wsTripClose": return await wsRpc("ws_trip_close", { p_tno: S(args?.[0]), p_vnos: S(args?.[1]), p_by: ur.name });
      case "wsTripOtherItems": return await wsRpc("ws_trip_other_items_set", { p_tno: S(args?.[0]), p_sup: Number(args?.[1]), p_items: args?.[2] || [], p_by: ur.name });
      case "wsTripCancel": return await wsRpc("ws_trip_cancel", { p_tno: S(args?.[0]), p_by: ur.name });
      case "wsListAdd": return await wsRpc("ws_list_add", { p_kind: S(args?.[0]), p_name: S(args?.[1]), p_by: ur.name });
      case "wsExpSummary": return await wsRpc("ws_exp_summary", { p_from: S(args?.[0]), p_to: S(args?.[1]), p_cat: S(args?.[2]) });
      case "wsItemLedger": return await wsRpc("ws_item_ledger", { p_item: S(args?.[0]) });
      case "wsVoucherGet": return await wsRpc("ws_voucher_get", { p_vno: S(args?.[0]) }); // v107: cache mein na ho to
      case "wsPartyVouchers": return await wsRpc("ws_party_vouchers", { p_party: S(args?.[0]) }); // v118: ledger share PDF
      case "wsVouchersRange": return await wsRpc("ws_vouchers_range", { p_from: S(args?.[0]), p_to: S(args?.[1]), p_vtype: S(args?.[2]) || null });
      case "wsPicSend": return await wsPicSend((args?.[0] as string[]) || [], S(args?.[1]), ur); // v98
      case "wsPartyLedger": return await wsRpc("ws_party_ledger", { p_party: S(args?.[0]) });
      case "wsLedgerMark": return await wsRpc("ws_ledger_mark", { p_party: S(args?.[0]), p_ref: S(args?.[1]), p_on: !!args?.[2], p_by: ur.name }); // v73 green tick
    }
    throw new Error("Unknown WS API: " + fn);
  }
  if (fn === "readZivaChats" || fn === "zivaSend") await requireOwner(ctx);

  switch (fn) {
    case "readAll": return await readAll(args?.[0] as string[] | null, auth, !!(args?.[1] as { loginLike?: boolean })?.loginLike, ctx);
    case "appendRow": return await appendRowAPI(S(args?.[0]), args?.[1] as unknown[], ctx);
    case "updateCells": return await updateCellsAPI(S(args?.[0]), Number(args?.[1]), args?.[2] as Record<string, unknown>, args?.[3] as { id?: unknown }, ctx);
    case "custNotify": return await custNotify(S(args?.[0]), args?.[1] as Record<string, string>);
    case "saveAttendance": return await saveAttendance(args?.[0] as Record<string, unknown>, S(args?.[1]));
    case "saveTaskFile": return await saveTaskFile(S(args?.[0]), S(args?.[1]));
    case "aiReadSlip": return await aiReadSlip(S(args?.[0]));
    case "replaceStock": return await replaceStock(args?.[0] as unknown[][], S(args?.[1] ?? ctx.u));
    case "readSched": return await readSched();
    case "appendSched": return await appendSched(args?.[0] as unknown[]);
    case "updateSched": return await updateSched(S(args?.[0]), args?.[1] as Record<string, unknown>);
    case "readZivaChats": return await readZivaChats();
    case "zivaSend": return await zivaSend(S(args?.[0]), S(args?.[1]), S(args?.[2] ?? ctx.u));
  }
  // ---- v122: B2B native (erp_rows tabs B2B_*) ----
  if (fn === "readB2B") return await b2bRead();
  if (fn === "appendB2B") { const t = b2bTab(S(args?.[0])); const r = await appendRowDB(t, (args?.[1] as unknown[]) || []); return { id: r.id }; }
  if (fn === "updateB2B") { const t = b2bTab(S(args?.[0])); const rid = await findRidById(t, S(args?.[1])); await updateCellsDB(t, rid, (args?.[2] as Record<string, unknown>) || {}, S(args?.[1])); return true; }
  if (fn === "addB2BDealer") return await b2bAddDealer(S(args?.[0]), S(args?.[1]), S(args?.[2]), S(args?.[3]), S(args?.[4] ?? ctx.u));
  if (fn === "appendVisitsBulk") { const rows = (args?.[0] as unknown[][]) || []; if (!rows.length) throw new Error("No visits to save"); if (rows.length > 60) throw new Error("Ek saath max 60 visits save ho sakti hain"); const { data, error } = await SB.rpc("erp_b2b_visits_bulk", { p_rows: rows.map((r) => r.slice(0, 14)) }); if (error) throw new Error(error.message); return data; }
  if (BRIDGE_FNS[fn]) {
    const IMS_FNS: Record<string, 1> = { readIMSDash: 1, imsCreateIndent: 1, imsSetIndentStatus: 1, imsCreatePO: 1, imsRecalcClosing: 1, imsUpdateADC: 1 };
    if (IMS_FNS[fn]) {
      const imsRole = await requireAdminOrPM(ctx);
      return await bridgeCall(fn, (args || []).concat([imsRole]));
    }
    return await bridgeCall(fn, args || []);
  }
  throw new Error("Unknown API: " + fn);
}

// ---------- HTTP ----------
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization, x-client-info, apikey",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  // Ziva kill-switch: GET ?fn=decoy&mode=kill|live&key=<DECOY_KEY>
  if (req.method === "GET" && url.searchParams.get("fn") === "decoy") {
    const key = await getProp("DECOY_KEY");
    if (!key || url.searchParams.get("key") !== key) return new Response("no", { headers: { ...CORS, "Content-Type": "text/plain" } });
    const mode = (url.searchParams.get("mode") || "").toLowerCase();
    if (mode === "kill") await decoySetFn(true, "Ziva");
    else if (mode === "live") await decoySetFn(false, "Ziva");
    const on = (await getProp("DECOY_MODE")) === "1";
    return new Response(on ? "ON" : "OFF", { headers: { ...CORS, "Content-Type": "text/plain" } });
  }
  if (req.method === "GET" && url.searchParams.get("fn") === "zwho") { // v93: Ziva — ye number kaun hai? staff (Users) ya dealer (ws_parties, multiple phones) ya koi nahi
    const key = (await getProp("ZIVA_KEY")) || (await getProp("DECOY_KEY"));
    if (!key || url.searchParams.get("key") !== key) return new Response(JSON.stringify({ ok: false, err: "no" }), { headers: { ...CORS, "Content-Type": "application/json" } });
    const p10 = S(url.searchParams.get("phone")).replace(/\D/g, "").slice(-10);
    let who: unknown = null;
    if (p10.length === 10) {
      const rows = await usersRows();
      for (let i = 1; i < rows.length; i++) { if (S(rows[i][7] || "Active") !== "Inactive" && S(rows[i][5]).replace(/\D/g, "").slice(-10) === p10) { who = { kind: "staff", name: S(rows[i][1]), username: S(rows[i][2]), role: S(rows[i][4]), branch: S(rows[i][9]) }; break; } }
      if (!who) {
        let pc = memGet("zparties") as Record<string, unknown>[] | undefined;
        if (!pc) { pc = (await wsSel("ws_parties", "code", 5000)) as Record<string, unknown>[]; memSet("zparties", pc, 60000); }
        const hit = pc.find((x) => S(x.status) !== "Inactive" && S(x.phone).split(/[^0-9]+/).some((t) => t.replace(/\D/g, "").slice(-10) === p10 && t.replace(/\D/g, "").length >= 10));
        if (hit) who = { kind: "dealer", code: S(hit.code), name: S(hit.name), ptype: S(hit.ptype), premium: !!hit.premium }; // v113
      }
    }
    return new Response(JSON.stringify({ ok: true, who }), { headers: { ...CORS, "Content-Type": "application/json" } });
  }
  if (req.method === "GET" && url.searchParams.get("fn") === "zstock") { // v92: Ziva bot stock query
    const key = (await getProp("ZIVA_KEY")) || (await getProp("DECOY_KEY"));
    if (!key || url.searchParams.get("key") !== key) return new Response(JSON.stringify({ ok: false, err: "no" }), { headers: { ...CORS, "Content-Type": "application/json" } });
    if ((await getProp("DECOY_MODE")) === "1") return new Response(JSON.stringify({ ok: true, items: [] }), { headers: { ...CORS, "Content-Type": "application/json" } });
    try { const items = await zivaStock(S(url.searchParams.get("q")), Number(url.searchParams.get("n")) || 8); return new Response(JSON.stringify({ ok: true, items }), { headers: { ...CORS, "Content-Type": "application/json" } }); }
    catch (e) { return new Response(JSON.stringify({ ok: false, err: S((e as Error).message) }), { headers: { ...CORS, "Content-Type": "application/json" } }); }
  }
  if (req.method === "GET" && url.searchParams.get("fn") === "zims") { // v118: Ziva — IMS band list (red/yellow/green/purple) category-wise
    const key = (await getProp("ZIVA_KEY")) || (await getProp("DECOY_KEY"));
    if (!key || url.searchParams.get("key") !== key) return new Response(JSON.stringify({ ok: false }), { headers: { ...CORS, "Content-Type": "application/json" } });
    if ((await getProp("DECOY_MODE")) === "1") return new Response(JSON.stringify({ ok: true, items: [] }), { headers: { ...CORS, "Content-Type": "application/json" } });
    try {
      const band = S(url.searchParams.get("band") || "red").toLowerCase();
      const L = (await wsRpc("ws_ims_data", {})) as Record<string, unknown>[];
      const out = (L || []).filter((i) => i.ims !== false).map((i) => {
        const adc = Number(i.adc) || 0, lead = Number(i.lead) || 0, sf = Number(i.sf) || 0, mx = adc > 0 && lead > 0 && sf > 0 ? adc * lead * sf : 0;
        const avail = (Number(i.closing) || 0) - (Number(i.reserved) || 0) + (Number(i.transit) || 0); const pct = mx > 0 ? avail / mx * 100 : null;
        const b = pct === null ? "none" : pct < 33 ? "red" : pct < 66 ? "yellow" : pct <= 100 ? "green" : "purple";
        return { code: S(i.code), name: S(i.name), cat: S(i.cat_name), closing: Number(i.closing) || 0, transit: Number(i.transit) || 0, max: Math.round(mx * 100) / 100, pct: pct === null ? null : Math.round(pct), band: b, suggest: mx > 0 ? Math.max(0, Math.ceil(mx - avail)) : 0, days: adc > 0 ? Math.floor(((Number(i.closing) || 0) - (Number(i.reserved) || 0)) / adc) : null };
      }).filter((x) => band === "all" || x.band === band).sort((a, b) => a.cat.localeCompare(b.cat) || (a.pct ?? 999) - (b.pct ?? 999));
      return new Response(JSON.stringify({ ok: true, band, items: out }), { headers: { ...CORS, "Content-Type": "application/json" } });
    } catch (e) { return new Response(JSON.stringify({ ok: false, err: S((e as Error).message) }), { headers: { ...CORS, "Content-Type": "application/json" } }); }
  }
  if (req.method === "GET" && url.searchParams.get("fn") === "imssnap") { // v102: nightly IMS snapshot (backup workflow se)
    const key = (await getProp("ZIVA_KEY")) || (await getProp("DECOY_KEY"));
    if (!key || url.searchParams.get("key") !== key) return new Response(JSON.stringify({ ok: false }), { headers: { ...CORS, "Content-Type": "application/json" } });
    try { const r = await wsRpc("ws_ims_snapshot", {}); return new Response(JSON.stringify({ ok: true, r }), { headers: { ...CORS, "Content-Type": "application/json" } }); }
    catch (e) { return new Response(JSON.stringify({ ok: false, err: S((e as Error).message) }), { headers: { ...CORS, "Content-Type": "application/json" } }); }
  }
  if (req.method === "GET" && url.searchParams.get("fn") === "zitems") { // v96.2: Ziva catalog
    const key = (await getProp("ZIVA_KEY")) || (await getProp("DECOY_KEY"));
    if (!key || url.searchParams.get("key") !== key) return new Response(JSON.stringify({ ok: false, err: "no" }), { headers: { ...CORS, "Content-Type": "application/json" } });
    if ((await getProp("DECOY_MODE")) === "1") return new Response(JSON.stringify({ ok: true, items: [] }), { headers: { ...CORS, "Content-Type": "application/json" } });
    try { let items = memGet("zitems") as unknown[] | undefined; if (!items) { items = await zivaItems(); memSet("zitems", items, 120000); } return new Response(JSON.stringify({ ok: true, items }), { headers: { ...CORS, "Content-Type": "application/json" } }); }
    catch (e) { return new Response(JSON.stringify({ ok: false, err: S((e as Error).message) }), { headers: { ...CORS, "Content-Type": "application/json" } }); }
  }
  if (req.method === "GET" && url.searchParams.get("fn") === "zpic") { // v96: Ziva pics (name/finish/category search → photo URLs)
    const key = (await getProp("ZIVA_KEY")) || (await getProp("DECOY_KEY"));
    if (!key || url.searchParams.get("key") !== key) return new Response(JSON.stringify({ ok: false, err: "no" }), { headers: { ...CORS, "Content-Type": "application/json" } });
    if ((await getProp("DECOY_MODE")) === "1") return new Response(JSON.stringify({ ok: true, items: [] }), { headers: { ...CORS, "Content-Type": "application/json" } });
    try { const items = await zivaPics(S(url.searchParams.get("q")), Number(url.searchParams.get("n")) || 6); return new Response(JSON.stringify({ ok: true, items }), { headers: { ...CORS, "Content-Type": "application/json" } }); }
    catch (e) { return new Response(JSON.stringify({ ok: false, err: S((e as Error).message) }), { headers: { ...CORS, "Content-Type": "application/json" } }); }
  }
  if (req.method === "POST" && url.searchParams.get("fn") === "zarchive") { // v121: Apps Script → sheet rows archive (key)
    const key = (await getProp("ZIVA_KEY")) || (await getProp("DECOY_KEY"));
    if (!key || url.searchParams.get("key") !== key) return new Response(JSON.stringify({ ok: false, err: "no" }), { headers: { ...CORS, "Content-Type": "application/json" } });
    try {
      const b = await req.json();
      const sid = S(b.sheet_id), sname = S(b.sheet_name), tab = S(b.tab); if (!sid || !tab) throw new Error("sheet_id/tab?");
      const rows = (b.rows || []) as { n: number; v: unknown[] }[];
      if (rows.length) {
        const recs = rows.map((r) => ({ sheet_id: sid, sheet_name: sname, tab, row_no: Number(r.n), vals: r.v }));
        for (let i = 0; i < recs.length; i += 500) { const { error } = await SB.from("sheet_archive").upsert(recs.slice(i, i + 500), { onConflict: "sheet_id,tab,row_no" }); if (error) throw new Error(error.message); }
      }
      if (b.meta) { const m = b.meta as Record<string, unknown>; const { error } = await SB.from("sheet_archive_meta").upsert({ sheet_id: sid, tab, sheet_name: sname, sheet_rows: Number(m.rows) || 0, sheet_cols: Number(m.cols) || 0, header: m.header || [], done: !!m.done, updated_at: new Date().toISOString() }, { onConflict: "sheet_id,tab" }); if (error) throw new Error(error.message); }
      const { count } = await SB.from("sheet_archive").select("id", { count: "exact", head: true }).eq("sheet_id", sid).eq("tab", tab);
      return new Response(JSON.stringify({ ok: true, archived: count || 0 }), { headers: { ...CORS, "Content-Type": "application/json" } });
    } catch (e) { return new Response(JSON.stringify({ ok: false, err: S((e as Error).message) }), { headers: { ...CORS, "Content-Type": "application/json" } }); }
  }
  if (req.method === "POST" && url.searchParams.get("fn") === "zpicimport") { // v96.1: Apps Script photo/attrs import
    const key = (await getProp("ZIVA_KEY")) || (await getProp("DECOY_KEY"));
    if (!key || url.searchParams.get("key") !== key) return new Response(JSON.stringify({ ok: false, err: "no" }), { headers: { ...CORS, "Content-Type": "application/json" } });
    try { const b = await req.json(); const out = await zivaPicImport(((b && b.rows) || []) as PicRow[]); return new Response(JSON.stringify({ ok: true, ...out }), { headers: { ...CORS, "Content-Type": "application/json" } }); }
    catch (e) { return new Response(JSON.stringify({ ok: false, err: S((e as Error).message) }), { headers: { ...CORS, "Content-Type": "application/json" } }); }
  }
  if (req.method === "GET") return new Response(JSON.stringify({ ok: true, srv: SERVER_BUILD }), { headers: { ...CORS, "Content-Type": "application/json" } });
  try {
    const body = await req.json();
    const auth0 = (body.auth || {}) as Auth; auth0._ip = S(req.headers.get("x-forwarded-for") || req.headers.get("cf-connecting-ip") || "").split(",")[0].trim(); // v91
    const res = await route(S(body.fn), (body.args || []) as unknown[], auth0);
    return new Response(JSON.stringify({ ok: true, res }), { headers: { ...CORS, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, err: S((e as Error).message || e) }), { status: 200, headers: { ...CORS, "Content-Type": "application/json" } });
  }
});
