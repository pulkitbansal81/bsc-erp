/* ============================================================================
 * js7 — FMS-1 step 4 (Fill weight supplier-wise → order ready list) + FMS-2 "Purchase FMS: Ready to Delivery" · v53
 *  Trip steps: 0 Make order ready list · 1 Price try for lorry (+2 wh) · 2 Book lorry (+2 wh) · 3 Take dispatch slips (+1 day)
 *  4 Print DSPO (+1 day) · 5 Receive goods & QC (step2 +4 days) · 6 Report problem (step5 +1 day, Fail par) · 7 PO → purchase voucher & close (step5 +1 day)
 *  Doer sab: Purchase Manager (abhi Admin + EA). Har step planned vs actual → delay (future: person scores).
 * ========================================================================== */
window._TR=null; window._trTab=window._trTab||"open";
async function trLoad(force){
if(window._TR && !force) return;
try{ window._TR=await gsRun("wsTripList",[]); }catch(e){ window._TR=window._TR||[]; toast("Trips load: "+e.message); }
render();
}
function trStep(t,n){ return (t.steps||[]).find(s=>s.step===n)||{}; }
function trCurStep(t){ const s=(t.steps||[]).find(s=>s.status==="Pending"); return s? s.step : 99; }
function trCounts(){ const L=(window._TR||[]).filter(t=>t.status==="Open"); return { open:L.length, late:L.filter(t=>(t.steps||[]).some(s=>s.status==="Pending"&&s.planned_at&&poOverdue(s.planned_at))).length }; }

/* ---------- FMS-1 step 4: fill weight supplier-wise ---------- */
function poReadySuppliers(){ // open POs with ready/half-ready items, abhi kisi trip mein nahi — supplier-wise
const M={};
(window._PO||[]).filter(p=>p.status==="Open" && !p.trip_no && (p.ready_status==="Ready"||p.ready_status==="Half Ready")).forEach(p=>{ (M[p.party_code]=M[p.party_code]||{code:p.party_code,name:p.party_name,pos:[]}).pos.push(p); });
return Object.values(M).sort((a,b)=>a.name.localeCompare(b.name));
}
function poWeightForm(){
const S=poReadySuppliers();
if(!S.length) return toast("Koi ready PO nahi (ya sab pehle se trip mein hain).");
openModal("4️⃣ Fill weight supplier-wise → Order ready list (FMS-2 start)", `
<div class="muted" style="font-size:.78rem">Jo factories ek hi lorry mein club karni hain unhe tick karo aur har factory ka ready maal ka weight (ton) likho. Save par in POs ka Step 4 Done + naya trip (FMS-2) shuru.</div>
${S.map((s,i)=>`<div class="card" style="margin-top:.5rem;padding:.6rem .8rem"><label class="rad" style="display:flex;gap:.5rem;align-items:center;margin:0"><input type="checkbox" class="po-w-chk" value="${s.code}" style="width:auto"> <b style="flex:1">${esc(s.name)}</b> <input type="number" step="0.01" min="0" class="po-w-wt" data-code="${s.code}" placeholder="Weight (ton)" style="width:140px;padding:.4rem"></label>
<div class="muted" style="font-size:.74rem;margin-top:.3rem">${s.pos.map(p=>`${esc(p.pono)} (${p.ready_status}${p.ready_status==="Half Ready"?": "+(p.items||[]).filter(i=>i.ready).map(i=>esc(i.item_name)).join(", "):""})`).join(" · ")}</div></div>`).join("")}
<div style="margin-top:.5rem"><label>Comments</label><input id="po-w-cm"></div>
<div style="margin-top:.8rem"><button class="btn" onclick="poWeightSave()">Save → Start FMS-2</button> <button class="btn ghost" onclick="closeModal()">✖</button></div>`);
}
async function poWeightSave(){
const chk=[...document.querySelectorAll(".po-w-chk:checked")].map(x=>x.value);
if(!chk.length) return toast("Kam se kam ek factory tick karo.");
const sup=chk.map(code=>{ const w=document.querySelector('.po-w-wt[data-code="'+code+'"]'); return {party_code:code, weight:num(w?w.value:0)}; });
const nw=sup.find(x=>!(x.weight>0)); if(nw) return toast("Har tick ki hui factory ka weight likho.");
busy(true,"Order ready list ban rahi hai…");
try{ const r=await gsRun("wsTripCreate",[{suppliers:sup, comments:$("po-w-cm").value||""}]); busy(false); closeModal(); toast(r.tno+" shuru ✓ — ab Step 1: Price try for lorry"); window._PO=null; window._TR=null; window._wsTab="trips"; await poLoad(true); await trLoad(true); }
catch(e){ busy(false); toast(e.message); }
}

