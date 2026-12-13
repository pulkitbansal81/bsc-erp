/* ============================================================================
 * js6 — PURCHASE ORDERS (FMS step 0–3) · v52
 *  Step 0 Create PO · Step 1 Issue PO to supplier (+2 working hrs, WhatsApp msg copy, lead time)
 *  Step 2 Followup with supplier (T-1 10:00, aaj ke followups) · Step 3 Order ready confirmation (Pending / Half Ready / Ready)
 *  Doer abhi: Admin + EA (PM). Baaki steps (weight slips, lorry, receive, QC, stock-in) baad mein.
 * ========================================================================== */
window._PO=null; window._poTab=window._poTab||"step1"; window._poRows=[];

async function poLoad(force){
if(window._PO && !force) return;
try{ window._PO=await gsRun("wsPoList",[]); }catch(e){ window._PO=window._PO||[]; toast("PO load: "+e.message); }
render();
}
function poStep(p,n){ return (p.steps||[]).find(s=>s.step===n)||{}; }
function poFmtTs(ts){ if(!ts) return "—"; const d=new Date(ts); if(isNaN(d)) return String(ts); return fmtDate(d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"))+" "+String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"); }
function poDelay(secs){ secs=num(secs); if(secs<=0) return ""; const h=Math.floor(secs/3600), m=Math.floor((secs%3600)/60); return (h?h+"h ":"")+m+"m late"; }
function poOverdue(ts){ return ts && new Date(ts).getTime() < Date.now(); }
function poIsToday(d){ return String(d||"").slice(0,10)===todayStr(); }
function poNeedsFollowup(p){ // aaj ya overdue
if(p.status!=="Open" || p.ready_status==="Ready") return false;
if(poStep(p,1).status!=="Done") return false;
if(p.next_followup) return String(p.next_followup).slice(0,10)<=todayStr();
const s2=poStep(p,2); return s2.status==="Pending" && s2.planned_at && String(new Date(s2.planned_at).toISOString()).slice(0,10)<=todayStr();
}
function poCounts(){
const L=(window._PO||[]).filter(p=>p.status==="Open");
return { step1:L.filter(p=>poStep(p,1).status!=="Done").length, step1late:L.filter(p=>poStep(p,1).status!=="Done" && poOverdue(poStep(p,1).planned_at)).length,
 step4:L.filter(p=>poStep(p,4).status==="Pending").length, step4late:L.filter(p=>poStep(p,4).status==="Pending"&&poOverdue(poStep(p,4).planned_at)).length,
 fu:L.filter(poNeedsFollowup).length, pending:L.filter(p=>poStep(p,1).status==="Done"&&p.ready_status==="Pending").length, half:L.filter(p=>p.ready_status==="Half Ready").length, ready:L.filter(p=>p.ready_status==="Ready").length, all:L.length };
}
function wsPO(){
if(!window._PO){ poLoad(); return `<div class="card empty">Purchase orders load…</div>`; }
if(window.rlLoad && !window._RL) rlLoad();
const t=window._poTab, c=poCounts();
const all=window._PO||[]; const open=all.filter(p=>p.status==="Open");
let list= t==="step1"? open.filter(p=>poStep(p,1).status!=="Done")
 : t==="step4"? open.filter(p=>poStep(p,4).status==="Pending")
 : t==="fu"? open.filter(poNeedsFollowup)
 : t==="pending"? open.filter(p=>poStep(p,1).status==="Done"&&p.ready_status==="Pending")
 : t==="half"? open.filter(p=>p.ready_status==="Half Ready")
 : t==="ready"? open.filter(p=>p.ready_status==="Ready")
 : t==="cancelled"? all.filter(p=>p.status==="Cancelled") : t==="closed"? all.filter(p=>p.status==="Closed") : open;
const q=(window._poQ||"").toLowerCase(); if(q) list=list.filter(p=>(p.pono+" "+p.party_name+" "+(p.items||[]).map(i=>i.item_name).join(" ")).toLowerCase().includes(q));
const TABS=[["step1","1️⃣ Issue PO pending ("+c.step1+(c.step1late?" · "+c.step1late+" late":"")+")"],["step4","4️⃣ Weight pending ("+c.step4+(c.step4late?" · "+c.step4late+" late":"")+")"],["fu","📞 Aaj ke followups ("+c.fu+")"],["pending","⏳ Pending ("+c.pending+")"],["half","🟡 Half Ready ("+c.half+")"],["ready","✅ Ready ("+c.ready+")"],["all","All open ("+c.all+")"],["closed","Closed"],["cancelled","Cancelled"]];
return `<div class="card"><div class="section-h"><h3>📋 Purchase FMS-1 — PO to Ready</h3><div class="ln"></div><button class="btn" onclick="poCreateForm()">＋ Create PO</button> ${window.poWeightForm?`<button class="btn dark" onclick="poWeightForm()">4️⃣ Fill weight (ready list)</button>`:""} <button class="btn small ghost" onclick="poLoad(true)">🔄</button></div>
<div class="muted" style="font-size:.78rem">Step 0 Create PO → 1 Issue PO to supplier (2 working hrs, WhatsApp msg + lead time) → 2 Followup (order-ready se 1 din pehle) → 3 Order ready confirmation → 4 Fill weight supplier-wise (+4 working hrs) → Order Ready List (FMS-2 step 0).</div></div>
${window._poTab==="step4"&&window.rlView?rlView():""}
<div class="toolbar" style="flex-wrap:wrap;margin-top:.5rem">${TABS.map(x=>`<button class="btn small ${t===x[0]?'':'ghost'}" onclick="window._poTab='${x[0]}';render()">${x[1]}</button>`).join("")}
<input id="po-q" autocomplete="off" placeholder="🔍 PO / supplier / item…" value="${esc(window._poQ||'')}" oninput="window._poQ=this.value;window._refocusId=this.id;render()" style="max-width:220px"></div>
${list.length? list.map(poCard).join("") : `<div class="card empty">Is list mein koi PO nahi.</div>`}`;
}
function poReadyPill(p){ return p.ready_status==="Ready"?'<span class="pill p-ok">✅ Ready</span>':p.ready_status==="Half Ready"?'<span class="pill p-warn">🟡 Half Ready</span>':'<span class="pill p-gray">⏳ Pending</span>'; }
function poCard(p){
const s1=poStep(p,1), s2=poStep(p,2), s3=poStep(p,3);
const issued=s1.status==="Done";
const stepRow=(s,label)=>`<tr class="${s.status==='Done'?'':s.status==='Skipped'?'muted':''}"><td>${label}</td><td class="muted">${poFmtTs(s.planned_at)}</td><td>${s.status==="Done"?poFmtTs(s.actual_at):s.status==="Skipped"?'<span class="muted">skipped</span>':(poOverdue(s.planned_at)?'<span class="pill p-bad">OVERDUE</span>':'<span class="pill p-gray">pending</span>')}</td><td style="color:var(--bad)">${s.status==="Done"?poDelay(s.delay_secs):""}</td><td class="muted" style="font-size:.72rem">${esc(s.done_by||"")}${s.note?" · "+esc(s.note):""}</td></tr>`;
return `<div class="card" style="margin-top:.6rem;${!issued&&poOverdue(s1.planned_at)?'border-left:4px solid var(--bad)':p.ready_status==='Ready'?'border-left:4px solid var(--ok)':''}">
<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.4rem;align-items:center">
<div><b style="font-size:1.1rem">${esc(p.pono)}</b> · <b>${esc(p.party_name)}</b> <span class="muted">· ${fmtDate(p.podate)} · by ${esc(p.created_by||"")}</span></div>
<div>${p.status==="Cancelled"?'<span class="pill p-bad">CANCELLED</span>':p.status==="Closed"?'<span class="pill p-ok">CLOSED</span>':issued?poReadyPill(p):'<span class="pill p-blue">Step 1 — Issue PO</span>'}${!p.trip_no&&poStep(p,4).status==="Done"?' <span class="pill p-ok" style="font-size:.62rem">📝 ready list</span>':''}${p.ready_weight!=null?` <span class="pill p-blue" title="Is PO ka ready maal">⚖ ${num(p.ready_weight)} T</span>`:""}${p.trip_no?` <span class="pill p-blue">🚚 ${esc(p.trip_no)}${p.stage?' · '+esc(p.stage):''}</span>`:""}${p.lead_days!=null?` <span class="pill p-gray">Lead ${p.lead_days} din</span>`:""}${p.next_followup&&p.ready_status!=="Ready"?` <span class="pill ${String(p.next_followup)<=todayStr()?'p-warn':'p-gray'}">📞 ${fmtDate(p.next_followup)}</span>`:""}</div></div>
<div class="tbl-wrap" style="margin-top:.4rem"><table><tr><th>Item</th><th class="r">Qty</th><th>Ready</th></tr>
${(p.items||[]).map(i=>`<tr><td>${esc(i.item_name)}</td><td class="r"><b>${num(i.qty)}</b> ${esc(i.unit||"Box")}</td><td>${i.ready?'<span class="pill p-ok" style="font-size:.62rem">✓ ready</span>':''}</td></tr>`).join("")}</table></div>
${p.self_notes?`<div style="font-size:.8rem;margin-top:.3rem">🔒 <b>Self notes:</b> ${esc(p.self_notes)}</div>`:""}${p.supplier_notes?`<div style="font-size:.8rem">📤 <b>Supplier notes:</b> ${esc(p.supplier_notes)}</div>`:""}
<details style="margin-top:.4rem"><summary class="muted" style="cursor:pointer;font-size:.78rem">Steps · planned vs actual</summary>
<div class="tbl-wrap"><table><tr><th>Step</th><th>Planned</th><th>Actual</th><th>Delay</th><th>By / note</th></tr>
${stepRow(poStep(p,0),"0 · Create PO")}${stepRow(s1,"1 · Issue PO to supplier")}${stepRow(s2,"2 · Followup with supplier")}${stepRow(s3,"3 · Order ready confirmation")}${poStep(p,4).step!=null?stepRow(poStep(p,4),"4 · Fill weight supplier-wise"):""}</table></div>
${(p.log||[]).length?`<div class="muted" style="font-size:.72rem;margin-top:.3rem">${p.log.slice(0,8).map(l=>`${poFmtTs(l.at)} · ${esc(l.by)} · <b>${esc(l.kind)}</b> ${esc(l.note||"")}`).join("<br>")}</div>`:""}</details>
${p.status==="Open"?`<div style="margin-top:.5rem;display:flex;gap:.4rem;flex-wrap:wrap">
<button class="btn small ghost" onclick="poCopyMsg('${p.pono}')">📋 Copy WhatsApp msg</button>
${!issued?`<span style="display:inline-flex;gap:.3rem;align-items:center"><input type="number" id="po-lead-${p.pono}" placeholder="Lead time (din)" min="0" style="width:130px;padding:.4rem"><button class="btn small" onclick="poIssue('${p.pono}')">✅ Step 1 done — Issue PO</button></span>`
:p.trip_no?`<span class="muted" style="font-size:.78rem;align-self:center">Trip ${esc(p.trip_no)} mein — aage FMS-2 se</span>`:`${p.ready_status!=="Ready"?`<button class="btn small" onclick="poFollowupForm('${p.pono}')">📞 Followup done</button>`:""}<button class="btn small dark" onclick="poReadyForm('${p.pono}')">📦 Order status</button>${window.poWeightForm&&poStep(p,4).step!=null?`<button class="btn small ${poStep(p,4).status==="Pending"?'':'ghost'}" onclick="poWeightForm('${p.pono}')">⚖ ${poStep(p,4).status==="Pending"?'4️⃣ Fill weight':'Weight badlo'}</button>`:""}`}
${!p.trip_no?`<button class="btn small danger ghost" onclick="poCancel('${p.pono}')">✖ Cancel PO</button>`:""}</div>`:""}
</div>`;
}
/* ---------- Step 0: Create PO ---------- */
function poCreateForm(){
window._poRows=[{item_code:"",qty:"",unit:"Box",_txt:""}];
openModal("＋ Create Purchase Order (Step 0)", `
<div class="form-grid">
<div class="full"><label>Supplier <span class="req">*</span> <span class="muted" style="text-transform:none">(type karo)</span></label>
<div class="ws-ta"><input id="po-party-in" autocomplete="off" placeholder="Supplier / party ka naam…" oninput="poPartySuggest(this)" onblur="setTimeout(()=>wsSugHide('po-party-sug'),200)" style="font-size:1rem;padding:.55rem"><div class="ws-sug" id="po-party-sug"></div></div>
<input type="hidden" id="po-party"></div>
<div><label>Date</label><input type="date" id="po-date" value="${todayStr()}"></div>
</div>
<div class="muted" style="font-size:.72rem;font-weight:700;margin-top:.5rem">ITEM · QTY · PER</div>
<div id="po-rows"></div>
<button class="btn small ghost" onclick="window._poRows.push({item_code:'',qty:'',unit:'Box',_txt:''});poRenderRows()">＋ Item</button>
<div class="form-grid" style="margin-top:.6rem">
<div class="full"><label>🔒 Self notes <span class="muted" style="text-transform:none">(sirf humein dikhega)</span></label><input id="po-self"></div>
<div class="full"><label>📤 Supplier notes <span class="muted" style="text-transform:none">(WhatsApp msg mein Remarks mein jayega)</span></label><input id="po-sup"></div>
</div>
<div style="margin-top:.8rem"><button class="btn" onclick="poSave()">Save PO</button> <button class="btn ghost" onclick="closeModal()">✖ Cancel</button></div>`);
poRenderRows(); setTimeout(()=>{ const e=$("po-party-in"); if(e) e.focus(); },50);
}
function poPartySuggest(el){
const q=String(el.value||"").trim().toLowerCase(); const box=$("po-party-sug"); if(!box) return;
if(q.length<1){ box.style.display="none"; $("po-party").value=""; return; }
const hits=wsParties().filter(pp=>pp.name.toLowerCase().includes(q)||pp.code.toLowerCase().includes(q)).sort((a,b)=>(a.ptype==="SUPPLIER"?0:1)-(b.ptype==="SUPPLIER"?0:1)).slice(0,14);
box.innerHTML=hits.map(pp=>`<div class="ws-sug-item" onmousedown="poPartyChoose('${pp.code}')"><b>${esc(pp.name)}</b> <span class="muted">${esc(pp.code)}${pp.ptype!=="SUPPLIER"?' · '+esc(pp.ptype):''}</span></div>`).join("")||'<div class="ws-sug-item muted">koi match nahi — Masters → Party mein add karo</div>';
box.style.display="block";
const exact=wsParties().find(pp=>pp.name.toLowerCase()===q); $("po-party").value= exact? exact.code : "";
}
function poPartyChoose(code){ const pp=wsPartyByCode(code); if(!pp) return; $("po-party-in").value=pp.name; $("po-party").value=code; wsSugHide("po-party-sug"); }
function poRenderRows(){
const el=$("po-rows"); if(!el) return;
el.innerHTML=window._poRows.map((r,i)=>`<div class="item-row" style="grid-template-columns:minmax(200px,2fr) 100px 80px 30px;margin-top:.35rem">
<div class="ws-ta"><input id="poitem-in-${i}" autocomplete="off" placeholder="Item type karo…" value="${esc(r.item_code?(wsItemByCode(r.item_code)||{}).name||'':(r._txt||''))}" style="font-size:.95rem;padding:.5rem;width:100%;box-sizing:border-box" oninput="poItemSuggest(${i},this)" onblur="setTimeout(()=>wsSugHide('poitem-sug-${i}'),200)"><div class="ws-sug" id="poitem-sug-${i}"></div></div>
<input type="number" placeholder="Qty" style="font-size:1rem;padding:.5rem;font-weight:700" value="${r.qty}" oninput="window._poRows[${i}].qty=this.value">
<select style="font-size:.95rem;padding:.5rem .3rem" onchange="window._poRows[${i}].unit=this.value">${["Box","Pcs","Bags"].map(u=>`<option ${(r.unit||"Box")===u?'selected':''}>${u}</option>`).join("")}</select>
<button class="btn small ghost" onclick="window._poRows.splice(${i},1);poRenderRows()">✖</button></div>`).join("");
}
function poItemSuggest(i, el){
const q=String(el.value||"").trim().toLowerCase(); window._poRows[i]._txt=el.value;
const box=$("poitem-sug-"+i); if(!box) return;
if(q.length<1){ box.style.display="none"; window._poRows[i].item_code=""; return; }
const words=q.split(/\s+/).filter(Boolean);
const hits=wsItems().filter(x=>{ const n=(x.name+" "+x.code).toLowerCase(); return words.every(w=>n.includes(w)); }).slice(0,14);
box.innerHTML=hits.map(x=>`<div class="ws-sug-item" onmousedown="poItemChoose(${i},'${x.code}')"><b>${esc(x.name)}</b> <span class="muted">${esc(x.code)} · ${esc(wsCatName(x.category_code))}</span></div>`).join("")||'<div class="ws-sug-item muted">koi match nahi</div>';
box.style.display="block";
const exact=wsItems().find(x=>x.name.toLowerCase()===q); window._poRows[i].item_code= exact? exact.code : "";
}
function poItemChoose(i, code){ window._poRows[i].item_code=code; window._poRows[i]._txt=""; window._poRows[i].unit=(wsItemByCode(code)||{}).unit||"Box"; wsSugHide("poitem-sug-"+i); poRenderRows(); setTimeout(()=>{ const r=document.querySelectorAll("#po-rows .item-row")[i]; const q=r&&r.querySelector('input[type=number]'); if(q) q.focus(); },30); }
async function poSave(){
if(!saveOnce("po")) return;
const party=$("po-party").value; if(!party){ saveDone("po"); return toast("Supplier chuno (list se)."); }
const bad=window._poRows.find(r=>!r.item_code && String(r._txt||"").trim()); if(bad){ saveDone("po"); return toast('"'+bad._txt+'" list se select karo.'); }
const items=window._poRows.filter(r=>r.item_code && num(r.qty)>0).map(r=>({item_code:r.item_code, qty:num(r.qty), unit:r.unit||"Box"}));
if(!items.length){ saveDone("po"); return toast("Kam se kam ek item + qty."); }
busy(true,"PO ban raha hai…");
try{ const r=await gsRun("wsPoCreate",[{party_code:party, podate:$("po-date").value, self_notes:$("po-self").value, supplier_notes:$("po-sup").value}, items]); busy(false); closeModal(); toast(r.pono+" ban gaya ✓ — ab Step 1: Issue PO"); window._poTab="step1"; await poLoad(true); }
catch(e){ busy(false); toast(e.message); }
saveDone("po");
}
/* ---------- Step 1: WhatsApp msg + lead time ---------- */
function poMsgText(p){
const lines=(p.items||[]).map(i=>`${i.item_name} = ${num(i.qty)} ${i.unit||"Box"}`).join("\n");
return `Dear Sir/Mam

Greetings from Bansal Sales Corporation, Ludhiana (Punjab)!!!

Purchase Order Details: ${p.pono}
-------------------------
*Company Name:* ${p.party_name}

Dealer Name:
BANSAL

*Order Details as follows:*
-------------------------
${lines}

-------------------------
*Remarks:*
-------------------------
${p.supplier_notes||""}

-------------------------
Kindly confirm receipt of this purchase order and share the expected delivery timeline.

Warm regards,
Bansal Sales Corporation, Ludhiana
📞 8146270114
✉️ bscldh1989@gmail.com`;
}
async function poCopyMsg(pono){
const p=(window._PO||[]).find(x=>x.pono===pono); if(!p) return;
const txt=poMsgText(p);
let ok=false; try{ await navigator.clipboard.writeText(txt); ok=true; }catch(e){}
if(ok) toast("WhatsApp message copy ho gaya ✓ — group mein paste karo");
openModal("📋 WhatsApp message — "+pono, `<div class="muted" style="font-size:.78rem">${ok?"Copy ho gaya. ":"Copy button dabao ya text select karke copy karo. "}Supplier ke WhatsApp group mein paste karo.</div>
<textarea id="po-msg" style="width:100%;height:320px;font-family:inherit;font-size:.85rem;margin-top:.4rem">${esc(txt)}</textarea>
<div style="margin-top:.6rem"><button class="btn" onclick="(function(){var t=document.getElementById('po-msg');t.select();try{document.execCommand('copy');}catch(e){} try{navigator.clipboard.writeText(t.value);}catch(e){} toast('Copied ✓');})()">📋 Copy</button> <a class="btn ghost" target="_blank" href="https://wa.me/?text=${encodeURIComponent(txt)}">WhatsApp mein kholo</a> <button class="btn ghost" onclick="closeModal()">Close</button></div>`);
}
async function poIssue(pono){
const el=$("po-lead-"+pono); const lead=el? el.value : "";
if(lead==="" || num(lead)<0) return toast("Lead time (din) likho — factory ne kitne din bole. Maal ready ho to 0.");
if(!confirm(pono+" supplier ko issue ho gaya, lead time "+num(lead)+" din — Step 1 Done?")) return;
busy(true,"Saving…");
try{ await gsRun("wsPoIssue",[pono, num(lead)]); busy(false); toast("Step 1 done ✓"+(num(lead)===0?" — maal ready, seedha Step 3":" — followup "+(num(lead)-1>0?num(lead)-1:0)+" din baad")); await poLoad(true); }
catch(e){ busy(false); toast(e.message); }
}
/* ---------- Step 2: Followup ---------- */
function poFollowupForm(pono){
const p=(window._PO||[]).find(x=>x.pono===pono); if(!p) return;
openModal("📞 Followup — "+pono+" · "+p.party_name, `
<div><label>Factory ne kya bola? <span class="req">*</span></label><input id="po-fu-note" placeholder="jaise: 3 din aur lagenge / kal dispatch"></div>
<div style="margin-top:.5rem"><label>Agli followup date <span class="muted" style="text-transform:none">(khaali = ab followup nahi)</span></label><input type="date" id="po-fu-next" value="${wsDayShift(todayStr(),1)}"></div>
<div class="muted" style="font-size:.75rem;margin-top:.4rem">Maal ready ho gaya ho to "📦 Order status" se Ready / Half Ready mark karo.</div>
<div style="margin-top:.8rem"><button class="btn" onclick="poFollowupSave('${pono}')">Save</button> <button class="btn ghost" onclick="closeModal()">✖</button></div>`);
}
async function poFollowupSave(pono){
const note=String($("po-fu-note").value||"").trim(); if(!note) return toast("Note likho.");
busy(true,"Saving…");
try{ await gsRun("wsPoFollowup",[pono, note, $("po-fu-next").value||""]); busy(false); closeModal(); toast("Followup saved ✓"); await poLoad(true); }
catch(e){ busy(false); toast(e.message); }
}
/* ---------- Step 3: Ready status ---------- */
function poReadyForm(pono){
const p=(window._PO||[]).find(x=>x.pono===pono); if(!p) return;
window._poRS=p.ready_status;
openModal("📦 Order status — "+pono+" · "+p.party_name, `
<div style="display:flex;gap:.4rem;flex-wrap:wrap">${["Pending","Half Ready","Ready"].map(s=>`<button class="btn small ${p.ready_status===s?'':'ghost'}" id="po-rs-${s.replace(' ','')}" onclick="window._poRS='${s}';['Pending','HalfReady','Ready'].forEach(k=>{const b=document.getElementById('po-rs-'+k); if(b) b.className='btn small '+(k==='${s.replace(' ','')}'?'':'ghost');}); const w=document.getElementById('po-rs-items'); if(w) w.style.display='${s}'==='Half Ready'?'block':'none';">${s==="Ready"?"✅ ":s==="Half Ready"?"🟡 ":"⏳ "}${s}</button>`).join("")}</div>
<div id="po-rs-items" style="display:${p.ready_status==='Half Ready'?'block':'none'};margin-top:.5rem"><div class="muted" style="font-size:.78rem">Kaunse items ready hain — tick karo:</div>
${(p.items||[]).map(i=>`<label class="rad" style="display:block;margin:.2rem 0"><input type="checkbox" class="po-rs-it" value="${i.id}" ${i.ready?'checked':''} style="width:auto"> ${esc(i.item_name)} — ${num(i.qty)} ${esc(i.unit||"Box")}</label>`).join("")}</div>
<div style="margin-top:.5rem"><label>Note</label><input id="po-rs-note"></div>
<div style="margin-top:.8rem"><button class="btn" onclick="poReadySave('${pono}')">Save</button> <button class="btn ghost" onclick="closeModal()">✖</button></div>`);
}
async function poReadySave(pono){
const st=window._poRS||"Pending";
const ids=[...document.querySelectorAll(".po-rs-it:checked")].map(x=>Number(x.value));
if(st==="Half Ready" && !ids.length) return toast("Half Ready — kam se kam ek item tick karo (ya Pending rakho).");
busy(true,"Saving…");
try{ await gsRun("wsPoReady",[pono, st, ids, $("po-rs-note").value||""]); busy(false); closeModal(); toast(pono+" → "+st+" ✓"); await poLoad(true); }
catch(e){ busy(false); toast(e.message); }
}
async function poCancel(pono){
if(!confirm(pono+" cancel karna hai?")) return;
busy(true,"…"); try{ await gsRun("wsPoCancel",[pono]); busy(false); toast("Cancelled"); await poLoad(true); }catch(e){ busy(false); toast(e.message); }
}
/* ---------- Item ka purchase status (Stock → item ledger) · v52.1 ----------
 * Latest PO (jo is item ko contain karta hai, Cancelled/Closed chhod ke) ke hisaab se:
 *  koi PO nahi → "No order placed in factory" · PO open → "In production" · item/PO Ready → "Item ready in factory" · stage In Transit → "In transit" */
