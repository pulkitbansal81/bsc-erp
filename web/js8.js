/* ===== js8.js — IMS (Inventory Management) · v102 =====
   Rahul Jain / BCoach "Ultimate IMS" concept wholesale module par:
   Max Level = ADC × Lead days (category) × Safety Factor · Available% = (Closing − SO reserved + PO transit) ÷ Max
   Bands: 🔴 <33 · 🟡 33–66 · 🟢 66–100 · 🟣 >100 · ⚪ setup baaki. Nightly snapshot → 15-din trend strip → SF review.
   Reorder → supplier-wise PO (existing PO module). Sab READ-ONLY except: lead/supplier/ADC/SF edits (Admin), Create PO. */
window._IMS_BUILD = "IMS v1.6";
window._imsTab = window._imsTab || "dash";
const IMS_B = { red: ["🔴", "Critical (<33%)", "#FDE2E2"], yellow: ["🟡", "Reorder (33–66%)", "#FFF3BF"], green: ["🟢", "Healthy (66–100%)", "#E3F6E5"], purple: ["🟣", "Overstock (>100%)", "#EBE3F7"], none: ["⚪", "Setup baaki", "#F1F3F6"] };

async function imsLoad(force) {
  if (window._IMS && !force) return window._IMS;
  busy(true, "IMS data…");
  try { window._IMS = (await gsRun("wsIms", [])) || []; } catch (e) { toast(e.message); window._IMS = window._IMS || []; }
  try { const k = "ims_snap_" + todayStr(); if (!localStorage.getItem(k)) { await gsRun("wsImsSnapshot", []); localStorage.setItem(k, "1"); } } catch (e) { /* cron bhi hai */ }
  busy(false); return window._IMS;
}
function imsMax(i) { return (num(i.adc) > 0 && num(i.lead) > 0 && num(i.sf) > 0) ? num(i.adc) * num(i.lead) * num(i.sf) : 0; }
function imsAvailQty(i) { return num(i.closing) - num(i.reserved) + (window._imsNoTransit ? 0 : num(i.transit)); }
function imsPct(i) { const m = imsMax(i); return m > 0 ? imsAvailQty(i) / m * 100 : null; }
function imsBand(i) { const p = imsPct(i); if (p === null) return "none"; return p < 33 ? "red" : p < 66 ? "yellow" : p <= 100 ? "green" : "purple"; }
function imsDaysLeft(i) { return num(i.adc) > 0 ? Math.max(0, Math.floor((num(i.closing) - num(i.reserved)) / num(i.adc))) : null; }
function imsAll() { return (window._IMS || []).filter(i => i.ims !== false); } // v1.3: item-level IMS flag
function imsRows() { // band filter sirf Dashboard par (v1.6 fix: Setup/Reorder mein list khaali ho jaati thi)
  const L = imsAll(); const q = String(window._imsQ || "").trim().toLowerCase(), cat = window._imsCat || "", band = window._imsTab === "dash" ? (window._imsBand || "") : "";
  return L.filter(i => (!cat || i.cat === cat) && (!q || (i.name + " " + i.code).toLowerCase().includes(q)) && (!band || imsBand(i) === band));
}
function imsStrip(i) { const s = String(i.strip || ""); if (!s) return '<span class="muted" style="font-size:.7rem">—</span>'; const col = { r: "#E5484D", y: "#E6B800", g: "#2E9E4F", p: "#8E5BD1", n: "#C9CED6" }; return `<span title="Last ${s.length} din (purana → aaj)" style="display:inline-flex;gap:1px">${s.split("").map(c => `<i style="display:inline-block;width:6px;height:12px;border-radius:1px;background:${col[c] || "#C9CED6"}"></i>`).join("")}</span>`; }
function imsThumb(code){ const it=(window.wsItemByCode?wsItemByCode(code):null)||{}; return it.photo_url? `<img src="${esc(it.photo_url)}" loading="lazy" style="width:36px;height:36px;object-fit:cover;border-radius:4px;border:1px solid var(--line);cursor:zoom-in;display:block" onclick="event.stopPropagation();wsPhotoView('${code}')">` : `<div style="width:36px;height:36px;border-radius:4px;border:1px dashed var(--line);background:#F6F8FB"></div>`; } // v112
function imsGoLedger(code){ window._wsTab="stock"; window._wsCat=""; window._wsStGlobalQ=""; window._wsStItem=code; window._wsLedgerFor=""; render(); } // v112: item ledger
function imsCatOpts2(sel) { const m = {}; (window._IMS || []).forEach(i => { m[i.cat] = i.cat_name; }); return Object.keys(m).sort((a, b) => wsNatCmp(m[a], m[b])).map(c => `<option value="${c}" ${sel === c ? "selected" : ""}>${esc(m[c])}</option>`).join(""); }

function wsIms() {
  if (!window._IMS) { imsLoad().then(() => render()); return `<div class="card muted">IMS data load ho raha hai…</div>`; }
  const t = window._imsTab;
  const tabs = [["dash", "📊 Dashboard"], ["sf", "🎛 SF Review"], ["reorder", "🛒 Reorder → PO"], ["setup", "⚙️ Setup"]];
  return `<div class="card" style="padding:.5rem .7rem;display:flex;gap:.4rem;flex-wrap:wrap;align-items:center">${tabs.map(x => `<button class="btn small ${t === x[0] ? "" : "ghost"}" onclick="window._imsTab='${x[0]}';render()">${x[1]}</button>`).join("")}
  <span style="margin-left:auto" class="muted" style="font-size:.75rem">${window._IMS_BUILD}</span> <button class="btn small ghost" title="Reload" onclick="imsLoad(true).then(()=>render())">⟳</button></div>
  ${t === "dash" ? imsDash() : t === "sf" ? imsSfReview() : t === "reorder" ? imsReorder() : imsSetup()}`;
}

/* ---------- Dashboard ---------- */
function imsDash() {
  const all = imsAll(); const cnt = { red: 0, yellow: 0, green: 0, purple: 0, none: 0 }; all.forEach(i => cnt[imsBand(i)]++);
  const rows = imsRows().slice().sort((a, b) => { const pa = imsPct(a), pb = imsPct(b); if (pa === null && pb === null) return wsNatCmp(a.name, b.name); if (pa === null) return 1; if (pb === null) return -1; return pa - pb; });
  return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.5rem;margin-top:.6rem">
  ${Object.keys(IMS_B).map(b => `<div class="card click" style="padding:.6rem .8rem;background:${IMS_B[b][2]};${window._imsBand === b ? "outline:2px solid var(--brand)" : ""}" onclick="window._imsBand=window._imsBand==='${b}'?'':'${b}';render()"><div style="font-size:1.4rem;font-weight:800">${cnt[b]}</div><div style="font-size:.78rem">${IMS_B[b][0]} ${IMS_B[b][1]}</div></div>`).join("")}
  <div class="card" style="padding:.6rem .8rem"><div style="font-size:1.4rem;font-weight:800">${all.length}</div><div style="font-size:.78rem">Total SKUs</div></div></div>
  <div class="card" style="margin-top:.6rem"><div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center">
  <select onchange="window._imsCat=this.value;render()" style="max-width:240px"><option value="">— Sab categories —</option>${imsCatOpts2(window._imsCat || "")}</select>
  <input id="ims-q" placeholder="Item search…" value="${esc(window._imsQ || "")}" oninput="window._imsQ=this.value;window._refocusId=this.id;render()" style="max-width:220px">
  <label class="rad" style="margin:0"><input type="checkbox" ${window._imsNoTransit ? "checked" : ""} onchange="window._imsNoTransit=this.checked;render()" style="width:auto"> Transit mat gino</label>
  ${window._imsBand ? `<button class="btn small ghost" onclick="window._imsBand='';render()">✖ Band filter hatao (${IMS_B[window._imsBand][0]})</button>` : ""}
  <span class="muted" style="font-size:.75rem;margin-left:auto">Avail% = (Closing − SO reserved ${window._imsNoTransit ? "" : "+ PO transit"}) ÷ Max · Max = ADC × Lead × SF</span></div>
  <div class="tbl-wrap" style="max-height:70vh;overflow:auto;margin-top:.5rem"><table><thead style="position:sticky;top:0;z-index:2"><tr><th></th><th></th><th>Item</th><th>Category</th><th class="r">Closing</th><th class="r" title="Open Sales Orders">Resv</th><th class="r" title="Open PO qty">Transit</th><th class="r">Max</th><th class="r">Avail%</th><th class="r" title="(Closing − Resv) ÷ ADC">Days left</th><th class="r">30d out</th><th class="r">ADC</th><th class="r">Lead</th><th class="r">SF</th><th>15-din</th></tr></thead>
  <tbody>${rows.map(i => { const b = imsBand(i), p = imsPct(i), m = imsMax(i), dl = imsDaysLeft(i); return `<tr class="click" style="background:${IMS_B[b][2]}" onclick="imsItemView('${i.code}')"><td>${IMS_B[b][0]}</td><td>${imsThumb(i.code)}</td><td><b>${esc(i.name)}</b>${i.ponos ? ` <span class="muted" style="font-size:.7rem">PO: ${esc(i.ponos)}</span>` : ""}</td><td class="muted">${esc(i.cat_name)}</td><td class="r">${qn(i.closing)}</td><td class="r muted">${num(i.reserved) ? qn(i.reserved) : ""}</td><td class="r">${num(i.transit) ? qn(i.transit) : ""}</td><td class="r">${m ? qn(m) : "—"}</td><td class="r"><b>${p === null ? "—" : Math.round(p) + "%"}</b></td><td class="r" style="${dl !== null && dl <= num(i.lead) ? "color:var(--bad);font-weight:700" : ""}">${dl === null ? "—" : dl}</td><td class="r">${qn(i.out30)}</td><td class="r">${i.adc == null ? "—" : qn(i.adc)}</td><td class="r">${i.lead == null ? "—" : qn(i.lead)}</td><td class="r">${i.sf == null ? "—" : qn(i.sf)}</td><td>${imsStrip(i)}</td></tr>`; }).join("") || `<tr><td colspan="15" class="muted">Koi item nahi.</td></tr>`}</tbody></table></div></div>`;
}
function imsItemView(code) {
  const i = (window._IMS || []).find(x => x.code === code); if (!i) return; const b = imsBand(i), p = imsPct(i), m = imsMax(i);
  openModal(i.name, `<div class="muted">${esc(i.cat_name)} · ${IMS_B[b][0]} ${IMS_B[b][1]}</div>
  <div class="tbl-wrap" style="margin-top:.5rem"><table>
  <tr><td>Closing (box)</td><td class="r"><b>${qn(i.closing)}</b></td></tr><tr><td>SO reserved (open)</td><td class="r">${qn(i.reserved)}</td></tr><tr><td>PO transit ${i.ponos ? "(" + esc(i.ponos) + ")" : ""}</td><td class="r">${qn(i.transit)}</td></tr>
  <tr><td>Max level = ADC ${i.adc == null ? "?" : qn(i.adc)} × Lead ${i.lead == null ? "?" : qn(i.lead)} × SF ${i.sf == null ? "?" : qn(i.sf)}</td><td class="r"><b>${m ? qn(m) : "—"}</b></td></tr>
  <tr><td>Available %</td><td class="r"><b>${p === null ? "—" : Math.round(p) + "%"}</b></td></tr><tr><td>Out 30 din / 90 din</td><td class="r">${qn(i.out30)} / ${qn(i.out90)}</td></tr>
  <tr><td>Days left</td><td class="r">${imsDaysLeft(i) ?? "—"}</td></tr><tr><td>Red days (15) / Purple days (30)</td><td class="r">${i.red15} / ${i.purple30}</td></tr><tr><td>Trend</td><td class="r">${imsStrip(i)}</td></tr></table></div>
  ${isAdmin() ? `<div class="form-grid" style="margin-top:.6rem"><div><label>ADC (box/din)</label><input type="number" step="any" id="imsv-adc" value="${i.adc == null ? "" : i.adc}"></div><div><label>SF</label><input type="number" step="any" id="imsv-sf" value="${i.sf == null ? "" : i.sf}"></div>
  <div><label>ADC mode</label><select id="imsv-mode"><option value="auto" ${i.adc_mode !== "manual" ? "selected" : ""}>auto (ADC auto-calc badal sakta hai)</option><option value="manual" ${i.adc_mode === "manual" ? "selected" : ""}>manual (lock)</option></select></div></div>
  <div style="margin-top:.6rem"><button class="btn" onclick="imsSaveItem('${code}')">💾 Save</button> <button class="btn ghost" onclick="closeModal();imsGoLedger('${code}')">📒 Item ledger</button></div>` : ""}`);
}
async function imsSaveItem(code) {
  const o = { kind: "item", code, adc: $("imsv-adc").value === "" ? null : num($("imsv-adc").value), sf: $("imsv-sf").value === "" ? null : num($("imsv-sf").value), adc_mode: $("imsv-mode").value };
  busy(true, "…"); try { await gsRun("wsImsSet", [[o]]); const i = (window._IMS || []).find(x => x.code === code); if (i) Object.assign(i, { adc: o.adc, sf: o.sf, adc_mode: o.adc_mode }); busy(false); closeModal(); toast("Saved ✓"); render(); } catch (e) { busy(false); toast(e.message); }
}

/* ---------- SF Review (15-din baithak) ---------- */
function imsSfReview() {
  const L = imsAll().filter(i => imsMax(i) > 0);
  const up = L.filter(i => num(i.red15) >= 8 && num(i.out30) > 0).sort((a, b) => b.red15 - a.red15 || b.out30 - a.out30);
  const down = L.filter(i => num(i.days30) >= 20 && num(i.purple30) >= num(i.days30) && num(i.purple30) >= 20).sort((a, b) => (imsPct(b) || 0) - (imsPct(a) || 0));
  const nodata = imsAll().some(i => String(i.strip || "").length >= 15) ? "" : `<div class="muted" style="font-size:.8rem;margin-top:.4rem">ℹ Trend ke liye roz raat snapshot banta hai — 15 din baad ye list poori tarah kaam karegi (abhi ${Math.max(0, ...imsAll().map(i => String(i.strip || "").length))} din ka data).</div>`;
  const row = (i, why) => `<tr style="background:${IMS_B[imsBand(i)][2]}"><td style="display:flex;gap:.4rem;align-items:center">${imsThumb(i.code)}<div><b style="cursor:pointer;text-decoration:underline dotted" onclick="imsGoLedger('${i.code}')">${esc(i.name)}</b><div class="muted" style="font-size:.72rem">${esc(i.cat_name)} · ${why}</div></div></td><td class="r">${qn(i.closing)}</td><td class="r">${qn(imsMax(i))}</td><td class="r">${Math.round(imsPct(i))}%</td><td class="r">${qn(i.out30)}</td><td>${imsStrip(i)}</td><td class="r">${isAdmin() ? `<input type="number" step="0.5" value="${i.sf == null ? "" : i.sf}" style="width:64px;text-align:right;padding:.2rem .3rem" onchange="imsSfInline('${i.code}',this)">` : qn(i.sf)}</td><td class="r muted">${i.adc == null ? "—" : qn(i.adc)} × ${i.lead == null ? "—" : qn(i.lead)}</td></tr>`;
  const tbl = (rows, why) => `<div class="tbl-wrap"><table><tr><th>Item</th><th class="r">Closing</th><th class="r">Max</th><th class="r">Avail%</th><th class="r">30d out</th><th>15-din</th><th class="r">SF ✎</th><th class="r">ADC × Lead</th></tr>${rows.map(i => row(i, why(i))).join("") || `<tr><td colspan="8" class="muted">Abhi koi nahi.</td></tr>`}</table></div>`;
  return `<div class="card" style="margin-top:.6rem"><div class="section-h"><h3>⬆ SF badhao? — baar-baar RED, phir bhi bik raha hai (${up.length})</h3><div class="ln"></div></div>
  <div class="muted" style="font-size:.78rem">Rule: last 15 din mein ≥8 din red + 30 din mein sale > 0. SF badhao → Max badhega → reorder zyada. ${nodata}</div>${tbl(up, i => i.red15 + "/15 din red")}</div>
  <div class="card" style="margin-top:.6rem"><div class="section-h"><h3>⬇ SF ghatao? — lagataar PURPLE (${down.length})</h3><div class="ln"></div></div>
  <div class="muted" style="font-size:.78rem">Rule: last 30 din har din overstock. SF ghatao → Max ghatega → reorder kam (0 nahi hota — ADC se bikri ka hisaab rehta hai).</div>${tbl(down, i => i.purple30 + "/" + i.days30 + " din purple")}</div>`;
}
async function imsSfInline(code, el) {
  el.style.background = "#FFFBE6"; try { await gsRun("wsImsSet", [[{ kind: "item", code, sf: el.value === "" ? null : num(el.value) }]]); const i = (window._IMS || []).find(x => x.code === code); if (i) i.sf = el.value === "" ? null : num(el.value); el.style.background = "#E8F7EC"; setTimeout(() => render(), 600); } catch (e) { el.style.background = "#FDE2E2"; toast(e.message); }
}

/* ---------- Reorder → PO ---------- */
function imsSuggest(i) { const m = imsMax(i); return m > 0 ? Math.max(0, Math.ceil(m - (num(i.closing) - num(i.reserved)) - num(i.transit))) : 0; }
function imsReorder() {
  window._imsRo = window._imsRo || {}; const R = window._imsRo;
  const L = imsRows().filter(i => imsMax(i) > 0 && (window._imsRoAll || imsSuggest(i) > 0));
  const bySup = {}; L.forEach(i => { const k = i.supplier || ""; (bySup[k] = bySup[k] || []).push(i); });
  const supName = c => c ? ((wsParties().find(p => p.code === c) || {}).name || c) : "⚠ Supplier set nahi (Setup → category)";
  const sel = Object.keys(R).filter(c => R[c] && R[c].on && num(R[c].qty) > 0);
  return `<div class="card" style="margin-top:.6rem"><div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center">
  <select onchange="window._imsCat=this.value;render()" style="max-width:240px"><option value="">— Sab categories —</option>${imsCatOpts2(window._imsCat || "")}</select>
  <label class="rad" style="margin:0"><input type="checkbox" ${window._imsRoAll ? "checked" : ""} onchange="window._imsRoAll=this.checked;render()" style="width:auto"> Sab items dikhao (suggested 0 bhi)</label>
  <span class="muted" style="font-size:.75rem">Suggested = Max − (Closing − Resv) − Transit</span>
  <span style="margin-left:auto"><button class="btn" ${sel.length ? "" : "disabled"} onclick="imsCreatePOs()">📋 Create PO (${sel.length} items)</button></span></div>
  ${Object.keys(bySup).sort((a, b) => wsNatCmp(supName(a), supName(b))).map(sup => { const items = bySup[sup].sort((a, b) => wsNatCmp(a.cat_name, b.cat_name) || wsNatCmp(a.name, b.name)); const n = items.filter(i => R[i.code] && R[i.code].on).length;
    return `<div class="section-h" style="margin-top:.8rem"><h3>🏭 ${esc(supName(sup))} <span class="muted" style="font-size:.78rem">(${items.length} items${n ? " · " + n + " tick" : ""})</span></h3><div class="ln"></div>${sup ? `<button class="btn small ghost" onclick="imsRoTickAll(${JSON.stringify(items.map(i => i.code)).replace(/"/g, "&quot;")},${!n})">${n ? "✖ Untick" : "✓ Sab tick"}</button>` : ""}</div>
    <div class="tbl-wrap"><table><tr><th></th><th></th><th>Item</th><th>Category</th><th class="r">Closing</th><th class="r">Resv</th><th class="r">Transit</th><th class="r">Max</th><th class="r">Avail%</th><th class="r">Suggested</th><th class="r">Order qty (box)</th></tr>
    ${items.map(i => { const r = R[i.code] || {}; const sg = imsSuggest(i); return `<tr style="background:${IMS_B[imsBand(i)][2]}"><td>${sup ? `<input type="checkbox" ${r.on ? "checked" : ""} onchange="imsRoTick('${i.code}',this.checked,${sg})" style="width:auto">` : ""}</td><td>${imsThumb(i.code)}</td><td><b style="cursor:pointer;text-decoration:underline dotted" title="Item ledger" onclick="imsGoLedger('${i.code}')">${esc(i.name)}</b>${i.ponos ? ` <span class="muted" style="font-size:.7rem">PO: ${esc(i.ponos)}</span>` : ""}</td><td class="muted">${esc(i.cat_name)}</td><td class="r">${qn(i.closing)}</td><td class="r muted">${num(i.reserved) ? qn(i.reserved) : ""}</td><td class="r">${num(i.transit) ? qn(i.transit) : ""}</td><td class="r">${qn(imsMax(i))}</td><td class="r">${Math.round(imsPct(i))}%</td><td class="r"><b>${sg}</b></td><td class="r">${sup ? `<input type="number" step="1" min="0" value="${r.qty != null ? r.qty : sg}" style="width:80px;text-align:right;padding:.2rem .3rem" onchange="imsRoQty('${i.code}',this.value)">` : ""}</td></tr>`; }).join("")}</table></div>`; }).join("") || `<div class="muted" style="margin-top:.6rem">Koi reorder suggestion nahi${(window._IMS || []).some(i => imsMax(i) > 0) ? "" : " — pehle Setup mein ADC / Lead / SF bharo"}.</div>`}</div>`;
}
function imsRoTick(code, on, sg) { const R = window._imsRo; R[code] = Object.assign(R[code] || { qty: sg }, { on }); render(); }
function imsRoQty(code, v) { const R = window._imsRo; R[code] = Object.assign(R[code] || {}, { qty: num(v), on: num(v) > 0 ? true : (R[code] || {}).on }); render(); }
function imsRoTickAll(codes, on) { const R = window._imsRo; codes.forEach(c => { const i = (window._IMS || []).find(x => x.code === c); R[c] = Object.assign(R[c] || { qty: imsSuggest(i) }, { on }); }); render(); }
async function imsCreatePOs() {
  const R = window._imsRo || {}; const L = imsAll();
  const picked = L.filter(i => R[i.code] && R[i.code].on && num(R[i.code].qty) > 0 && i.supplier);
  if (!picked.length) return toast("Kuch tick karo (supplier set hona chahiye).");
  const bySup = {}; picked.forEach(i => { (bySup[i.supplier] = bySup[i.supplier] || []).push(i); });
  const sups = Object.keys(bySup); const supName = c => (wsParties().find(p => p.code === c) || {}).name || c;
  if (!confirm(sups.length + " PO banenge:\n" + sups.map(s => "• " + supName(s) + " — " + bySup[s].length + " items").join("\n") + "\n\nPO module mein 'Issue PO pending' mein aayenge. Theek?")) return;
  busy(true, "PO ban rahe hain…"); const made = [];
  try {
    for (const s of sups) {
      const items = bySup[s].map(i => ({ item_code: i.code, qty: num(R[i.code].qty), unit: "Box" }));
      const r = await gsRun("wsPoCreate", [{ party_code: s, podate: todayStr(), self_notes: "IMS reorder " + todayStr(), supplier_notes: "" }, items]);
      made.push(r && r.pono ? r.pono : "PO"); bySup[s].forEach(i => { delete R[i.code]; });
    }
    busy(false); toast("✓ PO: " + made.join(", ")); window._PO = null; await imsLoad(true); render();
  } catch (e) { busy(false); toast(e.message + (made.length ? " · bane: " + made.join(", ") : "")); await imsLoad(true); render(); }
}

/* ---------- Setup ---------- */
function imsSetup() {
  const L = imsAll(); const adm = isAdmin(); const excl = (window._IMS || []).filter(i => i.ims === false);
  const cats = {}; L.forEach(i => { if (!cats[i.cat]) cats[i.cat] = { code: i.cat, name: i.cat_name, lead: i.lead, supplier: i.supplier, n: 0, set: 0 }; cats[i.cat].n++; if (imsMax(i) > 0) cats[i.cat].set++; });
  const allCats = wsCats().filter(c => !cats[c.code]);
  const sups = wsParties().slice().sort((a, b) => wsNatCmp(a.name, b.name));
  const rows = imsRows();
  const D = window._imsCatDraft = window._imsCatDraft || {}; const nD = Object.keys(D).length;
  const dv = (code, k, cur) => (D[code] && k in D[code]) ? D[code][k] : cur;
  return `<div class="card" style="margin-top:.6rem"><div class="section-h"><h3>Formula</h3><div class="ln"></div></div>
  <div style="font-size:.9rem"><b>Max Level = ADC × Lead days × SF</b> · ADC = avg daily consumption (box/din) · Lead = indent se maal aane tak (category/supplier-wise) · SF = safety factor (owner ka knob)</div></div>
  <div class="card" style="margin-top:.6rem"><div class="section-h"><h3>1. Categories — Lead days + Supplier (${Object.keys(cats).length})</h3><div class="ln"></div>${adm ? `<button class="btn small ${nD ? "" : "ghost"}" ${nD ? "" : "disabled"} onclick="imsCatSaveAll()">💾 Save changes${nD ? " (" + nD + ")" : ""}</button>` : ""}</div>
  ${adm ? '<div class="muted" style="font-size:.76rem;margin-bottom:.3rem">Lead / Supplier / IMS tick jitne chaahe badlo, phir ek baar <b>Save changes</b>.</div>' : ""}
  <div class="tbl-wrap" id="ims-cat-wrap" style="max-height:50vh;overflow:auto"><table><tr><th>Category</th><th class="r">Items</th><th class="r">Setup done</th><th class="r">Lead days</th><th>Supplier (PO party)</th><th>IMS</th></tr>
  ${Object.values(cats).sort((a, b) => wsNatCmp(a.name, b.name)).map(c => `<tr><td><b>${esc(c.name)}</b></td><td class="r">${c.n}</td><td class="r ${c.set === c.n ? "" : "muted"}">${c.set}/${c.n}</td><td class="r">${adm ? `<input type="number" step="1" value="${dv(c.code, "lead_days", c.lead) ?? ""}" style="width:64px;text-align:right;padding:.2rem .3rem;${D[c.code] && "lead_days" in D[c.code] ? "background:#FFF8E6" : ""}" onchange="imsCatDraft('${c.code}',{lead_days:this.value===''?null:num(this.value)})">` : (c.lead ?? "—")}</td><td>${adm ? `<select style="padding:.2rem .3rem;font-size:.82rem;max-width:220px;${D[c.code] && "supplier_code" in D[c.code] ? "background:#FFF8E6" : ""}" onchange="imsCatDraft('${c.code}',{supplier_code:this.value})"><option value="">— chuno —</option>${sups.map(p => `<option value="${p.code}" ${dv(c.code, "supplier_code", c.supplier) === p.code ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>` : esc((sups.find(p => p.code === c.supplier) || {}).name || "—")}</td><td>${adm ? `<input type="checkbox" ${dv(c.code, "ims", true) ? "checked" : ""} title="Untick = is category ko IMS se bahar" onchange="imsCatDraft('${c.code}',{ims:this.checked})" style="width:auto">` : "✓"}</td></tr>`).join("")}
  ${allCats.length ? `<tr><td colspan="6" class="muted" style="font-size:.78rem">IMS se bahar: ${allCats.map(c => `${esc(c.name)} ${adm ? `<label class="rad" style="display:inline-flex;margin:0 .4rem 0 .1rem"><input type="checkbox" ${dv(c.code, "ims", false) ? "checked" : ""} onchange="imsCatDraft('${c.code}',{ims:this.checked})" style="width:auto"> shamil</label>` : ""}`).join(" · ")}</td></tr>` : ""}</table></div></div>
  <div class="card" style="margin-top:.6rem"><div class="section-h"><h3>2. Items — ADC + SF</h3><div class="ln"></div>${adm ? `<button class="btn small ghost" onclick="imsXlsDownload()">⬇ Excel</button> <button class="btn small ghost" onclick="imsXlsUpload()">⬆ Excel</button> <button class="btn small dark" onclick="imsAdcAuto()">⟳ ADC auto (90 din)</button>` : ""}</div>
  <div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin-bottom:.4rem"><select onchange="window._imsCat=this.value;render()" style="max-width:240px"><option value="">— Sab categories —</option>${imsCatOpts2(window._imsCat || "")}</select><input id="ims-q2" placeholder="Item search…" value="${esc(window._imsQ || "")}" oninput="window._imsQ=this.value;window._refocusId=this.id;render()" style="max-width:220px">
  ${adm ? `<span class="muted" style="font-size:.75rem">SF sab ko ek saath: </span><input type="number" step="0.5" id="ims-sf-all" placeholder="e.g. 4.5" style="width:70px"> <button class="btn small ghost" onclick="imsSfBulk()">Apply (filter wale ${rows.length})</button>` : ""}</div>
  <div class="tbl-wrap" id="ims-item-wrap" style="max-height:60vh;overflow:auto"><table><thead style="position:sticky;top:0;z-index:2"><tr><th title="Untick = item IMS se bahar">IMS</th><th></th><th>Item</th><th>Category</th><th class="r">90d out</th><th class="r">ADC</th><th>Mode</th><th class="r">SF</th><th class="r">Lead</th><th class="r">Max</th></tr></thead>
  <tbody>${rows.map(i => `<tr><td>${adm ? `<input type="checkbox" checked title="Untick = IMS se bahar" onchange="imsItemIms('${i.code}',false)" style="width:auto">` : "✓"}</td><td>${imsThumb(i.code)}</td><td><b style="cursor:pointer;text-decoration:underline dotted" title="Item ledger" onclick="imsGoLedger('${i.code}')">${esc(i.name)}</b></td><td class="muted">${esc(i.cat_name)}</td><td class="r muted">${qn(i.out90)}</td><td class="r">${adm ? `<input type="number" step="any" value="${i.adc == null ? "" : i.adc}" style="width:70px;text-align:right;padding:.2rem .3rem" onchange="imsItemInline('${i.code}',{adc:this.value===''?null:num(this.value)},this)">` : (i.adc ?? "—")}</td><td>${adm ? `<select style="padding:.15rem .3rem;font-size:.78rem" onchange="imsItemInline('${i.code}',{adc_mode:this.value},this)"><option value="auto" ${i.adc_mode !== "manual" ? "selected" : ""}>auto</option><option value="manual" ${i.adc_mode === "manual" ? "selected" : ""}>manual</option></select>` : esc(i.adc_mode)}</td><td class="r">${adm ? `<input type="number" step="0.5" value="${i.sf == null ? "" : i.sf}" style="width:60px;text-align:right;padding:.2rem .3rem" onchange="imsItemInline('${i.code}',{sf:this.value===''?null:num(this.value)},this)">` : (i.sf ?? "—")}</td><td class="r muted">${i.lead ?? "—"}</td><td class="r"><b>${imsMax(i) ? qn(imsMax(i)) : "—"}</b></td></tr>`).join("")}</tbody></table></div>
  ${excl.length ? `<details style="margin-top:.6rem"><summary class="muted" style="cursor:pointer">IMS se bahar items (${excl.length}) — wapas shamil karne ke liye tick</summary><div class="tbl-wrap" style="max-height:40vh;overflow:auto"><table>${excl.sort((a, b) => wsNatCmp(a.cat_name, b.cat_name) || wsNatCmp(a.name, b.name)).map(i => `<tr><td>${adm ? `<input type="checkbox" onchange="imsItemIms('${i.code}',true)" style="width:auto">` : ""}</td><td>${imsThumb(i.code)}</td><td>${esc(i.name)}</td><td class="muted">${esc(i.cat_name)}</td></tr>`).join("")}</table></div></details>` : ""}</div>`;
}
async function imsItemIms(code, on) { const i = (window._IMS || []).find(x => x.code === code); if (!i) return; const w = $("ims-item-wrap"); const st = w ? w.scrollTop : 0, py = window.scrollY;
  try { await gsRun("wsImsSet", [[{ kind: "item", code, ims: on }]]); i.ims = on; render(); setTimeout(() => { const w2 = $("ims-item-wrap"); if (w2) w2.scrollTop = st; window.scrollTo(0, py); }, 0); } catch (e) { toast(e.message); render(); } }
function imsCatDraft(code, o) { const D = window._imsCatDraft = window._imsCatDraft || {}; D[code] = Object.assign(D[code] || {}, o);
  const w = $("ims-cat-wrap"); const st = w ? w.scrollTop : 0, py = window.scrollY; render(); // scroll wahin rakho
  setTimeout(() => { const w2 = $("ims-cat-wrap"); if (w2) w2.scrollTop = st; window.scrollTo(0, py); }, 0); }
async function imsCatSaveAll() { const D = window._imsCatDraft || {}; const rows = Object.keys(D).map(code => Object.assign({ kind: "cat", code }, D[code])); if (!rows.length) return;
  busy(true, "Saving " + rows.length + " categories…"); try { await gsRun("wsImsSet", [rows]); window._imsCatDraft = {}; busy(false); toast("✓ " + rows.length + " categories saved"); await imsLoad(true); render(); } catch (e) { busy(false); toast(e.message); } }
async function imsCatSet(code, o, el) { el.style.outline = "2px solid #F1D9A0"; try { await gsRun("wsImsSet", [[Object.assign({ kind: "cat", code }, o)]]); (window._IMS || []).forEach(i => { if (i.cat === code) { if ("lead_days" in o) i.lead = o.lead_days; if ("supplier_code" in o) i.supplier = o.supplier_code; } }); el.style.outline = "2px solid #7BC67E"; if ("ims" in o) await imsLoad(true); setTimeout(() => render(), 300); } catch (e) { el.style.outline = "2px solid var(--bad)"; toast(e.message); } }
async function imsItemInline(code, o, el) { el.style.outline = "2px solid #F1D9A0"; try { await gsRun("wsImsSet", [[Object.assign({ kind: "item", code }, o)]]); const i = (window._IMS || []).find(x => x.code === code); if (i) Object.assign(i, o); el.style.outline = "2px solid #7BC67E"; setTimeout(() => { el.style.outline = ""; render(); }, 500); } catch (e) { el.style.outline = "2px solid var(--bad)"; toast(e.message); } }
async function imsSfBulk() { const v = $("ims-sf-all").value; if (v === "") return toast("SF likho."); const rows = imsRows(); if (!confirm(rows.length + " items par SF = " + v + " set hoga. Theek?")) return; busy(true, "…"); try { await gsRun("wsImsSet", [rows.map(i => ({ kind: "item", code: i.code, sf: num(v) }))]); rows.forEach(i => i.sf = num(v)); busy(false); toast("✓ " + rows.length + " items"); render(); } catch (e) { busy(false); toast(e.message); } }
async function imsXlsDownload() {
  busy(true, "Excel…"); try { await loadSheetJS(); } catch (e) { busy(false); return toast(e.message); }
  const rows = [["Code", "Item", "Category", "Lead days (category)", "90d out (box)", "ADC (box/day)", "SF", "ADC mode (auto/manual)", "IMS (y/n)"]].concat((window._IMS || []).slice().sort((a, b) => wsNatCmp(a.cat_name, b.cat_name) || wsNatCmp(a.name, b.name)).map(i => [i.code, i.name, i.cat_name, i.lead ?? "", num(i.out90), i.adc ?? "", i.sf ?? "", i.adc_mode || "auto", i.ims === false ? "n" : "y"]));
  const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(rows); ws["!cols"] = [{ wch: 12 }, { wch: 40 }, { wch: 26 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 8 }, { wch: 12 }]; XLSX.utils.book_append_sheet(wb, ws, "IMS");
  XLSX.writeFile(wb, "ims-adc-sf-" + todayStr() + ".xlsx"); busy(false); toast("Excel download — ADC / SF / mode bhar ke upload karo (Code mat badalna). Lead days Setup table se.");
}
function imsXlsUpload() { openModal("⬆ IMS Excel", `<div class="muted" style="font-size:.8rem">"⬇ Excel" wali file mein <b>ADC</b>, <b>SF</b>, <b>ADC mode</b> bharo. Khaali cell = nahi badlega. Code se match.</div><input type="file" id="imsx-file" accept=".xlsx,.xls,.csv" style="margin-top:.6rem" onchange="imsXlsParse(this)"><div id="imsx-prev" style="margin-top:.6rem"></div>`); }
async function imsXlsParse(inp) {
  const f = inp.files && inp.files[0]; if (!f) return; busy(true, "Padh raha hoon…"); try { await loadSheetJS(); } catch (e) { busy(false); return toast(e.message); }
  const rd = new FileReader(); rd.onload = e => { try {
    const wb = XLSX.read(new Uint8Array(e.target.result), { type: "array" }); const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
    const hdr = (aoa[0] || []).map(x => String(x).toLowerCase()); const ci = hdr.findIndex(h => /^code$/.test(h)), ai = hdr.findIndex(h => /^adc/.test(h)), si = hdr.findIndex(h => /^sf$/.test(h)), mi = hdr.findIndex(h => /mode/.test(h)), ii = hdr.findIndex(h => /^ims/.test(h));
    if (ci < 0) { busy(false); return toast("Code column nahi mila."); }
    const numOr = v => { const t = String(v ?? "").trim(); return t === "" ? "" : (isNaN(Number(t)) ? "" : Number(t)); };
    const rows = []; for (const r of aoa.slice(1)) { const code = String(r[ci] || "").trim(); if (!code) continue; const o = { kind: "item", code }; if (ai >= 0 && numOr(r[ai]) !== "") o.adc = numOr(r[ai]); if (si >= 0 && numOr(r[si]) !== "") o.sf = numOr(r[si]); if (mi >= 0 && /manual|auto/i.test(String(r[mi]))) o.adc_mode = /manual/i.test(String(r[mi])) ? "manual" : "auto"; if (ii >= 0 && /^(y|n|yes|no)$/i.test(String(r[ii]).trim())) o.ims = /^y/i.test(String(r[ii]).trim()); if (Object.keys(o).length > 2) rows.push(o); }
    window._imsXls = rows; busy(false);
    $("imsx-prev").innerHTML = `<b>${rows.length}</b> items update honge. <button class="btn" onclick="imsXlsSave()">💾 Save</button>`;
  } catch (err) { busy(false); toast("Padh nahi paya: " + err.message); } }; rd.readAsArrayBuffer(f);
}
async function imsXlsSave() { const rows = window._imsXls || []; if (!rows.length) return; busy(true, "Saving…"); try { const r = await gsRun("wsImsSet", [rows]); busy(false); closeModal(); toast("✓ " + r.n + " items"); await imsLoad(true); render(); } catch (e) { busy(false); toast(e.message); } }
async function imsAdcAuto() {
  busy(true, "ADC calc (90 din)…"); let r; try { r = await gsRun("wsImsAdc", [90, false]); } catch (e) { busy(false); return toast(e.message); } busy(false);
  const rows = (r.rows || []).filter(x => x.mode !== "manual");
  openModal("⟳ ADC auto — preview (" + r.days + " din)", `<div class="muted" style="font-size:.8rem">ADC = (SALE − SRETURN box, last ${r.days} din) ÷ ${r.days}. <b>manual</b> mode wale items skip. ERP mein sale data jitne din ka hai utna hi ginega — isliye 3 mahine ka data hone par hi apply karo.</div>
  <div class="tbl-wrap" style="max-height:55vh;overflow:auto;margin-top:.5rem"><table><tr><th>Item</th><th class="r">Purana ADC</th><th class="r">Naya ADC</th></tr>${rows.slice(0, 400).map(x => `<tr><td>${esc(x.name)}</td><td class="r muted">${x.old ?? "—"}</td><td class="r"><b>${x.new}</b></td></tr>`).join("")}${rows.length > 400 ? `<tr><td colspan="3" class="muted">… +${rows.length - 400}</td></tr>` : ""}</table></div>
  <div style="margin-top:.6rem"><button class="btn" onclick="imsAdcApply()">✓ Apply (${rows.length} items)</button> <button class="btn ghost" onclick="closeModal()">Cancel</button></div>`);
}
async function imsAdcApply() { busy(true, "Applying…"); try { const r = await gsRun("wsImsAdc", [90, true]); busy(false); closeModal(); toast("✓ ADC updated: " + r.n + " items"); await imsLoad(true); render(); } catch (e) { busy(false); toast(e.message); } }

/* ===== v105: Sales Analytics (Admin) ===== */
window._anFrom = window._anFrom || (new Date().getFullYear() + "-04-01" <= todayStr() ? new Date().getFullYear() + "-04-01" : (new Date().getFullYear() - 1) + "-04-01"); // FY start
window._anTo = window._anTo || todayStr();
window._anEx = window._anEx || JSON.parse(localStorage.getItem("ws_an_excl") || "{}"); // excluded dealers (persist)
window._anSort = window._anSort || "amt_desc";
async function anLoad(force) {
  const key = window._anFrom + "|" + window._anTo; if (window._AN && window._AN._key === key && !force) return window._AN;
  busy(true, "Analytics…"); try { const d = await gsRun("wsAnalytics", [window._anFrom, window._anTo]); d._key = key; window._AN = d; } catch (e) { toast(e.message); } busy(false); return window._AN;
}
function anSetRange(f, t) { window._anFrom = f; window._anTo = t; window._AN = null; render(); }
function anPreset(p) { const d = new Date(), y = d.getFullYear(), m = d.getMonth(); const iso = x => x.toISOString().slice(0, 10); const t = todayStr();
  if (p === "month") return anSetRange(iso(new Date(y, m, 1)), t); if (p === "pmonth") return anSetRange(iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0)));
  if (p === "30") { const s = new Date(d); s.setDate(s.getDate() - 29); return anSetRange(iso(s), t); } if (p === "90") { const s = new Date(d); s.setDate(s.getDate() - 89); return anSetRange(iso(s), t); }
  if (p === "fy") { const fy = (m >= 3 ? y : y - 1) + "-04-01"; return anSetRange(fy, t); } if (p === "all") return anSetRange("2020-01-01", t); }
function anToggle(code) { if (window._anEx[code]) delete window._anEx[code]; else window._anEx[code] = 1; localStorage.setItem("ws_an_excl", JSON.stringify(window._anEx)); render(); }
function anBar(v, max, color) { const w = max > 0 ? Math.max(1, Math.round(v / max * 100)) : 0; return `<div style="background:#EEF1F5;border-radius:3px;height:10px;width:100%"><div style="width:${w}%;height:10px;border-radius:3px;background:${color || "var(--brand)"}"></div></div>`; }
function wsAnalytics() {
  const D = window._AN; if (!D || D._key !== window._anFrom + "|" + window._anTo) { anLoad().then(() => render()); return `<div class="card muted">Analytics load ho raha hai…</div>`; }
  const ex = window._anEx; const dealers = (D.dealers || []).map(d => Object.assign({}, d, { ex: !!ex[d.code] }));
  const inc = dealers.filter(d => !d.ex); const incSet = new Set(inc.map(d => d.code));
  const tot = inc.reduce((a, d) => a + num(d.amt), 0), totRet = inc.reduce((a, d) => a + num(d.ret), 0), nV = inc.reduce((a, d) => a + num(d.n), 0);
  const totAll = dealers.reduce((a, d) => a + num(d.amt), 0);
  const days = Math.max(1, Math.round((new Date(window._anTo) - new Date(window._anFrom)) / 86400000) + 1);
  const sortFns = { amt_desc: (a, b) => b.amt - a.amt, amt_asc: (a, b) => a.amt - b.amt, n_desc: (a, b) => b.n - a.n, last_desc: (a, b) => String(b.last || "").localeCompare(String(a.last || "")), last_asc: (a, b) => String(a.last || "").localeCompare(String(b.last || "")), bal_desc: (a, b) => b.bal - a.bal, name: (a, b) => wsNatCmp(a.name, b.name) };
  const sorted = dealers.slice().sort(sortFns[window._anSort] || sortFns.amt_desc);
  // items / categories from lines (excluded dealers hata ke)
  const items = {}, cats = {}, gpD = {}; let gpTot = { a: 0, k: 0, na: 0, nq: 0 };
  (D.lines || []).forEach(l => { if (!incSet.has(l.p)) return; const it = items[l.i] = items[l.i] || { code: l.i, name: l.n, cat: l.c, q: 0, a: 0, k: 0, na: 0, dl: new Set() }; it.q += num(l.q); it.a += num(l.a); it.k += num(l.k); it.na += num(l.na); it.dl.add(l.p);
    const c = cats[l.c || "—"] = cats[l.c || "—"] || { name: l.c || "—", q: 0, a: 0, k: 0, na: 0, nq: 0 }; c.q += num(l.q); c.a += num(l.a); c.k += num(l.k); c.na += num(l.na); c.nq += num(l.nq);
    const g = gpD[l.p] = gpD[l.p] || { a: 0, k: 0, na: 0 }; g.a += num(l.a); g.k += num(l.k); g.na += num(l.na);
    gpTot.a += num(l.a); gpTot.k += num(l.k); gpTot.na += num(l.na); gpTot.nq += num(l.nq); });
  // v115 GP: sirf un lines par jahan purchase price hai (a − na = costed sale)
  const gp = o => ({ sale: o.a - o.na, gp: (o.a - o.na) - o.k, pct: (o.a - o.na) > 0 ? ((o.a - o.na) - o.k) / (o.a - o.na) * 100 : null });
  const gpCats = Object.values(cats).map(c => Object.assign({ name: c.name, q: c.q, a: c.a, na: c.na, nq: c.nq }, gp(c))).filter(c => c.sale > 0 || c.na > 0).sort((x, y) => y.gp - x.gp);
  const gpCl = dealers.filter(d => !d.ex && gpD[d.code]).map(d => Object.assign({ code: d.code, name: d.name, a: gpD[d.code].a, na: gpD[d.code].na }, gp(gpD[d.code]))).filter(d => d.sale > 0 || d.na > 0).sort((x, y) => y.gp - x.gp);
  const gpItems = Object.values(items).map(i => Object.assign({ name: i.name, cat: i.cat, q: i.q, a: i.a, na: i.na }, gp(i))).filter(i => i.sale > 0).sort((x, y) => y.gp - x.gp).slice(0, 25);
  const G = gp(gpTot), cov = gpTot.a > 0 ? Math.round((gpTot.a - gpTot.na) / gpTot.a * 100) : 0;
  const topI = Object.values(items).sort((a, b) => b.a - a.a).slice(0, 25), topQ = Object.values(items).sort((a, b) => b.q - a.q).slice(0, 10), catL = Object.values(cats).sort((a, b) => b.a - a.a);
  const maxCat = Math.max(1, ...catL.map(c => c.a)), maxM = Math.max(1, ...(D.months || []).map(m => num(m.amt)));
  const top5 = inc.slice().sort((a, b) => b.amt - a.amt).slice(0, 5).reduce((a, d) => a + num(d.amt), 0);
  const dowN = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]; const maxDow = Math.max(1, ...(D.dow || []).map(x => num(x.amt)));
  const card = (v, l, sub) => `<div class="card" style="padding:.6rem .8rem"><div style="font-size:1.25rem;font-weight:800">${v}</div><div style="font-size:.78rem">${l}</div>${sub ? `<div class="muted" style="font-size:.7rem">${sub}</div>` : ""}</div>`;
  return `<div class="card" style="padding:.5rem .7rem;display:flex;gap:.4rem;flex-wrap:wrap;align-items:center">
  <b>📈 Sales Analytics</b> <input type="date" value="${window._anFrom}" onchange="anSetRange(this.value,window._anTo)" style="width:auto"> → <input type="date" value="${window._anTo}" onchange="anSetRange(window._anFrom,this.value)" style="width:auto">
  ${[["month", "Is mahina"], ["pmonth", "Pichla"], ["30", "30 din"], ["90", "90 din"], ["fy", "FY"], ["all", "Sab"]].map(x => `<button class="btn small ghost" onclick="anPreset('${x[0]}')">${x[1]}</button>`).join("")}
  <span class="muted" style="font-size:.75rem;margin-left:auto">${days} din · SALE − Sale Return · ${Object.keys(ex).length ? Object.keys(ex).length + " dealers untick" : "sab dealers"}</span> <button class="btn small ghost" onclick="anLoad(true).then(()=>render())">⟳</button></div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.5rem;margin-top:.6rem">
  ${card(money(tot), "Net sale (tick wale)", Object.keys(ex).length ? "sab dealers: " + money(totAll) : "")}${card(money(tot / days), "Per din average", money(tot / days * 30) + " / 30 din")}${card(nV, "Sale vouchers", "avg " + money(nV ? tot / nV : 0) + " / voucher")}${card(inc.filter(d => d.n > 0).length, "Active dealers", "jinhone is period mein kharida")}${card(money(totRet), "Sale returns", tot + totRet > 0 ? Math.round(totRet / (tot + totRet) * 100) + "% of gross" : "")}${card(money(D.receipts_in), "Receipts aaye", "payments IN (sab dealers)")}${card(money(D.outstanding), "Total outstanding", "aaj, sab dealers")}${card(tot > 0 ? Math.round(top5 / tot * 100) + "%" : "—", "Top 5 dealers ka hissa", "concentration risk agar >60%")}</div>
  <div class="card" style="margin-top:.6rem"><div class="section-h"><h3>🏪 Dealer-wise (${dealers.length})</h3><div class="ln"></div>
  <select onchange="window._anSort=this.value;render()" style="width:auto;padding:.2rem .4rem;font-size:.82rem">${[["amt_desc", "Sale: high → low"], ["amt_asc", "Sale: low → high"], ["n_desc", "Vouchers: zyada pehle"], ["last_desc", "Last sale: naya pehle"], ["last_asc", "Last sale: purana pehle"], ["bal_desc", "Outstanding: high → low"], ["name", "Naam A–Z"]].map(x => `<option value="${x[0]}" ${window._anSort === x[0] ? "selected" : ""}>${x[1]}</option>`).join("")}</select>
  <button class="btn small ghost" onclick="window._anEx={};localStorage.setItem('ws_an_excl','{}');render()">✓ Sab tick</button> <button class="btn small ghost" onclick="anXls()">⬇ Excel</button></div>
  <div class="muted" style="font-size:.76rem">Untick = total se bahar (jaise retail BSCL/BSHR, owner). Choice yaad rehti hai is device par.</div>
  <div class="tbl-wrap" style="max-height:60vh;overflow:auto"><table><thead style="position:sticky;top:0;z-index:2"><tr><th></th><th>#</th><th>Dealer</th><th class="r">Vouchers</th><th class="r">Net sale</th><th class="r">Share</th><th style="min-width:90px"></th><th class="r">Returns</th><th>Last sale</th><th class="r">Outstanding</th></tr></thead><tbody>
  ${sorted.map((d, ix) => `<tr style="${d.ex ? "opacity:.45" : ""}"><td><input type="checkbox" ${d.ex ? "" : "checked"} onchange="anToggle('${d.code}')" style="width:auto"></td><td class="muted">${ix + 1}</td><td><b>${esc(d.name)}</b></td><td class="r">${d.n}${d.nret ? ` <span class="muted">(+${d.nret} ret)</span>` : ""}</td><td class="r"><b>${money(d.amt)}</b></td><td class="r">${tot > 0 && !d.ex ? (num(d.amt) / tot * 100).toFixed(1) + "%" : ""}</td><td>${d.ex ? "" : anBar(num(d.amt), inc.length ? Math.max(...inc.map(x => num(x.amt))) : 1)}</td><td class="r muted">${num(d.ret) ? money(d.ret) : ""}</td><td>${d.last ? esc(fmtDate(d.last)) : "—"}</td><td class="r" style="${num(d.bal) > 0 ? "" : "color:var(--ok)"}">${money(d.bal)}</td></tr>`).join("")}
  <tr style="border-top:2px solid var(--brand)"><td></td><td></td><td><b>TOTAL (tick wale)</b></td><td class="r"><b>${nV}</b></td><td class="r"><b>${money(tot)}</b></td><td class="r">100%</td><td></td><td class="r"><b>${money(totRet)}</b></td><td></td><td class="r"><b>${money(inc.reduce((a, d) => a + num(d.bal), 0))}</b></td></tr></tbody></table></div></div>
  <div class="card" style="margin-top:.6rem;border:2px solid #2E9E4F"><div class="section-h"><h3>💰 Gross Profit (GP) — sale ₹ − (boxes × Item Master purchase ₹)</h3><div class="ln"></div><span class="pill ${cov >= 90 ? "p-ok" : "p-warn"}">Purchase price coverage: ${cov}% of sale</span></div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.5rem">${card(money(G.gp), "GP (costed sale par)", G.pct == null ? "" : G.pct.toFixed(1) + "% margin")}${card(money(G.sale), "Costed sale", "jin items ka purchase ₹ hai")}${card(money(gpTot.na), "Bina purchase ₹ wali sale", qn(gpTot.nq) + " boxes — Item Master mein Purchase ₹ bharo")}</div>
  ${cov < 100 ? `<div class="muted" style="font-size:.76rem;margin-top:.3rem">⚠ GP sirf un items par hai jinka Purchase ₹ Item Master mein hai. Baaki bharte hi yahan apne aap aa jaayega. Returns minus ginte hain. Cost = aaj ka purchase price (lot-wise nahi).</div>` : ""}
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:.6rem;margin-top:.6rem">
  <div><div class="section-h"><h3>GP by product (category) — high → low</h3><div class="ln"></div></div><div class="tbl-wrap" style="max-height:50vh;overflow:auto"><table><tr><th>#</th><th>Category</th><th class="r">Costed sale</th><th class="r">GP ₹</th><th class="r">GP %</th><th class="r" title="Purchase price missing">No-cost ₹</th></tr>${gpCats.map((c, ix) => `<tr><td class="muted">${ix + 1}</td><td><b>${esc(c.name)}</b></td><td class="r">${money(c.sale)}</td><td class="r" style="${c.gp < 0 ? "color:var(--bad)" : ""}"><b>${money(c.gp)}</b></td><td class="r">${c.pct == null ? "—" : c.pct.toFixed(1) + "%"}</td><td class="r muted">${c.na ? money(c.na) : ""}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">—</td></tr>'}</table></div></div>
  <div><div class="section-h"><h3>GP by client — high → low</h3><div class="ln"></div></div><div class="tbl-wrap" style="max-height:50vh;overflow:auto"><table><tr><th>#</th><th>Dealer</th><th class="r">Costed sale</th><th class="r">GP ₹</th><th class="r">GP %</th><th class="r">No-cost ₹</th></tr>${gpCl.map((d, ix) => `<tr><td class="muted">${ix + 1}</td><td><b>${esc(d.name)}</b></td><td class="r">${money(d.sale)}</td><td class="r" style="${d.gp < 0 ? "color:var(--bad)" : ""}"><b>${money(d.gp)}</b></td><td class="r">${d.pct == null ? "—" : d.pct.toFixed(1) + "%"}</td><td class="r muted">${d.na ? money(d.na) : ""}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">—</td></tr>'}</table></div></div>
  <div><div class="section-h"><h3>GP by item — top 25</h3><div class="ln"></div></div><div class="tbl-wrap" style="max-height:50vh;overflow:auto"><table><tr><th>#</th><th>Item</th><th class="r">Boxes</th><th class="r">GP ₹</th><th class="r">GP/box</th><th class="r">GP %</th></tr>${gpItems.map((i, ix) => `<tr><td class="muted">${ix + 1}</td><td><b>${esc(i.name)}</b><div class="muted" style="font-size:.7rem">${esc(i.cat || "")}</div></td><td class="r">${qn(i.q)}</td><td class="r" style="${i.gp < 0 ? "color:var(--bad)" : ""}"><b>${money(i.gp)}</b></td><td class="r">${i.q ? money(i.gp / i.q) : "—"}</td><td class="r">${i.pct == null ? "—" : i.pct.toFixed(1) + "%"}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">—</td></tr>'}</table></div></div>
  </div></div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:.6rem;margin-top:.6rem">
  <div class="card"><div class="section-h"><h3>📅 Month-wise (last 12, sab dealers)</h3><div class="ln"></div></div><table>${(D.months || []).map(m => `<tr><td style="width:70px">${esc(m.m)}</td><td>${anBar(num(m.amt), maxM)}</td><td class="r" style="width:110px"><b>${money(m.amt)}</b></td><td class="r muted" style="width:50px">${m.n}</td></tr>`).join("") || '<tr><td class="muted">—</td></tr>'}</table></div>
  <div class="card"><div class="section-h"><h3>🧱 Category-wise (tick wale dealers)</h3><div class="ln"></div></div><table>${catL.slice(0, 20).map(c => `<tr><td>${esc(c.name)}</td><td style="width:35%">${anBar(c.a, maxCat, "#2E9E4F")}</td><td class="r" style="width:100px"><b>${money(c.a)}</b></td><td class="r muted" style="width:70px">${qn(c.q)} bx</td></tr>`).join("") || '<tr><td class="muted">—</td></tr>'}</table></div>
  <div class="card"><div class="section-h"><h3>🔝 Top items — value</h3><div class="ln"></div></div><div class="tbl-wrap" style="max-height:50vh;overflow:auto"><table><tr><th>#</th><th>Item</th><th class="r">Boxes</th><th class="r">Value</th><th class="r" title="Kitne dealers ne liya">Dealers</th></tr>${topI.map((i, ix) => `<tr><td class="muted">${ix + 1}</td><td><b>${esc(i.name)}</b><div class="muted" style="font-size:.7rem">${esc(i.cat || "")}</div></td><td class="r">${qn(i.q)}</td><td class="r"><b>${money(i.a)}</b></td><td class="r">${i.dl.size}</td></tr>`).join("") || '<tr><td colspan="5" class="muted">—</td></tr>'}</table></div></div>
  <div class="card"><div class="section-h"><h3>📦 Top items — boxes</h3><div class="ln"></div></div><table>${topQ.map((i, ix) => `<tr><td class="muted">${ix + 1}</td><td><b>${esc(i.name)}</b></td><td class="r"><b>${qn(i.q)}</b> bx</td><td class="r muted">${money(i.a)}</td></tr>`).join("") || '<tr><td class="muted">—</td></tr>'}</table>
  <div class="section-h" style="margin-top:.8rem"><h3>📆 Din ke hisaab se (Mon–Sun)</h3><div class="ln"></div></div><table>${(D.dow || []).map(x => `<tr><td style="width:40px">${dowN[x.d]}</td><td>${anBar(num(x.amt), maxDow, "#8E5BD1")}</td><td class="r" style="width:100px">${money(x.amt)}</td><td class="r muted" style="width:40px">${x.n}</td></tr>`).join("")}</table>
  <div class="section-h" style="margin-top:.8rem"><h3>👤 Kisne banaye (vouchers)</h3><div class="ln"></div></div><table>${(D.by_user || []).map(u => `<tr><td>${esc(u.u || "—")}</td><td class="r">${u.n}</td><td class="r"><b>${money(u.amt)}</b></td></tr>`).join("")}</table></div>
  <div class="card"><div class="section-h"><h3>😴 Dormant dealers — 30+ din se kuch nahi liya (${(D.dormant || []).length})</h3><div class="ln"></div></div><div class="muted" style="font-size:.76rem">Follow-up ke liye: pehle kharidte the, ab chup. Outstanding bhi dekho.</div><div class="tbl-wrap" style="max-height:50vh;overflow:auto"><table><tr><th>Dealer</th><th>Last sale</th><th class="r">Din</th><th class="r">Outstanding</th></tr>${(D.dormant || []).map(d => { const dd = Math.round((new Date() - new Date(d.last)) / 86400000); return `<tr class="click" onclick="window._wsTab='ledger';window._wsLedgerFor='${d.code}';render()"><td><b>${esc(d.name)}</b></td><td>${esc(fmtDate(d.last))}</td><td class="r" style="${dd > 60 ? "color:var(--bad);font-weight:700" : ""}">${dd}</td><td class="r">${money(d.bal)}</td></tr>`; }).join("") || '<tr><td colspan="4" class="muted">Koi nahi 👍</td></tr>'}</table></div></div>
  </div>`;
}
async function anXls() {
  const D = window._AN; if (!D) return; try { await loadSheetJS(); } catch (e) { return toast(e.message); }
  const ex = window._anEx; const rows = [["Dealer", "Code", "Included", "Vouchers", "Returns (n)", "Net sale", "Returns ₹", "Last sale", "Outstanding"]].concat((D.dealers || []).map(d => [d.name, d.code, ex[d.code] ? "no" : "yes", d.n, d.nret, num(d.amt), num(d.ret), d.last || "", num(d.bal)]));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Dealers");
  const items = {}; (D.lines || []).forEach(l => { if (ex[l.p]) return; const it = items[l.i] = items[l.i] || [l.i, l.n, l.c, 0, 0]; it[3] += num(l.q); it[4] += num(l.a); });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Code", "Item", "Category", "Boxes", "Value"]].concat(Object.values(items).sort((a, b) => b[4] - a[4]))), "Items");
  const gpc = {}, gpd = {}; (D.lines || []).forEach(l => { if (ex[l.p]) return; const c = gpc[l.c || "—"] = gpc[l.c || "—"] || [l.c || "—", 0, 0, 0]; c[1] += num(l.a) - num(l.na); c[2] += num(l.k); c[3] += num(l.na); const dd = gpd[l.p] = gpd[l.p] || [((D.dealers || []).find(x => x.code === l.p) || {}).name || l.p, 0, 0, 0]; dd[1] += num(l.a) - num(l.na); dd[2] += num(l.k); dd[3] += num(l.na); });
  const gpRows = m => Object.values(m).map(r => [r[0], r[1], r[2], r[1] - r[2], r[1] > 0 ? Math.round((r[1] - r[2]) / r[1] * 1000) / 10 : "", r[3]]).sort((a, b) => b[3] - a[3]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Category", "Costed sale", "Cost", "GP", "GP %", "No-cost sale"]].concat(gpRows(gpc))), "GP by product");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Dealer", "Costed sale", "Cost", "GP", "GP %", "No-cost sale"]].concat(gpRows(gpd))), "GP by client");
  XLSX.writeFile(wb, "sales-analytics-" + window._anFrom + "-to-" + window._anTo + ".xlsx");
}

/* ===== v121: Sheet Archive (Admin) — purani Google Sheets ka raw archive dekhna/download ===== */
function vSheetArchive(){ const S=window._shA;
if(S===undefined){ window._shA=null; gsRun("archiveSummary",[]).then(r=>{ window._shA=r||[]; render(); }).catch(e=>{ window._shA=[]; toast(e.message); }); return `<div class="card muted">Archive summary load…</div>`; }
if(S===null) return `<div class="card muted">Archive summary load…</div>`;
const bySheet={}; S.forEach(m=>{ (bySheet[m.sheet_id]=bySheet[m.sheet_id]||{name:m.sheet_name,tabs:[]}).tabs.push(m); });
const sel=window._shSel||null;
return `<div class="card"><div class="section-h"><h3>🗄 Sheet Archive</h3><div class="ln"></div><button class="btn small ghost" onclick="window._shA=undefined;render()">⟳</button></div>
<div class="muted" style="font-size:.78rem">Purani Google Sheets ka row-by-row archive (delete se pehle). Tab par click → rows, search, Excel. Count match = sheet safe delete.</div>
${Object.keys(bySheet).map(sid=>`<div style="margin-top:.7rem"><b>📗 ${esc(bySheet[sid].name)}</b> <span class="muted" style="font-size:.72rem">${esc(sid)}</span>
<div class="tbl-wrap"><table><tr><th>Tab</th><th class="r">Sheet rows</th><th class="r">Archived</th><th>Status</th><th>Updated</th></tr>${bySheet[sid].tabs.sort((a,b)=>wsNatCmp(a.tab,b.tab)).map(m=>{ const blank=Math.max(0,Number(m.sheet_rows)-Number(m.archived_rows)); return `<tr class="click" style="${sel&&sel.sid===sid&&sel.tab===m.tab?'background:#EEF4FF':''}" onclick="window._shSel={sid:'${esc(sid)}',tab:'${esc(m.tab).replace(/'/g,"\\'")}',q:'',off:0};window._shRows=undefined;render()"><td><b>${esc(m.tab)}</b></td><td class="r" title="Header + khaali rows samet (sheet ki aakhri row tak)">${m.sheet_rows}</td><td class="r" title="Sirf bhari rows (header samet)">${m.archived_rows}</td><td>${m.done?('<span class="pill p-ok">✓ done</span>'+(blank?` <span class="muted" style="font-size:.7rem">${blank} khaali rows skip</span>`:'')):'<span class="pill p-warn">in progress</span>'}</td><td class="muted" style="font-size:.72rem">${esc(String(m.updated_at||"").slice(0,16).replace("T"," "))}</td></tr>`; }).join("")}</table></div></div>`).join("")||'<div class="muted" style="margin-top:.6rem">Abhi kuch archive nahi hua — Apps Script mein archiveSheetsToERP() chalao.</div>'}</div>
${sel?shArchiveRows(sel):""}`; }
function shArchiveRows(sel){ const R=window._shRows; const meta=(window._shA||[]).find(m=>m.sheet_id===sel.sid&&m.tab===sel.tab)||{};
if(R===undefined){ window._shRows=null; gsRun("archiveRows",[sel.sid,sel.tab,sel.q||"",300,sel.off||0]).then(r=>{ window._shRows=r||{rows:[],total:0}; render(); }).catch(e=>{ window._shRows={rows:[],total:0}; toast(e.message); }); return `<div class="card muted">Rows load…</div>`; }
if(R===null) return `<div class="card muted">Rows load…</div>`;
const hdr=meta.header||[]; const ncol=Math.max(hdr.length, ...R.rows.map(r=>(r.v||[]).length), 1);
return `<div class="card" style="margin-top:.6rem"><div class="section-h"><h3>${esc(meta.sheet_name||"")} → ${esc(sel.tab)} <span class="muted" style="font-size:.78rem">(${R.total} rows${sel.q?' · "'+esc(sel.q)+'"':''})</span></h3><div class="ln"></div>
<input placeholder="Search in tab…" value="${esc(sel.q||"")}" onchange="window._shSel.q=this.value;window._shSel.off=0;window._shRows=undefined;render()" style="max-width:220px"> <button class="btn small ghost" onclick="shArchiveXls('${esc(sel.sid)}','${esc(sel.tab).replace(/'/g,"\\'")}')">⬇ Excel (poora tab)</button></div>
<div class="tbl-wrap" style="max-height:65vh;overflow:auto"><table><thead style="position:sticky;top:0;z-index:2"><tr><th>#</th>${Array.from({length:ncol},(_,i)=>`<th>${esc(hdr[i]||String.fromCharCode(65+(i%26)))}</th>`).join("")}</tr></thead><tbody>${R.rows.map(r=>`<tr><td class="muted">${r.n}</td>${Array.from({length:ncol},(_,i)=>`<td style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(String((r.v||[])[i]??""))}">${esc(String((r.v||[])[i]??""))}</td>`).join("")}</tr>`).join("")||'<tr><td class="muted">Koi row nahi.</td></tr>'}</tbody></table></div>
<div style="margin-top:.4rem;display:flex;gap:.4rem"><button class="btn small ghost" ${sel.off>0?'':'disabled'} onclick="window._shSel.off=Math.max(0,window._shSel.off-300);window._shRows=undefined;render()">← Prev</button><span class="muted" style="align-self:center">${(sel.off||0)+1}–${Math.min((sel.off||0)+300,R.total)} / ${R.total}</span><button class="btn small ghost" ${(sel.off||0)+300<R.total?'':'disabled'} onclick="window._shSel.off=(window._shSel.off||0)+300;window._shRows=undefined;render()">Next →</button></div></div>`; }
async function shArchiveXls(sid, tab){ busy(true,"Excel…"); try{ await loadSheetJS(); const meta=(window._shA||[]).find(m=>m.sheet_id===sid&&m.tab===tab)||{}; let off=0, all=[]; while(true){ const r=await gsRun("archiveRows",[sid,tab,"",2000,off]); all=all.concat(r.rows||[]); if((r.rows||[]).length<2000) break; off+=2000; }
const ncol=Math.max((meta.header||[]).length, ...all.map(r=>(r.v||[]).length)); const aoa=[Array.from({length:ncol},(_,i)=>(meta.header||[])[i]||"")].concat(all.map(r=>Array.from({length:ncol},(_,i)=>(r.v||[])[i]??"")));
const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), String(tab).slice(0,30)); XLSX.writeFile(wb, (meta.sheet_name||sid)+" - "+tab+".xlsx"); busy(false); }catch(e){ busy(false); toast(e.message); } }