/* ---------- FMS-2 page ---------- */
function wsTrips(){
if(!window._TR){ trLoad(); return `<div class="card empty">Trips load…</div>`; }
if(!window._PO) poLoad();
const t=window._trTab; const all=window._TR||[];
let list= t==="open"? all.filter(x=>x.status==="Open") : t==="closed"? all.filter(x=>x.status==="Closed") : all.filter(x=>x.status==="Cancelled");
const c=trCounts();
return `<div class="card"><div class="section-h"><h3>🚚 Purchase FMS-2 — Ready to Delivery</h3><div class="ln"></div><button class="btn" onclick="poWeightForm()">4️⃣ Fill weight → naya trip</button> <button class="btn small ghost" onclick="trLoad(true)">🔄</button></div>
<div class="muted" style="font-size:.78rem">0 Order ready list → 1 Price try for lorry → 2 Book lorry (PO "In transit") → 3 Dispatch slips (PO sync) → 4 Print DSPO → 5 Receive & QC → 6 Problem to factory (Fail) → 7 Purchase voucher & PO close.</div></div>
<div class="toolbar" style="margin-top:.5rem"><button class="btn small ${t==='open'?'':'ghost'}" onclick="window._trTab='open';render()">Open (${c.open}${c.late?' · '+c.late+' late':''})</button><button class="btn small ${t==='closed'?'':'ghost'}" onclick="window._trTab='closed';render()">Closed</button><button class="btn small ${t==='cancelled'?'':'ghost'}" onclick="window._trTab='cancelled';render()">Cancelled</button></div>
${list.length? list.map(trCard).join("") : `<div class="card empty">Koi trip nahi.</div>`}`;
}
const TR_NAMES=["Make order ready list","Price try for lorry (combination)","Book lorry","Take dispatch slips (sync PO)","Print DSPO","Receive goods & QC","Report problem to factory","PO → purchase voucher & close"];
function trCard(t){
const cur=trCurStep(t); const late=(t.steps||[]).some(s=>s.status==="Pending"&&s.planned_at&&poOverdue(s.planned_at));
const stepRow=(s)=>`<tr class="${s.status==='Skipped'?'muted':''}" style="${s.step===cur?'background:#FFF8E6':''}"><td>${s.step} · ${esc(TR_NAMES[s.step]||s.name)}</td><td class="muted">${poFmtTs(s.planned_at)}</td><td>${s.status==="Done"?poFmtTs(s.actual_at):s.status==="Skipped"?'<span class="muted">skipped</span>':(s.planned_at?(poOverdue(s.planned_at)?'<span class="pill p-bad">OVERDUE</span>':'<span class="pill p-gray">pending</span>'):'<span class="muted">—</span>')}</td><td style="color:var(--bad)">${s.status==="Done"?poDelay(s.delay_secs):""}</td><td class="muted" style="font-size:.72rem">${esc(s.done_by||"")}${s.note?" · "+esc(s.note):""}</td></tr>`;
const sup=(t.suppliers||[]).filter(s=>s.included!==false);
return `<div class="card" style="margin-top:.6rem;${late?'border-left:4px solid var(--bad)':t.status==='Closed'?'border-left:4px solid var(--ok)':''}">
<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.4rem;align-items:center">
<div><b style="font-size:1.1rem">${esc(t.tno)}</b> · ${sup.map(s=>`<b>${esc(s.party_name)}</b> ${num(s.weight)}T${s.crossing?' <span class="pill p-warn" style="font-size:.6rem">crossing</span>':''}`).join(" + ")} <span class="muted">· ${poFmtTs(t.created_at)} · ${esc(t.created_by||"")}</span></div>
<div>${t.status!=="Open"?`<span class="pill ${t.status==='Closed'?'p-ok':'p-bad'}">${t.status.toUpperCase()}</span>`:`<span class="pill p-blue">Step ${cur}: ${esc(TR_NAMES[cur]||"")}</span>`}${t.vehicle_no?` <span class="pill p-gray">🚛 ${esc(t.vehicle_no)}</span>`:""}${t.qc_result?` <span class="pill ${t.qc_result==='Pass'?'p-ok':'p-bad'}">QC ${esc(t.qc_result)}</span>`:""}${t.dspo_sno?` <span class="pill p-gray">DSPO ${esc(t.dspo_sno)}</span>`:""}</div></div>
<div class="muted" style="font-size:.78rem;margin-top:.3rem">POs: ${(t.pos||[]).map(p=>`<b>${esc(p.pono)}</b> (${esc(p.party_name)}, ${(p.items||[]).length} items)`).join(" · ")||"—"}${t.comments?` · 💬 ${esc(t.comments)}`:""}${t.driver_no?` · 📞 driver ${esc(t.driver_no)}`:""}${t.rate!=null?` · rate ${money(t.rate)}`:""}</div>
<details style="margin-top:.4rem" ${t.status==="Open"?"open":""}><summary class="muted" style="cursor:pointer;font-size:.78rem">Steps · planned vs actual</summary>
<div class="tbl-wrap"><table><tr><th>Step</th><th>Planned</th><th>Actual</th><th>Delay</th><th>By / note</th></tr>${(t.steps||[]).map(stepRow).join("")}</table></div></details>
${t.status==="Open"?`<div style="margin-top:.5rem;display:flex;gap:.4rem;flex-wrap:wrap">
${cur===1?`<button class="btn small" onclick="trPriceForm('${t.tno}')">✅ 1 · Price try done</button>`:""}
${cur===2?`<button class="btn small" onclick="trBookForm('${t.tno}')">🚛 2 · Book lorry</button>`:""}
${cur===3?`<button class="btn small dark" onclick="trSlipsView('${t.tno}')">📄 3 · Dispatch slips — PO sync</button>`:""}
${cur>=4?`<button class="btn small ${cur===4?'':'ghost'}" onclick="trPrintDSPO('${t.tno}')">🖨 ${cur===4?'4 · ':''}Print DSPO</button>`:""}
${cur===5?`<button class="btn small" onclick="trQcForm('${t.tno}')">📦 5 · Receive & QC</button>`:""}
${cur===6?`<button class="btn small danger" onclick="trProblemForm('${t.tno}')">⚠ 6 · Problem reported to factory</button>`:""}
${cur===7?`<button class="btn small" style="background:var(--ok)" onclick="trCloseForm('${t.tno}')">📥 7 · Purchase voucher & close PO</button>`:""}
<button class="btn small danger ghost" onclick="trCancel('${t.tno}')">✖ Cancel trip</button></div>`:""}
</div>`;
}
function trOf(tno){ return (window._TR||[]).find(x=>x.tno===tno); }
async function trAct(fn, args, msg){ busy(true,"Saving…"); try{ const r=await gsRun(fn,args); busy(false); closeModal(); if(msg) toast(msg); window._PO=null; await trLoad(true); return r; }catch(e){ busy(false); toast(e.message); return null; } }
/* step 1 */
function trPriceForm(tno){ openModal("1 · Price try for lorry — "+tno, `<label>Kya rate mile / combination? <span class="req">*</span></label><input id="tr-p-note" placeholder="jaise: 3 transporters se pucha, best 18000"><div style="margin-top:.8rem"><button class="btn" onclick="(function(){var n=document.getElementById('tr-p-note').value.trim(); if(!n) return toast('Note likho.'); trAct('wsTripPrice',['${tno}',n],'Step 1 done ✓ — ab Book lorry');})()">Done</button></div>`); }
/* step 2 */
function trBookForm(tno){
const t=trOf(tno); if(!t) return;
openModal("2 · Book lorry — "+tno, `
<div class="form-grid">
<div><label>Vehicle number <span class="req">*</span></label><input id="tr-veh" placeholder="PB10 AB 1234" style="text-transform:uppercase"></div>
<div><label>Driver number</label><input id="tr-drv" placeholder="98xxxxxxxx"></div>
<div><label>Rate (₹)</label><input type="number" id="tr-rate"></div>
</div>
<div class="muted" style="font-size:.74rem;font-weight:700;margin-top:.5rem">FACTORIES (is lorry mein) · crossing = chhoti gadi se load karke badi gadi wali factory par</div>
${(t.suppliers||[]).map(s=>`<div style="display:flex;gap:.6rem;align-items:center;padding:.3rem 0;border-bottom:1px dashed var(--line)"><label class="rad" style="margin:0;flex:1"><input type="checkbox" class="tr-f-inc" value="${s.party_code}" checked style="width:auto"> <b>${esc(s.party_name)}</b> <span class="muted">${num(s.weight)}T</span></label><label class="rad" style="margin:0"><input type="checkbox" class="tr-f-cr" value="${s.party_code}" style="width:auto"> crossing</label></div>`).join("")}
<div style="margin-top:.5rem"><label>Comments</label><input id="tr-cm" value="${esc(t.comments||"")}"></div>
<div class="muted" style="font-size:.74rem;margin-top:.3rem">Save par in factories ke POs ka status <b>In transit</b> ho jayega. Untick factory trip se hat jayegi (uske POs dobara ready list mein).</div>
<div style="margin-top:.8rem"><button class="btn" onclick="trBookSave('${tno}')">🚛 Lorry booked — Step 2 done</button> <button class="btn ghost" onclick="closeModal()">✖</button></div>`);
}
async function trBookSave(tno){
const veh=String($("tr-veh").value||"").trim().toUpperCase(); if(!veh) return toast("Vehicle number likho.");
const inc=[...document.querySelectorAll(".tr-f-inc")].map(x=>({party_code:x.value, included:!!x.checked, crossing:false}));
[...document.querySelectorAll(".tr-f-cr:checked")].forEach(x=>{ const f=inc.find(y=>y.party_code===x.value); if(f) f.crossing=true; });
if(!inc.some(f=>f.included)) return toast("Kam se kam ek factory include karo.");
await trAct("wsTripBook",[tno,{vehicle_no:veh, driver_no:$("tr-drv").value||"", rate:num($("tr-rate").value)||null, comments:$("tr-cm").value||"", factories:inc}],"Lorry booked ✓ — POs In transit. Ab dispatch slips lo.");
}
/* step 3: dispatch slips → PO sync (edit items) */
function trSlipsView(tno){
const t=trOf(tno); if(!t) return;
openModal("3 · Dispatch slips — PO se compare karo — "+tno, `
<div class="muted" style="font-size:.78rem">Factory ki dispatch slip ke hisaab se PO ke items/qty theek karo (✎ Edit). Sab match ho jaye to "Slips synced — Done" → DSPO final.</div>
${(t.pos||[]).map(p=>`<div class="card" style="margin-top:.5rem;padding:.6rem .8rem"><div style="display:flex;justify-content:space-between;align-items:center"><b>${esc(p.pono)} · ${esc(p.party_name)}</b><button class="btn small ghost" onclick="trPoEdit('${tno}','${p.pono}')">✎ Edit items</button></div>
<table style="width:100%;margin-top:.3rem"><tr><th>Item</th><th class="r">Qty</th></tr>${(p.items||[]).map(i=>`<tr><td>${esc(i.item_name)}</td><td class="r"><b>${num(i.qty)}</b> ${esc(i.unit||"Box")}</td></tr>`).join("")}</table></div>`).join("")}
<div style="margin-top:.6rem"><label>Note</label><input id="tr-s-note" placeholder="optional"></div>
<div style="margin-top:.8rem"><button class="btn" onclick="trAct('wsTripSlips',['${tno}',document.getElementById('tr-s-note').value||''],'Step 3 done ✓ — DSPO final. Ab Print DSPO.')">✅ Slips synced — Done</button> <button class="btn ghost" onclick="closeModal()">✖</button></div>`);
}
function trPoEdit(tno, pono){
const t=trOf(tno); const p=(t.pos||[]).find(x=>x.pono===pono); if(!p) return;
window._poRows=(p.items||[]).map(i=>({item_code:i.item_code, qty:num(i.qty), unit:i.unit||"Box", _txt:""}));
openModal("✎ "+pono+" items — dispatch slip ke hisaab se", `
<div class="muted" style="font-size:.72rem;font-weight:700">ITEM · QTY · PER</div><div id="po-rows"></div>
<button class="btn small ghost" onclick="window._poRows.push({item_code:'',qty:'',unit:'Box',_txt:''});poRenderRows()">＋ Item</button>
<div style="margin-top:.5rem"><label>Kya badla? <span class="req">*</span></label><input id="po-e-note" placeholder="jaise: slip mein 160 aaye, 2 items extra"></div>
<div style="margin-top:.8rem"><button class="btn" onclick="trPoEditSave('${tno}','${pono}')">Save PO</button> <button class="btn ghost" onclick="trSlipsView('${tno}')">← Back</button></div>`);
poRenderRows();
}
async function trPoEditSave(tno, pono){
const note=String($("po-e-note").value||"").trim(); if(!note) return toast("Kya badla — likho.");
const bad=window._poRows.find(r=>!r.item_code && String(r._txt||"").trim()); if(bad) return toast('"'+bad._txt+'" list se select karo.');
const items=window._poRows.filter(r=>r.item_code && num(r.qty)>0).map(r=>({item_code:r.item_code, qty:num(r.qty), unit:r.unit||"Box", ready:true}));
if(!items.length) return toast("Kam se kam ek item.");
busy(true,"Saving…");
try{ await gsRun("wsPoEditItems",[pono, items, note]); busy(false); toast(pono+" updated ✓"); window._PO=null; await trLoad(true); trSlipsView(tno); }
catch(e){ busy(false); toast(e.message); }
}
/* step 4: DSPO print (docx format) */
async function trPrintDSPO(tno){
const t=trOf(tno); if(!t) return;
let sno=t.dspo_sno;
if(!sno || trStep(t,4).status==="Pending"){ busy(true,"DSPO…"); try{ const r=await gsRun("wsTripPrint",[tno]); sno=r.sno; busy(false); window._PO=null; await trLoad(true); }catch(e){ busy(false); return toast(e.message); } }
const t2=trOf(tno)||t;
const line=(w)=>`<span style="display:inline-block;border-bottom:1px solid #000;min-width:${w}px">&nbsp;</span>`;
const fac=(t2.suppliers||[]).filter(s=>s.included!==false);
const tbl=(pos)=>{ let sr=0; const rows=pos.flatMap(p=>(p.items||[]).map(i=>`<tr><td style="text-align:center">${++sr}</td><td>${esc(i.item_name)} <span style="font-size:8px;color:#555">(${esc(p.pono)})</span></td><td style="text-align:center">${num(i.qty)} ${esc(i.unit||"Box")}</td><td></td><td></td><td></td></tr>`)); while(sr<12){ rows.push(`<tr><td style="text-align:center">${++sr}</td><td></td><td></td><td></td><td></td><td></td></tr>`); } return rows.join(""); };
const html=`<div style="font-family:Arial, 'Noto Sans Devanagari', sans-serif;font-size:11px;padding:6px 10px;color:#000">
<style>@page{size:A4 portrait;margin:10mm} table.d{width:100%;border-collapse:collapse} table.d th,table.d td{border:1px solid #000;padding:4px 5px;font-size:11px;height:18px} table.d th{background:#eee}</style>
<div style="text-align:center;font-size:16px;font-weight:700;margin-bottom:6px">Purchase Order Receive Slip <span style="font-size:10px;font-weight:400">(DSPO — ${esc(t2.tno)})</span></div>
<div style="display:flex;justify-content:space-between"><div>Date: <b>${fmtDate(todayStr())}</b></div><div>S. No. <b>${esc(sno)}</b></div></div>
<div style="display:flex;justify-content:space-between;margin-top:5px"><div>गाड़ी नंबर / ड्राइवर नंबर: <b>${esc(t2.vehicle_no||"")}</b>${t2.driver_no?" / "+esc(t2.driver_no):""}</div><div>Weight (driver) ${line(140)}</div></div>
<div style="display:flex;justify-content:space-between;margin-top:5px"><div>गाड़ी आने की तिथि: ${line(130)}</div><div>Rate: <b>${t2.rate!=null?money(t2.rate):""}</b> ${t2.rate==null?line(70):""}</div><div>Weight (Actual) ${line(140)}</div></div>
<div style="margin-top:5px">Remarks: ${esc(t2.comments||"")} ${line(300)}</div>
<div style="margin-top:8px;font-weight:700">Item Details</div>
${fac.map(s=>`<table class="d" style="margin-top:4px"><tr><td colspan="6" style="background:#f4f4f4"><b>फैक्ट्री: ${esc(s.party_name)}</b> · weight ${num(s.weight)}T${s.crossing?' · <b>CROSSING</b>':''} · PO: ${(t2.pos||[]).filter(p=>p.party_code===s.party_code).map(p=>esc(p.pono)).join(", ")}</td></tr>
<tr><th style="width:36px">Sr. No.</th><th>आइटम का नाम</th><th style="width:80px">आर्डर मात्रा</th><th style="width:90px">आर्डर कितना मिला</th><th style="width:90px">देने वाला माल</th><th style="width:110px">Remarks</th></tr>${tbl((t2.pos||[]).filter(p=>p.party_code===s.party_code))}</table>`).join("")}
<div style="margin-top:8px">सैंपल मिला ? अगर मिला तो QTY लिखो ${line(220)}</div>
<div style="margin-top:5px">स्टेशनरी मिला ? अगर मिला तो QTY लिखो ${line(210)}</div>
<div style="margin-top:5px">बेल्ट मिला ? अगर मिला तो QTY लिखो ${line(225)}</div>
<div style="margin-top:8px">Remarks ${line(420)}</div>
<div style="display:flex;justify-content:space-between;margin-top:18px"><div>Received By (WI): ${line(150)}</div><div>Verified By: ${line(150)}</div></div>
<div style="margin-top:8px">Date: ${line(150)}</div></div>`;
printHTML(html, true);
}
/* step 5: QC */
function trQcForm(tno){ openModal("5 · Receive goods & QC — "+tno, `<div class="muted" style="font-size:.78rem">Maal aa gaya — QC karo. Pass → seedha purchase voucher. Fail → pehle factory ko problem report.</div>
<label style="margin-top:.5rem">Note</label><input id="tr-qc-note" placeholder="jaise: 2 box tooti, shade alag">
<div style="margin-top:.8rem;display:flex;gap:.5rem"><button class="btn" style="background:var(--ok)" onclick="trAct('wsTripQc',['${tno}','Pass',document.getElementById('tr-qc-note').value||''],'QC Pass ✓ — ab purchase voucher banao')">✅ QC Pass</button><button class="btn danger" onclick="trAct('wsTripQc',['${tno}','Fail',document.getElementById('tr-qc-note').value||''],'QC Fail — factory ko problem report karo')">✖ QC Fail</button></div>`); }
/* step 6 */
function trProblemForm(tno){ openModal("6 · Report problem to factory — "+tno, `<label>Factory ko kya bataya / kya tay hua? <span class="req">*</span></label><input id="tr-pr-note"><div style="margin-top:.8rem"><button class="btn" onclick="(function(){var n=document.getElementById('tr-pr-note').value.trim(); if(!n) return toast('Note likho.'); trAct('wsTripProblem',['${tno}',n],'Step 6 done ✓');})()">Done</button></div>`); }
/* step 7: purchase voucher per supplier, then close */
function trCloseForm(tno){
const t=trOf(tno); if(!t) return;
const sup=(t.suppliers||[]).filter(s=>s.included!==false);
const done=window._trPV=window._trPV||{}; const dv=done[tno]||{};
openModal("7 · Purchase voucher & close PO — "+tno, `
<div class="muted" style="font-size:.78rem">Har factory ka ek Purchase Voucher banao (items PO se prefilled — batch/warehouse/qty check karke save). Sab ban jayein to "Close POs".</div>
${sup.map(s=>`<div class="rowline"><span><b>${esc(s.party_name)}</b> <span class="muted">${(t.pos||[]).filter(p=>p.party_code===s.party_code).map(p=>esc(p.pono)).join(", ")}</span></span><b>${dv[s.party_code]?`<span class="pill p-ok">✓ ${esc(dv[s.party_code])}</span>`:`<button class="btn small" onclick="trMakePV('${tno}','${s.party_code}')">📥 Purchase voucher</button>`}</b></div>`).join("")}
<div style="margin-top:.6rem"><label>Voucher numbers (auto)</label><input id="tr-cl-v" value="${esc(Object.values(dv).join(", "))}"></div>
<div style="margin-top:.8rem"><button class="btn" style="background:var(--ok)" onclick="(function(){var v=document.getElementById('tr-cl-v').value.trim(); if(!v && !confirm('Voucher number khaali hai — phir bhi POs close karein?')) return; trAct('wsTripClose',['${tno}',v],'POs closed ✓ — trip complete');})()">✅ Close POs — Step 7 done</button> <button class="btn ghost" onclick="closeModal()">✖</button></div>`);
}
function trMakePV(tno, code){
const t=trOf(tno); if(!t) return;
const pos=(t.pos||[]).filter(p=>p.party_code===code);
const items=pos.flatMap(p=>(p.items||[]).map(i=>({item_code:i.item_code, warehouse_code:(wsWhs()[0]||{}).code||"", batch:"", qty:num(i.qty), price:0, unit:i.unit||"Box"})));
window._trPVctx={tno, code};
wsOpenVoucher("PURCHASE", {vno:"", party_code:code, items, notes:"PO: "+pos.map(p=>p.pono).join(", ")+" · "+tno}, {prefill:true});
}
async function trCancel(tno){ if(!confirm(tno+" cancel? POs ready list mein wapas aa jayenge.")) return; await trAct("wsTripCancel",[tno],"Trip cancelled"); }
window.wsTrips=wsTrips; window.trCounts=trCounts; window.poWeightForm=poWeightForm;