function poItemStatus(code){
const L=(window._PO||[]).filter(p=>p.status==="Open" && (p.items||[]).some(i=>i.item_code===code)).sort((a,b)=>String(a.created_at)<String(b.created_at)?1:-1);
if(!L.length) return {key:"none", label:"No order placed in factory", cls:"p-gray", pos:L};
const p=L[0], it=(p.items||[]).find(i=>i.item_code===code);
if(p.stage==="In Transit") return {key:"transit", label:"In transit", cls:"p-blue", po:p, pos:L};
if(p.ready_status==="Ready" || (it&&it.ready)) return {key:"ready", label:"Item ready in factory", cls:"p-ok", po:p, pos:L};
return {key:"prod", label:"In production", cls:"p-warn", po:p, pos:L};
}
function poItemStatusBtn(code){ return `<button class="btn small dark" style="margin-left:.6rem" onclick="poItemStatusShow('${code}')">🏭 Check Purchase status</button>`; }
async function poItemStatusShow(code){
if(!window._PO){ busy(true,"PO status…"); try{ window._PO=await gsRun("wsPoList",[]); }catch(e){ busy(false); return toast(e.message); } busy(false); }
const st=poItemStatus(code); const it=wsItemByCode(code)||{};
openModal("🏭 Purchase status — "+(it.name||code), `
<div style="text-align:center;padding:.6rem 0"><span class="pill ${st.cls}" style="font-size:1.05rem;padding:.4rem .9rem">${esc(st.label).toUpperCase()}</span>
${st.po?`<div class="muted" style="margin-top:.4rem">Latest PO: <b>${esc(st.po.pono)}</b> · ${esc(st.po.party_name)} · ${fmtDate(st.po.podate)}${st.po.lead_days!=null?' · lead '+st.po.lead_days+' din':''}${st.po.next_followup&&st.po.ready_status!=="Ready"?' · followup '+fmtDate(st.po.next_followup):''}</div>`:""}</div>
${st.pos.length?`<div class="tbl-wrap"><table><tr><th>PO</th><th>Date</th><th>Supplier</th><th class="r">Qty</th><th>Status</th></tr>
${st.pos.map(p=>{const i=(p.items||[]).find(x=>x.item_code===code)||{}; return `<tr><td><b>${esc(p.pono)}</b></td><td>${fmtDate(p.podate)}</td><td>${esc(p.party_name)}</td><td class="r">${num(i.qty)} ${esc(i.unit||"Box")}</td><td>${p.stage==="In Transit"?'<span class="pill p-blue">In transit</span>':(p.ready_status==="Ready"||i.ready)?'<span class="pill p-ok">Ready</span>':poStep(p,1).status!=="Done"?'<span class="pill p-gray">PO issue pending</span>':'<span class="pill p-warn">In production</span>'}</td></tr>`;}).join("")}</table></div>`:'<div class="muted" style="text-align:center">Is item ka koi open PO nahi.</div>'}
<div style="margin-top:.6rem;text-align:right"><button class="btn small ghost" onclick="window._wsTab='po';window._poTab='all';window._poQ='${esc(it.name||code)}';closeModal();render()">📋 Purchase Orders mein dekho</button> <button class="btn small ghost" onclick="closeModal()">Close</button></div>`);
}
window.poItemStatusBtn=poItemStatusBtn; window.poItemStatus=poItemStatus;
window.wsPO=wsPO; window.poCounts=poCounts;
