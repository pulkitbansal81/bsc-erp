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

/* ---------- FMS-1 step 4: fill weight supplier-wise → ORDER READY LIST ---------- */
window._RL=null;
async function rlLoad(force){ if(window._RL && !force) return; try{ window._RL=await gsRun("wsReadyList",[]); }catch(e){ window._RL=window._RL||[]; toast("Ready list: "+e.message); } render(); }
function poReadyPending(){ // step 4 pending: ready/half-ready POs jinka weight abhi nahi bhara (trip mein nahi)
return (window._PO||[]).filter(p=>p.status==="Open" && !p.trip_no && poStep(p,4).status==="Pending").sort((a,b)=>a.party_name.localeCompare(b.party_name)||(a.pono<b.pono?-1:1));
}
function poReadySuppliers(){ const M={}; poReadyPending().forEach(p=>{ (M[p.party_code]=M[p.party_code]||{code:p.party_code,name:p.party_name,pos:[]}).pos.push(p); }); return Object.values(M); }
function poWeightForm(pono){ // ek PO ka weight (FMS-1 step 4) — har PO ka alag weight, list mein supplier-wise total
const L=poReadyPending(); const p=pono? (window._PO||[]).find(x=>x.pono===pono) : null;
if(!p){
if(!L.length) return toast("Koi PO weight ke liye pending nahi.");
openModal("4️⃣ Fill weight — kaunsa PO?", `<div class="muted" style="font-size:.78rem">Har PO ka apna weight — same factory ke PO ready list mein jud ke total dikhenge.</div>
${L.map(x=>`<div class="rowline" style="cursor:pointer" onclick="poWeightForm('${x.pono}')"><span><b>${esc(x.pono)}</b> · ${esc(x.party_name)} <span class="muted">· ${x.ready_status} · ${(x.items||[]).map(i=>esc(i.item_name)+" ×"+num(i.qty)).join(", ")}</span></span><b>→</b></div>`).join("")}`);
return; }
openModal("4️⃣ "+p.pono+" · "+p.party_name+" — ready maal ka weight", `
<div class="muted" style="font-size:.78rem">${p.ready_status}${p.ready_status==="Half Ready"?" — ready items: "+(p.items||[]).filter(i=>i.ready).map(i=>esc(i.item_name)).join(", "):""}<br>${(p.items||[]).map(i=>esc(i.item_name)+" ×"+num(i.qty)+" "+esc(i.unit||"Box")).join(" · ")}</div>
<label style="margin-top:.5rem">Is PO ka ready maal (ton) <span class="req">*</span></label><input type="number" step="0.01" min="0" id="po-w-wt" value="${p.ready_weight!=null?p.ready_weight:''}" style="font-size:1.2rem;font-weight:700">
<div class="muted" style="font-size:.74rem;margin-top:.3rem">OK par ye PO <b>Order Ready List</b> mein (factory-wise total) aa jayega; step 4 Done.</div>
<div style="margin-top:.8rem"><button class="btn" onclick="poWeightSave('${p.pono}')">✅ OK</button> ${poStep(p,4).status==="Pending"?`<button class="btn ghost" onclick="poWeightForm()">← Back</button>`:`<button class="btn ghost" onclick="closeModal()">✖</button>`}</div>`);
setTimeout(()=>{ const e=$("po-w-wt"); if(e) e.focus(); },50);
}
async function poWeightSave(pono){
const w=num($("po-w-wt").value); if(!(w>0)) return toast("Weight (ton) likho.");
busy(true,"Saving…");
try{ const r=await gsRun("wsPoWeight",[pono, w]); busy(false); closeModal(); toast(pono+" — "+w+" ton ✓"+(r&&r.tno?" · Ready-to-Delivery "+r.tno+" shuru (step 1: price try)":"")); window._PO=null; window._RL=null; window._TR=null; await poLoad(true); await rlLoad(true); await trLoad(true); }
catch(e){ busy(false); toast(e.message); }
}
function poWeightOf(p){ return p.ready_weight!=null? num(p.ready_weight) : null; }
window.poWeightOf=poWeightOf;
/* Order ready list view (FMS-2 step 0) — "Anmol – 30 Ton" · click → POs */
function rlView(){
if(!window._RL){ rlLoad(); return `<div class="card empty">Order ready list load…</div>`; }
const L=window._RL||[]; const tot=L.reduce((a,x)=>a+num(x.weight),0);
return `<div class="card" style="margin-top:.5rem"><div class="section-h"><h3>📝 Step 0 — Order Ready List</h3><div class="ln"></div><span class="pill p-gray">${L.length} factories · ${q2(tot)} T</span> <button class="btn small ghost" onclick="rlLoad(true)">🔄</button></div>
${L.length? L.map(x=>`<div class="rowline" style="cursor:pointer;font-size:1rem" onclick="rlShowPos('${x.party_code}')"><span><b>${esc(x.party_name)}</b> <span class="muted" style="font-size:.75rem">· ${(x.pos||[]).map(po=>esc(po)+" "+num((x.po_weights||{})[po]||0)+"T").join(" + ")} · ${x.updated_by?esc(x.updated_by)+" · ":""}${x.updated_at?poFmtTs(x.updated_at):""}</span></span><b style="font-size:1.1rem">${num(x.weight)} Ton</b></div>`).join("")
: '<div class="muted">List khaali — FMS-1 step 4 mein weight bharo.</div>'}
${L.length?`<div style="margin-top:.6rem"><button class="btn" onclick="trCreate()">🚚 Naya trip shuru (step 1 → price try)</button></div>`:""}</div>`;
}
function rlShowPos(code){
const x=(window._RL||[]).find(y=>y.party_code===code); if(!x) return;
const pos=(window._PO||[]).filter(p=>(x.pos||[]).includes(p.pono));
openModal(x.party_name+" — "+num(x.weight)+" Ton ready", `
${pos.length? pos.map(p=>`<div class="card" style="margin-top:.4rem;padding:.6rem .8rem"><div style="display:flex;justify-content:space-between;align-items:center"><span><b>${esc(p.pono)}</b> · ${fmtDate(p.podate)} · ${poReadyPill(p)}</span><span><b style="font-size:1.05rem">⚖ ${num(p.ready_weight||0)} T</b> <button class="btn small ghost" onclick="poWeightForm('${p.pono}')">✎</button></span></div>
<table style="width:100%;margin-top:.3rem"><tr><th>Item</th><th class="r">Qty</th><th>Ready</th></tr>${(p.items||[]).map(i=>`<tr><td>${esc(i.item_name)}</td><td class="r"><b>${num(i.qty)}</b> ${esc(i.unit||"Box")}</td><td>${i.ready?'✓':''}</td></tr>`).join("")}</table></div>`).join("") : `<div class="muted">POs: ${(x.pos||[]).map(esc).join(", ")}</div>`}
<div style="margin-top:.6rem;text-align:right"><b>Total ${num(x.weight)} T</b> &nbsp; <button class="btn small ghost" onclick="closeModal()">Close</button></div>`);
}
async function trCreate(){
if(!confirm("Naya lorry trip shuru karein? (Step 1: price try 2 working hrs mein)")) return;
busy(true,"…"); try{ const r=await gsRun("wsTripCreate",[{comments:""}]); busy(false); toast(r.tno+" shuru ✓"); window._TR=null; await trLoad(true); }catch(e){ busy(false); toast(e.message); }
}
/* ---------- FMS-2 page ---------- */
function wsTrips(){
if(!window._TR){ trLoad(); return `<div class="card empty">Trips load…</div>`; }
if(!window._PO) poLoad();
const t=window._trTab; const all=window._TR||[];
let list= t==="open"? all.filter(x=>x.status==="Open") : t==="closed"? all.filter(x=>x.status==="Closed") : all.filter(x=>x.status==="Cancelled");
const c=trCounts();
return `<div class="card"><div class="section-h"><h3>🚚 Purchase FMS-2 — Ready to Delivery</h3><div class="ln"></div><button class="btn small ghost" onclick="trLoad(true);rlLoad(true)">🔄</button></div>
<div class="muted" style="font-size:.78rem">0 Order ready list (FMS-1 step 4 se) → 1 Price try for lorry → 2 Book lorry: list se factories + others (PO "In transit") → 3 Dispatch slips (PO sync) → 4 Print DSPO → 5 Receive & QC → 6 Problem to factory (Fail) → 7 Purchase voucher & PO close.</div></div>
${rlView()}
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
<div><b style="font-size:1.1rem">${esc(t.tno)}</b> · ${sup.length? sup.map(s=>`<b>${esc(s.party_name)}</b> ${num(s.weight)}T${!s.party_code?' <span class="muted" style="font-size:.65rem">(other)</span>':''}${s.crossing?' <span class="pill p-warn" style="font-size:.6rem">crossing</span>':''}`).join(" + ") : '<span class="muted">factories step 2 (book lorry) par chunenge</span>'} <span class="muted">· ${poFmtTs(t.created_at)} · ${esc(t.created_by||"")}</span></div>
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
const L=window._RL||[];
window._trOthers=[{name:"",weight:""}];
openModal("2 · Book lorry — "+tno, `
<div class="form-grid">
<div><label>Vehicle number <span class="req">*</span></label><input id="tr-veh" placeholder="PB10 AB 1234" style="text-transform:uppercase"></div>
<div><label>Driver number</label><input id="tr-drv" placeholder="98xxxxxxxx"></div>
<div><label>Rate (₹)</label><input type="number" id="tr-rate"></div>
</div>
<div class="muted" style="font-size:.74rem;font-weight:700;margin-top:.5rem">FACTORIES — Order ready list se (is lorry mein kaun si) · crossing = chhoti gadi se load karke badi gadi wali factory par</div>
${L.length? L.map(s=>`<div style="display:flex;gap:.6rem;align-items:center;padding:.3rem 0;border-bottom:1px dashed var(--line)"><label class="rad" style="margin:0;flex:1"><input type="checkbox" class="tr-f-inc" value="${s.party_code}" style="width:auto"> <b>${esc(s.party_name)}</b> <span class="muted">${num(s.weight)} T · ${(s.pos||[]).join(", ")}</span></label><label class="rad" style="margin:0"><input type="checkbox" class="tr-f-cr" value="${s.party_code}" style="width:auto"> crossing</label></div>`).join("") : '<div class="muted">Ready list khaali.</div>'}
<div class="muted" style="font-size:.74rem;font-weight:700;margin-top:.6rem">OTHERS — "Name" – "Weight" (bina PO ka maal / dusri factory)</div>
<div id="tr-others"></div><button class="btn small ghost" onclick="window._trOthers.push({name:'',weight:''});trOthersRender()">＋ Other</button>
<div style="margin-top:.5rem"><label>Comments</label><input id="tr-cm" value="${esc(t.comments||"")}"></div>
<div class="muted" style="font-size:.74rem;margin-top:.3rem">Save par chuni factories ke POs is trip mein aa jayenge, status <b>In transit</b>, aur ready list se hat jayenge.</div>
<div style="margin-top:.8rem"><button class="btn" onclick="trBookSave('${tno}')">🚛 Lorry booked — Step 2 done</button> <button class="btn ghost" onclick="closeModal()">✖</button></div>`);
trOthersRender();
}
function trOthersRender(){ const el=$("tr-others"); if(!el) return; el.innerHTML=window._trOthers.map((o,i)=>`<div style="display:flex;gap:.4rem;margin-top:.3rem"><input placeholder="Name" value="${esc(o.name)}" oninput="window._trOthers[${i}].name=this.value" style="flex:1"><input type="number" step="0.01" placeholder="Weight (T)" value="${o.weight}" oninput="window._trOthers[${i}].weight=this.value" style="width:120px"><label class="rad" style="margin:0;white-space:nowrap"><input type="checkbox" style="width:auto" onchange="window._trOthers[${i}].crossing=this.checked"> crossing</label><button class="btn small ghost" onclick="window._trOthers.splice(${i},1);trOthersRender()">✖</button></div>`).join(""); }
async function trBookSave(tno){
const veh=String($("tr-veh").value||"").trim().toUpperCase(); if(!veh) return toast("Vehicle number likho.");
const inc=[...document.querySelectorAll(".tr-f-inc:checked")].map(x=>({party_code:x.value, crossing:false}));
[...document.querySelectorAll(".tr-f-cr:checked")].forEach(x=>{ const f=inc.find(y=>y.party_code===x.value); if(f) f.crossing=true; });
const others=(window._trOthers||[]).filter(o=>String(o.name||"").trim()).map(o=>({name:o.name.trim(), weight:num(o.weight), crossing:!!o.crossing}));
if(!inc.length && !others.length) return toast("Kam se kam ek factory chuno.");
const r=await trAct("wsTripBook",[tno,{vehicle_no:veh, driver_no:$("tr-drv").value||"", rate:num($("tr-rate").value)||null, comments:$("tr-cm").value||"", factories:inc, others}],"Lorry booked ✓ — POs In transit. Ab dispatch slips lo.");
if(r){ window._RL=null; rlLoad(true); window._PO=null; poLoad(true); }
}
/* step 3: dispatch slips → PO sync (edit items) */
function trSlipsView(tno){
const t=trOf(tno); if(!t) return;
openModal("3 · Dispatch slips — PO se compare karo — "+tno, `
<div class="muted" style="font-size:.78rem">Factory ki dispatch slip ke hisaab se PO ke items/qty theek karo (✎ Edit). Sab match ho jaye to "Slips synced — Done" → DSPO final.</div>
${(t.pos||[]).map(p=>`<div class="card" style="margin-top:.5rem;padding:.6rem .8rem"><div style="display:flex;justify-content:space-between;align-items:center"><b>${esc(p.pono)} · ${esc(p.party_name)}</b><button class="btn small ghost" onclick="trPoEdit('${tno}','${p.pono}')">✎ Edit items</button></div>
<table style="width:100%;margin-top:.3rem"><tr><th>Item</th><th class="r">Qty</th></tr>${(p.items||[]).map(i=>`<tr><td>${esc(i.item_name)}</td><td class="r"><b>${num(i.qty)}</b> ${esc(i.unit||"Box")}</td></tr>`).join("")}</table></div>`).join("")}
${(t.suppliers||[]).filter(s=>!s.party_code).map(s=>`<div class="card" style="margin-top:.5rem;padding:.6rem .8rem;border-color:#F0C36D"><div style="display:flex;justify-content:space-between;align-items:center"><b>🏭 ${esc(s.party_name)} <span class="muted" style="font-size:.75rem">(other · ${num(s.weight)}T · bina PO)</span></b><button class="btn small ${(s.items||[]).length?'ghost':''}" onclick="trOtherEdit('${tno}',${s.id})">✎ ${(s.items||[]).length?'Edit':'Material likho'}</button></div>
${(s.items||[]).length?`<table style="width:100%;margin-top:.3rem"><tr><th>Item</th><th class="r">Qty</th></tr>${s.items.map(i=>`<tr><td>${esc(i.item_name)}</td><td class="r"><b>${num(i.qty)}</b> ${esc(i.unit||"Box")}</td></tr>`).join("")}</table>`:'<div class="muted" style="font-size:.76rem;margin-top:.3rem">Kya aur kitna material aaya — dispatch slip se likho (DSPO mein aayega).</div>'}</div>`).join("")}
<div style="margin-top:.6rem"><label>Note</label><input id="tr-s-note" placeholder="optional"></div>
<div style="margin-top:.8rem"><button class="btn" onclick="trSlipsDone('${tno}')">✅ Slips synced — Done</button> <button class="btn ghost" onclick="closeModal()">✖</button></div>`);
}
function trSlipsDone(tno){ const t=trOf(tno); const miss=(t.suppliers||[]).filter(s=>!s.party_code && !(s.items||[]).length); if(miss.length && !confirm("Other factory ("+miss.map(s=>s.party_name).join(", ")+") ka material nahi likha — DSPO mein khaali aayega. Phir bhi Done?")) return; trAct('wsTripSlips',[tno,($("tr-s-note")||{}).value||''],'Step 3 done ✓ — DSPO final. Ab Print DSPO.'); }
/* other factory material — item master se ya free text */
function trOtherEdit(tno, supId){
const t=trOf(tno); const s=(t.suppliers||[]).find(x=>x.id===supId); if(!s) return;
window._trOI=(s.items||[]).map(i=>({item_code:i.item_code||"", item_name:i.item_name, qty:num(i.qty), unit:i.unit||"Box"}));
if(!window._trOI.length) window._trOI.push({item_code:"",item_name:"",qty:"",unit:"Box"});
openModal("🏭 "+s.party_name+" — material (dispatch slip se)", `
<div class="muted" style="font-size:.78rem">Item list se chuno ya naam type karo (list mein na ho to waise hi rahega) · qty · Box/Pcs.</div>
<div class="muted" style="font-size:.72rem;font-weight:700;margin-top:.4rem">ITEM · QTY · PER</div><div id="tr-oi-rows"></div>
<button class="btn small ghost" onclick="window._trOI.push({item_code:'',item_name:'',qty:'',unit:'Box'});trOIRender()">＋ Item</button>
<div style="margin-top:.8rem"><button class="btn" onclick="trOtherSave('${tno}',${supId})">Save</button> <button class="btn ghost" onclick="trSlipsView('${tno}')">← Back</button></div>`);
trOIRender();
}
function trOIRender(){
const el=$("tr-oi-rows"); if(!el) return;
el.innerHTML=window._trOI.map((r,i)=>`<div class="item-row" style="grid-template-columns:minmax(200px,2fr) 100px 80px 30px;margin-top:.35rem">
<div class="ws-ta"><input id="troi-in-${i}" autocomplete="off" placeholder="Item naam…" value="${esc(r.item_name)}" style="font-size:.95rem;padding:.5rem;width:100%;box-sizing:border-box;${r.item_code?'background:#F3FBF6':''}" oninput="trOISuggest(${i},this)" onblur="setTimeout(()=>wsSugHide('troi-sug-${i}'),200)"><div class="ws-sug" id="troi-sug-${i}"></div></div>
<input type="number" placeholder="Qty" style="font-size:1rem;padding:.5rem;font-weight:700" value="${r.qty}" oninput="window._trOI[${i}].qty=this.value">
<select style="font-size:.95rem;padding:.5rem .3rem" onchange="window._trOI[${i}].unit=this.value">${["Box","Pcs","Bags"].map(u=>`<option ${(r.unit||"Box")===u?'selected':''}>${u}</option>`).join("")}</select>
<button class="btn small ghost" onclick="window._trOI.splice(${i},1);trOIRender()">✖</button></div>`).join("");
}
function trOISuggest(i, el){
const q=String(el.value||"").trim().toLowerCase(); window._trOI[i].item_name=el.value; window._trOI[i].item_code="";
const box=$("troi-sug-"+i); if(!box) return; if(q.length<1){ box.style.display="none"; return; }
const words=q.split(/\s+/).filter(Boolean);
const hits=wsItems().filter(x=>{ const n=(x.name+" "+x.code).toLowerCase(); return words.every(w=>n.includes(w)); }).slice(0,10);
box.innerHTML=hits.map(x=>`<div class="ws-sug-item" onmousedown="window._trOI[${i}].item_code='${x.code}';window._trOI[${i}].item_name=${JSON.stringify(x.name).replace(/"/g,'&quot;')};wsSugHide('troi-sug-${i}');trOIRender()"><b>${esc(x.name)}</b> <span class="muted">${esc(x.code)}</span></div>`).join("")+`<div class="ws-sug-item muted" onmousedown="wsSugHide('troi-sug-${i}')">“${esc(el.value)}” waise hi rakho (free text)</div>`;
box.style.display="block";
}
async function trOtherSave(tno, supId){
const items=(window._trOI||[]).filter(r=>String(r.item_name||"").trim() && num(r.qty)>0).map(r=>({item_code:r.item_code||"", item_name:r.item_name.trim(), qty:num(r.qty), unit:r.unit||"Box"}));
busy(true,"Saving…");
try{ await gsRun("wsTripOtherItems",[tno, supId, items]); busy(false); toast("Material saved ✓"); await trLoad(true); trSlipsView(tno); }
catch(e){ busy(false); toast(e.message); }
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
const tbl=(pos)=>{ let sr=0; const rows=pos.flatMap(p=>(p.items||[]).map(i=>`<tr><td style="text-align:center">${++sr}</td><td>${esc(i.item_name)} ${p.pono!=="slip"?`<span style="font-size:8px;color:#555">(${esc(p.pono)})</span>`:""}</td><td style="text-align:center">${num(i.qty)} ${esc(i.unit||"Box")}</td><td></td><td></td><td></td></tr>`)); if(!rows.length) rows.push(`<tr><td style="text-align:center">1</td><td></td><td></td><td></td><td></td><td></td></tr>`); return rows.join(""); }; // v60.1: blank rows nahi (ek page)
const html=`<div style="font-family:Arial, 'Noto Sans Devanagari', sans-serif;font-size:11px;padding:6px 10px;color:#000">
<style>@page{size:A4 portrait;margin:10mm} table.d{width:100%;border-collapse:collapse} table.d th,table.d td{border:1px solid #000;padding:3px 5px;font-size:10.5px} table.d th{background:#eee} table.d{page-break-inside:avoid}</style>
<div style="text-align:center;font-size:16px;font-weight:700;margin-bottom:6px">Purchase Order Receive Slip <span style="font-size:10px;font-weight:400">(DSPO — ${esc(t2.tno)})</span></div>
<div style="display:flex;justify-content:space-between"><div>Date: <b>${fmtDate(todayStr())}</b></div><div>S. No. <b>${esc(sno)}</b></div></div>
<div style="display:flex;justify-content:space-between;margin-top:5px"><div>गाड़ी नंबर / ड्राइवर नंबर: <b>${esc(t2.vehicle_no||"")}</b>${t2.driver_no?" / "+esc(t2.driver_no):""}</div><div>Weight (driver) ${line(140)}</div></div>
<div style="display:flex;justify-content:space-between;margin-top:5px"><div>गाड़ी आने की तिथि: ${line(130)}</div><div>Rate: <b>${t2.rate!=null?money(t2.rate):""}</b> ${t2.rate==null?line(70):""}</div><div>Weight (Actual) ${line(140)}</div></div>
<div style="margin-top:5px">Remarks: ${esc(t2.comments||"")} ${line(300)}</div>
<div style="margin-top:8px;font-weight:700">Item Details</div>
${fac.map(s=>`<table class="d" style="margin-top:4px"><tr><td colspan="6" style="background:#f4f4f4"><b>फैक्ट्री: ${esc(s.party_name)}</b> · weight ${num(s.weight)}T${s.crossing?' · <b>CROSSING</b>':''} · ${s.party_code?'PO: '+(t2.pos||[]).filter(p=>p.party_code===s.party_code).map(p=>esc(p.pono)).join(", "):'(bina PO — dispatch slip se)'}</td></tr>
<tr><th style="width:36px">Sr. No.</th><th>आइटम का नाम</th><th style="width:80px">आर्डर मात्रा</th><th style="width:90px">आर्डर कितना मिला</th><th style="width:90px">देने वाला माल</th><th style="width:110px">Remarks</th></tr>${s.party_code? tbl((t2.pos||[]).filter(p=>p.party_code===s.party_code)) : tbl([{pono:"slip", items:s.items||[]}])}</table>`).join("")}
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
async function trCancel(tno){ if(!confirm(tno+" cancel? POs ready list mein wapas aa jayenge.")) return; await trAct("wsTripCancel",[tno],"Trip cancelled"); window._RL=null; rlLoad(true); }
window.wsTrips=wsTrips; window.trCounts=trCounts; window.poWeightForm=poWeightForm; window.rlView=rlView;
