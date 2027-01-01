/* ============================================================================
 * WHOLESALE ACCOUNTS MODULE (js4) — Supabase native, Admin-only v1
 * Masters (Category/Item/Party/Warehouse) · Purchase/Sale/Return/Hold vouchers
 * · Batchwise stock (derived) · Payments · Expense · Party ledger · A5 print
 * Data: window.WS — wsLoad() se aata hai (gsRun "wsBootstrap")
 * ========================================================================== */

window.WS = null;
window._wsTab = window._wsTab || "dash";

async function wsLoad(force){
if(window.WS && !force) return;
busy(true,"Wholesale data load ho raha hai…");
try{
window.WS = await gsRun("wsBootstrap",[]);
wsSortMasters(); // v99: natural order (numbers pehle, phir A–Z) har jagah
busy(false); render();
}catch(e){ busy(false); toast("Wholesale load fail: "+e.message); }
}
async function wsReload(){ window.WS=null; window._wsLedgerFor=""; window._wsCB=null; window._wsCBR=null; window._PO=null; window._TR=null; window._RL=null; await wsLoad(true); }
function wsLoadForce(){ window.WS=null; window._wsLedgerFor=""; window._wsCB=null; window._wsCBR=null; busy(true,"Latest data laa rahe hain…"); gsRun("wsBootstrap",[]).then(d=>{ window.WS=d; busy(false); toast("Refreshed ✓"); render(); }).catch(e=>{ busy(false); toast("Refresh fail: "+e.message); }); }

/* ---------- lookups ---------- */
/* v99: natural compare — "2X2 …" < "12X12 …" < "A…" (digits first, numeric aware, case-insensitive) */
function wsNatCmp(a,b){ a=String(a==null?"":a).trim(); b=String(b==null?"":b).trim(); const da=/^\d/.test(a), db=/^\d/.test(b); if(da!==db) return da?-1:1; return a.localeCompare(b, undefined, {numeric:true, sensitivity:"base"}); }
function wsSortMasters(){ if(!window.WS) return; const by=k=>(x,y)=>wsNatCmp(x[k],y[k]); ["cats","items","parties","whs"].forEach(k=>{ if(Array.isArray(WS[k])) WS[k].sort(by("name")); }); }
function wsCats(){ return (WS&&WS.cats)||[]; }
function wsItems(){ return ((WS&&WS.items)||[]).filter(i=>i.status!=="Inactive"); }
function wsParties(t){ return ((WS&&WS.parties)||[]).filter(p=>p.status!=="Inactive" && (!t || p.ptype===t)); }
function wsWhs(){ return (WS&&WS.whs)||[]; }
function wsVouchers(t){ return ((WS&&WS.vouchers)||[]).filter(v=>!t || v.vtype===t); }
/* v107: client cache = last 400 vouchers hi. Purana voucher cache mein na ho to server se la kar merge. */
function wsVMerge(list){ if(!WS) return; WS.vouchers=WS.vouchers||[]; const by=new Map(WS.vouchers.map(v=>[v.vno,v])); (list||[]).forEach(v=>{ if(!v||!v.vno) return; const o=by.get(v.vno); if(o) Object.assign(o,v); else { WS.vouchers.push(v); by.set(v.vno,v); } }); }
async function wsVEnsure(vno){ let v=((WS&&WS.vouchers)||[]).find(x=>x.vno===vno); if(v) return v; busy(true,"Voucher…"); try{ v=await gsRun("wsVoucherGet",[vno]); if(v) wsVMerge([v]); }catch(e){ toast(e.message); } busy(false); return v||null; }
window._wsRangeLoaded=window._wsRangeLoaded||{}; // key → {from,to}
function wsEnsureRange(key, vtype){ const F=window[key]; if(!F||!WS) return;
const L=window._wsRangeLoaded[key]; if(L && L.from<=F.from && L.to>=F.to) return; // pehle la chuke
const oldest=((WS.vouchers||[]).map(v=>String(v.vdate).slice(0,10)).filter(Boolean).sort()[0])||todayStr();
if(F.from>oldest) return; // cache (last 400) is range ko cover karta hai
const k=key+F.from+F.to; if(window._wsRangeBusy===k) return; window._wsRangeBusy=k;
gsRun("wsVouchersRange",[F.from, F.to, vtype||""]).then(l=>{ wsVMerge(l); window._wsRangeLoaded[key]={from:F.from,to:F.to}; window._wsRangeBusy=""; render(); }).catch(e=>{ window._wsRangeBusy=""; toast(e.message); }); }
function wsItemByCode(c){ return ((WS&&WS.items)||[]).find(i=>i.code===c); }
function wsPartyByCode(c){ return ((WS&&WS.parties)||[]).find(p=>p.code===c); }
function wsWhName(c){ const w=wsWhs().find(x=>x.code===c); return w?w.name:c; }
function wsCatName(c){ const x=wsCats().find(y=>y.code===c); return x?x.name:c; }
function wsRetailLine(v){ // v48: retail-origin voucher (estimate se bana) ka customer info
if(!v||!v.src_est) return "";
return `<div style="background:#FFF8E6;border:1px solid #F0C36D;border-radius:8px;padding:.4rem .6rem;margin:.3rem 0;font-size:.82rem">🏪 <b>Retail estimate ${esc(v.src_est)}</b> · Customer: <b>${esc(v.customer_name||"")}</b>${v.customer_phone?" · 📞 "+esc(v.customer_phone):""}${num(v.retail_discount)?` · Retail discount: <b>${money(v.retail_discount)}</b>`:""}</div>`;
}
function wsBal(code){ const b=((WS&&WS.balances)||[]).find(x=>x.code===code); return b?num(b.balance):0; }
function qn(x){ return String(Math.round(num(x)*100)/100); } // v70: qty max 2 decimal, trailing zero nahi (12 · 12.5 · 12.25)
function q2(x){ x=num(x); return (Math.round(x*100)/100).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2}); } // v51: stock har jagah 2 decimal
function wsPpb(code){ const it=wsItemByCode(code)||{}; if(it.pcs_per_box!=null&&it.pcs_per_box!=="") return num(it.pcs_per_box); const c=wsCats().find(x=>x.code===it.category_code)||{}; return (c.pcs_per_box!=null&&c.pcs_per_box!=="")?num(c.pcs_per_box):0; } // v84
function wsRowFromItem(i){ // v84: voucher item → form row (pcs entry wapas pcs mein dikhao)
const ppb=wsPpb(i.item_code); if(num(i.pcs)>0 && ppb>0) return {qty:num(i.pcs), price:Math.round(num(i.price)/ppb*100)/100, unit:"Pcs", _pcsMode:true};
return {qty:num(i.qty), price:num(i.price), unit:i.unit||"Box"}; }
function wsStockOf(item, wh, batch){
return ((WS&&WS.stock)||[]).filter(s=>s.item_code===item && (wh===undefined||s.warehouse_code===wh) && (batch===undefined||s.batch===batch)).reduce((a,s)=>a+num(s.qty),0);
}
function wsBatches(item, wh){
return ((WS&&WS.stock)||[]).filter(s=>s.item_code===item && (!wh || s.warehouse_code===wh) && num(s.qty)!==0);
}
function wsPriceFor(party, item){
const it=wsItemByCode(item); if(!it) return 0;
const pl=(wsPartyByCode(party)||{}).price_list||"P1";
const v= pl==="P2" ? it.sp2 : it.sp1;
return v==null? (pl==="P2"? (it.sp1!=null?num(it.sp1):0) : 0) : num(v);
}

function wsResetCache(){ window.WS=null; window._PO=null; window._TR=null; window._RL=null; window._wsCB=null; window._wsCBR=null; window._wsRL2=null; window._wsExpSum=null; window._wsExpSumKey=null; window._wsLedgerFor=""; window._chqRows=null; window._wsTab="dash"; window._wsS={mode:"view",idx:0}; } // v57.1: login-as / wapas par wholesale cache saaf
window.wsResetCache=wsResetCache;
/* ---------- rights (v57) ---------- */
function wsPerms(){ const p=(WS&&WS.perms)||{tabs:[],rights:[]}; return {tabs:p.tabs||[], rights:p.rights||[]}; }
function wsCan(tab){ return isAdmin() || wsPerms().tabs.includes(tab); }
function wsRight(k){ if(isAdmin()) return true; const R=wsPerms().rights; return R.includes(k) || R.includes(String(k).split(".")[0]); } // v58.1: "item.add" ya purana "item"
/* ---------- main screen ---------- */
function vWSAcct(){
if(!WS){ wsLoad(); return `<div class="card empty">Wholesale data load ho raha hai…</div>`; }
if(!isAdmin() && !wsPerms().tabs.length) return `<div class="card empty">Wholesale module ka access nahi hai — Admin se right lo.</div>`;
if(!wsCan(window._wsTab)){ const first=wsPerms().tabs[0]||"dash"; window._wsTab=first; }
const t=window._wsTab;
const MENU=[["dash","▦ Dashboard"],["masters","⚙️ Masters"],["sale","🧾 Sale"],["po","📋 Purchase Orders"+(window._PO?(" ("+poCounts().all+")"):"")],["trips","🚚 Ready to Delivery"+(window._TR?(" ("+trCounts().open+")"):"")],["purchase","📥 Purchase"],["sreturn","↩ Sale Return"],["sorder","📝 Sales Orders ("+wsVouchers("HOLD").filter(v=>v.status==="Open").length+")"],["pending","🚚 Dispatch Status ("+wsVouchers("SALE").filter(v=>v.status==="Active"&&v.dispatch_status!=="Dispatched").length+")"],["payments","💰 Payments"],["stock","🗃 Stock"],["ims","📦 IMS"],["analytics","📈 Analytics"],["expense","💸 Expense"],["cashbook","📒 Daily Cash Book"],["ledger","📒 Ledgers"],["cheques","🏦 Cheque Register"],["approvals","✅ Approvals"+(()=>{ const n=((WS&&WS.payments)||[]).filter(p=>p.status==="Active"&&p.check_status!=="Approved"&&!(p.source==="Cash"&&p.direction!=="REBATE")).length; return n?" ("+n+")":""; })()]];
const body = t==="dash"?wsDash() : t==="masters"?wsMasters() : t==="purchase"?wsVoucherSection("PURCHASE") : t==="po"?(window.wsPO?wsPO():"") : t==="trips"?(window.wsTrips?wsTrips():"") : t==="rights"?wsRights() : t==="approvals"?(wsCancelReqSection()+(window.wsPayCheckSection?wsPayCheckSection():"")) : t==="sale"?wsSalePage() : t==="sreturn"?wsVoucherSection("SRETURN") : (t==="hold"||t==="sorder")?wsHolds() : t==="pending"?wsPending() : t==="stock"?wsStockView() : t==="payments"?wsPayments() : t==="expense"?wsExpense() : t==="cashbook"?wsCashbook() : t==="cheques"?(window.vCheques?vCheques():"") : t==="ims"?(window.wsIms?wsIms():"") : t==="analytics"?(window.wsAnalytics?wsAnalytics():"") : wsLedger();
return `<style>
.ws-sug{position:absolute;z-index:60;left:0;right:0;top:100%;background:#fff;border:1px solid #cdd;border-radius:8px;max-height:260px;overflow:auto;box-shadow:0 6px 18px #0003;display:none}
.ws-sug-item{padding:.5rem .6rem;cursor:pointer;border-bottom:1px solid #eef;font-size:.9rem}
.ws-sug-item:hover{background:#eef4ff}
.ws-ta{position:relative}
@media (prefers-color-scheme:dark){.ws-sug{background:#1a2230;border-color:#345}.ws-sug-item{border-color:#263}.ws-sug-item:hover{background:#243a52}}
</style>
<div style="display:flex;gap:.8rem;align-items:flex-start;flex-wrap:wrap">
<div style="flex:0 0 165px;min-width:150px;display:flex;flex-direction:column;gap:.3rem">
${MENU.filter(x=>wsCan(x[0])).concat(isAdmin()?[["rights","🔐 Rights (users)"]]:[]).map(x=>`<button class="btn small ${t===x[0]?'':'ghost'}" style="text-align:left" onclick="window._wsTab='${x[0]}';render()">${x[1]}</button>`).join("")}
<button class="btn small ghost" style="text-align:left" onclick="wsLoadForce()">🔄 Refresh</button>
</div>
<div style="flex:1;min-width:280px">${body}</div>
</div>`;
}
function wsDash(){
const pend=wsVouchers("SALE").filter(v=>v.status==="Active" && v.dispatch_status!=="Dispatched");
const holds=wsVouchers("HOLD").filter(v=>v.status==="Open");
const today=todayStr();
const tSale=wsVouchers("SALE").filter(v=>v.status==="Active" && String(v.vdate).slice(0,10)===today);
return `<div class="grid g3">
${wsCan("pending")?`<div class="card stat ${pend.length?'bad':'ok'} click" style="cursor:pointer" onclick="window._wsTab='pending';render()"><div class="v">${pend.length}</div><div class="l">🚚 Pending Dispatches</div></div>`:""}
${wsCan("sale")?`<div class="card stat"><div class="v">${tSale.length}</div><div class="l">Aaj ke Sale bills · ${money(tSale.reduce((a,v)=>a+num(v.grand_total),0))}</div></div>`:""}
${wsCan("sorder")?`<div class="card stat ${holds.length?'warn':''} click" style="cursor:pointer" onclick="window._wsTab='sorder';render()"><div class="v">${holds.length}</div><div class="l">📝 Open Sales Orders</div></div>`:""}
</div>
${(()=>{ if(!window.poCounts || !(wsCan("po")||wsCan("trips"))) return ""; if(!window._PO){ poLoad(); return ""; } const c=poCounts(); return `<div class="grid g3" style="margin-top:.6rem">${wsCan("po")?`
<div class="card stat ${c.step1late?'bad':c.step1?'warn':'ok'} click" style="cursor:pointer" onclick="window._wsTab='po';window._poTab='step1';render()"><div class="v">${c.step1}</div><div class="l">1️⃣ PO issue pending${c.step1late?' · '+c.step1late+' LATE':''}</div></div>
<div class="card stat ${c.fu?'warn':'ok'} click" style="cursor:pointer" onclick="window._wsTab='po';window._poTab='fu';render()"><div class="v">${c.fu}</div><div class="l">📞 Aaj ke supplier followups</div></div>
<div class="card stat click" style="cursor:pointer" onclick="window._wsTab='po';window._poTab='ready';render()"><div class="v">${c.ready}</div><div class="l">✅ PO ready (maal uthana hai) · 🟡 ${c.half} half</div></div>`:""}
${(()=>{ if(!window.trCounts || !wsCan("trips")) return ""; if(!window._TR){ trLoad(); return ""; } const tc=trCounts(); return `<div class="card stat ${tc.late?'bad':tc.open?'warn':'ok'} click" style="cursor:pointer" onclick="window._wsTab='trips';render()"><div class="v">${tc.open}</div><div class="l">🚚 Lorry trips open${tc.late?' · '+tc.late+' LATE':''}</div></div>`; })()}
</div>`; })()}
<div class="muted" style="margin-top:.8rem;font-size:.78rem">Pending Dispatches module (status update) agla step — abhi count sab Active sale bills ka. Baaki 2 cards ki jagah reserve hai, functionalities discuss karke daalenge.</div>`;
}

/* ============================ MASTERS ============================ */
function wsMasters(){ // v49: sirf headings, click karke khulta hai
const O=window._wsMO=window._wsMO||{};
const sec=(key,title,btn,body)=>`<div class="card" style="margin-top:.6rem;padding:0;overflow:hidden"><div style="display:flex;align-items:center;gap:.5rem;padding:.7rem .9rem;cursor:pointer;user-select:none;${O[key]?'border-bottom:1px solid var(--line)':''}" onclick="window._wsMO['${key}']=!window._wsMO['${key}'];render()"><span style="font-size:.8rem">${O[key]?'▼':'▶'}</span><h3 style="margin:0;flex:1">${title}</h3>${btn?`<span onclick="event.stopPropagation()">${btn}</span>`:''}</div>${O[key]?`<div style="padding:.6rem .9rem">${body}</div>`:''}</div>`;
return `${sec('cats','📁 Categories ('+wsCats().length+')',wsRight("cat.add")?'<button class="btn small" onclick="wsEditCat()">＋ Add</button>':'',`
${wsCats().map(c=>`<div class="rowline"><span>${esc(c.code)} <span class="muted" style="font-size:.7rem">· ${wsItems().filter(i=>i.category_code===c.code).length} items · ${c.pcs_per_box?qn(c.pcs_per_box)+" pcs/box":'<span style="color:var(--bad)">pcs/box ?</span>'}</span></span><b>${esc(c.name)} ${wsRight("cat.edit")?`<a href="javascript:void 0" onclick="wsEditCat('${c.code}')">✎</a> `:""}${wsRight("cat.del")?`<a href="javascript:void 0" style="color:var(--bad)" title="Delete (sirf khaali category)" onclick="wsDelCat('${c.code}')">✖</a>`:""}</b></div>`).join("")||'<div class="muted">Pehli category banao — har item kisi category ke under hi aayega.</div>'}`)}
${sec('whs','🏬 Warehouses ('+wsWhs().length+')',wsRight("wh.add")?'<button class="btn small" onclick="wsEditWh()">＋ Add</button>':'',`${wsWhs().map(w=>`<div class="rowline"><span>${esc(w.code)}</span><b>${esc(w.name)} ${wsRight("wh.edit")?`<a href="javascript:void 0" onclick="wsEditWh('${w.code}')">✎</a>`:""}</b></div>`).join("")||'<div class="muted">Kam se kam ek warehouse banao.</div>'}`)}
${(()=>{ if(!wsRight("item.merge")) return ""; const rv=wsItems().filter(i=>i.review); return rv.length? sec('review','⚠ Naye Spl items — review ('+rv.length+')','',`<div class="muted" style="font-size:.78rem">Staff ne estimate/sampling se banaye. Har ek ke liye: sahi hai → <b>✓ OK</b>; galat spelling/duplicate → <b>⇄ Merge</b> asli item mein (saare records shift ho jaate hain).</div>
<div class="tbl-wrap"><table><tr><th>Code</th><th>Item</th><th>Added by</th><th></th></tr>
${rv.map(i=>`<tr><td>${esc(i.code)}</td><td><b>${esc(i.name)}</b></td><td class="muted">${esc(i.created_by||"")} · ${esc(String(i.created_at||"").slice(0,10))}</td><td style="white-space:nowrap"><button class="btn small" style="background:var(--ok)" onclick="wsItemReviewOk('${i.code}')">✓ OK</button> <button class="btn small dark" onclick="wsItemMergeForm('${i.code}')">⇄ Merge</button> ${wsRight("item.edit")?`<button class="btn small ghost" onclick="wsEditItem('${i.code}')">✎</button>`:""}${wsRight("item.del")?`<button class="btn small danger ghost" onclick="wsDelItem('${i.code}')">✖</button>`:""}</td></tr>`).join("")}</table></div>`) : ""; })()}
${(()=>{ if(!isAdmin()) return ""; const spl=wsItems().filter(i=>i.special && (i.purchase_price==null || i.purchase_price==="")); return spl.length? sec('spl','⭐ Spl items — purchase price pending ('+spl.length+')','',`<div class="muted" style="font-size:.78rem">Retail estimate se "Add Spl Item" ke through bane items — purchase price aur sahi category bharo.</div>
<div class="tbl-wrap"><table><tr><th>Code</th><th>Item</th><th>Category</th><th>Added by</th><th></th></tr>
${spl.map(i=>`<tr><td>${esc(i.code)}</td><td><b>${esc(i.name)}</b></td><td>${esc(wsCatName(i.category_code))}</td><td class="muted">${esc(i.created_by||"")} · ${esc(String(i.created_at||"").slice(0,10))}</td><td style="white-space:nowrap">${wsRight("item.merge")?`<button class="btn small dark" title="Duplicate? asli item mein merge karo" onclick="wsItemMergeForm('${i.code}')">⇄</button> `:""}${wsRight("item.edit")?`<button class="btn small" onclick="wsEditItem('${i.code}')">✎ Bharo</button>`:""}${wsRight("item.del")?`<button class="btn small danger ghost" title="Delete (sirf agar kahin use nahi hua)" onclick="wsDelItem('${i.code}')">✖</button>`:""}</td></tr>`).join("")}</table></div>`) : ""; })()}
${wsPhotoPendHtml()}
${sec('items','📦 Item Master ('+wsItems().length+')',(wsRight("item.add")?'<button class="btn small" onclick="wsEditItem()">＋ Add Item</button> ':'')+(wsRight("item.edit")?'<button class="btn small dark" title="Bahut si photos ek saath — file ka naam = item ka naam" onclick="wsBulkPhotos()">📷 Bulk photos</button> <button class="btn small ghost" title="Dead stock tag — category / item wise bulk" onclick="wsDeadBulk()">☠ Dead stock ('+wsItems().filter(i=>i.dead).length+')</button> ':'')+(isAdmin()?'<button class="btn small ghost" onclick="wsPriceXlsDownload()">⬇ Price Excel</button> <button class="btn small dark" onclick="wsPriceXlsUpload()">⬆ Upload prices</button>':''),`<div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center">
<input placeholder="Search item / code…" value="${esc(window._wsItQ||'')}" oninput="wsItemsFilter(this.value,null)" id="ws-itq" style="max-width:300px">
<select onchange="wsItemsFilter(null,this.value)" style="max-width:260px"><option value="">All categories</option>${wsCats().map(c=>`<option value="${esc(c.code)}" ${window._wsItCat===c.code?'selected':''}>${esc(c.name)}</option>`).join("")}</select>
<span class="muted" id="ws-itn" style="font-size:.78rem"></span></div>
<div class="tbl-wrap" style="max-height:70vh;overflow:auto;margin-top:.4rem"><table><thead style="position:sticky;top:0;z-index:2"><tr><th>Code</th><th title="Photo">📷</th><th>Item</th><th>Category</th><th title="Finish / tags (MATT, GLOSS, ELEVATION…)">Finish</th><th class="r" title="Sq ft per box">Sqft/Box</th><th>Unit</th><th class="r" title="Pcs per box">Pcs/Box</th><th class="r">SP1</th><th class="r">SP2</th>${isAdmin()?'<th class="r">Purchase ₹</th>':''}<th title="Sample kit mein?">Kit</th><th class="r" title="Sample rate per pc (khaali = P1 ÷ pcs/box)">Sample ₹/pc</th><th title="Dead stock">☠</th><th></th></tr></thead>
<tbody id="ws-items-tb">${wsItemsRowsHtml()}</tbody></table></div>`)}
${sec('parties','👥 Party Master ('+wsParties().length+')',(isAdmin()?'<button class="btn small ghost" onclick="wsPhoneXlsDownload()">⬇ Phones Excel</button> <button class="btn small dark" onclick="wsPhoneXlsUpload()">⬆ Upload phones</button> ':'')+(wsRight("party.add")?'<button class="btn small" onclick="wsEditParty()">＋ Add Party</button>':''),`<div class="tbl-wrap"><table><tr><th>Code</th><th>Party</th><th>Type</th><th>Phone</th><th>Credit</th><th>Price list</th><th class="r">Balance</th><th></th></tr>
${wsParties().map(p=>`<tr><td>${esc(p.code)}</td><td><b>${esc(p.name)}</b></td><td>${esc(p.ptype)}</td><td>${wsRight("party.edit")?`<input value="${esc(p.phone)}" placeholder="98150xxxxx, …" title="Phone(s) — comma se alag. Likh ke Tab/Enter = save" style="width:190px;padding:.2rem .35rem;font-size:.82rem" onchange="wsPhoneInline('${p.code}',this)">`:esc(p.phone)}</td><td>${p.credit==="Yes"?esc(p.credit_days+" din · "+money(p.credit_limit)):"No"}</td><td>${esc(p.price_list)}</td><td class="r"><b>${money(wsBal(p.code))}</b></td><td><button class="btn small ghost" onclick="wsEditParty('${p.code}')" ${wsRight("party.edit")?"":'style="display:none"'}>✎</button>${wsRight("party.del")?`<button class="btn small danger ghost" title="Delete (sirf agar koi entry nahi)" onclick="wsDelParty('${p.code}')">✖</button>`:""}</td></tr>`).join("")}
</table></div>`)}`;
}
function wsEditCat(code){
const c=code? wsCats().find(x=>x.code===code):{};
openModal(code?"Edit Category":"Nayi Category", `
<div><label>Category name <span class="req">*</span></label><input id="wsm-name" value="${esc(c.name||'')}"></div>
<div style="margin-top:.5rem"><label>Pcs / Box (is category ke items ka default)</label><input type="number" step="any" id="wsm-ppb" value="${c.pcs_per_box==null?'':c.pcs_per_box}" placeholder="jaise 12X24 → 5, 2X4 → 2, 2X2 → 4"></div>
<div style="margin-top:.8rem"><button class="btn" onclick="wsSaveMaster('cat','${code||''}',{name:$('wsm-name').value, pcs_per_box:$('wsm-ppb').value===''?null:num($('wsm-ppb').value)})">Save</button></div>`);
}
function wsEditWh(code){
const c=code? wsWhs().find(x=>x.code===code):{};
openModal(code?"Edit Warehouse":"Naya Warehouse", `
<div><label>Warehouse name <span class="req">*</span></label><input id="wsm-name" value="${esc(c.name||'')}"></div>
<div style="margin-top:.8rem"><button class="btn" onclick="wsSaveMaster('wh','${code||''}',{name:$('wsm-name').value})">Save</button></div>`);
}
/* v55: delete (sirf unused) + Excel se prices */
async function wsDelItem(code){ const i=wsItemByCode(code)||{}; if(!confirm('"'+(i.name||code)+'" delete karna hai?\n(Agar kahin use hua hai — voucher/PO/estimate — to delete nahi hoga.)')) return;
busy(true,"…"); try{ await gsRun("wsItemDelete",[code]); busy(false); toast("Item deleted ✓"); wsReload(); }catch(e){ busy(false); wsItemUsageShow(code, e.message); } } // v82.2: server error ka prefix kat jaata hai, isliye hamesha usage list dikhao
async function wsItemReviewOk(code){ busy(true,"…"); try{ await gsRun("wsItemReviewOk",[code]); busy(false); toast("OK ✓"); wsReload(); }catch(e){ busy(false); toast(e.message); } }
function wsItemMergeForm(code){ // v83: duplicate item → asli item mein merge
const it=wsItemByCode(code)||{}; window._mgSrc=code; window._mgDst="";
openModal("⇄ Merge — "+(it.name||code), `<div class="total-box" style="margin-top:0;border-left:4px solid var(--warn)"><b>${esc(it.name)}</b> <span class="muted">(${esc(code)})</span> ke saare records — sale/purchase/SO vouchers, PO, trips, retail estimates — jis item mein merge karoge usme chale jaayenge, aur ye item <b>delete</b> ho jaayega. Undo nahi hota.</div>
<label style="margin-top:.6rem;display:block">Kisme merge karna hai? (asli item dhoondo)</label><input id="mg-q" placeholder="item naam / code…" autocomplete="off" oninput="wsItemMergeSearch(this.value)">
<div id="mg-list" class="tbl-wrap" style="max-height:40vh;overflow:auto;margin-top:.4rem"></div>
<div id="mg-pick" style="margin-top:.6rem"></div>`);
wsItemMergeSearch(it.name||"");
setTimeout(()=>{ const q=$("mg-q"); if(q){ q.focus(); } },50);
}
function wsItemMergeSearch(q){
const src=window._mgSrc; const hits=itmSearch(q, wsItems().filter(x=>x.code!==src), x=>x.name, x=>x.code, 12);
const box=$("mg-list"); if(!box) return;
box.innerHTML=`<table>${hits.map(x=>`<tr class="click" onclick="wsItemMergePick('${x.code}')"><td><b>${esc(x.name)}</b>${x.special?' <span class="muted">· SPL</span>':''}${x.review?' <span class="muted">· ⚠ review</span>':''}</td><td class="muted">${esc(wsCatName(x.category_code))}</td><td class="muted">${esc(x.code)}</td><td class="r">${qn(wsStockOf(x.code))} ${esc(x.unit||"Box")}</td></tr>`).join("")||'<tr><td class="muted">koi match nahi — doosre shabd try karo</td></tr>'}</table>`;
}
function wsItemMergePick(dst){ window._mgDst=dst; const d=wsItemByCode(dst)||{}, s=wsItemByCode(window._mgSrc)||{}; const el=$("mg-pick"); if(!el) return;
el.innerHTML=`<div class="total-box"><b>${esc(s.name)}</b> → <b style="color:var(--ok)">${esc(d.name)}</b> <span class="muted">(${esc(dst)})</span></div><div style="margin-top:.5rem"><button class="btn" style="background:var(--bad)" onclick="wsItemMergeGo()">⇄ Merge karo (pakka)</button> <button class="btn ghost" onclick="closeModal()">✖</button></div>`; }
async function wsItemMergeGo(){ const src=window._mgSrc, dst=window._mgDst; if(!src||!dst) return; const d=wsItemByCode(dst)||{}; if(!confirm('Pakka? "'+((wsItemByCode(src)||{}).name)+'" ke saare records "'+d.name+'" mein jaayenge aur ye item delete hoga.')) return;
busy(true,"Merge ho raha hai…"); try{ const r=await gsRun("wsItemMerge",[src,dst]); busy(false); closeModal(); toast(`Merge ✓ — vouchers ${r.vouchers}, PO ${r.po}, trips ${r.trips}, estimates ${r.estimates}`); window.WS=null; await wsLoad(true); render(); }catch(e){ busy(false); toast(e.message); } }
async function wsItemUsageShow(code, msg){ // v82: kahan use hua — list + click to open
const it=wsItemByCode(code)||{}; let rows=[];
let err=""; busy(true,"Dhoondh raha hoon…"); try{ rows=await gsRun("wsItemUsage",[code])||[]; }catch(e){ err=e.message; } busy(false);
const lbl=r=>r.kind==="voucher"?({SALE:"Sale",SRETURN:"Sale Return",PURCHASE:"Purchase",HOLD:"Sales Order",OPENING:"Opening"}[r.sub]||r.sub):r.sub;
const go=r=> r.kind==="voucher"? `closeModal();wsViewVoucher('${esc(r.ref)}')` : r.kind==="po"? `closeModal();window._wsTab='po';window._poTab='all';window._poQ='${esc(r.ref)}';render()` : r.kind==="trip"? `closeModal();window._wsTab='trips';render()` : `closeModal();if(window.openEstimate){ROUTE='estimates';render();openEstimate('${esc(r.ref)}')}`;
if(!rows.length && !err){ return alert(msg||"Delete nahi hua"); }
openModal("✖ Delete nahi hua — "+(it.name||code), `<div class="total-box" style="margin-top:0;border-left:4px solid var(--bad)">Item use hua hai: ${esc(msg||"")}</div>
<p class="muted" style="font-size:.78rem">Ye item in jagah use hua hai — kisi par click karke kholo. Pehle wahan se hataoge tabhi item delete hoga. (Cancelled voucher mein bhi ho to bhi record rehta hai.)</p>
<div class="tbl-wrap" style="max-height:60vh;overflow:auto"><table><tr><th>Kahan</th><th>No.</th><th>Date</th><th>Party / Customer</th><th class="r">Qty</th><th>Status</th></tr>
${rows.map(r=>`<tr class="click" onclick="${go(r)}"><td>${esc(lbl(r))}</td><td><b style="color:var(--brand)">${esc(r.ref)}</b></td><td>${r.d?fmtDate(r.d):""}</td><td>${esc(r.who||"")}</td><td class="r">${qn(r.qty)}</td><td>${esc(r.status||"")}</td></tr>`).join("")||`<tr><td colspan="6" class="muted">list nahi mili${err?" — "+esc(err):""}</td></tr>`}</table></div>
<div style="margin-top:.8rem"><button class="btn ghost" onclick="closeModal()">Close</button></div>`);
}
async function wsDelParty(code){ const p=wsPartyByCode(code)||{}; if(!confirm('Party "'+(p.name||code)+'" delete karni hai?\n(Koi voucher/payment/opening ho to delete nahi hogi.)')) return;
busy(true,"…"); try{ await gsRun("wsPartyDelete",[code]); busy(false); toast("Party deleted ✓"); wsReload(); }catch(e){ busy(false); alert(e.message); } }
async function wsDelCat(code){ const c=wsCats().find(x=>x.code===code)||{}; if(!confirm('Category "'+(c.name||code)+'" delete karni hai?')) return;
busy(true,"…"); try{ await gsRun("wsCatDelete",[code]); busy(false); toast("Category deleted ✓"); wsReload(); }catch(e){ busy(false); alert(e.message); } }
async function wsPriceXlsDownload(){
busy(true,"Excel…"); try{ await loadSheetJS(); }catch(e){ busy(false); return toast(e.message); }
const rows=[["Code","Item","Category","Purchase Price","Sale Price P1","Sale Price P2"]].concat(wsItems().sort((a,b)=>wsCatName(a.category_code).localeCompare(wsCatName(b.category_code))||a.name.localeCompare(b.name)).map(i=>[i.code,i.name,wsCatName(i.category_code),i.purchase_price==null?"":num(i.purchase_price),i.sp1==null?"":num(i.sp1),i.sp2==null?"":num(i.sp2)]));
const wb=XLSX.utils.book_new(), ws=XLSX.utils.aoa_to_sheet(rows); ws["!cols"]=[{wch:12},{wch:40},{wch:28},{wch:14},{wch:14},{wch:14}]; XLSX.utils.book_append_sheet(wb,ws,"Prices");
XLSX.writeFile(wb,"wholesale-prices-"+todayStr()+".xlsx"); busy(false); toast("Excel download ho gaya — prices bhar ke wapas upload karo (Code column mat badalna)");
}
function wsPriceXlsUpload(){
openModal("⬆ Prices Excel se", `<div class="muted" style="font-size:.8rem">"⬇ Price Excel" wali file mein <b>Purchase Price / Sale Price P1 / Sale Price P2</b> bharo aur yahan upload karo. Khaali cell = us item ka wo price nahi badlega. <b>Code</b> column se item match hota hai.</div>
<input type="file" id="wsp-file" accept=".xlsx,.xls,.csv" style="margin-top:.6rem" onchange="wsPriceXlsParse(this)">
<div id="wsp-prev" style="margin-top:.6rem"></div>`);
}
async function wsPriceXlsParse(inp){
const f=inp.files&&inp.files[0]; if(!f) return;
busy(true,"Padh raha hoon…"); try{ await loadSheetJS(); }catch(e){ busy(false); return toast(e.message); }
const rd=new FileReader();
rd.onload=e=>{ try{
const wb=XLSX.read(new Uint8Array(e.target.result),{type:"array"}); const sh=wb.Sheets[wb.SheetNames[0]]; const aoa=XLSX.utils.sheet_to_json(sh,{header:1,defval:""});
const hdr=(aoa[0]||[]).map(x=>String(x).toLowerCase());
const ci=hdr.findIndex(h=>/^code$|item ?code/.test(h)), pi=hdr.findIndex(h=>/purchase/.test(h)), p1=hdr.findIndex(h=>/p1|sale price 1|sp1/.test(h)), p2=hdr.findIndex(h=>/p2|sale price 2|sp2/.test(h));
if(ci<0){ busy(false); return toast("Code column nahi mila — ⬇ Price Excel wali file use karo."); }
const numOr=(v)=>{ const t=String(v==null?"":v).trim().replace(/,/g,""); return t===""? "" : (isNaN(Number(t))? "" : Number(t)); };
const rows=[]; let skipped=0;
for(const r of aoa.slice(1)){ const code=String(r[ci]||"").trim(); if(!code) continue; const o={code, purchase_price: pi>=0?numOr(r[pi]):"", sp1: p1>=0?numOr(r[p1]):"", sp2: p2>=0?numOr(r[p2]):""}; if(o.purchase_price===""&&o.sp1===""&&o.sp2===""){ skipped++; continue; } rows.push(o); }
window._wspRows=rows;
const known=rows.filter(r=>wsItemByCode(r.code)).length;
$("wsp-prev").innerHTML=`<div class="card" style="padding:.6rem .8rem"><b>${rows.length}</b> items mein price milegi (${known} match, ${rows.length-known} unknown code), ${skipped} rows khaali (skip).
<div class="tbl-wrap" style="max-height:220px;overflow:auto;margin-top:.4rem"><table><tr><th>Code</th><th>Item</th><th class="r">Purchase</th><th class="r">P1</th><th class="r">P2</th></tr>${rows.slice(0,40).map(r=>`<tr class="${wsItemByCode(r.code)?'':'muted'}"><td>${esc(r.code)}</td><td>${esc((wsItemByCode(r.code)||{}).name||"(unknown)")}</td><td class="r">${r.purchase_price===""?"—":money(r.purchase_price)}</td><td class="r">${r.sp1===""?"—":money(r.sp1)}</td><td class="r">${r.sp2===""?"—":money(r.sp2)}</td></tr>`).join("")}</table></div>
<div style="margin-top:.6rem"><button class="btn" onclick="wsPriceXlsSave()">✅ ${known} items ke prices update karo</button></div></div>`;
busy(false);
}catch(err){ busy(false); toast("File padh nahi paya: "+err.message); } };
rd.readAsArrayBuffer(f);
}
async function wsPriceXlsSave(){
const rows=(window._wspRows||[]).filter(r=>wsItemByCode(r.code)); if(!rows.length) return toast("Kuch update karne ko nahi.");
busy(true,"Prices update…");
try{ const r=await gsRun("wsPricesSet",[rows]); busy(false); closeModal(); toast(r.updated+" items ke prices update ✓"); try{ alog("ws_prices_xlsx", r.updated+" items"); }catch(_e){} wsReload(); }
catch(e){ busy(false); toast(e.message); }
}
// v80: item master — sab items ek saath, search/category filter sirf table body update karta hai (poora page re-render nahi)
function wsItemsRowsHtml(){
const q=String(window._wsItQ||"").trim().toLowerCase(), cat=window._wsItCat||"";
const all=wsItems().filter(i=>(!cat || i.category_code===cat) && (!q || (i.name+" "+i.code).toLowerCase().includes(q)));
window._wsItN=all.length;
const canE=wsRight("item.edit"), canD=wsRight("item.del"), canM=wsRight("item.merge"), adm=isAdmin();
return all.map(i=>`<tr><td>${esc(i.code)}</td><td style="white-space:nowrap">${wsPhotoCell(i,canE)}</td><td><b>${esc(i.name)}</b></td><td>${esc(wsCatName(i.category_code))}</td><td>${canE?`<input value="${esc(i.finish||'')}" placeholder="MATT / GLOSS…" title="Finish / tags — likh ke Enter/Tab = save" style="width:110px;padding:.2rem .3rem;font-size:.82rem" onchange="wsAttrInline('${i.code}',{finish:this.value},this)">`:esc(i.finish||"")}</td><td class="r">${canE?`<input type="number" step="any" value="${i.sqft_per_box==null?'':i.sqft_per_box}" title="Sq ft per box" style="width:56px;text-align:right;padding:.2rem .3rem;font-size:.82rem" onchange="wsAttrInline('${i.code}',{sqft_per_box:this.value===''?null:num(this.value)},this)">`:(i.sqft_per_box==null?"—":qn(i.sqft_per_box))}</td><td>${esc(i.unit||"Box")}</td><td class="r">${canE?`<input type="number" step="any" value="${i.pcs_per_box==null?'':i.pcs_per_box}" placeholder="${(()=>{const c=wsCats().find(x=>x.code===i.category_code)||{}; return c.pcs_per_box?qn(c.pcs_per_box):'?';})()}" title="Is item ka Pcs/Box (khaali = category default). Likh ke Enter/Tab." style="width:62px;text-align:right;padding:.2rem .3rem;font-size:.85rem" onchange="wsPpbInline('${i.code}',this)">`:(()=>{const p=wsPpb(i.code); return p>0? qn(p) : '<span style="color:var(--bad)">—</span>';})()}</td><td class="r">${i.sp1==null?"—":money(i.sp1)}</td><td class="r">${i.sp2==null?"—":money(i.sp2)}</td>${adm?`<td class="r">${i.purchase_price==null?"—":money(i.purchase_price)}</td>`:""}<td class="c">${canE?`<input type="checkbox" ${i.kit?'checked':''} title="Sample kit" onchange="wsKitInline('${i.code}',{kit:this.checked},this)">`:(i.kit?'✓':'')}</td><td class="r">${canE?`<input type="number" step="any" value="${i.sample_rate==null?'':i.sample_rate}" placeholder="${(()=>{const p=wsPpb(i.code); return (p>0&&num(i.sp1)>0)? String(Math.round(num(i.sp1)/p*100)/100):'?';})()}" title="Sample ₹/pc (khaali = P1 ÷ pcs/box)" style="width:70px;text-align:right;padding:.2rem .3rem;font-size:.85rem" onchange="wsKitInline('${i.code}',{sample_rate:this.value===''?null:num(this.value)},this)">`:(i.sample_rate==null?'<span class="muted">auto</span>':money(i.sample_rate))}</td><td class="c">${canE?`<input type="checkbox" ${i.dead?'checked':''} title="Dead stock" onchange="wsDeadInline('${i.code}',this.checked,this)">`:(i.dead?'☠':'')}</td><td style="white-space:nowrap">${canE?`<button class="btn small ghost" onclick="wsEditItem('${i.code}')">✎</button>`:""}${canM?`<button class="btn small ghost" title="Is item ko doosre item mein merge karo" onclick="wsItemMergeForm('${i.code}')">⇄</button>`:""}${canD?`<button class="btn small danger ghost" title="Delete (sirf agar kahin use nahi hua)" onclick="wsDelItem('${i.code}')">✖</button>`:""}</td></tr>`).join("") || `<tr><td colspan="15" class="muted">Koi item nahi mila.</td></tr>`;
}
async function wsPhoneInline(code, el){ // v93: party master mein seedha phone(s)
const v=String(el.value||"").replace(/[^0-9,+ ]/g,"").replace(/\s*,\s*/g,", ").trim(); el.value=v; el.style.background="#FFFBE6";
try{ await gsRun("wsMasterSave",["party",{code, phone:v}]); const p=wsPartyByCode(code); if(p) p.phone=v; el.style.background="#E8F7EC"; setTimeout(()=>el.style.background="",800); }
catch(e){ el.style.background="#FDE2E2"; toast(e.message); } }
async function wsPhoneXlsDownload(){
busy(true,"Excel…"); try{ await loadSheetJS(); }catch(e){ busy(false); return toast(e.message); }
const rows=[["Code","Party","Type","Phones (comma se alag)"]].concat(wsParties().slice().sort((a,b)=>wsNatCmp(a.name,b.name)).map(p=>[p.code,p.name,p.ptype,p.phone||""]));
const wb=XLSX.utils.book_new(), ws=XLSX.utils.aoa_to_sheet(rows); ws["!cols"]=[{wch:10},{wch:40},{wch:12},{wch:40}]; XLSX.utils.book_append_sheet(wb,ws,"Phones");
XLSX.writeFile(wb,"dealer-phones-"+todayStr()+".xlsx"); busy(false); toast("Excel download — Phones column bharo (ek se zyada = comma), Code mat badalna, wapas upload karo");
}
function wsPhoneXlsUpload(){
openModal("⬆ Dealer phones Excel se", `<div class="muted" style="font-size:.8rem">"⬇ Phones Excel" wali file mein <b>Phones</b> column bharo (ek dealer ke kai number = comma se) aur upload karo. Khaali cell = us dealer ka phone <b>khaali</b> ho jaayega (purana hat jaayega) — isliye download wali file hi use karo.</div>
<input type="file" id="wsph-file" accept=".xlsx,.xls,.csv" style="margin-top:.6rem" onchange="wsPhoneXlsParse(this)"><div id="wsph-prev" style="margin-top:.6rem"></div>`);
}
async function wsPhoneXlsParse(inp){
const f=inp.files&&inp.files[0]; if(!f) return; busy(true,"Padh raha hoon…"); try{ await loadSheetJS(); }catch(e){ busy(false); return toast(e.message); }
const rd=new FileReader(); rd.onload=e=>{ try{
const wb=XLSX.read(new Uint8Array(e.target.result),{type:"array"}); const sh=wb.Sheets[wb.SheetNames[0]]; const aoa=XLSX.utils.sheet_to_json(sh,{header:1,defval:""});
const hdr=(aoa[0]||[]).map(x=>String(x).toLowerCase()); const ci=hdr.findIndex(h=>/^code$/.test(h)), pi=hdr.findIndex(h=>/phone/.test(h));
if(ci<0||pi<0){ busy(false); return toast("Code / Phones column nahi mila — ⬇ Phones Excel wali file use karo."); }
const rows=[]; for(const r of aoa.slice(1)){ const code=String(r[ci]||"").trim(); if(!code||!wsPartyByCode(code)) continue; const ph=String(r[pi]==null?"":r[pi]).replace(/\.0$/,"").replace(/[^0-9,+ ]/g,"").replace(/\s*,\s*/g,", ").trim(); const old=String((wsPartyByCode(code)||{}).phone||""); if(ph!==old) rows.push({code, name:wsPartyByCode(code).name, phone:ph, old}); }
window._wsphRows=rows;
$("wsph-prev").innerHTML=`<div class="card" style="padding:.6rem .8rem"><b>${rows.length}</b> dealers ke phone badlenge.<div class="tbl-wrap" style="max-height:240px;overflow:auto;margin-top:.4rem"><table><tr><th>Party</th><th>Pehle</th><th>Ab</th></tr>${rows.slice(0,60).map(r=>`<tr><td>${esc(r.name)}</td><td class="muted">${esc(r.old)||"—"}</td><td><b>${esc(r.phone)||'<span style="color:var(--bad)">khaali</span>'}</b></td></tr>`).join("")}</table></div>
<div style="margin-top:.6rem"><button class="btn" onclick="wsPhoneXlsSave()">✅ ${rows.length} dealers update karo</button></div></div>`; busy(false);
}catch(err){ busy(false); toast("File padh nahi paya: "+err.message); } }; rd.readAsArrayBuffer(f);
}
async function wsPhoneXlsSave(){ const rows=window._wsphRows||[]; if(!rows.length) return toast("Kuch update nahi."); busy(true,"Phones update…"); try{ const r=await gsRun("wsPartyPhonesSet",[rows.map(x=>({code:x.code, phone:x.phone}))]); busy(false); closeModal(); toast(r.n+" dealers ke phone update ✓"); wsReload(); }catch(e){ busy(false); toast(e.message); } }
/* ===== v96.1: imported photos pending (item nahi mila) ===== */
function wsPhotoPendHtml(){ if(!wsRight("item.edit")) return ""; const L=window._wsPhotoPend;
if(L===undefined){ window._wsPhotoPend=null; gsRun("wsPhotoPending",[]).then(r=>{ window._wsPhotoPend=r||[]; if((r||[]).length) render(); }).catch(()=>{ window._wsPhotoPend=[]; }); return ""; }
if(!L||!L.length) return "";
const O=window._wsMO=window._wsMO||{}; if(O.ppend===undefined) O.ppend=true; const body=`<div class="muted" style="font-size:.78rem">Purani sheet se aayi photos jinka naam Item Master se match nahi hua. Item chuno → ✓ (photo + finish/sqft us item par lag jaayenge), ya ✖ hatao.</div>
<div class="tbl-wrap" style="max-height:60vh;overflow:auto"><table><tr><th></th><th>Sheet name</th><th>Finish · Sqft · Pcs</th><th>→ Item</th><th></th></tr>
${L.map((p,ix)=>`<tr><td><img src="${esc(p.url)}" loading="lazy" style="width:44px;height:44px;object-fit:cover;border-radius:4px;cursor:zoom-in" onclick="openModal('${esc(p.name).replace(/'/g,"\\'")}','<img src=&quot;${esc(p.url)}&quot; style=&quot;max-width:100%;max-height:70vh&quot;>')"></td><td><b>${esc(p.name)}</b></td><td class="muted" style="font-size:.8rem">${esc(p.finish||"")}${p.sqft?" · "+esc(p.sqft)+" sqft":""}${p.pcs?" · "+esc(p.pcs)+" pcs":""}</td><td><input list="ws-pp-dl" id="ws-pp-${ix}" placeholder="item dhoondo…" value="${esc(wsPhotoPendGuess(p.name))}" style="width:240px;padding:.2rem .3rem;font-size:.82rem" oninput="wsBulkPickType(0,this)"></td><td style="white-space:nowrap"><button class="btn small" style="background:var(--ok)" onclick="wsPhotoPendAssign(${ix})">✓</button> <button class="btn small danger ghost" onclick="wsPhotoPendAssign(${ix},true)">✖</button></td></tr>`).join("")}</table></div><datalist id="ws-pp-dl"></datalist>`;
return `<div class="card" style="margin-top:.6rem;padding:0;overflow:hidden"><div style="display:flex;align-items:center;gap:.5rem;padding:.7rem .9rem;cursor:pointer;user-select:none;${O.ppend?'border-bottom:1px solid var(--line)':''}" onclick="window._wsMO.ppend=!window._wsMO.ppend;render()"><span style="font-size:.8rem">${O.ppend?'▼':'▶'}</span><h3 style="margin:0;flex:1">📷 Imported photos — item nahi mila (${L.length})</h3></div>${O.ppend?`<div style="padding:.6rem .9rem">${body}</div>`:''}</div>`; }
function wsPhotoPendGuess(name){ const clean=String(name).replace(/\(\s*\d+\s*pcs?\s*\)/ig," ").replace(/^\s*\d+(\.\d+)?\s*[x×*]\s*\d+(\.\d+)?\s*/i," ").trim(); const h=itmSearch(clean, wsItems().filter(i=>i.status!=="Inactive"), x=>x.name, x=>x.code, 1); return h.length? h[0].name : ""; }
async function wsPhotoPendAssign(ix, discard){ let code="";
if(!discard){ const v=($("ws-pp-"+ix)||{}).value||""; const it=wsItems().find(x=>x.name===v)||wsItems().find(x=>itmNorm(x.name)===itmNorm(v)); if(!it) return toast("Pehle sahi item chuno."); code=it.code; }
else if(!confirm("Ye photo hata dein?")) return;
busy(true,"…"); try{ await gsRun("wsPhotoPendingSet",[ix,code]); window._wsPhotoPend.splice(ix,1); if(code){ const it=wsItemByCode(code); if(it){ it.photo_url="pending"; } window.WS=null; await wsLoad(true); } busy(false); render(); }catch(e){ busy(false); toast(e.message); } }
/* ===== v96: item photos + attrs ===== */
function wsPhotoCell(i, canE){
const img=i.photo_url?`<img src="${esc(i.photo_url)}" loading="lazy" title="${esc(i.name)}" style="width:34px;height:34px;object-fit:cover;border-radius:4px;border:1px solid var(--line);vertical-align:middle;cursor:zoom-in" onclick="wsPhotoView('${i.code}')">`:"";
return img+(canE?` <button class="btn small ghost" style="padding:.1rem .35rem" title="${i.photo_url?'Photo badlo':'Photo lagao'}" onclick="wsPhotoPick('${i.code}')">📷</button>`:""); }
function wsPhotoView(code){ const i=wsItemByCode(code); if(!i||!i.photo_url) return; openModal(i.name, `<div style="text-align:center"><img src="${esc(i.photo_url)}" style="max-width:100%;max-height:70vh;border-radius:8px"><div class="muted" style="margin-top:.4rem">${esc(wsCatName(i.category_code))}${i.finish?" · "+esc(i.finish):""}${i.sqft_per_box?" · "+qn(i.sqft_per_box)+" sqft/box":""}</div><div style="margin-top:.6rem"><button class="btn small dark" onclick="closeModal();wsPicShare(['${code}'])">📤 Share photo</button> ${wsRight("item.edit")?`<button class="btn small ghost" onclick="closeModal();wsPhotoPick('${code}')">📷 Change</button> <button class="btn small danger ghost" onclick="wsPhotoRemove('${code}')">✖ Remove</button>`:""}</div></div>`); }
function wsPhotoPick(code){ let inp=$("ws-photo-file"); if(!inp){ inp=document.createElement("input"); inp.type="file"; inp.id="ws-photo-file"; inp.accept="image/*"; inp.style.display="none"; document.body.appendChild(inp); }
inp.value=""; inp.onchange=async()=>{ const f=inp.files&&inp.files[0]; if(!f) return; busy(true,"Photo compress + upload…"); try{ const du=await wsImgCompress(f); const r=await gsRun("wsItemPhoto",[code,du]); const it=wsItemByCode(code); if(it) it.photo_url=r.url; busy(false); toast("Photo ✓"); closeModal(); render(); }catch(e){ busy(false); toast(e.message); } }; inp.click(); }
async function wsPhotoRemove(code){ if(!confirm("Photo hatani hai?")) return; busy(true,"…"); try{ await gsRun("wsItemPhoto",[code,""]); const it=wsItemByCode(code); if(it) it.photo_url=null; busy(false); closeModal(); render(); }catch(e){ busy(false); toast(e.message); } }
function wsImgCompress(file, max=1200, q=0.8){ // → WebP dataURL, ~100–200 KB
return new Promise((res,rej)=>{ const u=URL.createObjectURL(file); const im=new Image(); im.onload=()=>{ URL.revokeObjectURL(u); let w=im.naturalWidth,h=im.naturalHeight; const sc=Math.min(1,max/Math.max(w,h)); w=Math.round(w*sc); h=Math.round(h*sc); const c=document.createElement("canvas"); c.width=w; c.height=h; c.getContext("2d").drawImage(im,0,0,w,h); let d=c.toDataURL("image/webp",q); if(d.indexOf("data:image/webp")!==0) d=c.toDataURL("image/jpeg",q); if(d.length>1.4*1024*1024*1.37) d=c.toDataURL("image/jpeg",0.6); res(d); }; im.onerror=()=>{ URL.revokeObjectURL(u); rej(new Error("Image padh nahi paye: "+file.name)); }; im.src=u; }); }
async function wsAttrInline(code, o, el){ el.style.background="#FFFBE6";
try{ await gsRun("wsMasterSave",["item",Object.assign({code},o)]); const it=wsItemByCode(code); if(it) Object.assign(it,o); el.style.background="#E8F7EC"; setTimeout(()=>el.style.background="",800); }
catch(e){ el.style.background="#FDE2E2"; toast(e.message); } }
// Bulk photos: filename → item (smart search), review, upload one by one
function wsBulkPhotos(){ openModal("📷 Bulk photos", `<div class="muted" style="font-size:.8rem">Files chuno (ek saath 200 tak). File ka naam item ke naam jaisa rakho — e.g. <code>12X24 MONOLITH BEIGE.jpg</code> ya <code>MONOLITH BEIGE.jpg</code>. ERP naam se item dhoondega: 🟢 exact · 🟡 andaza (dropdown se theek karo) · 🔴 nahi mila.</div>
<input type="file" id="ws-bulk-files" accept="image/*" multiple style="margin-top:.5rem" onchange="wsBulkMatch(this.files)">
<div id="ws-bulk-list" style="margin-top:.5rem"></div>`); }
function wsBulkMatch(files){ const items=wsItems().filter(i=>i.status!=="Inactive"); const rows=[];
Array.from(files).forEach(f=>{ const base=f.name.replace(/\.[a-z0-9]+$/i,"").replace(/__r\d+$/i,"").replace(/\s*\(\d+\)$/,"").replace(/[_]+/g," ").trim(); const n=itmNorm(base);
let it=items.find(x=>itmNorm(x.name)===n), st="exact";
if(!it){ const clean=base.replace(/^\s*\d+\s*[x×*]\s*\d+\s*/i," ").trim(); it=items.find(x=>itmNorm(x.name)===itmNorm(clean)); if(it) st="exact"; }
if(!it){ const h=itmSearch(base, items, x=>x.name, x=>x.code, 5); if(h.length){ it=h[0]; st="guess"; } else st="none"; }
rows.push({f, base, code:it?it.code:"", st}); });
window._wsBulk=rows; wsBulkDraw(); }
function wsBulkDraw(){ const rows=window._wsBulk||[]; const items=wsItems(); const dot={exact:"🟢",guess:"🟡",none:"🔴",done:"✅",err:"❌"};
$("ws-bulk-list").innerHTML=`<div class="tbl-wrap" style="max-height:50vh;overflow:auto"><table><tr><th></th><th>File</th><th>→ Item</th></tr>${rows.map((r,ix)=>`<tr><td>${dot[r.st]||""}</td><td>${esc(r.f.name)}</td><td>${r.st==="done"?esc((wsItemByCode(r.code)||{}).name||r.code):`<input list="ws-bulk-dl" value="${r.code?esc((wsItemByCode(r.code)||{}).name||""):""}" placeholder="item dhoondo…" style="width:260px;padding:.2rem .3rem;font-size:.82rem" oninput="wsBulkPickType(${ix},this)" onchange="wsBulkPick(${ix},this.value)">`}${r.err?` <span style="color:var(--bad);font-size:.75rem">${esc(r.err)}</span>`:""}</td></tr>`).join("")}</table></div><datalist id="ws-bulk-dl"></datalist>
<div style="margin-top:.6rem"><b>${rows.filter(r=>r.code&&r.st!=="done").length}</b> upload honge · ${rows.filter(r=>!r.code).length} bina item (skip) <button class="btn" style="margin-left:.6rem" onclick="wsBulkUpload()">⬆ Upload</button></div>`; }
function wsBulkPickType(ix, el){ const q=el.value; if(q.length<2) return; const h=itmSearch(q, wsItems(), x=>x.name, x=>x.code, 12); const dl=$("ws-bulk-dl"); if(dl) dl.innerHTML=h.map(x=>`<option value="${esc(x.name)}">${esc(x.code)}</option>`).join(""); }
function wsBulkPick(ix, v){ const r=window._wsBulk[ix]; const it=wsItems().find(x=>x.name===v) || wsItems().find(x=>itmNorm(x.name)===itmNorm(v)); r.code=it?it.code:""; r.st=it?"exact":"none"; wsBulkDraw(); }
async function wsBulkUpload(){ const rows=(window._wsBulk||[]).filter(r=>r.code&&r.st!=="done"); if(!rows.length) return toast("Kuch upload karne ko nahi.");
let ok=0; for(const r of rows){ busy(true,`Upload ${ok+1}/${rows.length}…`); try{ const du=await wsImgCompress(r.f); const res=await gsRun("wsItemPhoto",[r.code,du]); const it=wsItemByCode(r.code); if(it) it.photo_url=res.url; r.st="done"; ok++; }catch(e){ r.st="err"; r.err=e.message; } wsBulkDraw(); }
busy(false); toast(ok+" photos ✓"); }
async function wsDeadInline(code, on, el){ el.style.outline="2px solid #F1D9A0";
try{ await gsRun("wsDeadSet",[[{code,dead:on}]]); const it=wsItemByCode(code); if(it) it.dead=on; el.style.outline="2px solid #7BC67E"; setTimeout(()=>el.style.outline="",800); }catch(e){ el.style.outline="2px solid var(--bad)"; toast(e.message); } }
/* v116: dead stock bulk — category chuno → items tick/untick → Save (ek call) */
function wsDeadBulk(){ window._dd=window._dd||{}; const D=window._dd; const cat=D.cat||"", q=String(D.q||"").toLowerCase();
const items=wsItems().filter(i=>i.status!=="Inactive" && (!cat||i.category_code===cat) && (!q||(i.name+" "+i.code).toLowerCase().includes(q))).sort((a,b)=>wsNatCmp(a.name,b.name));
const draft=D.draft=D.draft||{}; const val=i=>(i.code in draft)?draft[i.code]:!!i.dead; const nCh=Object.keys(draft).filter(c=>{const it=wsItemByCode(c); return it && draft[c]!==!!it.dead;}).length;
openModal("☠ Dead stock tag", `<div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center">
<select onchange="window._dd.cat=this.value;wsDeadBulk()" style="max-width:240px"><option value="">— Sab categories —</option>${wsCats().map(c=>`<option value="${c.code}" ${cat===c.code?'selected':''}>${esc(c.name)} (${wsItems().filter(i=>i.category_code===c.code&&i.dead).length}/${wsItems().filter(i=>i.category_code===c.code&&i.status!=="Inactive").length})</option>`).join("")}</select>
<input placeholder="Item search…" value="${esc(D.q||"")}" oninput="window._dd.q=this.value;wsDeadBulk()" style="max-width:200px">
<button class="btn small ghost" onclick="wsDeadMark(${JSON.stringify(items.map(i=>i.code)).replace(/"/g,'&quot;')},true)">✓ Sab dead</button><button class="btn small ghost" onclick="wsDeadMark(${JSON.stringify(items.map(i=>i.code)).replace(/"/g,'&quot;')},false)">✖ Sab clear</button>
<span style="margin-left:auto"><button class="btn" ${nCh?'':'disabled'} onclick="wsDeadSave()">💾 Save${nCh?' ('+nCh+')':''}</button></span></div>
<div class="muted" style="font-size:.76rem;margin:.3rem 0">${items.length} items · dead: ${items.filter(val).length}. Tick/untick karke ek baar Save.</div>
<div class="tbl-wrap" style="max-height:60vh;overflow:auto"><table><tr><th></th><th></th><th>Item</th><th>Category</th><th class="r">Closing</th></tr>${items.map(i=>`<tr style="${val(i)?'background:#FDE2E2':''}"><td><input type="checkbox" ${val(i)?'checked':''} onchange="window._dd.draft['${i.code}']=this.checked;wsDeadBulk()" style="width:auto"></td><td>${wsPicBtn(i)}</td><td><b>${esc(i.name)}</b></td><td class="muted">${esc(wsCatName(i.category_code))}</td><td class="r">${q2(wsStockOf(i.code))}</td></tr>`).join("")||'<tr><td colspan="5" class="muted">Koi item nahi.</td></tr>'}</table></div>`);
const w=document.querySelector("#modal-body .tbl-wrap"); if(w&&D.scroll) w.scrollTop=D.scroll; if(w) w.onscroll=()=>{ D.scroll=w.scrollTop; }; }
function wsDeadMark(codes,on){ const D=window._dd; codes.forEach(c=>D.draft[c]=on); wsDeadBulk(); }
async function wsDeadSave(){ const D=window._dd||{draft:{}}; const rows=Object.keys(D.draft).filter(c=>{const it=wsItemByCode(c); return it && D.draft[c]!==!!it.dead;}).map(c=>({code:c,dead:D.draft[c]})); if(!rows.length) return;
busy(true,"Saving…"); try{ const r=await gsRun("wsDeadSet",[rows]); rows.forEach(x=>{ const it=wsItemByCode(x.code); if(it) it.dead=x.dead; }); D.draft={}; busy(false); toast("✓ "+r.n+" items"); closeModal(); render(); }catch(e){ busy(false); toast(e.message); } }
async function wsKitInline(code, o, el){ // v94
el.style.outline="2px solid #F1D9A0";
try{ await gsRun("wsKitSet",[[Object.assign({code},o)]]); const it=wsItemByCode(code); if(it) Object.assign(it,o); el.style.outline="2px solid #7BC67E"; setTimeout(()=>el.style.outline="",800); }
catch(e){ el.style.outline="2px solid var(--bad)"; toast(e.message); } }
async function wsPpbInline(code, el){ // v84.1: item master mein seedha pcs/box
const v=el.value===""?0:num(el.value); el.style.background="#FFFBE6";
try{ await gsRun("wsPpbSet",["item",code,v]); const it=wsItemByCode(code); if(it) it.pcs_per_box = v||null; el.style.background="#E8F7EC"; setTimeout(()=>el.style.background="",800); }
catch(e){ el.style.background="#FDE2E2"; toast(e.message); } }
function wsItemsFilter(q, cat){
if(q!==null && q!==undefined) window._wsItQ=q; if(cat!==null && cat!==undefined) window._wsItCat=cat;
clearTimeout(window._wsItT); window._wsItT=setTimeout(()=>{ const tb=$("ws-items-tb"); if(tb){ tb.innerHTML=wsItemsRowsHtml(); const n=$("ws-itn"); if(n) n.textContent=window._wsItN+" items"; } }, 120);
}
function wsEditItem(code){
const c=code? wsItemByCode(code):{};
openModal(code?("Edit Item — "+code):"Naya Item", `
<div class="form-grid">
<div class="full"><label>Item name <span class="req">*</span></label><input id="wsm-name" value="${esc(c.name||'')}"></div>
<div><label>Category <span class="req">*</span></label><select id="wsm-cat">${wsCats().map(x=>`<option value="${x.code}" ${c.category_code===x.code?'selected':''}>${esc(x.name)}</option>`).join("")}</select></div>
<div><label>Status</label><select id="wsm-st"><option ${c.status!=="Inactive"?'selected':''}>Active</option><option ${c.status==="Inactive"?'selected':''}>Inactive</option></select></div>
<div><label>Unit</label><select id="wsm-unit">${["Box","Pcs","Bags"].map(u=>`<option ${(c.unit||"Box")===u?'selected':''}>${u}</option>`).join("")}</select></div>
<div><label>Pcs / Box <span class="muted" style="font-weight:400">(khaali = category default${(()=>{const cc=wsCats().find(x=>x.code===c.category_code)||{}; return cc.pcs_per_box?" "+qn(cc.pcs_per_box):"";})()})</span></label><input type="number" step="any" id="wsm-ppb" value="${c.pcs_per_box==null?'':c.pcs_per_box}" placeholder="jaise 5"></div>
<div><label>SP1 (price list 1)</label><input type="number" id="wsm-sp1" value="${c.sp1==null?'':c.sp1}"></div>
<div><label>SP2 (price list 2)</label><input type="number" id="wsm-sp2" value="${c.sp2==null?'':c.sp2}"></div>
${isAdmin()?`<div><label>Purchase price</label><input type="number" id="wsm-pp" value="${c.purchase_price==null?'':c.purchase_price}"></div>`:""}
<div><label>Finish / tags <span class="muted" style="font-weight:400">(MATT, GLOSS, ELEVATION…)</span></label><input id="wsm-fin" value="${esc(c.finish||'')}"></div>
<div><label>Sq ft per box</label><input type="number" step="any" id="wsm-sqft" value="${c.sqft_per_box==null?'':c.sqft_per_box}"></div>
<div class="full"><label>Notes</label><input id="wsm-notes" value="${esc(c.notes||'')}"></div>
${code?`<div class="full" style="display:flex;gap:.6rem;align-items:center">${c.photo_url?`<img src="${esc(c.photo_url)}" style="width:72px;height:72px;object-fit:cover;border-radius:6px;border:1px solid var(--line)">`:'<span class="muted">No photo</span>'} <button class="btn small ghost" type="button" onclick="wsPhotoPick('${code}')">📷 ${c.photo_url?'Change':'Add'} photo</button> ${c.photo_url?`<button class="btn small danger ghost" type="button" onclick="wsPhotoRemove('${code}')">✖ Remove</button>`:''}</div>`:'<div class="full muted" style="font-size:.78rem">Photo item save hone ke baad list mein 📷 se lagao.</div>'}
</div>
${wsCats().length?'':'<div class="muted" style="color:var(--bad)">Pehle Masters mein category banao.</div>'}
<div style="margin-top:.8rem"><button class="btn" onclick="wsSaveMaster('item','${code||''}',{name:$('wsm-name').value, category_code:$('wsm-cat').value, status:$('wsm-st').value, unit:$('wsm-unit').value, finish:$('wsm-fin').value.trim()||null, sqft_per_box:$('wsm-sqft').value===''?null:num($('wsm-sqft').value), notes:$('wsm-notes').value.trim()||null, pcs_per_box:$('wsm-ppb').value===''?null:num($('wsm-ppb').value), sp1:$('wsm-sp1').value===''?null:num($('wsm-sp1').value), sp2:$('wsm-sp2').value===''?null:num($('wsm-sp2').value), ...($('wsm-pp')?{purchase_price:$('wsm-pp').value===''?null:num($('wsm-pp').value)}:{})})">Save</button></div>`);
}
function wsEditParty(code){
const c=code? wsPartyByCode(code):{};
openModal(code?("Edit Party — "+code):"Nayi Party", `
<div class="form-grid">
<div class="full"><label>Party name <span class="req">*</span></label><input id="wsm-name" value="${esc(c.name||'')}"></div>
<div class="full"><label>Phone(s) <span class="req">*</span> <span class="muted" style="font-weight:400">— ek se zyada ho to comma se: 98150xxxxx, 97800xxxxx (Ziva in sab numbers ko is dealer ke roop mein pehchanegi)</span></label><input id="wsm-ph" value="${esc(c.phone||'')}" placeholder="98150xxxxx, 97800xxxxx"></div>
<div><label>Type</label><select id="wsm-ty"><option ${c.ptype!=="SUPPLIER"?'selected':''}>CUSTOMER</option><option ${c.ptype==="SUPPLIER"?'selected':''}>SUPPLIER</option></select></div>
${isAdmin()?`<div><label>Ziva stock reply</label><label class="rad" style="margin:0;display:flex;align-items:center;gap:.4rem;text-transform:none;font-weight:600"><input type="checkbox" id="wsm-prem" ${c.premium?'checked':''} style="width:auto"> ⭐ Premium — asli stock qty dikhao</label><div class="muted" style="font-size:.72rem">Untick = sirf "available hai / nahi" (20% buffer rule)</div></div>`:""}
<div><label>Credit</label><select id="wsm-cr" onchange="$('wsm-crrow').style.display=this.value==='Yes'?'':'none'"><option ${c.credit!=="Yes"?'selected':''}>No</option><option ${c.credit==="Yes"?'selected':''}>Yes</option></select></div>
<div><label>Price list</label><select id="wsm-pl"><option ${c.price_list!=="P2"?'selected':''}>P1</option><option ${c.price_list==="P2"?'selected':''}>P2</option></select></div>
<div class="full" id="wsm-crrow" style="display:${c.credit==="Yes"?'':'none'}"><div class="form-grid" style="margin:0">
<div><label>Credit days <span class="req">*</span></label><input type="number" id="wsm-crd" value="${c.credit_days==null?'':c.credit_days}"></div>
<div><label>Credit limit ₹ <span class="req">*</span></label><input type="number" id="wsm-crl" value="${c.credit_limit==null?'':c.credit_limit}"></div>
</div></div>
<div><label>Opening balance ₹ (lena + / dena −)</label><input type="number" id="wsm-ob" value="${c.opening_balance==null?0:c.opening_balance}" ${(code&&!isAdmin())?'readonly title="Sirf Admin badal sakta hai"':''}></div>
<div><label>Status</label><select id="wsm-pst"><option ${c.status!=="Inactive"?'selected':''}>Active</option><option ${c.status==="Inactive"?'selected':''}>Inactive</option></select></div>
</div>
<div style="margin-top:.8rem"><button class="btn" onclick="wsSaveMaster('party','${code||''}',{name:$('wsm-name').value, phone:$('wsm-ph').value, ptype:$('wsm-ty').value, credit:$('wsm-cr').value, credit_days:$('wsm-crd')?num($('wsm-crd').value)||null:null, credit_limit:$('wsm-crl')?num($('wsm-crl').value)||null:null, price_list:$('wsm-pl').value, opening_balance:num($('wsm-ob').value)||0, status:$('wsm-pst').value, premium:$('wsm-prem')?$('wsm-prem').checked:undefined})">Save</button></div>`);
}
async function wsSaveMaster(kind, code, obj){
if(!saveOnce("wsm")) return;
if(code) obj.code=code;
busy(true,"Saving…");
try{ await gsRun("wsMasterSave",[kind,obj]); busy(false); closeModal(); toast("Saved ✓"); wsReload(); }
catch(e){ busy(false); toast(e.message); }
saveDone("wsm");
}

/* ============================ VOUCHERS ============================ */
window._wsRows=[];
function wsVoucherSection(T){
const label=T==="PURCHASE"?"Purchase Voucher":T==="SALE"?"Sale Voucher":"Sale Return";
const FK= T==="SRETURN"?"_wsSRF" : T==="PURCHASE"?"_wsPVF" : "";
if(FK) wsEnsureRange(FK, T); // v107
const list=(FK? wsVouchers(T).filter(v=>wsInRange(v,FK)) : wsVouchers(T)).slice(0,120);
return `<div class="card"><div class="section-h"><h3>＋ ${label}</h3><div class="ln"></div><button class="btn" onclick="wsOpenVoucher('${T}')">＋ New ${label}</button></div>
${T==="SALE"?'<div class="muted">Price party ke price-list (P1/P2) se apne aap aayega — badla bhi ja sakta hai.</div>':T==="PURCHASE"?'<div class="muted">Purchase mein price nahi poochha jaata — sirf qty, warehouse aur batch. Opening stock ke liye bhi yahi use karo (party: koi bhi supplier, notes mein "Opening" likho) ya Stock tab se Opening entry.</div>':''}
</div>
${FK? wsDateFilterBar(FK) : ""}
<div class="section-h"><h3>${FK?"Bills":"Recent"} (${list.length})</h3><div class="ln"></div></div>
${list.length? `<div class="tbl-wrap"><table><tr><th>V.No</th><th>Date</th><th>Party</th><th>Items</th><th class="r">Total</th><th>Status</th><th></th></tr>
${list.map(v=>`<tr class="${v.status==='Cancelled'?'muted':''}"><td><b>${esc(v.vno)}</b><div class="muted" style="font-size:.68rem">👤 ${esc(v.created_by||"")}</div></td><td>${fmtDate(v.vdate)}</td><td>${esc(v.party_name)}</td>
<td class="muted" style="max-width:260px;font-size:.75rem">${(v.items||[]).map(i=>esc(i.item_name)+" ×"+i.qty).join(", ")}</td>
<td class="r"><b>${T==="PURCHASE"?"—":money(v.grand_total)}</b></td><td>${esc(v.status)}</td>
<td style="white-space:nowrap"><button class="btn small ghost" onclick="wsViewVoucher('${v.vno}')">View</button>
${v.status==='Active'&&wsCanEditV(v)?`<button class="btn small dark" onclick="wsOpenVoucher('${T}', wsVouchers('${T}').find(x=>x.vno==='${v.vno}'), {edit:true})">✎ Edit</button>`:""}
${T!=="PURCHASE"?`<button class="btn small ghost" onclick="wsPrintVoucher('${v.vno}')">🖨</button>`:""}
${v.status==='Active'?`<button class="btn small danger" onclick="wsCancelV('${v.vno}')">✖</button>`:""}</td></tr>`).join("")}
</table></div>`:`<div class="card empty">Abhi koi ${label} nahi.</div>`}`;
}
function wsOpenVoucher(T, hold, opts){
opts=opts||{}; const editing=!!opts.edit; // v46: edit mode — hold param = prefill voucher
const isP=(T==="PURCHASE"), isS=T==="SALE"||T==="SRETURN";
const pt=isP?"SUPPLIER":"CUSTOMER";
window._wsRows = hold? (hold.items||[]).map(i=>Object.assign({item_code:i.item_code, warehouse_code:i.warehouse_code, batch:(isP? i.batch : (i.batch===""?"__none":i.batch)), narration:i.narration||"", _manual:true}, wsRowFromItem(i))) : [wsBlankRow()];
window._wsVT=T; window._wsHold=(hold&&!editing)? hold.vno:""; window._wsEditVno= editing? hold.vno : "";
const party=hold? hold.party_code : "";
const ttl=(T==="PURCHASE"?"Purchase Voucher":T==="SALE"?"Sale Voucher":T==="HOLD"?"Sales Order":"Sale Return");
try{ $("modal").style.maxWidth="1100px"; }catch(e){} // v64: voucher form bada box
openModal(editing? "✎ Edit "+hold.vno+" — "+ttl : (hold&&!opts.prefill?"Sales Order → ":"")+(opts.prefill?"📥 PO → ":"")+ttl, `
<div class="form-grid">
<div><label>${isP?"Supplier":"Dealer"} <span class="req">*</span> <span class="muted" style="text-transform:none">(type karo)</span></label>
<div class="ws-ta"><input id="wsv-party-in" autocomplete="off" placeholder="${isP?'Supplier':'Dealer'} type karo…" value="${party?esc((wsPartyByCode(party)||{}).name||''):''}" oninput="wsPartySuggest(this)" onblur="setTimeout(()=>wsSugHide('wsv-party-sug'),200)" style="width:100%;box-sizing:border-box;padding:.5rem"><div class="ws-sug" id="wsv-party-sug"></div></div>
<input type="hidden" id="wsv-party" value="${party||''}"></div>
<div><label>Date</label><input type="date" id="wsv-date" ${wsDateAttr(T)} value="${editing&&hold&&hold.vdate? String(hold.vdate).slice(0,10) : todayStr()}"></div>
</div>
<div id="wsv-crinfo" class="muted" style="margin:.3rem 0"></div>
<div id="wsv-rows"></div>
<button class="btn small ghost" onclick="window._wsRows.push(wsBlankRow());wsRenderRows()">＋ Item</button>
${isS||T==="HOLD"? `<div class="form-grid" style="margin-top:.6rem">
<div><label>Cartage ₹</label><input type="number" id="wsv-cart" value="${hold?num(hold.cartage):0}" oninput="wsCalc()"></div>
<div><label>Unloading ₹</label><input type="number" id="wsv-unl" value="${hold?num(hold.unloading):0}" oninput="wsCalc()"></div>
${T==="PURCHASE"||T==="OPENING"?"":`<div><label>Discount % <span class="muted" style="text-transform:none">(sirf items par)</span></label><input type="number" id="wsv-disc" min="0" max="100" step="0.01" placeholder="0" value="${hold&&num(hold.disc_pct)?num(hold.disc_pct):''}" oninput="wsCalc()"></div>`}
<div><label>Delivery type</label><select id="wsv-dtype">${["Delivery","Self Pickup","Hold"].map(o=>`<option ${(hold&&hold.delivery_type?hold.delivery_type:"Delivery")===o?'selected':''}>${o}</option>`).join("")}</select></div>
<div class="full"><label>Delivery address</label><input id="wsv-addr" value="${esc(hold?hold.delivery_address:'')}" placeholder="khaali = pickup/counter"></div>
<div><label>Delivery phone</label><input id="wsv-dph" value="${esc(hold?hold.delivery_phone:'')}" placeholder="default: dealer ka number"></div>
<div><label>Notes / Comments</label><input id="wsv-notes" value="${esc(hold?hold.notes:'')}" placeholder="order ke baare mein kuch bhi"></div>
</div>
<div class="rowline" style="margin-top:.5rem"><span>GRAND TOTAL</span><b id="wsv-gt">₹0</b></div>`
: `<div class="form-grid" style="margin-top:.6rem"><div class="full"><label>Notes</label><input id="wsv-notes" value="${esc(hold?hold.notes||'':'')}"></div></div>`}
<div style="margin-top:.8rem"><button class="btn" onclick="wsSaveVoucher()">${editing? "💾 Save changes" : hold? "Save as Sale" : "Save"}</button>
<button class="btn ghost" onclick="window._wsEditVno='';window._wsHold='';closeModal()">✖ Cancel</button></div>`);
wsRenderRows(); wsPartyPick();
}
function wsPartyTyped(el){
const t=String(el.value||"").trim();
let code=""; const m=t.match(/\[([A-Z0-9]+)\]\s*$/);
if(m && wsPartyByCode(m[1])) code=m[1];
else{ const hit=wsParties("CUSTOMER").find(p=>p.name.toLowerCase()===t.toLowerCase()); if(hit) code=hit.code; }
$("wsv-party").value=code;
if(code){ const p=wsPartyByCode(code); el.value=p.name+" ["+p.code+"]"; }
wsPartyPick();
}
function wsPartyPick(){
const p=wsPartyByCode($("wsv-party").value);
const el=$("wsv-crinfo"); if(!el) return;
if(!p){ el.innerHTML=""; return; }
const bal=wsBal(p.code);
el.innerHTML = `Balance: <b style="color:${bal>0?'var(--bad)':'var(--ok)'}">${money(Math.abs(bal))} ${bal>0?'lena':bal<0?'dena':''}</b>`
+ (p.credit==="Yes"? ` · Credit: ${p.credit_days} din · Limit ${money(p.credit_limit)}${bal>num(p.credit_limit)?' <b style="color:var(--bad)">⚠ LIMIT CROSS</b>':''}` : ` · <b>No credit</b>`)
+ ` · Price list: <b>${p.price_list}</b>`;
if($("wsv-dph") && !$("wsv-dph").value) $("wsv-dph").value=p.phone||"";
if(window._wsVT!=="PURCHASE"){ window._wsRows.forEach(r=>{ if(r.item_code && !r._manual) r.price=wsPriceFor(p.code,r.item_code); }); wsRenderRows(); }
}
function wsPcsArgs(r){ // v84: row unit Pcs (item master Box/Bags) → server ko pcs + pc_price, wo box mein convert karega
const it=wsItemByCode(r.item_code)||{}; if((r.unit||"Box")!=="Pcs" || (it.unit||"Box")==="Pcs") return {};
const ppb=wsPpb(r.item_code); if(!(ppb>0)) return {_err:'"'+(it.name||r.item_code)+'" ka Pcs/Box set nahi hai — Item Master mein bharo, ya unit Box rakho.'};
return {pcs:num(r.qty), pc_price:num(r.price)}; }
function wsRenderRows(){
const T=window._wsVT, isP=(T==="PURCHASE"||T==="OPENING");
const el=$("wsv-rows"); if(!el) return;
el.innerHTML = window._wsRows.map((r,i)=>{
const stock = r.item_code? wsStockOf(r.item_code, r.warehouse_code||undefined) : null;
const bl = r.item_code? wsBatches(r.item_code, r.warehouse_code) : [];
const idisp=(()=>{const it=wsItemByCode(r.item_code); return it? it.name+" ["+it.code+"]" : (r._txt||"");})();
return `<div class="item-row" style="grid-template-columns:minmax(170px,1.4fr) 100px 130px 90px 80px 95px 95px 30px;margin-top:.35rem">
<div class="ws-ta"><input id="wsitem-in-${i}" autocomplete="off" placeholder="Item type karo…" value="${esc(r.item_code?(wsItemByCode(r.item_code)||{}).name||'':(r._txt||''))}" style="font-size:.95rem;padding:.5rem;width:100%;box-sizing:border-box" oninput="wsItemSuggest(${i},this)" onblur="setTimeout(()=>wsSugHide('wsitem-sug-${i}'),200)"><div class="ws-sug" id="wsitem-sug-${i}"></div></div>
<select title="Warehouse" style="padding:.5rem .3rem" onchange="window._wsRows[${i}].warehouse_code=this.value;wsRenderRows()">${wsWhs().map(w=>`<option value="${w.code}" ${r.warehouse_code===w.code?'selected':''}>${esc(w.name)}</option>`).join("")}</select>
${isP? (()=>{ const ab=[...new Set(((WS&&WS.stock)||[]).filter(s=>s.item_code===r.item_code && s.batch).map(s=>s.batch))]; const bq=b=>{const x=bl.find(y=>y.batch===b); return x?" · "+q2(x.qty):"";}; // v67: purane batch dropdown + naya type karo
return `<div class="ws-ta"><input id="wsbatch-in-${i}" list="wsbatch-dl-${i}" placeholder="Batch — purana chuno ya naya likho" autocomplete="off" style="font-size:.95rem;padding:.5rem;width:100%;box-sizing:border-box" value="${esc(r.batch)}" oninput="window._wsRows[${i}].batch=this.value" onfocus="if(!this.value){this.value='';}"><datalist id="wsbatch-dl-${i}">${ab.map(b=>`<option value="${esc(b)}">${esc(b)}${bq(b)}</option>`).join("")}</datalist></div>`; })()
: `<select title="Batch${stock!=null?' · total '+q2(stock):''}" style="font-size:.9rem;padding:.5rem .3rem" onchange="window._wsRows[${i}].batch=this.value;wsCalc()">
<option value="">— batch —</option>${bl.map(b=>{const val=b.batch===""?"__none":b.batch; return `<option value="${esc(val)}" ${r.batch===val?'selected':''}>${esc(b.batch||"(no batch)")} · ${q2(b.qty)}</option>`;}).join("")}${bl.some(b=>b.batch==="")?"":`<option value="__none" ${r.batch==="__none"?'selected':''}>(no batch)${bl.length?"":" · stock nahi"}</option>`}${T==="SRETURN"?`<option value="__new" ${r.batch==="__new"?'selected':''}>+ naya batch</option>`:""}</select>`}
<input type="number" placeholder="Qty" style="font-size:1rem;padding:.5rem;font-weight:700" value="${r.qty}" oninput="window._wsRows[${i}].qty=this.value;wsCalc()">
<select title="Box / Pcs${wsPpb(r.item_code)>0?' · 1 box = '+qn(wsPpb(r.item_code))+' pcs':''}" style="font-size:.95rem;padding:.5rem .3rem" onchange="window._wsRows[${i}].unit=this.value;wsCalc()">${["Box","Pcs","Bags"].map(u=>`<option ${(r.unit||"Box")===u?'selected':''}>${u}</option>`).join("")}</select>
<input type="number" placeholder="${isP?'Rate (optional)':'Price'}" title="${isP?'Purchase rate per unit — optional':''}" style="font-size:.95rem;padding:.5rem${isP?';background:#FAFBFD':''}" value="${r.price||""}" oninput="window._wsRows[${i}].price=this.value;window._wsRows[${i}]._manual=true;wsCalc()">
<div class="r" style="align-self:center;font-weight:700" id="wsv-amt${i}">${num(r.price)?money(num(r.qty)*num(r.price)):(isP?'<span class="muted" style="font-weight:400">—</span>':money(0))}</div>
<button class="btn small ghost" onclick="window._wsRows.splice(${i},1);wsRenderRows()">✖</button>
</div>${isP?"":`<input placeholder="Narration (optional) — is item ke baare mein, print mein item ke aage aayega" value="${esc(r.narration||"")}" oninput="window._wsRows[${i}].narration=this.value" style="font-size:.82rem;padding:.3rem .5rem;margin:.15rem 0 0 .2rem;width:calc(100% - 40px);box-sizing:border-box;border-style:dashed">`}${(!isP && r.item_code && r.batch && r.batch!=="__new")? (()=>{const rb=r.batch==="__none"?"":r.batch; const av=wsStockOf(r.item_code,r.warehouse_code,rb); return `<div class="muted" style="font-size:.72rem;margin-left:.2rem">${esc((wsItemByCode(r.item_code)||{}).name||"")} — is batch mein ${q2(av)} available${T!=="SRETURN"&&num(r.qty)>av?' <b style="color:var(--bad)">⚠ kam hai</b>':''}</div>`;})():""}`;
}).join("");
wsCalc();
}
function wsItemTyped(i,el,commit){
const t=String(el.value||"").trim();
window._wsRows[i]._txt=el.value;
let code=""; const m=t.match(/\[([A-Z0-9]+)\]\s*$/);
if(m && wsItemByCode(m[1])) code=m[1];
else if(commit){ const hit=wsItems().find(x=>x.name.toLowerCase()===t.toLowerCase()); if(hit) code=hit.code; } // v70: sirf commit par — typing ke beech re-render se focus udta tha
if(code && code!==window._wsRows[i].item_code){ window._wsRows[i].item_code=code; window._wsRows[i]._manual=false; window._wsRows[i].batch=""; wsRowPrice(i); wsRenderRows(); return; }
if(!code && commit && t===""){ window._wsRows[i].item_code=""; wsRenderRows(); }
}
function wsSugHide(id){ const b=$(id); if(b){ b.style.display="none"; } }
function wsItemSuggest(i, el){
const q=String(el.value||"").trim().toLowerCase();
window._wsRows[i]._txt=el.value;
const box=$("wsitem-sug-"+i); if(!box) return;
if(q.length<1){ box.style.display="none"; window._wsRows[i].item_code=""; return; }
const hits=itmSearch(q, wsItems(), x=>x.name, x=>x.code, 14); // v83: smart search
const wh=(window._wsRows[i]&&window._wsRows[i].warehouse_code)||""; const isP=window._wsVT==="PURCHASE";
box.innerHTML=hits.map(x=>{ const st=wsStockOf(x.code, wh||undefined); const sc=st>0?'var(--ok)':'var(--bad)'; return `<div class="ws-sug-item" onmousedown="wsItemChoose(${i},'${x.code}')" style="display:flex;justify-content:space-between;gap:.6rem"><span><b>${esc(x.name)}</b> <span class="muted">${esc(x.code)}${x.sp1!=null?' · ₹'+x.sp1:''}</span></span>${isP?"":`<span style="white-space:nowrap;font-weight:700;color:${sc}" title="Closing stock${wh?' ('+esc(wsWhName(wh))+')':''}">${qn(st)} ${esc(x.unit||"Box")}</span>`}</div>`; }).join("")||'<div class="ws-sug-item muted">koi match nahi</div>'; // v81: closing stock suggestion mein
box.style.display="block";
const exact=wsItems().find(x=>x.name.toLowerCase()===q);
window._wsRows[i].item_code = exact? exact.code : "";
if(exact && !window._wsRows[i]._manual) wsRowPrice(i);
}
function wsItemChoose(i, code){
window._wsRows[i].item_code=code; window._wsRows[i]._manual=false; window._wsRows[i].batch=""; window._wsRows[i]._txt=""; window._wsRows[i].unit=(wsItemByCode(code)||{}).unit||"Box"; // v60: item ka unit
wsRowPrice(i); wsSugHide("wsitem-sug-"+i); wsRenderRows();
}
function wsPartySuggest(el){ // v49: Sale/Purchase/Return — customer ya supplier koi bhi party chun sakte ho
const pref = window._wsVT==="PURCHASE" ? "SUPPLIER" : "CUSTOMER";
const q=String(el.value||"").trim().toLowerCase();
const box=$("wsv-party-sug"); if(!box) return;
if(q.length<1){ box.style.display="none"; $("wsv-party").value=""; wsPartyPick(); return; }
const adjOnly = window._wsVT==="SALE" && !isAdmin() && wsRight("sale.adjonly"); // v86
const hits=wsParties().filter(pp=>!adjOnly || /stock\s*adj/i.test(pp.name)).filter(pp=>pp.name.toLowerCase().includes(q)||pp.code.toLowerCase().includes(q)).sort((a,b)=>(a.ptype===pref?0:1)-(b.ptype===pref?0:1)).slice(0,14);
box.innerHTML=hits.map(pp=>`<div class="ws-sug-item" onmousedown="wsPartyChoose('${pp.code}')"><b>${esc(pp.name)}</b> <span class="muted">${esc(pp.code)}${pp.ptype!==pref?' · '+esc(pp.ptype):''}</span></div>`).join("")||'<div class="ws-sug-item muted">koi match nahi</div>';
box.style.display="block";
const exact=wsParties().find(pp=>pp.name.toLowerCase()===q);
$("wsv-party").value = exact? exact.code : "";
if(exact) wsPartyPick();
}
function wsPartyChoose(code){
const pp=wsPartyByCode(code); if(!pp) return;
if($("wsv-party-in")) $("wsv-party-in").value=pp.name;
$("wsv-party").value=code; wsSugHide("wsv-party-sug"); wsPartyPick();
}
function wsRowPrice(i){
const r=window._wsRows[i];
if(window._wsVT!=="PURCHASE" && r.item_code) r.price=wsPriceFor($("wsv-party")?$("wsv-party").value:"", r.item_code);
}
function wsCalc(){
let t=0; window._wsRows.forEach((r,i)=>{ const a=num(r.qty)*num(r.price); t+=a; const el=$("wsv-amt"+i); if(el) el.textContent=money(a); });
const sgn=(window._wsVT==="SRETURN")?-1:1;
const dp=Math.max(0,Math.min(100,num($("wsv-disc")&&$("wsv-disc").value))), da=Math.round(t*dp)/100; // v63: discount sirf items par
const it=$("wsv-it"); if(it) it.textContent=money(t);
const dl=$("wsv-discline"); if(dl){ dl.style.display= dp?"flex":"none"; const a=$("wsv-discamt"), pp=$("wsv-discpct"); if(a) a.textContent="−"+money(da); if(pp) pp.textContent=dp+"%"; }
const gtRaw=t - da + sgn*(num($("wsv-cart")&&$("wsv-cart").value) + num($("wsv-unl")&&$("wsv-unl").value)); const doRound=["SALE","SRETURN","HOLD"].includes(window._wsVT); // v89 round off
const gt=$("wsv-gt"); if(gt) gt.textContent=money(doRound? Math.round(gtRaw) : gtRaw)+(doRound && Math.abs(Math.round(gtRaw)-gtRaw)>0.004? ` <span class="muted" style="font-size:.72rem;font-weight:400">(r/o ${(Math.round(gtRaw)-gtRaw>0?"+":"")+(Math.round(gtRaw)-gtRaw).toFixed(2)})</span>`:"");
}
async function wsSaveVoucher(){
if(!saveOnce("wsv")) return;
const T=window._wsVT;
const party=$("wsv-party").value;
if(T!=="OPENING" && !party){ saveDone("wsv"); return toast((T==="PURCHASE"?"Supplier":"Dealer")+" chuno."); }
const _rpOf=(code)=>{ const src=window._wsEditVno||window._wsHold; const ov=src&&((WS&&WS.vouchers)||[]).find(x=>x.vno===src); const oi=ov&&(ov.items||[]).find(i=>i.item_code===code); return oi? num(oi.retail_price):0; }; // v48: retail rate line-wise carry
const items=window._wsRows.filter(r=>r.item_code && num(r.qty)>0).map(r=>Object.assign({item_code:r.item_code, warehouse_code:r.warehouse_code, batch:r.batch==="__new"? (prompt("Naya batch number likho:")||"") : r.batch==="__none"? "" : r.batch, qty:num(r.qty), unit:r.unit||"Box", price:num(r.price), /* v104: purchase/opening mein bhi optional rate */ retail_price:_rpOf(r.item_code), narration:((r.unit||"Box")==="Pcs"? String(r.narration||"").trim().replace(/^\d+(\.\d+)?\s*pcs?( · )?/i,"") : String(r.narration||"").trim()) /* v123.1: "N pcs" prefix sirf Pcs-unit row se hatao (server khud lagata hai); Box row mein haath se likha "25 pcs" save rahe */}, wsPcsArgs(r)));
for(const x of items){ if(x._err){ busy(false); saveDone("wsv"); return toast(x._err); } }
if(!items.length){ saveDone("wsv"); return toast("Kam se kam ek item + qty bharo."); }
if(T==="SALE"||T==="HOLD"){ const miss=window._wsRows.filter(r=>r.item_code && num(r.qty)>0).find(x=>x.batch===""); if(miss){ saveDone("wsv"); return toast("Har item ka batch chuno — bina batch wale maal ke liye \"(no batch)\" option chuno."); }
// v46: stock kam ho to WARNING (entry rukti nahi)
const shortRows=window._wsRows.filter(r=>r.item_code && num(r.qty)>0).map(r=>{ const rb=r.batch==="__none"?"":r.batch; const av=wsStockOf(r.item_code,r.warehouse_code,rb); let base=av; if(window._wsEditVno){ const ov=((WS&&WS.vouchers)||[]).find(x=>x.vno===window._wsEditVno); const oi=ov&&(ov.items||[]).find(i=>i.item_code===r.item_code&&i.warehouse_code===r.warehouse_code&&(i.batch||"")===rb); if(oi) base=av+num(oi.qty); } return num(r.qty)>base? {name:(wsItemByCode(r.item_code)||{}).name||r.item_code, av:base, q:num(r.qty)} : null; }).filter(Boolean);
if(shortRows.length){ const msg="⚠ STOCK KAM HAI — ye item minus mein chale jayenge:\n\n"+shortRows.map(x=>x.name+": available "+x.av+", bill "+x.q).join("\n")+"\n\nPhir bhi entry karni hai?"; if(!confirm(msg)){ saveDone("wsv"); return; } } }
const O=window._wsOthers||{};
const v={vtype:T, vdate:$("wsv-date").value, party_code:party,
cartage:num($("wsv-cart")&&$("wsv-cart").value), unloading:num($("wsv-unl")&&$("wsv-unl").value), disc_pct:num($("wsv-disc")&&$("wsv-disc").value),
delivery_address:($("wsv-addr")&&$("wsv-addr").value)||O.addr||"", delivery_phone:($("wsv-dph")&&$("wsv-dph").value)||O.dph||"", driver:O.driver||"", delivery_type:($("wsv-dtype")&&$("wsv-dtype").value)||undefined, notes:($("wsv-notes")&&$("wsv-notes").value)||O.notes||""};
busy(true,"Saving voucher…");
try{
const res = window._wsHold? await gsRun("wsHoldConvert",[window._wsHold, v, items]) : window._wsEditVno? await gsRun("wsEdit",[window._wsEditVno, v, items]) : await gsRun("wsVoucher",[v, items]);
busy(false); closeModal(); toast(res.vno+" saved ✓");
window._wsHold=""; window._wsEditVno=""; window._wsOthers=null; if(window._wsS) window._wsS.mode="sheet", window._wsS.idx=0;
if(window._wsVT==="HOLD"&&window._wsTab==="sale") window._wsTab="sorder";
try{ alog("ws_voucher", res.vno); }catch(_e){}
window.WS=null; await wsLoad(); // pehle fresh data, phir print offer (warna naya voucher print mein nahi milta)
// v46: auto-print popup band — print button se hi print
if(window._wsBackLedger){ const c=window._wsBackLedger; window._wsBackLedger=null; window._wsTab="ledger"; render(); setTimeout(()=>wsShowLedger(c),50); } // v64: ledger se aaye the → wapas wahi ledger
if(window._trPVctx && window.trCloseForm){ const c=window._trPVctx; window._trPVctx=null; window._trPV=window._trPV||{}; (window._trPV[c.tno]=window._trPV[c.tno]||{})[c.code]=res.vno; window._wsTab="trips"; render(); trCloseForm(c.tno); } // v53: FMS-2 step 7
}catch(e){ busy(false); toast(e.message); }
saveDone("wsv");
}
async function wsCancelV(vno){
const needsApproval=!isAdmin() && /^(SV|SR)/.test(vno); // v120: Sale / Sale Return cancel → Admin approval (reason zaroori)
let reason="";
if(needsApproval){ reason=(prompt(vno+" cancel ki request Admin ko jaayegi.\nReason likhna zaroori hai (kyun cancel?):")||"").trim(); if(reason.length<3) return toast("Reason ke bina request nahi jaayegi."); }
else if(!confirm(vno+" cancel karna hai? Stock/ledger wapas adjust ho jayega.")) return;
busy(true,needsApproval?"Request bhej rahe…":"Cancelling…");
try{ await gsRun("wsCancel",[vno, reason]); busy(false); toast(needsApproval?"✓ Cancel request Admin ko gayi — approve hone par voucher cancel hoga":"Cancelled"); if(needsApproval){ window._wsCanReq=null; render(); } else wsReload(); }
catch(e){ busy(false); toast(e.message); }
}
/* v120: Admin — voucher cancel requests (Approvals tab) */
function wsCancelReqSection(){ const L=window._wsCanReq;
if(L===undefined||L===null){ window._wsCanReq=false; gsRun("wsCancelReqs",[]).then(r=>{ window._wsCanReq=r||[]; render(); }).catch(()=>{ window._wsCanReq=[]; }); return `<div class="card muted">Cancel requests load…</div>`; }
if(L===false) return `<div class="card muted">Cancel requests load…</div>`;
const pend=L.filter(r=>r.status==="Pending"), done=L.filter(r=>r.status!=="Pending");
const row=r=>`<tr><td>${esc(String(r.requested_at||"").slice(0,16).replace("T"," "))}</td><td><a href="javascript:void 0" onclick="wsViewVoucher('${esc(r.vno)}')"><b>${esc(r.vno)}</b></a><div class="muted" style="font-size:.7rem">${esc(r.vtype)}</div></td><td>${esc(r.party_name||"")}</td><td class="r">${money(r.amount)}</td><td><b>${esc(r.reason)}</b><div class="muted" style="font-size:.7rem">by ${esc(r.requested_by)}</div></td><td>${r.status==="Pending"?(isAdmin()?`<button class="btn small" style="background:var(--ok)" onclick="wsCancelDecide(${r.id},true)">✔ Approve (cancel)</button> <button class="btn small danger ghost" onclick="wsCancelDecide(${r.id},false)">✖ Reject</button>`:'<span class="pill p-warn">Pending</span>'):`<span class="pill ${r.status==="Approved"?"p-ok":"p-gray"}">${esc(r.status)}</span><div class="muted" style="font-size:.7rem">${esc(r.decided_by||"")} ${esc(String(r.decided_at||"").slice(0,10))}${r.decision_note?" · "+esc(r.decision_note):""}</div>`}</td></tr>`;
return `<div class="card" style="margin-bottom:.6rem"><div class="section-h"><h3>🗑 Voucher cancel requests — pending (${pend.length})</h3><div class="ln"></div><button class="btn small ghost" onclick="window._wsCanReq=null;render()">⟳</button></div>
<div class="muted" style="font-size:.76rem">CRM / Dispatch Manager ne Sale ya Sale Return cancel maanga — Approve karte hi voucher cancel (stock + ledger wapas).</div>
<div class="tbl-wrap"><table><tr><th>Kab</th><th>Voucher</th><th>Party</th><th class="r">Amount</th><th>Reason</th><th></th></tr>${pend.map(row).join("")||'<tr><td colspan="6" class="muted">Koi pending request nahi 👍</td></tr>'}</table></div>
${done.length?`<details style="margin-top:.5rem"><summary class="muted" style="cursor:pointer">Pichhle 60 din ke decided (${done.length})</summary><div class="tbl-wrap"><table>${done.map(row).join("")}</table></div></details>`:""}</div>`; }
async function wsCancelDecide(id, ok){ let note=""; if(!ok){ note=prompt("Reject ka reason (optional):")||""; } else if(!confirm("Voucher cancel ho jaayega — stock/ledger wapas. Confirm?")) return;
busy(true,"…"); try{ await gsRun("wsCancelDecide",[id, ok, note]); busy(false); toast(ok?"Cancelled ✓":"Rejected"); window._wsCanReq=null; if(ok) wsReload(); else render(); }catch(e){ busy(false); toast(e.message); } }
function wsViewVoucher(vno){
const v=((WS&&WS.vouchers)||[]).find(x=>x.vno===vno); if(!v){ wsVEnsure(vno).then(x=>{ if(x) wsViewVoucher(vno); else toast(vno+" nahi mila"); }); return; } // v107
openModal(v.vno+" — "+v.vtype, `
<div class="rowline"><span>Party</span><b>${esc(v.party_name)}</b></div>
<div class="rowline"><span>Date</span><b>${fmtDate(v.vdate)}</b></div>
<div class="rowline"><span>Status</span><b>${esc(v.status)}${v.converted_to?' → '+esc(v.converted_to):''}</b></div>
${v.delivery_address?`<div class="rowline"><span>Delivery</span><b>${esc(v.delivery_address)} · ${esc(v.delivery_phone)}</b></div>`:''}
${wsRetailLine(v)}
<table style="width:100%;margin-top:.5rem"><tr><th>Item</th><th>WH</th><th>Batch</th><th class="r">Qty</th>${v.vtype==="PURCHASE"?"":'<th class="r">Price</th><th class="r">Amount</th>'}${v.src_est?'<th class="r">Retail rate</th>':''}</tr>
${(v.items||[]).map(i=>`<tr><td>${esc(i.item_name)}${i.narration?'<div class="muted" style="font-size:.74rem;font-style:italic">'+esc(i.narration)+'</div>':''}</td><td>${esc(wsWhName(i.warehouse_code))}</td><td><b>${esc(i.batch||"—")}</b></td><td class="r">${qn(i.qty)}${num(i.pcs)>0?` <span class="muted">(${qn(i.pcs)} pcs)</span>`:""}</td>${v.vtype==="PURCHASE"?"":`<td class="r">${money(i.price)}</td><td class="r">${money(i.amount)}</td>`}${v.src_est?`<td class="r muted">${money(i.retail_price)}</td>`:""}</tr>`).join("")}
${v.vtype==="PURCHASE"?"":`<tr><td colspan="4" class="r">Items</td><td class="r" colspan="${v.src_est?3:2}"><b>${money(v.items_total)}</b></td></tr>
${num(v.disc_pct)?`<tr><td colspan="4" class="r">Discount ${num(v.disc_pct)}%</td><td class="r" colspan="${v.src_est?3:2}">−${money(v.disc_amt)}</td></tr>`:""}${num(v.round_off)?`<tr><td colspan="4" class="r muted">Round off</td><td class="r muted" colspan="${v.src_est?3:2}">${num(v.round_off)>0?"+":"−"}${money(Math.abs(num(v.round_off)))}</td></tr>`:""}
<tr><td colspan="4" class="r">Cartage + Unloading</td><td class="r" colspan="${v.src_est?3:2}">${money(num(v.cartage)+num(v.unloading))}</td></tr>
<tr><td colspan="4" class="r"><b>GRAND TOTAL</b></td><td class="r" colspan="${v.src_est?3:2}"><b>${money(v.grand_total)}</b></td></tr>`}</table>
${v.notes?`<div class="muted" style="margin-top:.4rem">Notes: ${esc(v.notes)}</div>`:''}
<div class="muted" style="margin-top:.4rem">By ${esc(v.created_by)} · ${esc(String(v.created_at).slice(0,16).replace("T"," "))}</div>
<div style="margin-top:.8rem">${v.vtype!=="PURCHASE"?`<button class="btn" onclick="wsPrintVoucher('${v.vno}')">🖨 Print</button>`:""}
${(v.status==="Active"||v.status==="Open")&&v.vtype!=="OPENING"&&wsCanEditV(v)&&wsCan(v.vtype==="PURCHASE"?"purchase":v.vtype==="SRETURN"?"sreturn":v.vtype==="HOLD"?"sorder":"sale")?`<button class="btn dark" onclick="closeModal();${v.vtype==="SALE"?`window._wsTab='sale';wsSaleEditStart(wsVouchers('SALE').find(x=>x.vno==='${v.vno}'));render()`:`wsOpenVoucher('${v.vtype}', wsVouchers('${v.vtype}').find(x=>x.vno==='${v.vno}'), {edit:true})`}">✎ Edit</button>`:""}
${v.vtype==="HOLD"&&v.status==="Open"?`<button class="btn" onclick="closeModal();wsHoldToSale('${v.vno}')">→ Sale banao</button>`:""}
${v.status==="Active"||v.status==="Open"?`<button class="btn danger ghost" onclick="closeModal();wsCancelV('${v.vno}')">✖ Cancel</button>`:""}</div>`);
}


/* ============================ SALE — BUSY-STYLE PAGE ============================ */
function wsBlankRow(){ return {item_code:"",warehouse_code:(wsWhs()[0]||{}).code||"",batch:"",qty:"",price:0,unit:"Box",narration:""}; }
window._wsS = window._wsS || {mode:"view", idx:0};
function wsSaleEditStart(v, opts){ // v null = naya (ADD)
opts=opts||{};
window._wsS.mode="edit";
window._wsEditVno = (v && !opts.hold)? v.vno : "";
window._wsHold = opts.hold||"";
window._wsVT="SALE";
window._wsRows = v? (v.items||[]).map(i=>Object.assign({item_code:i.item_code, warehouse_code:i.warehouse_code, batch:(i.batch===""&&opts.hold&&v.src_est)?"":(i.batch===""?"__none":i.batch), narration:i.narration||"", _manual:true}, wsRowFromItem(i))) : [wsBlankRow()]; // v48: retail SO bina batch — convert par dispatcher chune
window._wsSRetail = v? {src_est:v.src_est||"", customer_name:v.customer_name||"", customer_phone:v.customer_phone||"", retail_discount:num(v.retail_discount)} : null;
window._wsOthers = v? {addr:v.delivery_address||"", dph:v.delivery_phone||"", driver:v.driver||"", notes:v.notes||""} : {addr:"",dph:"",driver:"",notes:""};
window._wsSParty = v? v.party_code : "";
window._wsSDate = (v && !opts.hold)? String(v.vdate).slice(0,10) : todayStr(); // v70: SO → challan = aaj ki date
window._wsSCart = v? num(v.cartage):0; window._wsSUnl = v? num(v.unloading):0; window._wsSDisc = v? num(v.disc_pct):0;
}
function wsSaleExit(){ window._wsS.mode="list"; window._wsEditVno=""; window._wsHold=""; window._wsOthers=null; render(); }
function wsDayShift(d,n){ const x=new Date(d+"T00:00:00"); x.setDate(x.getDate()+n); return x.getFullYear()+"-"+String(x.getMonth()+1).padStart(2,"0")+"-"+String(x.getDate()).padStart(2,"0"); }
function wsDateFilterBar(key){
const F=window[key]=window[key]||{from:todayStr(),to:todayStr()};
return `<div class="toolbar" style="flex-wrap:wrap"><button class="btn small ghost" title="Pichla din" onclick="(function(){var d=wsDayShift(window.${key}.from,-1);window.${key}={from:d,to:d};render();})()">◀</button><label style="margin:0">From</label><input type="date" value="${F.from}" onchange="window.${key}.from=this.value;render()">
<label style="margin:0">To</label><input type="date" value="${F.to}" onchange="window.${key}.to=this.value;render()"><button class="btn small ghost" title="Agla din" onclick="(function(){var d=wsDayShift(window.${key}.to,1);window.${key}={from:d,to:d};render();})()">▶</button>
<button class="btn small ghost" onclick="window.${key}={from:todayStr(),to:todayStr()};render()">Aaj</button>
<button class="btn small ghost" onclick="window.${key}={from:'2000-01-01',to:'2099-12-31'};render()">Sab</button></div>`;
}
function wsInRange(v,key){ const F=window[key]||(window[key]={from:todayStr(),to:todayStr()}); const d=String(v.vdate).slice(0,10); return d>=F.from && d<=F.to; }
function wsSalePage(){
wsEnsureRange("_wsSaleF","SALE"); // v107
const list=wsVouchers("SALE");
if(window._wsS.mode==="edit") return wsSaleForm();
if(!list.length) return `<div class="card empty">Abhi koi Sale voucher nahi.<br><br><button class="btn" onclick="wsSaleEditStart(null);render()">＋ ADD — pehla Sale Voucher</button></div>`;
if(window._wsS.mode!=="sheet"){ // v43: pehle date-range LIST
const fl=list.filter(v=>wsInRange(v,"_wsSaleF"));
return `<div class="card"><div class="section-h"><h3>🧾 Sale Bills</h3><div class="ln"></div><button class="btn ghost" onclick="wsPrintSaleList()">🖨 Print list</button> <button class="btn" onclick="wsSaleEditStart(null);render()">＋ ADD</button></div>
${wsDateFilterBar("_wsSaleF")}
<div class="tbl-wrap"><table><tr><th>V.No</th><th>Date</th><th>Party</th><th class="r">Qty</th><th class="r">G.Total</th><th>Status</th></tr>
${fl.map(v=>{let tq=0;(v.items||[]).forEach(i=>tq+=num(i.qty)); return `<tr class="click ${v.status==='Cancelled'?'muted':''}" onclick="window._wsS={mode:'sheet',idx:${0}+wsVouchers('SALE').indexOf(wsVouchers('SALE').find(x=>x.vno==='${v.vno}'))};render()"><td><b>${esc(v.vno)}</b><div class="muted" style="font-size:.68rem">👤 ${esc(v.created_by||"")}</div></td><td>${fmtDate(v.vdate)}</td><td>${esc(v.party_name)}</td><td class="r">${tq}</td><td class="r"><b>${money(v.grand_total)}</b></td><td>${esc(v.status)}</td></tr>`;}).join("")||'<tr><td colspan="6" class="muted">Is range mein koi bill nahi.</td></tr>'}
<tr style="border-top:2px solid var(--brand)"><td colspan="4"><b>TOTAL (${fl.filter(v=>v.status==="Active").length} active bills)</b></td><td class="r"><b>${money(fl.filter(v=>v.status==="Active").reduce((a,v)=>a+num(v.grand_total),0))}</b></td><td></td></tr>
</table></div></div>`;
}
if(window._wsS.idx>=list.length) window._wsS.idx=0;
const v=list[window._wsS.idx];
const p=wsPartyByCode(v.party_code)||{};
const bal=wsBal(v.party_code);
let tq=0; (v.items||[]).forEach(i=>tq+=num(i.qty));
return `<div class="card" style="max-width:980px;padding-top:0">
<div style="position:sticky;top:0;z-index:5;background:#fff;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.4rem;border-bottom:2px solid var(--brand);padding:.7rem 0 .5rem;margin-bottom:.6rem">
<div style="display:flex;align-items:center;gap:.35rem"><button class="btn ghost" style="min-width:5.6rem" ${window._wsS.idx>=list.length-1?'disabled':''} onclick="window._wsS.idx++;render();window.scrollTo(0,0)">◀ BACK</button><button class="btn ghost" style="min-width:5.6rem" ${window._wsS.idx<=0?'disabled':''} onclick="window._wsS.idx--;render();window.scrollTo(0,0)">NEXT ▶</button>
<span style="margin-left:.4rem"><span class="muted">Sno.</span> <b>${list.length-window._wsS.idx}</b> / ${list.length}</span></div>
<div><span class="muted">V.No</span> <b style="font-size:1.2rem">${esc(v.vno)}</b> ${v.status==="Cancelled"?'<span class="pill p-bad">CANCELLED</span>':''} &nbsp; <span class="muted">Date</span> <b>${fmtDate(v.vdate)}</b></div>
</div>
<div class="rowline"><span>Party</span><b>${esc(v.party_name)}${p.phone?" · "+esc(p.phone):""}</b></div>
${wsRetailLine(v)}
<div class="tbl-wrap"><table><tr><th>Code</th><th>Item Name</th><th>Batch</th><th>WH</th><th class="r">Qnty</th><th>Per</th><th class="r">Rate</th><th class="r">Amount</th></tr>
${(v.items||[]).map(i=>`<tr><td>${esc(i.item_code)}</td><td><b>${esc(i.item_name)}</b>${i.narration?'<div class="muted" style="font-size:.74rem;font-style:italic">'+esc(i.narration)+'</div>':''}</td><td><b>${esc(i.batch||"—")}</b></td><td>${esc(wsWhName(i.warehouse_code))}</td><td class="r">${qn(i.qty)}${num(i.pcs)>0?` <span class="muted">(${qn(i.pcs)} pcs)</span>`:""}</td><td>${esc(i.unit||"Box")}</td><td class="r">${money(i.price)}</td><td class="r">${money(i.amount)}</td></tr>`).join("")}
<tr><td colspan="4" class="r"><b>Total: ${(v.items||[]).length} items</b></td><td class="r"><b>${qn(tq)}</b></td><td></td><td class="r">Items</td><td class="r"><b>${money(v.items_total)}</b></td></tr>
${num(v.disc_pct)?`<tr><td colspan="6"></td><td class="r">Discount ${num(v.disc_pct)}%</td><td class="r" style="color:var(--ok)">−${money(v.disc_amt)}</td></tr>`:""}${num(v.round_off)?`<tr><td colspan="6"></td><td class="r muted">Round off</td><td class="r muted">${num(v.round_off)>0?"+":"−"}${money(Math.abs(num(v.round_off)))}</td></tr>`:""}
${num(v.cartage)?`<tr><td colspan="6"></td><td class="r">Cartage</td><td class="r">${money(v.cartage)}</td></tr>`:""}
${num(v.unloading)?`<tr><td colspan="6"></td><td class="r">Unloading</td><td class="r">${money(v.unloading)}</td></tr>`:""}
<tr><td colspan="6"></td><td class="r" style="font-size:1rem"><b>G.Total</b></td><td class="r" style="font-size:1rem;color:var(--bad)"><b>${money(v.grand_total)}</b></td></tr>
</table></div>
${(v.delivery_address||v.delivery_phone||v.notes)?`<div class="rowline"><span>Delivery / Remarks</span><b>${esc(v.delivery_address||"—")}${v.delivery_phone?" · Ph "+esc(v.delivery_phone):""}${v.notes?" · "+esc(v.notes):""}</b></div>`:""}
<div class="rowline"><span>Dispatch</span><b>${v.dispatch_status==="Dispatched"?`<span class="pill p-ok">✓ Dispatched</span>`:v.dispatch_status==="Partially Dispatched"?`<span class="pill p-warn">◑ Partially</span>`:`<span class="pill p-bad">⏳ Pending</span>`}${v.auto_person?` · 🛺 ${esc(v.auto_person)}`:""}${v.dispatch_notes?` · ${esc(v.dispatch_notes)}`:""}</b></div>
<div class="rowline"><span>Party Balance</span><b style="color:${bal>0?'var(--bad)':'var(--ok)'}">${money(Math.abs(bal))} (${bal>=0?'DR':'CR'})</b></div>
<div class="muted" style="font-size:.75rem">By ${esc(v.created_by)} · ${esc(String(v.created_at).slice(0,16).replace("T"," "))}${v.notes?' · '+esc(v.notes):''}</div>
<div class="toolbar" style="margin-top:.7rem;border-top:1px solid var(--line);padding-top:.6rem;flex-wrap:wrap">
<button class="btn ghost" onclick="window._wsS.mode='list';render()">☰ List</button>
<button class="btn" onclick="wsSaleEditStart(null);render()">＋ ADD</button>
${v.status==="Active"&&wsCanEditV(v)?`<button class="btn dark" onclick="wsSaleEditStart(wsVouchers('SALE')[window._wsS.idx]);render()">✎ EDIT</button>`:""}
<button class="btn ghost" onclick="wsPrintVoucher('${v.vno}')">🖨 PRINT</button>
${v.status==="Active"&&v.dispatch_status!=="Dispatched"?`<button class="btn" style="background:var(--ok)" onclick="wsDispatchModal('${v.vno}')">🚚 Update Dispatch</button>`:""}
${v.status==="Active"?`<button class="btn small danger ghost" style="margin-left:auto" onclick="wsCancelV('${v.vno}')">✖ Cancel voucher</button>`:""}
</div></div>`;
}
function wsPrintSaleList(){ // v65: date-range sale list print
const F=window._wsSaleF||{from:todayStr(),to:todayStr()};
const fl=wsVouchers("SALE").filter(v=>wsInRange(v,"_wsSaleF")).slice().sort((a,b)=>String(a.vdate).localeCompare(String(b.vdate))||String(a.vno).localeCompare(String(b.vno)));
if(!fl.length) return toast("Is range mein koi bill nahi.");
const act=fl.filter(v=>v.status==="Active"); let tq=0, tg=0; act.forEach(v=>{ (v.items||[]).forEach(i=>tq+=num(i.qty)); tg+=num(v.grand_total); });
const rng=F.from===F.to? fmtDate(F.from) : fmtDate(F.from)+" to "+fmtDate(F.to);
printHTML(`<!DOCTYPE html><html><head><title>Sale Bills ${esc(rng)}</title><style>
body{font-family:Arial,sans-serif;font-size:12px;margin:14px} h2{margin:0 0 2px} .sub{color:#555;margin-bottom:8px}
table{width:100%;border-collapse:collapse} td,th{border:1px solid #999;padding:4px 6px;text-align:left} th{background:#0B1D33;color:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.r{text-align:right;white-space:nowrap} .c{color:#999;text-decoration:line-through} .tot td{font-weight:bold;border-top:2px solid #0B1D33}</style></head><body>
<h2>Bansal Sales Corporation — Sale Bills</h2><div class="sub">${esc(rng)} · ${act.length} bills${fl.length-act.length?` (${fl.length-act.length} cancelled)`:""} · printed ${fmtDate(todayStr())}</div>
<table><tr><th>#</th><th>V.No</th><th>Date</th><th>Party</th><th>Driver</th></tr>
${fl.map((v,i)=>{ let q=0; (v.items||[]).forEach(x=>q+=num(x.qty)); const c=v.status!=="Active"; return `<tr class="${c?'c':''}"><td>${i+1}</td><td><b>${esc(v.vno)}</b></td><td>${fmtDate(v.vdate)}</td><td>${esc(v.party_name)}${c?' <span style="color:#C0392B">(Cancelled)</span>':''}</td><td>${esc(v.driver||v.auto_person||"")}</td></tr>`; }).join("")}
<tr class="tot"><td colspan="5">TOTAL ${act.length} bills</td></tr></table></body></html>`);
}
function wsSaleForm(){
const editing=window._wsEditVno, fromHold=window._wsHold;
setTimeout(()=>{ wsRenderRows(); wsPartyPick(); },0);
return `<div class="card" style="max-width:980px">
<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.4rem;border-bottom:2px solid var(--brand);padding-bottom:.5rem;margin-bottom:.6rem">
<div><b style="font-size:1.1rem">${editing? "✎ EDIT — "+editing : fromHold? "Sales Order "+fromHold+" → SALE CHALLAN" : "＋ NEW SALE CHALLAN"}</b></div>
<div><input type="date" id="wsv-date" ${wsDateAttr()} value="${esc(window._wsSDate||todayStr())}" style="padding:.3rem"></div>
</div>
<div class="form-grid">
<div class="full"><label>Dealer <span class="req">*</span> <span class="muted" style="text-transform:none">(type karo — suggestions aayenge)</span></label>
<div class="ws-ta"><input id="wsv-party-in" autocomplete="off" placeholder="Dealer ka naam type karo…" value="${(()=>{const p=wsPartyByCode(window._wsSParty); return p? esc(p.name) : "";})()}" oninput="wsPartySuggest(this)" onblur="setTimeout(()=>wsSugHide('wsv-party-sug'),200)" style="font-size:1rem;padding:.55rem;width:100%;box-sizing:border-box"><div class="ws-sug" id="wsv-party-sug"></div></div>
<input type="hidden" id="wsv-party" value="${esc(window._wsSParty||'')}"></div>
</div>
<div id="wsv-crinfo" class="muted" style="margin:.3rem 0"></div>
${wsRetailLine(window._wsSRetail)}${(fromHold&&window._wsSRetail&&window._wsSRetail.src_est)?'<div class="muted" style="font-size:.78rem">Har item ka <b>batch chuno</b> (retail SO bina batch ka hota hai). Rate wholesale (dealer) rate hai — customer rate print mein alag option se aata hai.</div>':''}
<div class="muted" style="font-size:.72rem;font-weight:700;margin-top:.4rem">ITEM · WAREHOUSE · BATCH · QTY · PER · RATE · AMOUNT</div>
<div id="wsv-rows"></div>
<button class="btn small ghost" onclick="window._wsRows.push(wsBlankRow());wsRenderRows()">＋ Item</button>
<div class="form-grid" style="margin-top:.6rem">
<div><label>Cartage ₹</label><input type="number" id="wsv-cart" value="${num(window._wsSCart)}" oninput="wsCalc()"></div>
<div><label>Unloading ₹</label><input type="number" id="wsv-unl" value="${num(window._wsSUnl)}" oninput="wsCalc()"></div>
<div><label>Discount % <span class="muted" style="text-transform:none">(sirf items par)</span></label><input type="number" id="wsv-disc" min="0" max="100" step="0.01" placeholder="0" value="${num(window._wsSDisc)?num(window._wsSDisc):''}" oninput="wsCalc()"></div>
</div>
<div class="rowline" style="margin-top:.5rem"><span>Items total</span><b id="wsv-it">₹0</b></div>
<div class="rowline" id="wsv-discline" style="display:none"><span>Discount <span id="wsv-discpct"></span></span><b id="wsv-discamt" style="color:var(--ok)">−₹0</b></div>
<div class="rowline"><span>G.TOTAL</span><b id="wsv-gt" style="font-size:1.1rem">₹0</b></div>
<div class="toolbar" style="margin-top:.7rem;border-top:1px solid var(--line);padding-top:.6rem;flex-wrap:wrap">
<button class="btn" onclick="wsSaveVoucher()">💾 SAVE${editing?" CHANGES":""}</button>
${(!editing && !fromHold)?`<button class="btn ghost" onclick="window._wsVT='HOLD';wsSaveVoucher()">📝 Save as Sales Order</button>`:""}
<button class="btn dark" onclick="wsOthersModal()">OTHERS (address · phone · remarks)</button>
<button class="btn ghost" style="margin-left:auto" onclick="wsSaleExit()">✖ Cancel (bina save)</button>
</div></div>`;
}
function wsOthersModal(){
const O=window._wsOthers||(window._wsOthers={addr:"",dph:"",driver:"",notes:""});
const p=wsPartyByCode($("wsv-party")?$("wsv-party").value:"");
openModal("Others Details", `
<div class="form-grid">
<div class="full"><label>Site / Delivery address</label><input id="wso-addr" value="${esc(O.addr)}" placeholder="khaali = pickup/counter"></div>
<div><label>Delivery phone</label><input id="wso-dph" value="${esc(O.dph||((p&&p.phone)||""))}"></div>
<div class="full"><label>Remarks <span class="muted" style="text-transform:none">(slip par print hoga)</span></label><input id="wso-notes" value="${esc(O.notes)}"></div>
</div>
<div style="margin-top:.8rem"><button class="btn" onclick="wsOthersSave()">OK</button></div>`);
}
function wsOthersSave(){
window._wsOthers={addr:($('wso-addr')||{}).value||"", dph:($('wso-dph')||{}).value||"", driver:(window._wsOthers&&window._wsOthers.driver)||"", notes:($('wso-notes')||{}).value||""};
closeModal(); toast('Others saved — ab voucher SAVE karo');
}
/* ============================ HOLD ============================ */
function wsHolds(){
const allOpen=wsVouchers("HOLD").filter(v=>v.status==="Open").sort((a,b)=>String(a.vdate)<String(b.vdate)?1:String(a.vdate)>String(b.vdate)?-1:(a.vno<b.vno?1:-1)); // v51: list-wise (date desc)
const TAGS=["Pending","Hold","On order"]; const tagOf=v=>v.so_tag||"Pending"; const curTag=window._wsSoTag||"Pending"; // v56: tags
const open=allOpen.filter(v=>tagOf(v)===curTag);
const tagBar=`<div style="display:flex;justify-content:center;gap:.5rem;margin:.4rem 0 .6rem;flex-wrap:wrap">${TAGS.map(t=>`<button class="btn ${curTag===t?'':'ghost'}" style="min-width:150px;font-size:1rem" onclick="window._wsSoTag='${t}';render()">${t==="Pending"?"⏳":t==="Hold"?"✋":"📦"} ${t} <span class="pill ${curTag===t?'p-gray':'p-gray'}" style="margin-left:.3rem">${allOpen.filter(v=>tagOf(v)===t).length}</span></button>`).join("")}</div>`;
return `<div class="card"><div class="section-h"><h3>📝 Sales Orders (${open.length})</h3><div class="ln"></div><button class="btn" onclick="wsOpenVoucher('HOLD')">＋ New Sales Order</button></div>
<div class="muted">Sales Order = order mila, maal roka — stock mein minus, par dealer ke ledger mein NAHI. Maal final ho to "→ Sale Challan" banao, tab ledger mein aayega aur Pending Dispatch mein chala jayega.</div></div>
${tagBar}
${open.length? `<div class="tbl-wrap"><table><tr><th>V.No</th><th>Date</th><th>Party</th><th>Items</th><th>Delivery</th><th>Tag</th><th>Comments</th><th class="r">Value</th><th></th></tr>
${open.map(v=>`<tr><td><b>${esc(v.vno)}</b>${v.src_est?`<div style="font-size:.7rem">🏪 ${esc(v.src_est)}<br>${esc(v.customer_name||"")}</div>`:""}<div class="muted" style="font-size:.68rem">👤 ${esc(v.created_by||"")}</div></td><td>${fmtDate(v.vdate)}</td><td><b>${esc(v.party_name)}</b></td><td class="muted" style="font-size:.75rem;max-width:260px">${wsSoItemsCell(v)}</td><td>${wsDtypePill(v.delivery_type)}</td><td><select style="padding:.25rem .3rem;font-size:.8rem;width:auto" onchange="wsSoTagSet('${v.vno}',this.value)">${TAGS.map(t=>`<option ${tagOf(v)===t?'selected':''}>${t}</option>`).join("")}</select></td><td class="muted" style="font-size:.78rem;max-width:200px">${esc(v.notes||"")}${v.src_est&&v.delivery_address?`<div>📍 ${esc(v.delivery_address)}${v.delivery_phone?" · 📞 "+esc(v.delivery_phone):""}</div>`:""}</td><td class="r">${v.src_est?`<b>${money((v.items||[]).reduce((a,i)=>a+num(i.qty)*num(i.retail_price),0)-num(v.retail_discount))}</b><div class="muted" style="font-size:.68rem">customer rate${num(v.retail_discount)?" · disc "+money(v.retail_discount):""}</div>`:money(v.grand_total)}</td>
<td style="white-space:nowrap"><button class="btn small ghost" title="Dealer ko bhejne ke liye order confirmation message" onclick="wsSoCopyMsg('${v.vno}')">📋 Copy msg</button> <button class="btn small" onclick="wsHoldToSale('${v.vno}')">→ Sale Challan</button>
${wsCanEditV(v)?`<button class="btn small dark" onclick="wsOpenVoucher('HOLD', wsVouchers('HOLD').find(x=>x.vno==='${v.vno}'), {edit:true})">✎ Edit</button>`:""}
<button class="btn small ghost" onclick="wsViewVoucher('${v.vno}')">View</button>
<button class="btn small danger ghost" onclick="wsCancelV('${v.vno}')">✖</button></td></tr>`).join("")}</table></div>`
: `<div class="card empty">"${esc(curTag)}" tag mein koi sales order nahi.</div>`}`;
}
function wsSoItemsCell(v){ // v74: pehle 2 items + "+N more" (click → poori list wahin khul jaati hai)
const its=(v.items||[]); const line=i=>`<div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis"><b>${esc(i.item_name)}</b> <span class="muted">×${qn(i.qty)}${i.narration?" · <i>"+esc(i.narration)+"</i>":""}</span></div>`;
if(its.length<=3) return its.map(line).join("");
const id="soi-"+String(v.vno).replace(/\W/g,"");
return `<div id="${id}">${its.slice(0,2).map(line).join("")}<a href="javascript:void 0" style="font-size:.78rem;font-weight:700" onclick="event.stopPropagation();this.parentNode.innerHTML=this.parentNode.dataset.full;">… +${its.length-2} more items</a></div>`.replace(`<div id="${id}">`,`<div id="${id}" data-full="${esc(its.map(line).join(""))}">`);
}
function wsTomorrowStr(){ const d=new Date(todayStr()+"T00:00:00"); d.setDate(d.getDate()+1); const z=n=>String(n).padStart(2,"0"); return d.getFullYear()+"-"+z(d.getMonth()+1)+"-"+z(d.getDate()); }
function wsSoAnyDate(){ return /dispatch|crm/i.test(String((window.USER||{}).Role||"")); } // v109: Dispatch Manager / CRM → Sales Order kisi bhi date ka edit
function wsDateAttr(T){ return (isAdmin() || (T==="HOLD" && wsSoAnyDate() && window._wsEditVno))? "" : `min="${todayStr()}" max="${wsTomorrowStr()}"`; } // v75: non-admin sirf aaj/kal
function wsCanEditV(v){ return isAdmin() || (v&&v.vtype==="HOLD"&&wsSoAnyDate()) || (v&&v.vtype==="PURCHASE"&&/purchase/i.test(String((window.USER||{}).Role||""))) /* v123: PM purchase any date */ || String((v&&v.vdate)||"").slice(0,10) >= todayStr(); } // v75: purani date edit sirf Admin
function wsDtypePill(t){ t=String(t||""); if(!t) return '<span class="muted">—</span>'; const m=/pick|self/i.test(t)?["Self Pickup","p-warn"]:/hold/i.test(t)?["Hold","p-bad"]:["Delivery","p-ok"]; return `<span class="pill ${m[1]}" style="font-size:.68rem">${m[0]}</span>`; }
function wsSoMsgText(v){ // v59: dealer ko order confirmation
const lines=(v.items||[]).map(i=>`${i.item_name} - ${num(i.qty)} ${i.unit||"Box"}${i.narration?" ("+i.narration+")":""}`).join("\n");
return `We have got following order from you. Please Note:\n\n${lines}\n\nPls verify.\nThanks`;
}
async function wsSoCopyMsg(vno){
const v=((WS&&WS.vouchers)||[]).find(x=>x.vno===vno); if(!v){ wsVEnsure(vno).then(x=>{ if(x) wsSoCopyMsg(vno); }); return; }
const txt=wsSoMsgText(v); let ok=false; try{ await navigator.clipboard.writeText(txt); ok=true; }catch(e){}
if(ok) toast("Message copy ho gaya ✓ — WhatsApp par paste karo");
const p=wsPartyByCode(v.party_code)||{}; const ph=String(v.customer_phone||p.phone||"").replace(/\D/g,""); const wa=ph? "https://wa.me/"+(ph.length===10?"91"+ph:ph)+"?text="+encodeURIComponent(txt) : "https://wa.me/?text="+encodeURIComponent(txt);
openModal("📋 Order message — "+vno+" · "+esc(v.party_name), `<textarea id="so-msg" style="width:100%;height:220px;font-family:inherit;font-size:.9rem">${esc(txt)}</textarea>
<div style="margin-top:.6rem"><button class="btn" onclick="(function(){var t=document.getElementById('so-msg');t.select();try{document.execCommand('copy');}catch(e){} try{navigator.clipboard.writeText(t.value);}catch(e){} toast('Copied ✓');})()">📋 Copy</button> <a class="btn ghost" target="_blank" href="${wa}">WhatsApp mein kholo</a> <button class="btn ghost" onclick="closeModal()">Close</button></div>`);
}
async function wsSoTagSet(vno, tag){ // v56
busy(true,"…"); try{ await gsRun("wsSoTag",[vno, tag]); const v=((WS&&WS.vouchers)||[]).find(x=>x.vno===vno); if(v) v.so_tag=tag; busy(false); toast(vno+" → "+tag); render(); }catch(e){ busy(false); toast(e.message); render(); }
}

function wsHoldToSale(vno){
const v=((WS&&WS.vouchers)||[]).find(x=>x.vno===vno); if(!v){ wsVEnsure(vno).then(x=>{ if(x) wsHoldToSale(vno); }); return; }
window._wsTab="sale"; wsSaleEditStart(v, {hold:v.vno});
render();
}

/* ============================ DISPATCH ============================ */
function wsAutoPersons(){ try{ return (DB.AutoPersons||[]).filter(a=>a&&a.Name).map(a=>({name:a.Name, phone:a.DriverNumber||a.Phone||""})); }catch(e){ return []; } }
function wsDispatchModal(vno){
const v=((WS&&WS.vouchers)||[]).find(x=>x.vno===vno); if(!v){ wsVEnsure(vno).then(x=>{ if(x) wsDispatchModal(vno); }); return; }
const autos=wsAutoPersons();
openModal("🚚 Update Dispatch — "+vno, `
<div class="rowline"><span>Dealer</span><b>${esc(v.party_name)}</b></div>
<div class="rowline"><span>Items</span><b>${(v.items||[]).reduce((a,i)=>a+num(i.qty),0)} ${(v.items||[])[0]?esc((v.items||[])[0].unit||"Box"):""}</b></div>
<div class="form-grid" style="margin-top:.5rem">
<div class="full"><label>Dispatch status <span class="req">*</span></label><select id="wsd-st">
<option value="Partially Dispatched" ${v.dispatch_status==="Partially Dispatched"?"selected":""}>Partially Dispatched</option>
<option value="Dispatched" ${v.dispatch_status==="Dispatched"?"selected":""}>Fully Dispatched</option>
<option value="">Pending (wapas)</option></select></div>
<div class="full"><label>Auto person</label><select id="wsd-auto">${'<option value="">— select —</option>'+autos.map(a=>`<option value="${esc(a.name)}" ${v.auto_person===a.name?"selected":""}>${esc(a.name)}${a.phone?" · "+esc(a.phone):""}</option>`).join("")}</select>
${autos.length?'':'<div class="muted" style="color:var(--bad)">Auto Persons master khaali hai — Retail → Auto Persons mein add karo.</div>'}</div>
<div class="full"><label>Notes</label><input id="wsd-notes" value="${esc(v.dispatch_notes||'')}" placeholder="jaise: 2 item kal jayenge"></div>
</div>
<div style="margin-top:.8rem"><button class="btn" onclick="wsSaveDispatch('${vno}')">Save</button></div>`);
}
async function wsSaveDispatch(vno){
if(!saveOnce("wsd")) return;
busy(true,"Saving dispatch…");
try{
await gsRun("wsDispatch",[vno, $("wsd-st").value, $("wsd-auto").value, $("wsd-notes").value]);
busy(false); closeModal(); toast("Dispatch updated ✓");
try{ alog("ws_dispatch", vno+" "+$("wsd-st").value); }catch(_e){}
await wsReload();
}catch(e){ busy(false); toast(e.message); }
saveDone("wsd");
}
function wsPending(){
const F=window._wsPendF=window._wsPendF||{from:"2000-01-01",to:"2099-12-31"};
const fs=window._wsDispF||"pending"; // pending | partial | full | all
wsEnsureRange("_wsPendF","SALE"); // v107
let list=wsVouchers("SALE").filter(v=>v.status==="Active" && wsInRange(v,"_wsPendF"));
if(fs==="pending") list=list.filter(v=>!v.dispatch_status || v.dispatch_status==="");
else if(fs==="partial") list=list.filter(v=>v.dispatch_status==="Partially Dispatched");
else if(fs==="full") list=list.filter(v=>v.dispatch_status==="Dispatched");
list=list.sort((a,b)=>a.vdate<b.vdate?-1:1);
const cnt=st=>wsVouchers("SALE").filter(v=>v.status==="Active" && wsInRange(v,"_wsPendF") && (st==="pending"?(!v.dispatch_status):st==="partial"?v.dispatch_status==="Partially Dispatched":st==="full"?v.dispatch_status==="Dispatched":true)).length;
const TABS=[["pending","⏳ Pending ("+cnt("pending")+")"],["partial","◑ Partially ("+cnt("partial")+")"],["full","✓ Fully ("+cnt("full")+")"],["all","All ("+cnt("all")+")"]];
return `<div class="card"><div class="section-h"><h3>🚚 Dispatch Status (${list.length})</h3><div class="ln"></div></div>
<div class="muted">Maal jaate waqt "Update" se Partially / Fully + auto person set karo.</div>
${wsDateFilterBar("_wsPendF")}
<div class="toolbar" style="flex-wrap:wrap">${TABS.map(x=>`<button class="btn small ${fs===x[0]?'':'ghost'}" onclick="window._wsDispF='${x[0]}';render()">${x[1]}</button>`).join("")}</div>
<div class="tbl-wrap"><table><tr><th>V.No</th><th>Date</th><th>Dealer</th><th class="r">Qty</th><th class="r">G.Total</th><th>Status</th><th>Auto</th><th></th></tr>
${list.map(v=>{let tq=0;(v.items||[]).forEach(i=>tq+=num(i.qty)); return `<tr><td><b>${esc(v.vno)}</b><div class="muted" style="font-size:.68rem">👤 ${esc(v.created_by||"")}</div></td><td>${fmtDate(v.vdate)}</td><td>${esc(v.party_name)}${v.src_est?`<div style="font-size:.7rem">🏪 ${esc(v.customer_name||"")} · ${esc(v.src_est)}</div>`:""}</td><td class="r">${tq}</td><td class="r"><b>${money(v.grand_total)}</b></td>
<td>${v.dispatch_status==="Dispatched"?'<span class="pill p-ok">✓ Fully</span>':v.dispatch_status==="Partially Dispatched"?'<span class="pill p-warn">◑ Partial</span>':'<span class="pill p-bad">⏳ Pending</span>'}</td><td>${esc(v.auto_person||"—")}</td>
<td style="white-space:nowrap"><button class="btn small" style="background:var(--ok)" onclick="wsDispatchModal('${v.vno}')">🚚 Update</button>
<button class="btn small ghost" onclick="window._wsTab='sale';window._wsS={mode:'sheet',idx:wsVouchers('SALE').findIndex(x=>x.vno==='${v.vno}')};render()">View</button></td></tr>`;}).join("")||'<tr><td colspan="8" class="muted">Is filter mein koi nahi.</td></tr>'}
</table></div></div>`;
}
/* ============================ STOCK (Busy-style: Category → Items → Item Ledger) ============================ */
function wsOpeningOf(item){ return ((WS&&WS.stock)||[]).filter(s=>s.item_code===item).reduce((a,s)=>a+num(s.opening_qty),0); }
/* v119: staff lite stock view — WS ko lite data se bharo (in users ke paas wholesale WS waise bhi nahi hota) */
function wsIsLite(){ return !!(window.WS && WS.lite); }
async function wsLiteLoadData(force){ if(window.WS && WS.lite && !force) return; busy(true,"Stock…"); try{ window.WS=await gsRun("estWsStockLite",[]); wsSortMasters(); }catch(e){ toast(e.message); } busy(false); render(); }
function vWsStockLite(){ if(!window.WS || !WS.lite){ wsLiteLoadData(); return `<div class="card muted">Stock load ho raha hai…</div>`; }
return `<div class="toolbar" style="margin-bottom:.4rem"><button class="btn small ghost" onclick="wsLiteLoadData(true)">⟳ Reload</button><span class="muted" style="font-size:.76rem;align-self:center">Wholesale godown stock — batchwise closing</span></div>${wsStockView()}`; }
function wsLiteBatches(code){ const i=wsItemByCode(code)||{}; const rows=((WS&&WS.stock)||[]).filter(s=>s.item_code===code && num(s.qty)!==0).sort((a,b)=>wsNatCmp(a.batch||"",b.batch||"")); const tot=rows.reduce((a,s)=>a+num(s.qty),0); const whN=w=>((WS.whs||[]).find(x=>x.code===w)||{}).name||w; const multi=new Set(rows.map(r=>r.warehouse_code)).size>1;
openModal(i.name||code, `${i.photo_url?`<img src="${esc(i.photo_url)}" style="max-width:100%;max-height:40vh;border-radius:8px;display:block;margin:0 auto .5rem">`:""}<div class="muted">${esc(wsCatName(i.category_code))}${i.dead?' · <span class="pill p-bad" style="font-size:.6rem">DEAD</span>':''}</div>
<div class="tbl-wrap" style="margin-top:.5rem"><table><tr><th>Batch</th>${multi?'<th>Godown</th>':''}<th class="r">Closing</th></tr>${rows.map(r=>`<tr><td>${esc(r.batch||"(no batch)")}</td>${multi?`<td class="muted">${esc(whN(r.warehouse_code))}</td>`:''}<td class="r"><b>${q2(r.qty)}</b></td></tr>`).join("")||`<tr><td colspan="3" class="muted">Stock nahi</td></tr>`}<tr style="border-top:2px solid var(--brand)"><td><b>TOTAL</b></td>${multi?'<td></td>':''}<td class="r"><b>${q2(tot)} ${esc(i.unit||"Box")}</b></td></tr></table></div>
<div style="margin-top:.6rem">${i.photo_url?`<button class="btn small dark" onclick="closeModal();wsPicShare(['${code}'])">📤 Share photo</button>`:""}</div>`); }
function wsStockView(){
const cat=window._wsCat||"", item=window._wsStItem||"";
if(item){ if(wsIsLite()){ window._wsStItem=""; setTimeout(()=>wsLiteBatches(item),0); } else return wsItemLedgerPage(item); }
if(cat){
const q=(window._wsStQ||"").toLowerCase();
const items=wsItems().filter(i=>i.category_code===cat && (!q || (i.name+" "+i.code).toLowerCase().includes(q)));
let tO=0,tC=0;
const rows=items.map(i=>{ const o=wsOpeningOf(i.code), c=wsStockOf(i.code); tO+=o; tC+=c;
return `<tr class="click" onclick="window._wsStItem='${i.code}';render()"><td>${wsPicBtn(i)}</td><td><b>${esc(i.name)}</b>${i.dead?' <span class="pill p-bad" style="font-size:.6rem">DEAD</span>':''}</td>${wsIsLite()?'':`<td class="r">${i.sp1==null?"—":money(i.sp1)}${i.sp2!=null?' / '+money(i.sp2):''}</td>`}<td>${esc(i.code)}</td>${wsIsLite()?'':`<td class="r">${o?q2(o):""}</td>`}<td class="r" style="${c<0?'color:var(--bad)':''}"><b>${q2(c)}</b></td></tr>`; }).join("");
const nPic=items.filter(i=>i.photo_url).length;
return `<button class="btn small ghost" onclick="window._wsCat='';window._wsStQ='';render()">← Categories</button>
<div class="card" style="margin-top:.5rem">
<div class="section-h"><h3 style="color:var(--bad)">${esc(wsCatName(cat))}</h3><div class="ln"></div>
<input id="ws-stq" placeholder="Search here…" value="${esc(window._wsStQ||'')}" oninput="window._wsStQ=this.value;window._refocusId=this.id;render()" style="max-width:240px">
${nPic?`<button class="btn small dark" title="Is category ke sab items ki photos (naam ke saath) WhatsApp par" onclick="wsPicShare(${JSON.stringify(items.filter(i=>i.photo_url).map(i=>i.code)).replace(/"/g,'&quot;')},'${esc(wsCatName(cat))}')">📷 Share all pics (${nPic})</button>`:''}
<button class="btn small" title="Catalog PDF — photo + naam (+ qty agar chaho)" onclick="wsCatPdfAsk('${cat}')">📄 Share PDF</button></div>
<div class="tbl-wrap"><table><tr><th></th><th>Item Name</th>${wsIsLite()?'':'<th class="r">Sale Rate (P1/P2)</th>'}<th>Itemcode</th>${wsIsLite()?'':'<th class="r">Opening</th>'}<th class="r">Closing</th></tr>
${rows||'<tr><td colspan="6" class="muted">Koi item nahi.</td></tr>'}
<tr style="border-top:2px solid var(--brand)"><td></td><td><b>TOTAL (${items.length} items)</b></td>${wsIsLite()?'':'<td></td>'}<td></td>${wsIsLite()?'':`<td class="r"><b>${tO}</b></td>`}<td class="r"><b>${tC}</b></td></tr>
</table></div></div>`;
}
let gO=0,gC=0;
const catRows=wsCats().map(c=>{
const its=wsItems().filter(i=>i.category_code===c.code);
const o=its.reduce((a,i)=>a+wsOpeningOf(i.code),0), q=its.reduce((a,i)=>a+wsStockOf(i.code),0);
gO+=o; gC+=q;
const pc=its.filter(i=>i.photo_url).map(i=>i.code);
return `<tr class="click" onclick="window._wsCat='${c.code}';render()"><td><b>${esc(c.name)}</b></td><td class="muted" style="white-space:nowrap">${its.length} items ${pc.length?`<button class="btn small ghost" style="padding:.1rem .4rem" title="Sab photos share" onclick="event.stopPropagation();wsPicShare(${JSON.stringify(pc).replace(/"/g,'&quot;')},'${esc(c.name)}')">📷 ${pc.length}</button>`:''} <button class="btn small ghost" style="padding:.1rem .4rem" title="Category ka catalog PDF (photo + naam, qty optional)" onclick="event.stopPropagation();wsCatPdfAsk('${c.code}')">📄 PDF</button></td><td class="r">${o?q2(o):""}</td><td class="r"><b>${q2(q)}</b></td></tr>`;
}).join("");
const gq=(window._wsStGlobalQ||"").trim().toLowerCase();
if(gq.length>=1){
const hits=wsItems().filter(i=>(i.name+" "+i.code).toLowerCase().includes(gq)).slice(0,200);
return `<div class="card"><div class="section-h"><h3>🔍 Stock search</h3><div class="ln"></div>
<input id="ws-gstq" autocomplete="off" placeholder="Item ke kuch akshar…" value="${esc(window._wsStGlobalQ||'')}" oninput="window._wsStGlobalQ=this.value;window._refocusId=this.id;render()" style="max-width:260px">
<button class="btn small ghost" onclick="window._wsStGlobalQ='';render()">✖</button></div>
<div class="tbl-wrap"><table><tr><th></th><th>Item Name</th><th>Category</th><th>Itemcode</th><th class="r">Closing</th></tr>
${hits.map(i=>{const c=wsStockOf(i.code); return `<tr class="click" onclick="window._wsCat='';window._wsStItem='${i.code}';render()"><td>${wsPicBtn(i)}</td><td><b>${esc(i.name)}</b></td><td class="muted">${esc(wsCatName(i.category_code))}</td><td>${esc(i.code)}</td><td class="r" style="${c<0?'color:var(--bad)':''}"><b>${q2(c)}</b></td></tr>`;}).join("")||'<tr><td colspan="4" class="muted">Koi item nahi mila.</td></tr>'}
</table></div></div>`;
}
window._wsPicTotal=null;
return `<div class="card"><div class="section-h"><h3>🗃 Stock Ledger — category chuno</h3><div class="ln"></div>
<input id="ws-gstq" autocomplete="off" placeholder="🔍 Item search (kuch akshar)…" value="" oninput="window._wsStGlobalQ=this.value;window._refocusId=this.id;render()" style="max-width:240px">
${wsIsLite()?'':'<button class="btn small" onclick="wsStockPDF()">⬇ Download PDF</button>'} <button class="btn small danger ghost" title="Dead stock list — category wise" onclick="wsDeadPdfAsk()">☠ Dead stock PDF (${wsItems().filter(i=>i.dead&&i.status!=="Inactive").length})</button>
${isAdmin()?'<button class="btn small ghost" onclick="wsOpenOpening()">＋ Opening stock</button>':''}</div>
<div class="tbl-wrap"><table><tr><th>Itemlist (Category)</th><th>Desc</th><th class="r">Opening Balance</th><th class="r">Closing Balance</th></tr>
${catRows||'<tr><td colspan="4" class="muted">Pehle Masters mein categories banao.</td></tr>'}
<tr style="border-top:2px solid var(--brand)"><td><b>TOTAL</b></td><td></td><td class="r"><b>${gO}</b></td><td class="r"><b>${gC}</b></td></tr>
</table></div></div>`;
}
/* ===== v98: share item photos (naam ke saath) on WhatsApp ===== */
function wsPicBtn(i){ // v108: thumbnail hi dikhao (click → bada + share); photo nahi → blank box (item.edit wale ke liye 📷 upload)
if(i.photo_url) return `<img src="${esc(i.photo_url)}" loading="lazy" title="${esc(i.name)} — click: bada / share" style="width:44px;height:44px;object-fit:cover;border-radius:5px;border:1px solid var(--line);display:block;cursor:zoom-in" onclick="event.stopPropagation();wsPhotoView('${i.code}')">`;
return `<div title="${wsRight("item.edit")?"Photo lagao":"Photo nahi"}" style="width:44px;height:44px;border-radius:5px;border:1px dashed var(--line);background:#F6F8FB;display:flex;align-items:center;justify-content:center;color:#B8C0CC;font-size:.9rem;${wsRight("item.edit")?"cursor:pointer":""}" onclick="event.stopPropagation();${wsRight("item.edit")?`wsPhotoPick('${i.code}')`:""}">${wsRight("item.edit")?"📷":""}</div>`; }
async function wsPicStamp(it){ // photo + neeche naam ki patti → JPEG File
const url=it.photo_url; const im=await new Promise((res,rej)=>{ const x=new Image(); x.crossOrigin="anonymous"; x.onload=()=>res(x); x.onerror=()=>rej(new Error("Photo load nahi hui: "+it.name)); x.src=url; });
const W=Math.min(1000, im.naturalWidth||1000), sc=W/(im.naturalWidth||W), H=Math.round((im.naturalHeight||W)*sc), band=Math.round(W*0.11);
const c=document.createElement("canvas"); c.width=W; c.height=H+band; const g=c.getContext("2d");
g.fillStyle="#fff"; g.fillRect(0,0,W,H+band); g.drawImage(im,0,0,W,H);
g.fillStyle="#0B1D33"; g.fillRect(0,H,W,band);
g.fillStyle="#fff"; g.textBaseline="middle"; let fs=Math.round(band*0.42); g.font="bold "+fs+"px Arial"; while(g.measureText(it.name).width>W-24 && fs>12){ fs-=2; g.font="bold "+fs+"px Arial"; }
g.fillText(it.name, 12, H+band*0.38);
g.font=Math.round(band*0.26)+"px Arial"; g.fillStyle="#DCE6F5"; g.fillText((wsCatName(it.category_code)||"")+(it.finish?" · "+it.finish:"")+"   —  BSC Tiles", 12, H+band*0.76);
const blob=await new Promise(r=>c.toBlob(r,"image/jpeg",0.85));
return new File([blob], it.name.replace(/[\\\/:*?"<>|]+/g," ").trim()+".jpg", {type:"image/jpeg"}); }
async function wsPicShare(codes, label){
const items=codes.map(wsItemByCode).filter(i=>i&&i.photo_url); if(!items.length) return toast("Photo nahi hai.");
const canShare = !!(navigator.share && navigator.canShare && navigator.canShare({files:[new File([""],"x.jpg",{type:"image/jpeg"})]}));
const N=10; const batches=[]; for(let i=0;i<items.length;i+=N) batches.push(items.slice(i,i+N));
const title=label? label+" — "+items.length+" photos" : items[0].name;
openModal("📷 Share photos", `<div class="muted" style="font-size:.8rem"><b>${esc(title)}</b><br>Har photo par item ka naam chhapa hoga.</div>
${canShare?`<div style="margin-top:.6rem"><b>Phone se share (WhatsApp chuno):</b><div style="display:flex;gap:.4rem;flex-wrap:wrap;margin-top:.3rem">${batches.map((b,ix)=>`<button class="btn small" id="ws-pic-b${ix}" onclick="wsPicShareBatch(${ix})">📤 ${batches.length>1?`Batch ${ix+1} (${ix*N+1}–${ix*N+b.length})`:'Share'}</button>`).join("")}</div>${batches.length>1?'<div class="muted" style="font-size:.75rem;margin-top:.2rem">WhatsApp ek baar mein 10 photos leta hai — har batch alag se bhejo (same chat chun lena).</div>':''}</div>`:''}
<div style="margin-top:.8rem"><b>Ziva se WhatsApp par bhejo:</b><div style="display:flex;gap:.4rem;align-items:center;flex-wrap:wrap;margin-top:.3rem"><input id="ws-pic-ph" placeholder="Number (khaali = aapka apna)" style="max-width:220px"> <button class="btn small dark" onclick="wsPicSendZiva()">📲 Bhejo (${items.length})</button></div>
<div class="muted" style="font-size:.75rem;margin-top:.2rem">Apne number par lekar dealer ko forward karo. Dealer ke number par seedha tabhi jaayega jab usne Ziva ko pichhle 24 ghante mein message kiya ho.</div></div>
${!canShare?'':''}<div style="margin-top:.8rem"><button class="btn small ghost" onclick="wsPicDownload()">⬇ Download (${items.length})</button></div>`);
window._wsPicSel={items,batches}; }
async function wsPicShareBatch(ix){ const b=(window._wsPicSel||{}).batches[ix]; if(!b) return; busy(true,"Photos taiyaar…");
try{ const files=[]; for(const it of b) files.push(await wsPicStamp(it)); busy(false);
 await navigator.share({files, title:"BSC Tiles", text:b.map(i=>i.name).join("\n")}); const btn=$("ws-pic-b"+ix); if(btn){ btn.textContent="✓ "+btn.textContent.replace(/^📤 /,""); btn.classList.add("ghost"); } }
catch(e){ busy(false); if(!/abort|cancel/i.test(e.message)) toast(e.message); } }
async function wsPicSendZiva(){ const sel=window._wsPicSel||{}; const ph=($("ws-pic-ph")||{}).value||""; busy(true,"Ziva bhej rahi hai…");
try{ const r=await gsRun("wsPicSend",[sel.items.map(i=>i.code), ph]); busy(false); toast("✓ "+r.sent+" photos bheji"+(r.skipped?" · "+r.skipped+" skip":"")+(r.err&&r.sent?" · kuch fail: "+r.err:"")); if(r.sent) closeModal(); }catch(e){ busy(false); toast(e.message); } }
async function wsPicDownload(){ const sel=window._wsPicSel||{}; busy(true,"Photos taiyaar…");
try{ for(const it of sel.items){ const f=await wsPicStamp(it); const a=document.createElement("a"); a.href=URL.createObjectURL(f); a.download=f.name; document.body.appendChild(a); a.click(); a.remove(); await new Promise(r=>setTimeout(r,250)); } busy(false); }catch(e){ busy(false); toast(e.message); } }
/* ===== v110: category catalog PDF (photo + name ± qty) → share/download ===== */
function loadJsPDF(){ return new Promise((res,rej)=>{ if(window.jspdf&&window.jspdf.jsPDF) return res(); const s=document.createElement("script"); s.src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"; s.onload=()=>res(); s.onerror=()=>rej(new Error("PDF library load nahi hui (internet?)")); document.head.appendChild(s); }); }
function wsCatPdfAsk(cat){ const items=wsItems().filter(i=>i.category_code===cat&&i.status!=="Inactive").sort((a,b)=>wsNatCmp(a.name,b.name)); if(!items.length) return toast("Is category mein item nahi.");
openModal("📄 "+wsCatName(cat)+" — catalog PDF", `<div class="muted" style="font-size:.85rem">${items.length} items · ${items.filter(i=>i.photo_url).length} photos ke saath</div>
<div style="display:flex;flex-direction:column;gap:.5rem;margin-top:.8rem">
<button class="btn" onclick="wsCatPdf('${cat}',false)">🖼 Without qty — sirf photo + naam (dealer ko bhejne ke liye)</button>
<button class="btn dark" onclick="wsCatPdf('${cat}',true)">📦 With qty — photo + naam + closing stock</button>
<label class="rad" style="margin-top:.2rem"><input type="checkbox" id="wscp-np" style="width:auto"> Bina photo wale items bhi shamil karo</label>
<label class="rad"><input type="checkbox" id="wscp-zero" style="width:auto"> Stock 0 wale bhi shamil karo</label></div>`); }
async function wsCatPdf(cat, withQty){
const incNoPhoto=!!($("wscp-np")||{}).checked, incZero=!!($("wscp-zero")||{}).checked;
let items=wsItems().filter(i=>i.category_code===cat&&i.status!=="Inactive").sort((a,b)=>wsNatCmp(a.name,b.name));
if(!incNoPhoto) items=items.filter(i=>i.photo_url); if(!incZero) items=items.filter(i=>num(wsStockOf(i.code))>0);
if(!items.length){ return toast("Filter ke baad koi item nahi — options badlo."); }
busy(true,"PDF ban raha hai…"); try{ await loadJsPDF(); }catch(e){ busy(false); return toast(e.message); }
try{
const { jsPDF }=window.jspdf; const doc=new jsPDF({unit:"mm",format:"a4"}); const W=210, M=10, cols=3, gap=4, cw=(W-2*M-gap*(cols-1))/cols, ih=cw, rh=ih+14; let x=M, y=22, col=0, page=1;
const title=wsCatName(cat)+(withQty?" — Stock":" — Catalog"), sub=fmtDate(todayStr()); // v111.1: company name header se hataya
const head=()=>{ doc.setFillColor(11,29,51); doc.rect(0,0,W,16,"F"); doc.setTextColor(255,255,255); doc.setFont("helvetica","bold"); doc.setFontSize(13); doc.text(title,M,10); doc.setFont("helvetica","normal"); doc.setFontSize(8.5); doc.text(sub,W-M,10,{align:"right"}); doc.setTextColor(0,0,0); };
head();
const loadImg=u=>new Promise(r=>{ const im=new Image(); im.crossOrigin="anonymous"; im.onload=()=>r(im); im.onerror=()=>r(null); im.src=u; });
let n=0;
for(const it of items){
 if(y+rh>297-12){ doc.setFontSize(8); doc.setTextColor(120); doc.text("Page "+page,W/2,292,{align:"center"}); doc.addPage(); page++; head(); y=22; x=M; col=0; }
 busy(true,`PDF… ${++n}/${items.length}`);
 doc.setDrawColor(220); doc.setFillColor(248,249,251); doc.roundedRect(x,y,cw,rh,2,2,"FD");
 if(it.photo_url){ const im=await loadImg(it.photo_url); if(im){ try{ const c=document.createElement("canvas"); const s=Math.min(1,600/Math.max(im.naturalWidth,im.naturalHeight)); c.width=Math.round(im.naturalWidth*s); c.height=Math.round(im.naturalHeight*s); c.getContext("2d").drawImage(im,0,0,c.width,c.height); const d=c.toDataURL("image/jpeg",0.82); const ar=c.width/c.height; let w=cw-4, h=w/ar; if(h>ih-4){ h=ih-4; w=h*ar; } doc.addImage(d,"JPEG",x+2+(cw-4-w)/2,y+2+(ih-4-h)/2,w,h); }catch(e){} } }
 else { doc.setFontSize(8); doc.setTextColor(170); doc.text("no photo",x+cw/2,y+ih/2,{align:"center"}); doc.setTextColor(0); }
 doc.setFont("helvetica","bold"); doc.setFontSize(9); const nm=doc.splitTextToSize(it.name, cw-4); doc.text(nm.slice(0,2), x+2, y+ih+4.5);
 if(withQty){ doc.setFont("helvetica","normal"); doc.setFontSize(8.5); doc.setTextColor(46,110,60); doc.text("Stock: "+q2(wsStockOf(it.code))+" "+(it.unit||"Box"), x+2, y+ih+12); doc.setTextColor(0); }
 col++; if(col>=cols){ col=0; x=M; y+=rh+gap; } else x+=cw+gap;
}
doc.setFontSize(8); doc.setTextColor(120); doc.text("Page "+page,W/2,292,{align:"center"});
const fname=(wsCatName(cat)+(withQty?"-stock":"-catalog")).replace(/[^\w\-]+/g,"_")+"-"+todayStr()+".pdf"; const blob=doc.output("blob"); const file=new File([blob], fname, {type:"application/pdf"});
busy(false); closeModal();
if(navigator.share && navigator.canShare && navigator.canShare({files:[file]})){ try{ await navigator.share({files:[file], title:title}); return; }catch(e){ if(/abort|cancel/i.test(e.message)) return; } }
const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=fname; document.body.appendChild(a); a.click(); a.remove(); toast("PDF download ✓ ("+items.length+" items)");
}catch(e){ busy(false); toast("PDF fail: "+e.message); } }
/* ===== v117: DEAD STOCK PDF — category wise; with photo (grid) / without photo (table) ===== */
function wsSizeOf(i){ const m=String(wsCatName(i.category_code)+" "+i.name).match(/(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+(?:\.\d+)?)/); return m? (m[1]+"X"+m[2]).toUpperCase() : "—"; }
function wsDeadPool(){ return wsItems().filter(i=>i.dead&&i.status!=="Inactive"); }
function wsDeadFiltered(){ const F=window._wsdp||{}; const minQ=F.minq==null?0.01:num(F.minq); const sz=F.sizes||[], ct=F.cats||[];
return wsDeadPool().filter(i=>num(wsStockOf(i.code))>=minQ && (!sz.length||sz.includes(wsSizeOf(i))) && (!ct.length||ct.includes(i.category_code)) && (!F.photoOnly||i.photo_url)); }
function wsDeadPdfAsk(){ const pool=wsDeadPool(); if(!pool.length) return toast("Koi item dead tag nahi hai (Item Master → ☠).");
window._wsdp=window._wsdp||{minq:0.01,sizes:[],cats:[],sort:"name"}; const F=window._wsdp; const sizes=[...new Set(pool.map(wsSizeOf))].sort(wsNatCmp); const cats=[...new Set(pool.map(i=>i.category_code))].sort((a,b)=>wsNatCmp(wsCatName(a),wsCatName(b)));
const sel=wsDeadFiltered(); const chip=(on,label,fn)=>`<button class="btn small ${on?'':'ghost'}" style="padding:.1rem .5rem" onclick="${fn}">${esc(label)}</button>`;
openModal("☠ Dead stock PDF", `<div class="muted" style="font-size:.85rem">${pool.length} dead items · filter ke baad <b>${sel.length}</b> items · ${q2(sel.reduce((s,i)=>s+num(wsStockOf(i.code)),0))} box</div>
<div class="section-h" style="margin-top:.6rem"><h3>Filters</h3><div class="ln"></div></div>
<div class="form-grid"><div><label>Qty is se kam mat dikhao</label><input type="number" step="any" min="0" value="${F.minq==null?0.01:F.minq}" onchange="window._wsdp.minq=this.value;wsDeadPdfAsk()" title="0 = stock 0 wale bhi; 0.01 = sirf in-stock; 10 = 10+ box wale"><div class="muted" style="font-size:.7rem">0 = sab (0 stock bhi) · 0.01 = sirf in-stock · 10 = 10+ box</div></div>
<div><label>Sort</label><select onchange="window._wsdp.sort=this.value;wsDeadPdfAsk()"><option value="name" ${F.sort==="name"?'selected':''}>Naam A–Z</option><option value="qty" ${F.sort==="qty"?'selected':''}>Qty high → low</option></select></div>
<div class="full"><label>Size <span class="muted" style="font-weight:400">(kuch bhi select nahi = sab)</span></label><div style="display:flex;gap:.3rem;flex-wrap:wrap">${sizes.map(z=>chip(F.sizes.includes(z), z+" ("+pool.filter(i=>wsSizeOf(i)===z).length+")", `wsDeadTog('sizes','${z}')`)).join("")}</div></div>
<div class="full"><label>Category <span class="muted" style="font-weight:400">(kuch bhi select nahi = sab)</span></label><div style="display:flex;gap:.3rem;flex-wrap:wrap;max-height:120px;overflow:auto">${cats.map(c=>chip(F.cats.includes(c), wsCatName(c)+" ("+pool.filter(i=>i.category_code===c).length+")", `wsDeadTog('cats','${c}')`)).join("")}</div></div>
<div class="full"><label class="rad" style="margin:0"><input type="checkbox" ${F.photoOnly?'checked':''} onchange="window._wsdp.photoOnly=this.checked;wsDeadPdfAsk()" style="width:auto"> Sirf photo wale items</label></div></div>
<div style="display:flex;flex-direction:column;gap:.5rem;margin-top:.8rem"><button class="btn" ${sel.length?'':'disabled'} onclick="wsDeadPdf(false)">📋 Without photo — category → item name + qty (table)</button><button class="btn dark" ${sel.length?'':'disabled'} onclick="wsDeadPdf(true)">🖼 With photo — category → photo + item name + qty</button></div>`); }
function wsDeadTog(k,v){ const a=window._wsdp[k]; const i=a.indexOf(v); if(i>=0) a.splice(i,1); else a.push(v); wsDeadPdfAsk(); }
async function wsDeadPdf(withPhoto){
let items=wsDeadFiltered(); const F=window._wsdp||{}; if(!items.length){ return toast("Filter ke baad koi item nahi."); }
busy(true,"PDF…"); try{ await loadJsPDF(); }catch(e){ busy(false); return toast(e.message); }
try{
const { jsPDF }=window.jspdf; const doc=new jsPDF({unit:"mm",format:"a4"}); const W=210, M=10; let y=22, page=1;
const byCat={}; items.forEach(i=>{ (byCat[i.category_code]=byCat[i.category_code]||[]).push(i); }); const cats=Object.keys(byCat).sort((a,b)=>wsNatCmp(wsCatName(a),wsCatName(b)));
const totBx=items.reduce((s,i)=>s+num(wsStockOf(i.code)),0);
const head=()=>{ doc.setFillColor(140,30,30); doc.rect(0,0,W,16,"F"); doc.setTextColor(255,255,255); doc.setFont("helvetica","bold"); doc.setFontSize(13); doc.text("DEAD STOCK — "+items.length+" items · "+q2(totBx)+" box",M,10); doc.setFont("helvetica","normal"); doc.setFontSize(8.5); doc.text(fmtDate(todayStr()),W-M,10,{align:"right"}); doc.setTextColor(0,0,0); };
const foot=()=>{ doc.setFontSize(8); doc.setTextColor(120); doc.text("Page "+page,W/2,292,{align:"center"}); doc.setTextColor(0); };
const newPage=()=>{ foot(); doc.addPage(); page++; head(); y=22; };
const catHead=(c,list)=>{ if(y>297-30) newPage(); doc.setFillColor(238,241,245); doc.rect(M,y,W-2*M,8,"F"); doc.setFont("helvetica","bold"); doc.setFontSize(10.5); doc.text(wsCatName(c)+"  ("+list.length+" items · "+q2(list.reduce((s,i)=>s+num(wsStockOf(i.code)),0))+" box)",M+2,y+5.5); y+=10; };
const loadImg=u=>new Promise(r=>{ const im=new Image(); im.crossOrigin="anonymous"; im.onload=()=>r(im); im.onerror=()=>r(null); im.src=u; });
head(); let n=0;
for(const c of cats){ const list=byCat[c].sort((a,b)=>F.sort==="qty"? num(wsStockOf(b.code))-num(wsStockOf(a.code)) : wsNatCmp(a.name,b.name)); catHead(c,list);
 if(!withPhoto){ doc.setFontSize(9); doc.setFont("helvetica","bold"); doc.text("Item",M+2,y+4); doc.text("Qty",W-M-2,y+4,{align:"right"}); doc.setFont("helvetica","normal"); y+=6;
  for(const it of list){ if(y>297-14){ newPage(); catHead(c,list); } doc.setDrawColor(230); doc.line(M,y+5.5,W-M,y+5.5); doc.text(String(it.name).slice(0,70),M+2,y+4); doc.text(q2(wsStockOf(it.code))+" "+(it.unit||"Box"),W-M-2,y+4,{align:"right"}); y+=7; }
  y+=4; }
 else { const cols=4, gap=3, cw=(W-2*M-gap*(cols-1))/cols, ih=cw, rh=ih+13; let x=M, col=0;
  for(const it of list){ if(col===0 && y+rh>297-12){ newPage(); catHead(c,list); } busy(true,`PDF… ${++n}/${items.length}`);
   doc.setDrawColor(220); doc.setFillColor(252,248,248); doc.roundedRect(x,y,cw,rh,2,2,"FD");
   if(it.photo_url){ const im=await loadImg(it.photo_url); if(im){ try{ const cv=document.createElement("canvas"); const sc=Math.min(1,500/Math.max(im.naturalWidth,im.naturalHeight)); cv.width=Math.round(im.naturalWidth*sc); cv.height=Math.round(im.naturalHeight*sc); cv.getContext("2d").drawImage(im,0,0,cv.width,cv.height); const d=cv.toDataURL("image/jpeg",0.8); const ar=cv.width/cv.height; let w=cw-4, h=w/ar; if(h>ih-4){ h=ih-4; w=h*ar; } doc.addImage(d,"JPEG",x+2+(cw-4-w)/2,y+2+(ih-4-h)/2,w,h); }catch(e){} } }
   else { doc.setFontSize(8); doc.setTextColor(170); doc.text("no photo",x+cw/2,y+ih/2,{align:"center"}); doc.setTextColor(0); }
   doc.setFont("helvetica","bold"); doc.setFontSize(8); doc.text(doc.splitTextToSize(it.name,cw-4).slice(0,1),x+2,y+ih+4); doc.setFont("helvetica","normal"); doc.setFontSize(8.5); doc.setTextColor(160,30,30); doc.text("Qty: "+q2(wsStockOf(it.code))+" "+(it.unit||"Box"),x+2,y+ih+10); doc.setTextColor(0);
   col++; if(col>=cols){ col=0; x=M; y+=rh+gap; } else x+=cw+gap; }
  if(col>0){ y+=rh+gap; } y+=3; }
}
foot();
const fname="dead-stock-"+(withPhoto?"photos-":"")+todayStr()+".pdf"; const blob=doc.output("blob"); const file=new File([blob],fname,{type:"application/pdf"});
busy(false); closeModal();
if(navigator.share && navigator.canShare && navigator.canShare({files:[file]})){ try{ await navigator.share({files:[file],title:"Dead stock"}); return; }catch(e){ if(/abort|cancel/i.test(e.message)) return; } }
const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=fname; document.body.appendChild(a); a.click(); a.remove(); toast("PDF ✓ ("+items.length+" items)");
}catch(e){ busy(false); toast("PDF fail: "+e.message); } }
/* v46: STOCK-IN-HAND PDF — Busy report format (category header, items, subtotal, grand total) */
function wsStockPDF(){
const f3=q2; // v51: 2 decimal
let grand=0, rows="";
wsCats().forEach(c=>{
const its=wsItems().filter(i=>i.category_code===c.code).sort((a,b)=>wsNatCmp(a.name,b.name));
if(!its.length) return;
let sub=0;
rows+=`<tr class="cat"><td></td><td>${esc(c.name)}</td><td></td></tr>`;
its.forEach(i=>{ const q=wsStockOf(i.code); sub+=q;
const bl=((WS&&WS.stock)||[]).filter(s=>s.item_code===i.code && num(s.qty)!==0); const multiWh=new Set(bl.map(b=>b.warehouse_code)).size>1; // v69: batchwise
const bt=bl.length? bl.map(b=>`${multiWh?esc(wsWhName(b.warehouse_code))+" · ":""}${esc(b.batch||"(no batch)")} = ${f3(b.qty)}`).join(" &nbsp;|&nbsp; ") : "";
rows+=`<tr><td>${esc(i.code)}</td><td>${esc(i.name)}${bt?`<div class="bt">${bt}</div>`:""}</td><td class="r">${f3(q)}</td></tr>`; });
grand+=sub;
rows+=`<tr class="sub"><td></td><td></td><td class="r">${f3(sub)}</td></tr>`;
});
const d=new Date(); const pad=n=>String(n).padStart(2,"0"); const asOn=pad(d.getDate())+"/"+pad(d.getMonth()+1)+"/"+d.getFullYear();
printHTML(`<!DOCTYPE html><html><head><title>Stock in Hand ${asOn}</title><style>
@page{size:A4 portrait;margin:12mm 10mm 14mm 10mm; @bottom-right{content:"Page " counter(page);font-size:9px;font-family:Arial}}
body{font-family:Arial,Helvetica,sans-serif;font-size:10px;color:#111;margin:0}
h1{text-align:center;font-size:14px;margin:0 0 2px} h2{text-align:center;font-size:12px;margin:6px 0 2px;letter-spacing:1px}
.meta{display:flex;justify-content:space-between;font-size:10px;margin:4px 0 6px}
table{width:100%;border-collapse:collapse} th,td{border:1px solid #333;padding:3px 5px;font-size:9.5px}
th{background:#eee;-webkit-print-color-adjust:exact;print-color-adjust:exact;text-align:center}
td.r{text-align:right;white-space:nowrap}
tr.cat td{font-weight:bold;font-size:11px;text-decoration:underline;padding-top:5px}
tr.sub td{font-weight:bold} .bt{font-size:8.5px;color:#333;margin-top:1px;font-weight:bold}
tr.grand td{font-weight:bold;font-size:11px;background:#f3f3f3;-webkit-print-color-adjust:exact;print-color-adjust:exact}
thead{display:table-header-group} tr{page-break-inside:avoid}
</style></head><body>
<h1>BANSAL SALES</h1><h2>STOCK-IN-HAND</h2>
<div class="meta"><span>Stock in Hand as on &nbsp; <b>${asOn}</b></span><span>Categories: ${wsCats().length} · Items: ${wsItems().length}</span></div>
<table><thead><tr><th style="width:16%">Itemcode</th><th>Item Name</th><th style="width:18%">Stock In Hand</th></tr></thead>
<tbody>${rows}
<tr class="grand"><td></td><td>GRAND TOTAL</td><td class="r">${f3(grand)}</td></tr></tbody></table>
</body></html>`, true);
}
function wsItemLedgerPage(code){
const it=wsItemByCode(code)||{};
if(window._wsLedgerFor!==code){ window._wsLedgerFor=code; window._wsLedgerRows=null;
gsRun("wsItemLedger",[code]).then(r=>{ window._wsLedgerRows=r; render(); }).catch(e=>{ toast(e.message); window._wsLedgerRows=[]; render(); });
}
const rows=window._wsLedgerRows;
const batches=((WS&&WS.stock)||[]).filter(s=>s.item_code===code && num(s.qty)!==0);
let body;
if(!rows) body='<div class="card empty">Ledger load ho raha hai…</div>';
else{
const opRows=rows.filter(r=>r.vtype==="OPENING");
const open=opRows.reduce((a,r)=>a+num(r.qty),0);
const mv=rows.filter(r=>r.vtype!=="OPENING");
window._wsLedgerOpen=open;
const opLines=opRows.map(r=>`<tr class="click" style="background:#F3F6FB;color:var(--mut);font-size:.8rem" onclick="wsViewVoucher('${r.vno}')"><td>${fmtDate(r.vdate)}</td><td>${esc(r.vno)}</td><td>${/^Batch split/.test(r.notes||"")?`⇄ Batch split${wsRight("stock.split")&&num(r.qty)<0?` <button class="btn small ghost" title="Split edit karo" onclick="event.stopPropagation();wsBatchSplitForm('${code}','${r.vno}')">✎</button>`:""}`:"Opening stock"}</td><td>${esc(wsWhName(r.warehouse_code))} · ${esc(r.batch||"—")}</td><td class="r">${q2(r.qty)}</td><td></td><td class="r">${num(r.price)?money(r.price):""}</td><td></td></tr>`).join("");
let bal=open, tIn=0, tOut=0;
const lines=mv.map(r=>{
const inn=num(r.delta)>0? num(r.delta):0, out=num(r.delta)<0? -num(r.delta):0;
tIn+=inn; tOut+=out; bal+=num(r.delta);
return `<tr class="click" onclick="wsViewVoucher('${r.vno}')" style="${r.vtype==='HOLD'?'background:#FFF3BF':''}"><td>${fmtDate(r.vdate)}</td><td>${esc(r.vno)}${r.vtype==='HOLD'?' <span class="pill p-warn" style="font-size:.6rem">HOLD</span>':''}</td><td>${esc(r.party_name||r.vtype)}</td><td class="muted">${esc(wsWhName(r.warehouse_code))} · ${esc(r.batch||"—")}</td><td class="r">${inn?q2(inn):""}</td><td class="r">${out?q2(out):""}</td><td class="r">${num(r.price)?money(r.price):""}</td><td class="r"><b>${q2(bal)}</b></td></tr>`;
}).join("");
body=`<div class="tbl-wrap"><table><tr><th>Date</th><th>Voucher</th><th>Party Name</th><th>WH · Batch</th><th class="r">Purc Qnty</th><th class="r">Sale Qnty</th><th class="r">Rate</th><th class="r">Balance</th></tr>
${opLines}
<tr style="background:var(--brand);color:#fff"><td colspan="4"><b>Opening Stock B/f</b></td><td class="r"><b>${q2(open)}</b></td><td></td><td></td><td class="r"><b>${q2(open)}</b></td></tr>
${lines}
<tr style="border-top:2px solid var(--brand)"><td colspan="4"><b>TOTAL</b></td><td class="r"><b>${q2(tIn+open)}</b></td><td class="r"><b>${q2(tOut)}</b></td><td></td><td class="r"><b>${q2(bal)}</b></td></tr>
</table></div>`;
}
return `<button class="btn small ghost" onclick="window._wsStItem='';window._wsLedgerFor='';render()">← Items</button> ${it.photo_url?`<img src="${esc(it.photo_url)}" style="width:34px;height:34px;object-fit:cover;border-radius:4px;vertical-align:middle;margin:0 .3rem;cursor:zoom-in" onclick="wsPhotoView('${code}')"> <button class="btn small dark" onclick="wsPicShare(['${code}'])">📷 Share photo</button>`:''}
<div class="card" style="margin-top:.5rem">
<div style="display:flex;justify-content:space-between;flex-wrap:wrap;border-bottom:2px solid var(--brand);padding-bottom:.4rem;margin-bottom:.5rem">
<b style="color:var(--bad);font-size:1.05rem">${esc(it.name||code)}</b>
<span class="muted">CATEGORY: <b>${esc(wsCatName(it.category_code))}</b> · ITEMCODE: <b>${esc(code)}</b> · Opening: <b>${rows?q2(window._wsLedgerOpen||0):"…"}</b> · Closing: <b>${q2(wsStockOf(code))}</b> ${window.poItemStatusBtn?poItemStatusBtn(code):""} ${wsRight("stock.split")&&batches.length?`<button class="btn small ghost" title="Stock ko batches mein todo" onclick="wsBatchSplitForm('${code}')">⇄ Batch split</button>`:""}</span>
</div>
${batches.length? `<div style="font-size:1rem;font-weight:700;margin-bottom:.6rem;line-height:1.7"><span class="muted" style="font-size:.78rem;font-weight:600">BATCHWISE STOCK:</span> ${batches.map(b=>`<span style="display:inline-block;background:var(--line);border-radius:6px;padding:.1rem .5rem;margin:.1rem .2rem 0 0">${esc(wsWhName(b.warehouse_code))} · ${esc(b.batch||"(no batch)")} = <span style="font-size:1.1rem">${q2(b.qty)}</span></span>`).join(" ")}</div>`:""}
${body}</div>`;
}
function wsBatchSplitForm(code, editVno){ // v66: Admin — existing stock ko batchwise todna · v68: edit
const it=wsItemByCode(code)||{};
const ov=editVno? ((WS&&WS.vouchers)||[]).find(v=>v.vno===editVno) : null;
if(editVno && !ov) return toast("Split voucher load nahi hua — refresh karke try karo.");
const from=ov? (ov.items||[]).find(i=>num(i.qty)<0) : null;
// stock lines: edit mein purane split ko undo karke dikhao (from batch mein wapas jod do)
let lines=((WS&&WS.stock)||[]).map(s=>Object.assign({},s)).filter(s=>s.item_code===code);
if(ov){ (ov.items||[]).forEach(i=>{ const l=lines.find(s=>s.warehouse_code===i.warehouse_code && (s.batch||"")===(i.batch||"")); if(l) l.qty=num(l.qty)-num(i.qty); else lines.push({item_code:code,warehouse_code:i.warehouse_code,batch:i.batch||"",qty:-num(i.qty)}); }); }
lines=lines.filter(s=>num(s.qty)>0);
if(!lines.length) return toast("Is item ka stock nahi hai.");
window._wsBS={code, edit:editVno||"", rows: ov? (ov.items||[]).filter(i=>num(i.qty)>0).map(i=>({batch:i.batch,qty:String(num(i.qty))})) : [{batch:"",qty:""},{batch:"",qty:""}]};
let selIdx=0; if(from){ const k=lines.findIndex(s=>s.warehouse_code===from.warehouse_code && (s.batch||"")===(from.batch||"")); if(k>=0) selIdx=k; }
const opts=lines.map((l,i)=>`<option value="${i}" ${i===selIdx?'selected':''}>${esc(wsWhName(l.warehouse_code))} · ${esc(l.batch||"(no batch)")} — ${q2(l.qty)}</option>`).join("");
window._wsBSLines=lines;
openModal((ov?"✎ Batch split edit "+editVno:"⇄ Batch split")+" — "+(it.name||code), `<div class="muted" style="font-size:.78rem">${ov?"Purana split cancel hoke naya banega — stock dobara purani batch se tootega. Agar nayi batch se sale ho chuki hai to utni qty se kam nahi kar sakte.":"Jis line se stock todna hai usko chuno, fir nayi batches aur unki qty likho. Total chuni hui line ke stock se zyada nahi ho sakta; jo bache wo usi purani batch mein rahega."}</div>
<div class="form-grid" style="margin-top:.5rem"><div class="full"><label>Kahan se (WH · batch — stock)</label><select id="wsbs-from" onchange="wsBatchSplitDraw()" ${ov?'disabled':''}>${opts}</select></div></div>
<div id="wsbs-rows"></div>
<div style="margin-top:.6rem;display:flex;gap:.5rem;flex-wrap:wrap"><button class="btn ghost small" onclick="window._wsBS.rows.push({batch:'',qty:''});wsBatchSplitDraw()">＋ Batch</button><span id="wsbs-sum" class="muted" style="align-self:center"></span></div>
<div style="margin-top:.8rem"><button class="btn" onclick="wsBatchSplitSave()">Save split</button> <button class="btn ghost" onclick="closeModal()">✖</button></div>`);
wsBatchSplitDraw();
}
function wsBatchSplitDraw(){
const B=window._wsBS; const L=window._wsBSLines[num(($("wsbs-from")||{}).value)]||{};
const box=$("wsbs-rows"); if(!box) return;
box.innerHTML=`<div class="tbl-wrap"><table><tr><th>Nayi batch</th><th class="r" style="width:110px">Qty</th><th style="width:40px"></th></tr>
${B.rows.map((r,i)=>`<tr><td><input value="${esc(r.batch)}" placeholder="batch naam" oninput="window._wsBS.rows[${i}].batch=this.value"></td><td><input type="number" step="any" value="${esc(r.qty)}" oninput="window._wsBS.rows[${i}].qty=this.value;wsBatchSplitSum()" style="text-align:right"></td><td>${B.rows.length>1?`<button class="btn small danger ghost" onclick="window._wsBS.rows.splice(${i},1);wsBatchSplitDraw()">✖</button>`:""}</td></tr>`).join("")}</table></div>`;
wsBatchSplitSum();
}
function wsBatchSplitSum(){ const L=window._wsBSLines[num(($("wsbs-from")||{}).value)]||{}; const t=window._wsBS.rows.reduce((a,r)=>a+num(r.qty),0); const el=$("wsbs-sum"); if(el){ el.innerHTML=`Total <b>${q2(t)}</b> / ${q2(L.qty||0)} · bachega <b style="color:${num(L.qty)-t<0?'var(--bad)':'var(--ok)'}">${q2(num(L.qty)-t)}</b>`; } }
async function wsBatchSplitSave(){
const B=window._wsBS; const L=window._wsBSLines[num($("wsbs-from").value)]; if(!L) return;
const splits=B.rows.map(r=>({batch:String(r.batch||"").trim(), qty:num(r.qty)})).filter(r=>r.batch||r.qty);
if(!splits.length) return toast("Kam se kam ek batch likho.");
for(const r of splits){ if(!r.batch) return toast("Batch naam khali hai."); if(!(r.qty>0)) return toast("Batch "+r.batch+" ki qty likho."); if(r.batch===(L.batch||"")) return toast("Nayi batch purani jaisi nahi ho sakti."); }
const tot=splits.reduce((a,r)=>a+r.qty,0); if(tot>num(L.qty)+0.0001) return toast("Total "+q2(tot)+" stock "+q2(L.qty)+" se zyada hai.");
busy(true,"Saving…");
try{ const r=await gsRun("wsBatchSplit",[{item_code:B.code, warehouse_code:L.warehouse_code, from_batch:L.batch||"", splits, replace_vno:B.edit||""}]); busy(false); closeModal(); toast(r.vno+" ✓ "+q2(r.moved)+" split"); window.WS=null; window._wsLedgerFor=""; await wsLoad(true); render(); }
catch(e){ busy(false); toast(e.message); }
}
function wsOpenOpening(){
window._wsRows=[wsBlankRow()];
window._wsVT="OPENING"; window._wsHold="";
openModal("Opening Stock Entry", `
<div class="muted">Shuruaati stock — warehouse + batch + qty. Ledger/party par asar nahi, sirf stock +.</div>
<input type="hidden" id="wsv-party" value=""><input type="hidden" id="wsv-date" value="${todayStr()}">
<div id="wsv-rows"></div>
<button class="btn small ghost" onclick="window._wsRows.push(wsBlankRow());wsRenderRows()">＋ Item</button>
<div style="margin-top:.8rem"><button class="btn" onclick="wsSaveVoucher()">Save Opening</button></div>`);
wsRenderRows();
}
/* ============================ PAYMENTS / EXPENSE ============================ */
function wsGpayHeads(){ try{ return (DB.GpayHeads||[]).filter(h=>h&&h.Name).map(h=>h.Name); }catch(e){ return []; } }
/* v103: naya GPay head (retail ke GpayHeads tab mein hi — dono jagah ek list) + head-wise report */
async function wsGpayHeadNew(sel){ const n=(prompt("Naya GPay head (jiske GPay par paisa aata hai — naam/number):")||"").trim(); if(!n){ sel.value=""; return; }
if(wsGpayHeads().some(h=>h.toLowerCase()===n.toLowerCase())){ sel.value=wsGpayHeads().find(h=>h.toLowerCase()===n.toLowerCase()); return toast("Ye head pehle se hai."); }
busy(true,"…"); try{ await appendRow("GpayHeads",{Name:n,CreatedBy:USER.Name,CreatedAt:nowStr()}); busy(false); toast("Head added ✓"); sel.innerHTML='<option value="">— select —</option>'+wsGpayHeads().map(h=>`<option>${esc(h)}</option>`).join("")+'<option value="__new">＋ Add new head…</option>'; sel.value=n; }catch(e){ busy(false); toast(e.message); sel.value=""; } }
async function wsGpayReport(head){ busy(true,"GPay report…"); let rows=[]; try{ rows=await gsRun("wsGpayReport",[]); }catch(e){ busy(false); return toast(e.message); } busy(false);
const byH={}; rows.forEach(r=>{ const k=r.source_detail||"(head nahi)"; const o=byH[k]=byH[k]||{n:0,amt:0,last:"",rows:[]}; o.n++; o.amt+=num(r.amount)*(r.direction==="OUT"?-1:1); if(r.pdate>o.last) o.last=r.pdate; o.rows.push(r); });
const heads=Object.keys(byH).sort((a,b)=>byH[b].amt-byH[a].amt);
if(head){ const o=byH[head]||{rows:[],amt:0,n:0}; return openModal("📱 "+head+" — GPay", `<div class="muted">${o.n} entries · net <b>${money(o.amt)}</b> · <a href="#" onclick="event.preventDefault();wsGpayReport()">← sab heads</a></div>
<div class="tbl-wrap" style="max-height:65vh;overflow:auto;margin-top:.4rem"><table><tr><th>Date</th><th>Party</th><th class="r">Amount</th><th>Type</th><th>By</th><th>Notes</th></tr>${o.rows.sort((a,b)=>b.pdate.localeCompare(a.pdate)).map(r=>`<tr><td>${esc(fmtDate(r.pdate))}</td><td><b>${esc(r.party_name)}</b></td><td class="r" style="${r.direction==="OUT"?"color:var(--bad)":""}">${money(r.amount)}</td><td>${r.direction==="IN"?"Receipt":r.direction==="OUT"?"Payment":esc(r.direction)}</td><td class="muted">${esc(r.created_by)}</td><td class="muted" style="font-size:.78rem">${esc(r.notes||"")}</td></tr>`).join("")}</table></div>`); }
openModal("📊 GPay heads — kis par kitna aaya", `<div class="muted" style="font-size:.8rem">Wholesale payments (source GPay Others), sab dates. Head par click → kis kis party ne is GPay par bheja.</div>
<div class="tbl-wrap" style="max-height:65vh;overflow:auto;margin-top:.4rem"><table><tr><th>GPay head</th><th class="r">Entries</th><th class="r">Net ₹</th><th>Last</th></tr>${heads.map(h=>`<tr class="click" onclick="wsGpayReport('${esc(h).replace(/'/g,"\\'")}')"><td><b>${esc(h)}</b></td><td class="r">${byH[h].n}</td><td class="r"><b>${money(byH[h].amt)}</b></td><td class="muted">${esc(fmtDate(byH[h].last))}</td></tr>`).join("")||'<tr><td colspan="4" class="muted">Koi GPay entry nahi.</td></tr>'}</table></div>`); }
window._wsPayStage = window._wsPayStage || [];
function wsPayDateBounds(){ // cash: aaj/kal only
const src=($("wsp-src")||{}).value||"";
const dEl=$("wsp-date"); if(!dEl) return;
if(src==="Cash" && isAdmin()){ dEl.removeAttribute("min"); dEl.max=todayStr(); if(dEl.value>todayStr()) dEl.value=todayStr(); } // v124.1: Admin cash kisi bhi pichhli date par
else if(src==="Cash"){ const y=new Date(Date.now()-86400000); const pad=n=>String(n).padStart(2,"0"); const ys=y.getFullYear()+"-"+pad(y.getMonth()+1)+"-"+pad(y.getDate()); dEl.min=ys; dEl.max=todayStr(); if(dEl.value<ys||dEl.value>todayStr()) dEl.value=todayStr(); }
else{ dEl.removeAttribute("min"); dEl.removeAttribute("max"); }
}
function wsPaySrcFields(){
const dir=($("wsp-dir")||{}).value||"IN";
const src=($("wsp-src")||{}).value||"Cash";
const box=$("wsp-extra"); if(!box) return;
wsPayDateBounds();
const srcEl=$("wsp-src"); if(srcEl){ srcEl.disabled = (dir==="REBATE"); if(dir==="REBATE") srcEl.value="Cash"; } // v64: rebate mein source ka matlab nahi
if(dir==="REBATE"){ box.innerHTML=`<div class="full"><label>Rebate reason <span class="req">*</span></label><input id="wsp-notes" placeholder="kis karan rebate — slip/ledger mein dikhega"></div>`; return; }
let h="";
if(src==="Cheque") h=`<div><label>Cheque no. <span class="req">*</span></label><input id="wsp-chqno"></div>
<div><label>Cheque date <span class="req">*</span></label><input type="date" id="wsp-chqdt" value="${todayStr()}"></div>`;
else if(src==="GPay Others"){ const heads=wsGpayHeads(); h=`<div><label>GPay head <span class="req">*</span> <a href="#" style="font-weight:400;font-size:.75rem" onclick="event.preventDefault();wsGpayReport()">📊 kisne kitna?</a></label><select id="wsp-ghead" onchange="if(this.value==='__new'){wsGpayHeadNew(this);}">${'<option value="">— select —</option>'+heads.map(n=>`<option>${esc(n)}</option>`).join("")}<option value="__new">＋ Add new head…</option></select></div>`; }
h+=`<div class="full"><label>Notes</label><input id="wsp-notes"></div>`;
box.innerHTML=h;
}
function wsPayments(){
setTimeout(()=>{ wsPaySrcFields(); },0);
const stage=window._wsPayStage;
const list=((WS&&WS.payments)||[]);
return `<div class="card"><div class="section-h"><h3>＋ Payment Entry</h3><div class="ln"></div><button class="btn small ghost" onclick="wsGpayReport()">📊 GPay heads</button></div>
<div class="muted">Ek-ek karke dealer add karo (salesman 5 dealer se laya to 5 add karo), phir neeche "Submit all".</div>
<div class="form-grid">
<div class="full"><label>Party <span class="req">*</span> <button type="button" class="btn small ghost" style="margin-left:.4rem" title="Owner (malik) ne cashier ko cash diya (IN) ya liya (OUT)" onclick="wsPayPartyChoose('OWNER')">👤 Owner</button></label>
<div class="ws-ta"><input id="wsp-party-in" autocomplete="off" placeholder="Party type karo… (ya 👤 Owner)" oninput="wsPayPartySuggest(this)" onblur="setTimeout(()=>wsSugHide('wsp-party-sug'),200)" style="width:100%;box-sizing:border-box;padding:.5rem"><div class="ws-sug" id="wsp-party-sug"></div></div>
<input type="hidden" id="wsp-party"><div id="wsp-pbal" class="muted" style="font-size:.78rem"></div></div>
<div><label>Direction</label><select id="wsp-dir" onchange="wsPaySrcFields()">
<option value="IN">Receipt — payment aaya</option>
<option value="OUT">Payment — payment gaya</option>
<option value="REBATE">Rebate — dealer ko diya (adjust)</option></select></div>
<div><label>Amount ₹ <span class="req">*</span></label><input type="number" id="wsp-amt"></div>
<div><label>Source</label><select id="wsp-src" onchange="wsPaySrcFields()"><option>Cash</option><option>NEFT BSC</option><option>Cheque</option><option>GPay Others</option><option>Card Swipe</option></select></div>
<div><label>Date</label><input type="date" id="wsp-date" value="${todayStr()}"></div>
<div id="wsp-extra" class="full" style="display:contents"></div>
</div>
<div style="margin-top:.7rem"><button class="btn dark" onclick="wsPayAdd()">➕ Add to list</button></div>
${stage.length?`<div class="section-h"><h3>Is baar ki list (${stage.length})</h3><div class="ln"></div></div>
<div class="tbl-wrap"><table><tr><th>Party</th><th>Dir</th><th class="r">Amount</th><th>Source</th><th>Notes</th><th></th></tr>
${stage.map((e,i)=>`<tr><td>${esc(e.party_name)}</td><td>${e.direction==="IN"?"Receipt":e.direction==="OUT"?"Payment":"Rebate"}</td><td class="r"><b>${money(e.amount)}</b></td><td>${esc(e.source)}${e.source_detail?" · "+esc(e.source_detail):""}</td><td class="muted">${esc(e.notes||"")}</td><td><button class="btn small danger ghost" onclick="window._wsPayStage.splice(${i},1);render()">✖</button></td></tr>`).join("")}
<tr style="border-top:2px solid var(--brand)"><td colspan="2"><b>TOTAL</b></td><td class="r"><b>${money(stage.reduce((a,e)=>a+num(e.amount),0))}</b></td><td colspan="3"></td></tr>
</table></div>
<div style="margin-top:.6rem"><button class="btn" onclick="wsPaySubmit()">✅ Submit all (${stage.length})</button>
<button class="btn ghost" onclick="window._wsPayStage=[];render()">Clear</button></div>`:""}
</div>
<div class="muted" style="font-size:.75rem;margin-top:.5rem">Payment entries dealer ke Ledger mein dikhti hain (wahin se cancel bhi).</div>`;
}
function wsPayPartySuggest(el){
const q=String(el.value||"").trim().toLowerCase();
const box=$("wsp-party-sug"); if(!box) return;
if(q.length<1){ box.style.display="none"; $("wsp-party").value=""; $("wsp-pbal").innerHTML=""; return; }
const hits=wsParties().filter(pp=>pp.name.toLowerCase().includes(q)||pp.code.toLowerCase().includes(q)).slice(0,14);
box.innerHTML=hits.map(pp=>`<div class="ws-sug-item" onmousedown="wsPayPartyChoose('${pp.code}')"><b>${esc(pp.name)}</b> <span class="muted">${esc(pp.code)} · ${esc(pp.ptype)}</span></div>`).join("")||'<div class="ws-sug-item muted">koi match nahi</div>';
box.style.display="block";
const exact=wsParties().find(pp=>pp.name.toLowerCase()===q);
$("wsp-party").value=exact?exact.code:""; if(exact) wsPayShowBal(exact.code);
}
function wsPayPartyChoose(code){
const pp=wsPartyByCode(code); if(!pp) return;
$("wsp-party-in").value=pp.name; $("wsp-party").value=code; wsSugHide("wsp-party-sug"); wsPayShowBal(code);
}
function wsPayShowBal(code){
const b=wsBal(code); const el=$("wsp-pbal"); if(el) el.innerHTML=`Balance: <b style="color:${b>0?'var(--bad)':'var(--ok)'}">${money(Math.abs(b))} ${b>0?'DR (lena)':b<0?'CR (dena)':''}</b>`;
}
function wsPayAdd(){
const code=($("wsp-party")||{}).value||"";
if(!code) return toast("Party chuno.");
const pp=wsPartyByCode(code); if(!pp) return toast("Party nahi mili.");
const dir=$("wsp-dir").value, amt=num($("wsp-amt").value);
if(!(amt>0)) return toast("Amount sahi nahi.");
const src = dir==="REBATE" ? "Rebate" : $("wsp-src").value;
let sdetail="", notes=($("wsp-notes")&&$("wsp-notes").value)||"";
if(dir!=="REBATE"){
  if(src==="Cheque"){ const no=($("wsp-chqno")||{}).value||"", dt=($("wsp-chqdt")||{}).value||""; if(!no||!dt) return toast("Cheque number aur date zaroori."); const dd=String(dt).slice(0,10).split("-"); sdetail="Cheque #"+no+" dt "+dd[2]+"/"+dd[1]+"/"+dd[0]; } // dd/mm/yyyy (retail jaisa)
  if(src==="GPay Others"){ const h=($("wsp-ghead")||{}).value||""; if(!h) return toast("GPay head chuno."); sdetail=h; }
} else { if(!notes.trim()) return toast("Rebate ka reason likho."); }
const pdate=($("wsp-date")||{}).value||todayStr();
window._wsPayStage.push({party_code:code, party_name:pp.name, direction:dir, amount:amt, source:src, source_detail:sdetail, notes, pdate});
toast(pp.name+" add hua"); render();
}
async function wsPaySubmit(){
if(!window._wsPayStage.length) return toast("List khaali hai.");
if(!saveOnce("wspb")) return;
busy(true,"Submitting "+window._wsPayStage.length+" payments…");
try{
const res=await gsRun("wsPayBatch",[window._wsPayStage]);
busy(false); toast((res.count||0)+" payments saved ✓");
try{ alog("ws_payments", (res.count||0)+" entries"); }catch(_e){}
window._wsPayStage=[];
await wsReload();
}catch(e){ busy(false); toast(e.message); }
saveDone("wspb");
}
/* v50: Expense heads = retail categories, par "Cash to Wsale Cashier" hata ke aur "Repair & Maintenance" ki jagah Vehicle Repair / Other Repairs.
 * Vehicle Repair → gadi dropdown + kya kaam hua (mandatory). Other Repairs → kya repair karaya (mandatory). Salary → kisko (dropdown + add). */
function wsExpCatList(){
const base=(window._wsExpCats||[]).filter(c=>!/wsale|repair|mainten|^auto$|^auto\b/i.test(c.name)); // v50.2: "Auto" head hata (Cartage mein auto chunte hain)
const out=[...base, {name:"Vehicle Repair",req:"Yes",label:"Kya kaam hua?"}, {name:"Other Repairs",req:"Yes",label:"Kya repair karaya?"}];
return out.sort((a,b)=>wsNatCmp(a.name,b.name));
}
function wsExpCatHint(){
const s=$("wse-cat"); if(!s) return; const cat=s.value; const c=wsExpCatList().find(x=>x.name===cat)||{};
const c2=$("wse-cat2"); if(c2) c2.style.display= cat==="__other"?"block":"none";
const L=window._wsLists||{vehicles:[],salary:[]};
const veh=$("wse-veh-wrap"), sal=$("wse-sal-wrap"), au=$("wse-auto-wrap");
if(veh) veh.style.display= cat==="Vehicle Repair"?"block":"none";
if(au) au.style.display= /cartage/i.test(cat)?"block":"none";
if(sal) sal.style.display= /salary/i.test(cat)?"block":"none";
const d=$("wse-det"); if(d) d.placeholder= cat==="__other"? "Detail" : (c.req==="Yes"? (c.label||"Detail")+" *" : (c.label||"Detail"));
const dl=$("wse-det-l"); if(dl) dl.innerHTML= cat==="Vehicle Repair"? 'Kya kaam hua? <span class="req">*</span>' : /cartage/i.test(cat)? 'Detail (kis bill / kahan)' : cat==="Other Repairs"? 'Kya repair karaya? <span class="req">*</span>' : /salary/i.test(cat)? 'Note (optional)' : (c.req==="Yes"? (c.label||"Detail")+' <span class="req">*</span>' : "Detail");
}
async function wsExpCatsLoad(){ if(window._wsExpCats && window._wsLists) return; try{ const [c,l]=await Promise.all([window._wsExpCats?Promise.resolve(window._wsExpCats):gsRun("wsExpCats",[]), window._wsLists?Promise.resolve(window._wsLists):gsRun("wsLists",[])]); window._wsExpCats=c; window._wsLists=l; }catch(e){ window._wsExpCats=window._wsExpCats||[]; window._wsLists=window._wsLists||{vehicles:[],salary:[]}; toast("Load: "+e.message); } render(); }
async function wsListAdd(kind){
const nm=prompt(kind==="SALARY"? "Naya naam (salary kisko):" : kind==="AUTO"? "Naye auto wale ka naam:" : "Nayi gadi ka number:"); if(!nm||!nm.trim()) return;
busy(true,"Adding…");
try{ const r=await gsRun("wsListAdd",[kind, nm]); window._wsLists=await gsRun("wsLists",[]); busy(false); toast(r.name+" added ✓"); window._wsPickAfter={kind, name:r.name}; render(); }
catch(e){ busy(false); toast(e.message); }
}
function wsExpense(){
if(!window._wsExpCats || !window._wsLists){ wsExpCatsLoad(); return `<div class="card empty">Expense heads load…</div>`; }
const list=((WS&&WS.expenses)||[]);
const L=window._wsLists||{vehicles:[],salary:[]};
const cat=window._wseCat||"";
const pa=window._wsPickAfter; window._wsPickAfter=null;
const selV= pa&&pa.kind==="VEHICLE"? pa.name : "", selS= pa&&pa.kind==="SALARY"? pa.name : "", selA= pa&&pa.kind==="AUTO"? pa.name : "";
return `<div class="card"><div class="section-h"><h3>＋ Wholesale Expense</h3><div class="ln"></div></div>
<div class="form-grid">
<div><label>Amount ₹ <span class="req">*</span></label><input type="number" id="wse-amt"></div>
<div><label>Category/Head <span class="req">*</span></label><select id="wse-cat" onchange="window._wseCat=this.value;wsExpCatHint()"><option value="">— chuno —</option>${wsExpCatList().map(c=>`<option value="${esc(c.name)}" ${cat===c.name?'selected':''}>${esc(c.name)}</option>`).join("")}<option value="__other" ${cat==='__other'?'selected':''}>Other…</option></select><input id="wse-cat2" placeholder="Head likho" style="display:${cat==='__other'?'block':'none'};margin-top:.3rem"></div>
<div id="wse-veh-wrap" style="display:${cat==='Vehicle Repair'?'block':'none'}"><label>Kaunsi gadi? <span class="req">*</span></label><select id="wse-veh">${L.vehicles.map(v=>`<option ${selV===v?'selected':''}>${esc(v)}</option>`).join("")}</select><a href="javascript:void 0" style="font-size:.75rem" onclick="wsListAdd('VEHICLE')">＋ nayi gadi add</a></div>
<div id="wse-auto-wrap" style="display:${/cartage/i.test(cat)?'block':'none'}"><label>Kis auto ko? <span class="req">*</span></label><select id="wse-auto">${(L.autos||[]).map(v=>`<option ${selA===v?'selected':''}>${esc(v)}</option>`).join("")}</select><a href="javascript:void 0" style="font-size:.75rem" onclick="wsListAdd('AUTO')">＋ naya auto add</a></div>
<div id="wse-sal-wrap" style="display:${/salary/i.test(cat)?'block':'none'}"><label>Salary kisko? <span class="req">*</span></label><select id="wse-sal">${L.salary.map(v=>`<option ${selS===v?'selected':''}>${esc(v)}</option>`).join("")}</select><a href="javascript:void 0" style="font-size:.75rem" onclick="wsListAdd('SALARY')">＋ naya naam add</a></div>
<div><label id="wse-det-l">Detail</label><input id="wse-det"></div>
<div><label>Date</label><input type="date" id="wse-date" value="${todayStr()}"></div>
<div><label>Source</label><select id="wse-src"><option>Cash</option><option>NEFT BSC</option><option>GPay</option></select></div>
</div>
<div style="margin-top:.8rem"><button class="btn" onclick="wsSaveExp()">Save Expense</button></div></div>
${wsExpMonthSection()}
<div class="section-h"><h3>Recent (${list.length})</h3><div class="ln"></div></div>
${list.length? `<div class="tbl-wrap"><table><tr><th>No</th><th>Date</th><th>Category</th><th>Detail</th><th class="r">Amount</th><th>Source</th><th></th></tr>
${list.slice(0,60).map(e=>`<tr class="${e.status==='Cancelled'?'muted':''}"><td>${esc(e.eno)}<div class="muted" style="font-size:.68rem">👤 ${esc(e.created_by||"")}</div></td><td>${fmtDate(e.edate)}</td><td>${esc(e.category)}</td><td>${esc(e.detail)}${e.notes?'<div class="muted" style="font-size:.72rem">'+esc(e.notes)+'</div>':''}</td><td class="r"><b>${money(e.amount)}</b></td><td>${esc(e.source)}</td>
<td>${e.status==='Active'?`${isAdmin()?`<button class="btn small ghost" onclick="wsExpEditForm('${e.eno}')">✎</button> `:""}<button class="btn small danger ghost" onclick="wsCancelExp('${e.eno}')">✖</button>`:'Cancelled'}</td></tr>`).join("")}</table></div>`:`<div class="card empty">Koi expense nahi.</div>`}`;
}
/* Month summary: Salary (kisko kitni) / Vehicle Repair (kis gadi par kitna) */
window._wsExpSum=null;
async function wsExpSumLoad(ym, cat){
window._wsExpSumKey=ym+"|"+cat; window._wsExpSum=null; render();
const from=ym+"-01", ld=new Date(Number(ym.slice(0,4)), Number(ym.slice(5,7)), 0).getDate(), to=ym+"-"+String(ld).padStart(2,"0");
try{ const r=await gsRun("wsExpSummary",[from,to,cat]); if(window._wsExpSumKey===ym+"|"+cat){ window._wsExpSum=r; render(); } }catch(e){ window._wsExpSum={err:e.message}; render(); }
}
function wsExpMonthSection(){
const ym=window._wsExpYM||todayStr().slice(0,7), cat=window._wsExpSumCat||"Salary";
const key=ym+"|"+cat;
if(window._wsExpSumKey!==key){ wsExpSumLoad(ym,cat); }
const S=window._wsExpSum;
const CATS=["Salary","Cartage","Vehicle Repair","Other Repairs"];
return `<div class="card" style="margin-top:.8rem"><div class="section-h"><h3>📊 Mahine ka hisaab</h3><div class="ln"></div></div>
<div class="toolbar" style="flex-wrap:wrap"><input type="month" value="${ym}" onchange="window._wsExpYM=this.value;render()" style="max-width:170px">
${CATS.map(c=>`<button class="btn small ${cat===c?'':'ghost'}" onclick="window._wsExpSumCat='${c}';render()">${c}</button>`).join("")}</div>
${!S? '<div class="muted">Load…</div>' : S.err? '<div class="muted">'+esc(S.err)+'</div>' : `
<div class="tbl-wrap"><table><tr><th>${cat==="Salary"?"Kisko":cat==="Cartage"?"Auto":cat==="Vehicle Repair"?"Gadi":"Kya"}</th><th class="r">Entries</th><th class="r">Total</th></tr>
${(S.by_detail||[]).map(x=>`<tr><td><b>${esc(x.detail||"—")}</b></td><td class="r">${x.n}</td><td class="r"><b>${money(x.total)}</b></td></tr>`).join("")||'<tr><td colspan="3" class="muted">Is mahine koi entry nahi.</td></tr>'}
${(S.by_detail||[]).length?`<tr style="border-top:2px solid var(--brand)"><td><b>TOTAL</b></td><td></td><td class="r"><b>${money(S.total)}</b></td></tr>`:""}</table></div>
${(S.entries||[]).length?`<details style="margin-top:.4rem"><summary class="muted" style="cursor:pointer">Entries (${S.entries.length})</summary><div class="tbl-wrap"><table><tr><th>Date</th><th>No</th><th>${cat==="Salary"?"Kisko":cat==="Cartage"?"Auto":cat==="Vehicle Repair"?"Gadi":"Kya"}</th><th>Note</th><th>By</th><th class="r">Amount</th></tr>
${S.entries.map(e=>`<tr><td>${fmtDate(e.edate)}</td><td>${esc(e.eno)}</td><td>${esc(e.detail)}</td><td class="muted">${esc(e.notes||"")}</td><td>${esc(e.by||"")}</td><td class="r">${money(e.amount)}</td></tr>`).join("")}</table></div></details>`:""}`}</div>`;
}
async function wsSaveExp(){
if(!saveOnce("wse")) return;
const catSel=$("wse-cat").value, cat= catSel==="__other"? String($("wse-cat2").value||"").trim() : catSel;
const c=wsExpCatList().find(x=>x.name===cat)||{};
const det=String($("wse-det").value||"").trim();
let detail=det, notes="";
const fail=m=>{ saveDone("wse"); toast(m); };
if(!cat) return fail("Category/Head chuno.");
if(cat==="Vehicle Repair"){ const v=$("wse-veh").value; if(!v) return fail("Gadi chuno."); if(!det) return fail("Kya kaam hua — likhna zaroori hai."); detail=v; notes=det; }
else if(cat==="Other Repairs"){ if(!det) return fail("Kya repair karaya — likhna zaroori hai."); }
else if(/salary/i.test(cat)){ const p=$("wse-sal").value; if(!p) return fail("Salary kisko — chuno."); detail=p; notes=det; }
else if(/cartage/i.test(cat)){ const a=$("wse-auto").value; if(!a) return fail("Kis auto ko — chuno."); detail=a; notes=det; }
else if(c.req==="Yes" && !det) return fail("Is head ke liye detail zaroori hai.");
if(!(num($("wse-amt").value)>0)) return fail("Amount likho.");
busy(true,"Saving…");
try{ const r=await gsRun("wsExp",[{amount:num($("wse-amt").value), category:cat, detail, notes, edate:$("wse-date").value, source:$("wse-src").value}]); busy(false); toast(r.eno+" ✓"); window._wsExpSumKey=null; window._wseCat=""; wsReload(); }
catch(e){ busy(false); toast(e.message); }
saveDone("wse");
}
async function wsCancelExp(eno){ if(!confirm(eno+" cancel?")) return; busy(true,"…"); try{ await gsRun("wsExpCancel",[eno]); busy(false); window._wsCB=null; window._wsCBR=null; wsReload(); }catch(e){ busy(false); toast(e.message); } }

/* ============================ RIGHTS (v57, Admin) ============================ */
const WS_TAB_LABELS={analytics:"Analytics (sales)",ims:"IMS (inventory)",approvals:"Approvals (payments + cancel)",dash:"Dashboard",masters:"Masters",sale:"Sale",po:"Purchase Orders",trips:"Ready to Delivery",purchase:"Purchase",sreturn:"Sale Return",sorder:"Sales Orders",pending:"Dispatch Status",payments:"Payments",stock:"Stock",expense:"Expense",cashbook:"Cash Book",ledger:"Ledgers",cheques:"Cheque Register"};
const WS_RIGHT_MASTERS=[["cat","Category"],["wh","Warehouse"],["item","Item master"],["party","Party master"],["stock","Stock"],["sale","Sale voucher"]]; // v78: stock.split · v86: sale.adjonly
const WS_RIGHT_ACTS=[["add","Add"],["edit","Edit (item: prices bhi)"],["del","Delete"],["split","Batch split"],["merge","Merge"],["adjonly","Sirf Stock Adj A/c"]];
window._wsRL2=null;
async function wsRightsLoad(force){ if(window._wsRL2 && !force) return; try{ window._wsRL2=await gsRun("wsPermsList",[]); }catch(e){ window._wsRL2={users:[],saved:{},tabs:[],rights:[],err:e.message}; } render(); }
function wsRights(){
if(!window._wsRL2){ wsRightsLoad(); return `<div class="card empty">Users load…</div>`; }
const R=window._wsRL2; if(R.err) return `<div class="card empty">${esc(R.err)}</div>`;
const sel=window._wsRU||""; const u=R.users.find(x=>x.username===sel);
const cur=(un)=>{ const uu=R.users.find(x=>x.username===un); const sv=R.saved[String(un).toLowerCase()]; return sv? {tabs:sv.tabs||[],rights:sv.rights||[],custom:true} : {tabs:(uu&&uu.defaults.tabs)||[],rights:(uu&&uu.defaults.rights)||[],custom:false}; };
return `<div class="card"><div class="section-h"><h3>🔐 Wholesale rights — kis user ko kya dikhe</h3><div class="ln"></div><button class="btn small ghost" onclick="wsRightsLoad(true)">🔄</button></div>
<div class="muted" style="font-size:.78rem">Role se default milta hai (Dispatch Manager / Purchase Manager / Wholesale CRM / EA). User chuno → tabs aur master rights tick karo → Save. "Role default" = koi custom setting nahi.</div>
<div class="tbl-wrap" style="margin-top:.5rem"><table><tr><th>User</th><th>Role</th><th>Branch</th><th>Tabs</th><th>Setting</th><th></th></tr>
${R.users.map(x=>{ const c=cur(x.username); return `<tr class="${x.active?'':'muted'}" style="${sel===x.username?'background:#FFF8E6':''}"><td><b>${esc(x.name)}</b> <span class="muted" style="font-size:.72rem">${esc(x.username)}</span></td><td>${esc(x.role)}</td><td class="muted">${esc(x.branch)}</td><td class="muted" style="font-size:.74rem">${c.tabs.length?c.tabs.map(t=>WS_TAB_LABELS[t]||t).join(", "):"—"}${c.rights.length?`<div style="font-size:.7rem">🔧 ${c.rights.join(", ")}</div>`:""}</td><td>${c.custom?'<span class="pill p-blue">custom</span>':'<span class="pill p-gray">role default</span>'}</td><td><button class="btn small ${sel===x.username?'':'ghost'}" onclick="window._wsRU='${esc(x.username)}';render()">✎</button></td></tr>`; }).join("")}</table></div></div>
${u?(()=>{ const c=cur(u.username); return `<div class="card" style="margin-top:.6rem"><div class="section-h"><h3>✎ ${esc(u.name)} <span class="muted" style="font-size:.8rem">· ${esc(u.role)}</span></h3><div class="ln"></div></div>
<div class="muted" style="font-size:.74rem;font-weight:700">TABS (left sidebar)</div>
<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:.3rem;margin:.3rem 0 .6rem">${R.tabs.map(t=>`<label class="rad" style="margin:0"><input type="checkbox" class="wsr-tab" value="${t}" ${c.tabs.includes(t)?'checked':''} style="width:auto"> ${esc(WS_TAB_LABELS[t]||t)}</label>`).join("")}</div>
<div class="muted" style="font-size:.74rem;font-weight:700">MASTER RIGHTS (Masters tab ke saath)</div>
<div class="tbl-wrap" style="margin:.3rem 0 .6rem"><table><tr><th>Master</th>${WS_RIGHT_ACTS.map(a=>`<th>${a[1]}</th>`).join("")}</tr>
${WS_RIGHT_MASTERS.map(m=>`<tr><td><b>${m[1]}</b></td>${WS_RIGHT_ACTS.map(a=>{ const key=m[0]+"."+a[0]; const avail=R.rights.includes(key); const on=c.rights.includes(key)||c.rights.includes(m[0]); return `<td>${avail?`<input type="checkbox" class="wsr-right" value="${key}" ${on?'checked':''} style="width:auto">`:'<span class="muted">—</span>'}</td>`; }).join("")}</tr>`).join("")}</table></div>
<div style="display:flex;gap:.5rem;flex-wrap:wrap"><button class="btn" onclick="wsRightsSave('${esc(u.username)}')">💾 Save</button><button class="btn ghost" onclick="wsRightsSave('${esc(u.username)}',true)">↺ Role default par wapas</button><button class="btn ghost" onclick="window._wsRU='';render()">✖</button></div>
<div class="muted" style="font-size:.72rem;margin-top:.4rem">Dashboard cards bhi tabs se: Dispatch Status → Pending dispatches · Sale → Aaj ke sale bills · Sales Orders → Open SO · Purchase Orders → PO cards · Ready to Delivery → Lorry trips.</div></div>`; })():""}`;
}
async function wsRightsSave(un, reset){
const R=window._wsRL2; const u=R.users.find(x=>x.username===un); if(!u) return;
const tabs= reset? u.defaults.tabs : [...document.querySelectorAll(".wsr-tab:checked")].map(x=>x.value);
const rights= reset? u.defaults.rights : [...document.querySelectorAll(".wsr-right:checked")].map(x=>x.value);
busy(true,"Saving…");
try{ await gsRun("wsPermsSet",[un, tabs, rights]); busy(false); toast(u.name+" ke rights save ✓ (user dobara login/refresh kare)"); try{ alog("ws_rights", un+" "+tabs.join("|")); }catch(_e){} await wsRightsLoad(true); }
catch(e){ busy(false); toast(e.message); }
}

/* ============================ DAILY CASH BOOK (v49) ============================
 * + Cash receipts (Payments: Cash, IN)   + Branch se aaya cash (retail Expenses head "…Wsale…", accept hone ke baad)
 * − Cash payments (Payments: Cash, OUT)  − Wholesale expenses (Cash)
 * Opening = Admin ka set opening + uske baad ka net. Sab server par (ws_cashbook) — 300-row cap ka issue nahi. */
window._wsCB=null; window._wsCBR=null; // _wsCBR = poore month ka data (ek call), din badalna instant
async function wsCashbookLoad(date, force){
window._wsCBD=date;
const R=window._wsCBR;
if(!force && R && !R.err && date>=R.from && date<=R.to){ window._wsCB=wsCashbookCalc(date); render(); return; }
window._wsCB=null; window._wsCBR=null; window._wsCBLoading=date; render(); // v70: loading flag — pehle render() → wsCashbook() → dobara load → infinite loop (hang/slow)
const from=date.slice(0,8)+"01", ld=new Date(Number(date.slice(0,4)), Number(date.slice(5,7)), 0).getDate(), to2=date.slice(0,8)+String(ld).padStart(2,"0"); // poora month
try{ const r=await gsRun("wsCashbookRange",[from,to2]); window._wsCBR=r; window._wsCBLoading=null; if(window._wsCBD===date){ window._wsCB=wsCashbookCalc(date); render(); } }
catch(e){ window._wsCBLoading=null; window._wsCB={date,err:e.message}; render(); }
}
/* v87: Admin — cash book se payment/expense edit ya cancel */
function wsCbEditBtns(r){ if(!isAdmin()) return ""; const ref=String(r.ref||""); if(/^WP/.test(ref)) return ` <button class="btn small ghost" title="Payment edit (Admin)" onclick="wsPayEditForm('${esc(ref)}')">✎</button><button class="btn small danger ghost" title="Cancel" onclick="wsCancelPay('${esc(ref)}')">✖</button>`; if(/^WE/.test(ref)) return ` <button class="btn small ghost" title="Expense edit (Admin)" onclick="wsExpEditForm('${esc(ref)}')">✎</button><button class="btn small danger ghost" title="Cancel" onclick="wsCancelExp('${esc(ref)}')">✖</button>`; return ""; }
function wsCbAfterEdit(){ window._wsCB=null; window._wsCBR=null; window.WS=null; wsLoad(true).then(()=>render()); }
async function wsPayEditForm(pno){
let p=((WS&&WS.payments)||[]).find(x=>x.pno===pno); if(!p){ try{ p=await gsRun("wsRowGet",["ws_payments",pno]); }catch(e){} } if(!p) return toast("Payment nahi mili.");
const SRC=["Cash","NEFT BSC","Cheque","GPay Others","Card Swipe"]; if(p.source && !SRC.includes(p.source)) SRC.push(p.source);
openModal("✎ Payment edit — "+pno, `<div class="muted" style="font-size:.78rem">Admin edit · audit log mein jaata hai. Cheque/approval wali entry badalne par approval status wahi rehta hai.</div>
<div class="form-grid" style="margin-top:.5rem">
<div><label>Date</label><input type="date" id="wpe-date" value="${String(p.pdate).slice(0,10)}"></div>
<div><label>Direction</label><select id="wpe-dir"><option value="IN" ${p.direction==="IN"?'selected':''}>IN — received</option><option value="OUT" ${p.direction==="OUT"?'selected':''}>OUT — paid</option><option value="REBATE" ${p.direction==="REBATE"?'selected':''}>Rebate</option></select></div>
<div class="full"><label>Party</label><select id="wpe-party">${wsParties().map(x=>`<option value="${esc(x.code)}" ${x.code===p.party_code?'selected':''}>${esc(x.name)}</option>`).join("")}</select></div>
<div><label>Amount ₹</label><input type="number" step="any" id="wpe-amt" value="${num(p.amount)}"></div>
<div><label>Source</label><select id="wpe-src">${SRC.map(x=>`<option ${x===p.source?'selected':''}>${x}</option>`).join("")}</select></div>
<div class="full"><label>Source detail (cheque no / UTR / app)</label><input id="wpe-sd" value="${esc(p.source_detail||"")}"></div>
<div class="full"><label>Notes</label><input id="wpe-notes" value="${esc(p.notes||"")}"></div></div>
<div style="margin-top:.8rem"><button class="btn" onclick="wsPayEditSave('${pno}')">Save</button> <button class="btn ghost" onclick="closeModal()">✖</button></div>`);
}
async function wsPayEditSave(pno){
const o={pdate:$("wpe-date").value, direction:$("wpe-dir").value, party_code:$("wpe-party").value, amount:num($("wpe-amt").value), source:$("wpe-src").value, source_detail:$("wpe-sd").value.trim(), notes:$("wpe-notes").value.trim()};
if(!(o.amount>0)) return toast("Amount likho."); busy(true,"Saving…");
try{ const r=await gsRun("wsPayEdit",[pno,o]); busy(false); closeModal(); toast(pno+" updated ✓"); wsCbAfterEdit(); }catch(e){ busy(false); toast(e.message); }
}
async function wsExpEditForm(eno){
let e=((WS&&WS.expenses)||[]).find(x=>x.eno===eno); if(!e){ try{ e=await gsRun("wsRowGet",["ws_expenses",eno]); }catch(_){} } if(!e) return toast("Expense nahi mila.");
const SRC=["Cash","NEFT BSC","GPay"]; if(e.source && !SRC.includes(e.source)) SRC.push(e.source);
const cats=wsExpCatList().map(c=>c.name); if(e.category && !cats.includes(e.category)) cats.unshift(e.category);
openModal("✎ Expense edit — "+eno, `<div class="muted" style="font-size:.78rem">Admin edit · audit log mein jaata hai.</div>
<div class="form-grid" style="margin-top:.5rem">
<div><label>Date</label><input type="date" id="wee-date" value="${String(e.edate).slice(0,10)}"></div>
<div><label>Amount ₹</label><input type="number" step="any" id="wee-amt" value="${num(e.amount)}"></div>
<div class="full"><label>Category / Head</label><input id="wee-cat" list="wee-cat-dl" value="${esc(e.category||"")}"><datalist id="wee-cat-dl">${cats.map(c=>`<option value="${esc(c)}">`).join("")}</datalist></div>
<div class="full"><label>Detail</label><input id="wee-detail" value="${esc(e.detail||"")}"></div>
<div><label>Source</label><select id="wee-src">${SRC.map(x=>`<option ${x===e.source?'selected':''}>${x}</option>`).join("")}</select></div>
<div class="full"><label>Notes</label><input id="wee-notes" value="${esc(e.notes||"")}"></div></div>
<div style="margin-top:.8rem"><button class="btn" onclick="wsExpEditSave('${eno}')">Save</button> <button class="btn ghost" onclick="closeModal()">✖</button></div>`);
}
async function wsExpEditSave(eno){
const o={edate:$("wee-date").value, amount:num($("wee-amt").value), category:$("wee-cat").value.trim(), detail:$("wee-detail").value.trim(), source:$("wee-src").value, notes:$("wee-notes").value.trim()};
if(!(o.amount>0)) return toast("Amount likho."); if(!o.category) return toast("Category likho."); busy(true,"Saving…");
try{ await gsRun("wsExpEdit",[eno,o]); busy(false); closeModal(); toast(eno+" updated ✓"); wsCbAfterEdit(); }catch(e){ busy(false); toast(e.message); }
}
function wsCashbookCalc(date){ // month data se us din ka cash book
const R=window._wsCBR; const E=R.entries||[];
const ops=(R.openings||[]).filter(o=>o.date<=date).sort((a,b)=>a.date<b.date?1:-1); const o=ops[0];
let base, start;
if(o && o.date>=R.from){ base=num(o.amount); start=o.date; } else { base=num(R.opening_at_from); start=R.from; }
let net=0; E.forEach(e=>{ if(e.d>=start && e.d<date) net+= e.kind==="IN"? num(e.amount) : -num(e.amount); });
const rows=E.filter(e=>e.d===date), bank=(R.bank||[]).filter(e=>e.d===date);
const tin=rows.filter(r=>r.kind==="IN").reduce((a,r)=>a+num(r.amount),0), tout=rows.filter(r=>r.kind==="OUT").reduce((a,r)=>a+num(r.amount),0);
return {date, opening:base+net, open_from:o?o.date:(R.open_from||null), open_set:o?o.amount:null, rows, bank, tot_in:tin, tot_out:tout, closing:base+net+tin-tout, openings:(R.openings||[]).slice(0,8)};
}
function wsCashbook(){
const date=window._wsCBD||todayStr();
if(!window._wsCB || window._wsCB.date!==date){ if(window._wsCBLoading!==date && (!window._wsCB || !window._wsCB.err)) wsCashbookLoad(date); return `<div class="card empty">Cash book load…</div>`; }
const C=window._wsCB;
if(C.err) return `<div class="card empty">Cash book load nahi hui: ${esc(C.err)} <button class="btn small" onclick="wsCashbookLoad('${date}',true)">Retry</button></div>`;
const rows=C.rows||[], IN=rows.filter(r=>r.kind==="IN"), OUT=rows.filter(r=>r.kind==="OUT");
return `<div class="toolbar" style="flex-wrap:wrap">
<button class="btn small ghost" onclick="wsCashbookLoad(wsDayShift('${date}',-1))">◀</button>
<label style="margin:0">Date</label><input type="date" value="${date}" onchange="wsCashbookLoad(this.value)" style="max-width:170px">
<button class="btn small ghost" onclick="wsCashbookLoad(wsDayShift('${date}',1))">▶</button>
<button class="btn small ghost" onclick="wsCashbookLoad(todayStr())">Aaj</button>
<button class="btn small ghost" onclick="wsCashbookLoad('${date}',true)">🔄</button>
${isAdmin()?`<button class="btn dark small" onclick="wsCashOpeningForm()">⚙ Opening balance</button>`:""}
<button class="btn small" onclick="wsCashbookPrint()">🖨 Print</button></div>
${C.open_from?"":'<div class="card" style="border-left:4px solid var(--warn);margin-bottom:.6rem;font-size:.82rem">⚠ <b>Opening balance set nahi hai</b> — isliye purani entries nahi jodi gayi (opening 0 se). Admin "⚙ Opening balance" se us din ka wholesale cash-in-hand set kare, wahin se cash book chalega.</div>'}
<div class="grid g4">
<div class="card stat"><div class="v">${money(C.opening)}</div><div class="l">Opening balance${C.open_from?' <span class="muted" style="font-size:.65rem">(set '+fmtDate(C.open_from)+')</span>':''}</div></div>
<div class="card stat ok"><div class="v">${money(C.tot_in)}</div><div class="l">Cash received</div></div>
<div class="card stat bad"><div class="v">${money(C.tot_out)}</div><div class="l">Cash paid / expenses</div></div>
<div class="card stat"><div class="v">${money(C.closing)}</div><div class="l">Closing → agle din ka opening</div></div>
</div>
<div class="section-h"><h3>Cash received</h3><div class="ln"></div></div>
<div class="tbl-wrap"><table><tr><th>Time</th><th>From</th><th>Detail</th><th>By</th><th>Ref</th><th class="r">Amount</th></tr>
${IN.map(r=>`<tr><td>${esc(r.t||"")}</td><td><b>${esc(r.who)}</b>${r.src==="retail_xfer"?' <span class="pill p-blue" style="font-size:.6rem">Branch</span>':''}</td><td class="muted">${esc(r.detail||"—")}</td><td>${esc(r.by)}</td><td class="muted">${esc(r.ref)}${wsCbEditBtns(r)}</td><td class="r"><b>${money(r.amount)}</b></td></tr>`).join("")||'<tr><td colspan="6" class="empty">Koi cash receipt nahi.</td></tr>'}
</table></div>
<div class="section-h"><h3>Cash paid / expenses</h3><div class="ln"></div></div>
<div class="tbl-wrap"><table><tr><th>Time</th><th>Head / Party</th><th>Detail</th><th>By</th><th>Ref</th><th class="r">Amount</th></tr>
${OUT.map(r=>`<tr><td>${esc(r.t||"")}</td><td><b>${esc(r.who)}</b>${r.src==="ws_pay"?' <span class="pill p-gray" style="font-size:.6rem">Payment</span>':''}</td><td class="muted">${esc(r.detail||"—")}</td><td>${esc(r.by)}</td><td class="muted">${esc(r.ref)}${wsCbEditBtns(r)}</td><td class="r"><b>${money(r.amount)}</b></td></tr>`).join("")||'<tr><td colspan="6" class="empty">Koi cash expense nahi.</td></tr>'}
</table></div>
${wsCashBankSection(C)}
<div class="muted" style="font-size:.75rem;margin-top:.5rem">Branch se aaya cash = retail Expenses mein "Cash to Wsale Cashier" head (branch manager ke accept ke baad hi yahan judta hai). Bank / GPay / NEFT / Cheque entries neeche alag section mein — cash balance mein nahi gintee.</div>`;
}
/* v50.1: 🏦 Bank / GPay / NEFT / Cheque / Card — retail cash book jaisa alag section (cash balance se alag) */
function wsCashBankSection(C){
const B=C.bank||[], IN=B.filter(b=>b.kind==="IN"), OUT=B.filter(b=>b.kind==="OUT");
const tin=IN.reduce((a,b)=>a+num(b.amount),0), tout=OUT.reduce((a,b)=>a+num(b.amount),0);
const pill=sr=>`<span class="pill ${/gpay/i.test(sr)?'p-blue':/cheque/i.test(sr)?'p-warn':/card/i.test(sr)?'p-gray':'p-ok'}">${esc(sr)}</span>`;
const row=b=>`<tr><td>${esc(b.t||"")}</td><td><b>${esc(b.who)}</b>${b.src==="ws_exp"?' <span class="pill p-gray" style="font-size:.6rem">Expense</span>':''}</td><td>${pill(b.source)}${b.check&&b.check!=="Approved"?'<div class="muted" style="font-size:.66rem">approval pending</div>':''}</td><td class="muted">${esc(b.detail||"—")}</td><td>${esc(b.by)}</td><td class="muted">${esc(b.ref)}${wsCbEditBtns(b)}</td><td class="r"><b>${money(b.amount)}</b></td></tr>`;
return `<div class="section-h"><h3>🏦 Bank / GPay received</h3><div class="ln"></div><span class="pill p-ok">Total: ${money(tin)} · ${IN.length} entries</span></div>
<div class="tbl-wrap"><table><tr><th>Time</th><th>Party</th><th>Source</th><th>Detail</th><th>By</th><th>Ref</th><th class="r">Amount</th></tr>
${IN.map(row).join("")||'<tr><td colspan="7" class="empty">Is din koi Bank / GPay receipt nahi.</td></tr>'}</table></div>
<div class="section-h"><h3>🏦 Bank / GPay paid</h3><div class="ln"></div><span class="pill p-bad">Total: ${money(tout)} · ${OUT.length} entries</span></div>
<div class="tbl-wrap"><table><tr><th>Time</th><th>Party / Head</th><th>Source</th><th>Detail</th><th>By</th><th>Ref</th><th class="r">Amount</th></tr>
${OUT.map(row).join("")||'<tr><td colspan="7" class="empty">Is din koi Bank / GPay payment nahi.</td></tr>'}</table></div>`;
}
function wsCashOpeningForm(){
const C=window._wsCB||{};
openModal("Wholesale cash — Opening balance (Admin)", `
<p class="muted">Us din SUBAH ka wholesale cash-in-hand — cash book yahin se shuru hoga (us din se pehle ki entries ignore).</p>
<label>Date <span class="req">*</span></label><input type="date" id="wco-date" value="${todayStr()}">
<label>Opening amount (₹) <span class="req">*</span></label><input type="number" id="wco-amt" min="0">
<div style="margin-top:1rem"><button class="btn" onclick="wsCashOpeningSave()">Save opening balance</button></div>
${(C.openings||[]).length?`<div class="section-h"><h3>Set ki hui openings</h3><div class="ln"></div></div>${C.openings.map(o=>`<div class="rowline"><span>${fmtDate(o.date)} · ${esc(o.by||"")}</span><b>${money(o.amount)}</b></div>`).join("")}`:""}`);
}
async function wsCashOpeningSave(){
const d=$("wco-date").value, a=num($("wco-amt").value); if(!d) return toast("Date chuno.");
busy(true,"Saving…");
try{ await gsRun("wsCashOpening",[d,a]); busy(false); closeModal(); toast("Opening set ✓ "+fmtDate(d)+" · "+money(a)); wsCashbookLoad(window._wsCBD||todayStr(), true); }
catch(e){ busy(false); toast(e.message); }
}
function wsCashbookPrint(){
const C=window._wsCB; if(!C||C.err) return;
const rows=C.rows||[], IN=rows.filter(r=>r.kind==="IN"), OUT=rows.filter(r=>r.kind==="OUT");
const tbl=(list,h)=>`<table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:10px"><tr><th style="text-align:left;border-bottom:1px solid #000">Time</th><th style="text-align:left;border-bottom:1px solid #000">${h}</th><th style="text-align:left;border-bottom:1px solid #000">Detail</th><th style="text-align:left;border-bottom:1px solid #000">By</th><th style="text-align:right;border-bottom:1px solid #000">Amount</th></tr>${list.map(r=>`<tr><td>${esc(r.t||"")}</td><td>${esc(r.who)}</td><td>${esc(r.detail||"")}</td><td>${esc(r.by)}</td><td style="text-align:right">${money(r.amount)}</td></tr>`).join("")||'<tr><td colspan="5">—</td></tr>'}</table>`;
printHTML(`<div style="font-family:Arial;padding:10px"><h2 style="margin:0">BSC TILES — Wholesale Daily Cash Book</h2><div>${fmtDate(C.date)}</div>
<table style="width:100%;font-size:12px;margin:8px 0;border:1px solid #000"><tr><td>Opening <b>${money(C.opening)}</b></td><td>Received <b>${money(C.tot_in)}</b></td><td>Paid <b>${money(C.tot_out)}</b></td><td>Closing <b>${money(C.closing)}</b></td></tr></table>
<h3 style="margin:6px 0">Cash received</h3>${tbl(IN,"From")}<h3 style="margin:6px 0">Cash paid / expenses</h3>${tbl(OUT,"Head / Party")}
<h3 style="margin:6px 0">Bank / GPay received</h3>${tbl((C.bank||[]).filter(b=>b.kind==="IN").map(b=>({...b,who:b.who+" ("+b.source+")"})),"Party")}<h3 style="margin:6px 0">Bank / GPay paid</h3>${tbl((C.bank||[]).filter(b=>b.kind==="OUT").map(b=>({...b,who:b.who+" ("+b.source+")"})),"Party / Head")}</div>`, true);
}

/* ============================ LEDGER ============================ */
function wsLedger(){
const q=(window._wsLedQ||"").trim().toLowerCase();
const f=window._wsLedF||"all"; // all | pos | neg
let parties=wsParties().filter(p=>!q || (p.name+" "+p.code).toLowerCase().includes(q));
if(f==="pos") parties=parties.filter(p=>wsBal(p.code)>0);
else if(f==="neg") parties=parties.filter(p=>wsBal(p.code)<0);
const srt=window._wsLedSort||"amt";
parties= srt==="name"? parties.sort((a,b)=>wsNatCmp(a.name,b.name)) : parties.sort((a,b)=>wsBal(b.code)-wsBal(a.code)); // v49: sort
const totOut=parties.reduce((a,p)=>a+Math.max(0,wsBal(p.code)),0);
const FTABS=[["all","All"],["pos","Outstanding > 0"],["neg","−ve (advance)"]];
const allOut=wsParties().reduce((a,p)=>a+Math.max(0,wsBal(p.code)),0), allAdv=wsParties().reduce((a,p)=>a+Math.max(0,-wsBal(p.code)),0);
if(window._wsLedOpen){ const code=window._wsLedOpen, p=wsPartyByCode(code)||{}; const allP=wsParties().slice().sort((a,b)=>wsNatCmp(a.name,b.name)); // v118: ledger khula → upar sticky bar (search/jump + share), list chhupi
 return `<div class="card" style="position:sticky;top:0;z-index:5;padding:.5rem .7rem;display:flex;gap:.4rem;flex-wrap:wrap;align-items:center">
 <button class="btn small ghost" onclick="window._wsLedOpen='';render()">← Sab parties</button>
 <input list="wsl-jump-dl" id="wsl-jump" placeholder="🔍 Doosri party par jao…" autocomplete="off" style="max-width:260px" onchange="wsLedJump(this)"><datalist id="wsl-jump-dl">${allP.map(x=>`<option value="${esc(x.name)} [${esc(x.code)}]"></option>`).join("")}</datalist>
 <b style="margin-left:.3rem">📒 ${esc(p.name||code)}</b> <span class="muted">${esc(code)}</span>
 <span style="margin-left:auto;display:flex;gap:.4rem"><button class="btn small" style="background:#25D366" onclick="wsLedgerShare('${code}')">📲 Share ledger</button><button class="btn small ghost" onclick="wsLedgerPrint('${code}')">🖨 Print</button></span></div>
 <div id="wsl-out" style="margin-top:.5rem">${(window._wsLedBody&&window._wsLedBody.code===code)? window._wsLedBody.html : '<div class="card muted">Ledger load…</div>'}</div>`; }
return `<div id="wsl-out"></div>
<div class="card"><div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:.5rem;border-bottom:2px solid var(--brand);padding-bottom:.5rem;margin-bottom:.6rem">
<h3 style="margin:0">📒 Ledgers (${parties.length})</h3>
<div style="text-align:right"><div class="muted" style="font-size:.72rem;text-transform:uppercase;letter-spacing:.5px">Total Outstanding</div><div style="font-size:1.4rem;font-weight:800;color:var(--bad)">${money(allOut)}</div>${allAdv?`<div class="muted" style="font-size:.72rem">Advance/dena: ${money(allAdv)}</div>`:""}</div></div>
<div class="toolbar" style="flex-wrap:wrap">
<input id="wsl-q" autocomplete="off" placeholder="🔍 Party search…" value="${esc(window._wsLedQ||'')}" oninput="window._wsLedQ=this.value;window._refocusId=this.id;render()" style="max-width:220px">
${FTABS.map(x=>`<button class="btn small ${f===x[0]?'':'ghost'}" onclick="window._wsLedF='${x[0]}';render()">${x[1]}</button>`).join("")}
<label style="margin:0 0 0 .4rem">Sort</label><select onchange="window._wsLedSort=this.value;render()" style="max-width:190px"><option value="amt" ${srt==='amt'?'selected':''}>Amount — high to low</option><option value="name" ${srt==='name'?'selected':''}>Name A–Z</option></select>
<span class="muted" style="align-self:center">Is list ka: <b>${money(totOut)}</b></span></div>
<div class="tbl-wrap"><table><tr><th>Party</th><th>Type</th><th class="r">Balance</th></tr>
${parties.map(p=>{const b=wsBal(p.code); return `<tr class="click" onclick="wsShowLedger('${p.code}')"><td><b>${esc(p.name)}</b> <span class="muted">${esc(p.code)}</span></td><td>${esc(p.ptype)}</td><td class="r" style="color:${b>0?'var(--bad)':b<0?'var(--ok)':''}"><b>${money(Math.abs(b))} ${b>0?'DR':b<0?'CR':''}</b></td></tr>`;}).join("")||'<tr><td colspan="3" class="muted">Koi party nahi.</td></tr>'}
</table></div></div>`;
}
function wsJournalForm(code){ // v64: Admin misc/journal entry
const p=wsPartyByCode(code)||{};
openModal("＋ Misc entry — "+(p.name||code), `<div class="muted" style="font-size:.78rem">Bina voucher ke ledger entry — jaise breakage recovery, round-off, purana balance adjust. Sirf Admin.</div>
<div class="form-grid" style="margin-top:.5rem">
<div><label>Date</label><input type="date" id="wsj-date" value="${todayStr()}"></div>
<div><label>Type</label><select id="wsj-dir"><option value="DR">Dealer se LENA (+ Debit)</option><option value="CR">Dealer ko DENA (− Credit)</option></select></div>
<div><label>Amount ₹ <span class="req">*</span></label><input type="number" id="wsj-amt"></div>
<div class="full"><label>Narration <span class="req">*</span></label><input id="wsj-notes" placeholder="kis liye — ledger mein dikhega"></div></div>
<div style="margin-top:.8rem"><button class="btn" onclick="wsJournalSave('${code}')">Save</button> <button class="btn ghost" onclick="closeModal();wsShowLedger('${code}')">✖</button></div>`);
}
async function wsJournalSave(code){
const amt=num($("wsj-amt").value), notes=String($("wsj-notes").value||"").trim(); if(!(amt>0)) return toast("Amount likho."); if(!notes) return toast("Narration likho.");
busy(true,"Saving…");
try{ const r=await gsRun("wsJournal",[{party_code:code, jdate:$("wsj-date").value, amount:amt, direction:$("wsj-dir").value, notes}]); busy(false); closeModal(); toast(r.jno+" ✓"); window.WS=null; await wsLoad(true); wsShowLedger(code); }
catch(e){ busy(false); toast(e.message); }
}
async function wsJournalCancel(jno, code){ if(!confirm(jno+" cancel karni hai?")) return; busy(true,"…"); try{ await gsRun("wsJournalCancel",[jno]); busy(false); toast("Cancelled"); window.WS=null; await wsLoad(true); wsShowLedger(code); }catch(e){ busy(false); toast(e.message); } }
async function wsLedgerMark(code, ref, on){ // v73: Tally-jaisa green mark
try{ await gsRun("wsLedgerMark",[code, ref, !!on]); const tr=document.getElementById("wsl-r-"+ref); if(tr){ tr.classList.toggle("row-green", !!on); const td=tr.cells[0]; td.innerHTML= on? '✅' : '<span style="opacity:.35">☐</span>'; td.title= on? 'Marked by '+(USER&&USER.Name||'')+' — click to unmark' : 'Click = mark (green)'; td.setAttribute("onclick", `wsLedgerMark('${code}','${ref}',${on?0:1})`); } }
catch(e){ toast(e.message); }
}
async function wsOpeningEdit(code){ // v61: Admin — opening balance change
const p=wsPartyByCode(code)||{}; const v=prompt(p.name+" ka naya opening balance (lena + / dena −):", String(num(p.opening_balance)));
if(v===null) return; const amt=num(v); const note=prompt("Reason (optional):")||"";
busy(true,"Saving…");
try{ await gsRun("wsPartyOpening",[code, amt, note]); busy(false); toast("Opening balance "+money(amt)+" ✓"); window.WS=null; await wsLoad(true); wsShowLedger(code); }
catch(e){ busy(false); toast(e.message); }
}
function wsLedJump(inp){ const v=inp.value.trim(); const m=v.match(/\[([^\]]+)\]\s*$/); const p=m? wsPartyByCode(m[1]) : wsParties().find(x=>x.name.toLowerCase()===v.toLowerCase()); if(!p) return toast("Party list se chuno."); inp.value=""; wsShowLedger(p.code); }
async function wsShowLedger(code){
if(!code) return;
if(window._wsTab!=="ledger") window._wsTab="ledger";
if(window._wsLedOpen!==code){ window._wsLedOpen=code; render(); } // v118: pehle layout (sticky bar), phir data
busy(true,"Ledger…");
try{
const rows=await gsRun("wsPartyLedger",[code]); busy(false); window._wsLedRows={code, rows};
const p=wsPartyByCode(code)||{};
let run=num(p.opening_balance);
const kindLabel=(r)=>{ const k=String(r.kind||""); return k==="SALE"?"Sale":k==="SRETURN"?"Sale Return":k==="PURCHASE"?"Purchase":k==="IN"||k==="RECEIPT"?"Receipt":k==="OUT"||k==="PAYMENT"?"Payment":k==="REBATE"?"Rebate":k==="JOURNAL"?"Misc entry":k; };
const refLink=(r)=>{ const ref=String(r.ref||""); return /^(SV|SR|PV|HO|OP)/.test(ref)? `<a href="javascript:void 0" onclick="window._wsBackLedger='${esc(code)}';wsViewVoucher('${esc(ref)}')"><b>${esc(ref)}</b></a>` : `<b>${esc(ref)}</b>`; }; // v64: voucher edit ke baad wapas isi ledger par
let tDr=0, tCr=0;
const body=`<div class="rowline" style="margin-top:.6rem;font-size:1rem"><span>Opening balance</span><b>${money(run)} ${isAdmin()?`<button class="btn small ghost" title="Opening balance badlo (Admin)" onclick="wsOpeningEdit('${code}')">✎</button> <button class="btn small dark" title="Misc / journal entry (Admin)" onclick="wsJournalForm('${code}')">＋ Misc entry</button>`:""}</b></div>
<div class="muted" style="font-size:.74rem;margin:.3rem 0">✔ column: entry pe tick lagao to row green ho jaati hai (sabko dikhta hai — milaan/reconcile ke liye). Dobara click = hat jaata hai.</div>
<div class="tbl-wrap"><table><tr><th style="width:34px">✔</th><th>Date</th><th>Voucher No</th><th>Type</th><th class="r">Debit</th><th class="r">Credit</th><th class="r">Balance</th><th></th></tr>
${rows.map(r=>{ const pa=r.check_status && r.check_status!=="Approved"; const d=num(r.delta); run+=d; const dr= d>0? d : (pa && (r.kind==="SALE"||r.kind==="PURCHASE")? 0 : 0); const cr= d<0? -d : 0; if(!pa){ tDr+=dr; tCr+=cr; }
const mk=!!r.marked; return `<tr id="wsl-r-${esc(r.ref)}" class="${mk?'row-green':''}" style="${pa?'opacity:.7':''}"><td class="c" style="cursor:pointer" title="${mk?'Marked by '+esc(r.marked_by||'')+' — click to unmark':'Click = mark (green)'}" onclick="wsLedgerMark('${esc(code)}','${esc(r.ref)}',${mk?0:1})">${mk?'✅':'<span style="opacity:.35">☐</span>'}</td><td>${fmtDate(r.d)}</td><td>${refLink(r)}</td><td>${esc(kindLabel(r))}${r.source?' <span class="muted">· '+esc(r.source)+'</span>':''}${r.kind==="JOURNAL"&&r.notes?' <span class="muted">· '+esc(r.notes)+'</span>':''}${pa?' <span class="pill p-warn" style="font-size:.62rem">approval pending · '+money(r.amt)+'</span>':''}</td><td class="r">${dr?money(dr):""}</td><td class="r">${cr?money(cr):""}</td><td class="r"><b>${money(run)}</b></td><td>${/^WP/.test(String(r.ref||""))?`${isAdmin()?`<button class="btn small ghost" title="Payment edit (Admin)" onclick="wsPayEditForm('${esc(r.ref)}')">✎</button>`:""}<button class="btn small danger ghost" title="Payment cancel" onclick="wsCancelPay('${esc(r.ref)}','${esc(code)}')">✖</button>`:""}${/^JV/.test(String(r.ref||""))&&isAdmin()?`<button class="btn small danger ghost" title="Entry cancel" onclick="wsJournalCancel('${esc(r.ref)}','${esc(code)}')">✖</button>`:""}</td></tr>`;}).join("")||'<tr><td colspan="7" class="muted">Koi entry nahi.</td></tr>'}
<tr style="border-top:2px solid var(--brand)"><td colspan="4" class="r"><b>TOTAL</b></td><td class="r"><b>${money(tDr)}</b></td><td class="r"><b>${money(tCr)}</b></td><td class="r"><b>${money(run)}</b></td><td></td></tr>
<tr><td colspan="6" class="r"><b>CLOSING ${run>=0?"(lena)":"(dena)"}</b></td><td class="r"><b>${money(Math.abs(run))}</b></td><td></td></tr></table></div>`;
const html=`<div class="card"><div class="section-h"><h3>📒 ${esc(p.name||code)} <span class="muted">${esc(code)}</span></h3><div class="ln"></div><span class="muted" style="font-size:.78rem">Closing: <b style="color:${run>0?'var(--bad)':'var(--ok)'}">${money(Math.abs(run))} ${run>=0?'DR':'CR'}</b></span></div>${body}</div>`;
window._wsLedBody={code, html}; // v118: re-render par bhi ledger bana rahe
const el=$("wsl-out"); if(el){ el.innerHTML=html; try{window.scrollTo(0,0);}catch(e){} } else openModal("Ledger — "+(p.name||code), body);
}catch(e){ busy(false); toast(e.message); }
}

/* ===== v118: ledger share (WhatsApp PDF, slip ke andar item detail) + print ===== */
async function wsLedgerHTML(code){
const p=wsPartyByCode(code)||{}; let rows=(window._wsLedRows&&window._wsLedRows.code===code)? window._wsLedRows.rows : await gsRun("wsPartyLedger",[code]);
const vs=await gsRun("wsPartyVouchers",[code]); const byV={}; (vs||[]).forEach(v=>{ byV[v.vno]=v; });
const kindLabel=k=>({SALE:"Sale",SRETURN:"Sale Return",PURCHASE:"Purchase",IN:"Receipt",RECEIPT:"Receipt",OUT:"Payment",PAYMENT:"Payment",REBATE:"Rebate",JOURNAL:"Misc entry"})[k]||k;
let run=num(p.opening_balance), tDr=0, tCr=0;
const trs=rows.filter(r=>!(r.check_status && r.check_status!=="Approved")).map(r=>{ const d=num(r.delta); run+=d; const dr=d>0?d:0, cr=d<0?-d:0; tDr+=dr; tCr+=cr; const v=byV[r.ref];
 const det=v&&v.items&&v.items.length? `<div class="it">${v.items.map(i=>esc(i.name)+" × "+q2(i.qty)+" "+esc(i.unit||"Box")+(num(i.price)?" @ "+money(i.price)+" = "+money(i.amount):"")).join("<br>")}${v.notes?'<br><i>'+esc(v.notes)+'</i>':''}</div>` : (r.kind==="JOURNAL"&&r.notes?`<div class="it"><i>${esc(r.notes)}</i></div>`:(r.source?`<div class="it">${esc(r.source)}</div>`:""));
 return `<tr><td>${fmtDate(r.d)}</td><td><b>${esc(r.ref||"")}</b> · ${esc(kindLabel(String(r.kind||"")))}${det}</td><td class="r">${dr?money(dr):""}</td><td class="r">${cr?money(cr):""}</td><td class="r"><b>${money(Math.abs(run))} ${run>=0?"Dr":"Cr"}</b></td></tr>`; }).join("");
return { html:`<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#111;margin:14px}h1{font-size:17px;margin:0;color:#0B1D33}.sub{color:#555;font-size:10px;margin-bottom:8px}table{width:100%;border-collapse:collapse}th{background:#0B1D33;color:#fff;font-size:10px;padding:5px 6px;text-align:left}td{border-bottom:1px solid #ddd;padding:5px 6px;vertical-align:top}.r{text-align:right;white-space:nowrap}.it{color:#444;font-size:9.5px;margin-top:2px;line-height:1.35}.tot td{border-top:2px solid #0B1D33;font-weight:bold;background:#F4F7FB}.box{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #0B1D33;padding-bottom:6px;margin-bottom:8px}.bal{font-size:14px;font-weight:bold;color:${run>0?'#B42318':'#1A7F37'}}</style></head><body>
<div class="box"><div><h1>BANSAL SALES CORPORATION</h1><div class="sub">Ledger statement · ${esc(p.name||code)} (${esc(code)})${p.phone?' · '+esc(p.phone):''}</div></div><div style="text-align:right"><div class="sub">As on ${fmtDate(todayStr())}</div><div class="bal">${money(Math.abs(run))} ${run>=0?"Dr (lena)":"Cr (dena)"}</div></div></div>
<table><tr><th style="width:70px">Date</th><th>Particulars</th><th class="r" style="width:85px">Debit</th><th class="r" style="width:85px">Credit</th><th class="r" style="width:100px">Balance</th></tr>
<tr><td></td><td><b>Opening balance</b></td><td></td><td></td><td class="r"><b>${money(Math.abs(num(p.opening_balance)))} ${num(p.opening_balance)>=0?"Dr":"Cr"}</b></td></tr>
${trs}<tr class="tot"><td></td><td>TOTAL</td><td class="r">${money(tDr)}</td><td class="r">${money(tCr)}</td><td class="r">${money(Math.abs(run))} ${run>=0?"Dr":"Cr"}</td></tr></table>
<div class="sub" style="margin-top:8px">Dr = aapse lena · Cr = aapko dena · Kisi entry par sawaal ho to is number par reply karein. Dhanyawad 🙏</div></body></html>`, bal:run, name:p.name||code, phone:String((p.phones||p.phone||"")).split(/[,/ ]+/)[0]||"" };
}
async function wsLedgerPrint(code){ busy(true,"Print…"); try{ const o=await wsLedgerHTML(code); busy(false); printHTML(o.html); }catch(e){ busy(false); toast(e.message); } }
async function wsLedgerShare(code){ busy(true,"Ledger PDF ban raha hai…");
try{ const o=await wsLedgerHTML(code); const res=await gsRun("ledgerPdf",["Ledger "+o.name+" "+todayStr(), o.html]); busy(false);
const digits=String(o.phone||"").replace(/\D/g,""); const ph=digits.length===10?"91"+digits:digits; const bal=o.bal;
const msg="Namaste 🙏 "+o.name+" ji,\nBansal Sales Corporation ki taraf se aapka ledger attached hai.\n\n"+(bal>=0?"Outstanding: ":"Aapka advance: ")+money(Math.abs(bal))+"\nDhanyawad 🙏";
const linkMsg="Namaste 🙏 "+o.name+" ji,\nBansal Sales Corporation ki taraf se aapka ledger:\n\n📄 Ledger PDF: "+res.url+"\n\n"+(bal>=0?"Outstanding: ":"Aapka advance: ")+money(Math.abs(bal))+"\nDhanyawad 🙏";
let file=null; try{ if(res.b64&&window.File){ const bin=atob(res.b64); const arr=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) arr[i]=bin.charCodeAt(i); file=new File([arr],(res.name||"Ledger.pdf"),{type:"application/pdf"}); } }catch(_e){ file=null; }
const canShare=!!(file&&navigator.share&&navigator.canShare&&navigator.canShare({files:[file]}));
window._waL={file, msg, linkMsg, ph, url:res.url, name:o.name};
openModal("📲 Ledger WhatsApp par bhejo — "+o.name, `<div class="muted" style="margin-bottom:.8rem">${bal>=0?"Outstanding":"Advance"}: <b>${money(Math.abs(bal))}</b> · ${esc(o.phone||"number nahi")}</div>
${canShare?`<button class="btn" style="width:100%;background:#25D366;margin-bottom:.6rem;justify-content:center" onclick="waLedgerShare()">📲 WhatsApp par PDF bhejo (seedha file)</button><p class="muted" style="font-size:.75rem;margin:0 0 .8rem">Share sheet → WhatsApp → <b>${esc(o.name)}</b> ka contact → PDF attach.</p>`:`<p class="muted" style="font-size:.78rem;margin:0 0 .8rem">Is device par seedha file-share nahi (phone par chalta hai). PDF download karke attach karo, ya link wala message bhejo.</p>`}
<div style="display:flex;gap:.5rem;flex-wrap:wrap"><button class="btn ghost small" onclick="waLedgerDownload()">⬇ PDF download</button><button class="btn ghost small" onclick="waLedgerLink()">🔗 Link wala message bhejo</button></div>`);
}catch(e){ busy(false); toast("PDF nahi bana: "+e.message); } }
/* ============================ PRINT (A5 landscape, Original | Duplicate) ============================ */
async function wsCancelPay(pno, code){ // v51: payment cancel ab ledger se (Recent list hata di)
if(!confirm(pno+" cancel karna hai? Ledger se hat jayegi.")) return;
busy(true,"Cancelling…");
try{ await gsRun("wsPayCancel",[pno]); busy(false); toast(pno+" cancelled ✓"); window._wsCB=null; window._wsCBR=null; window.WS=null; await wsLoad(true); if(code) wsShowLedger(code); else render(); }
catch(e){ busy(false); toast(e.message); }
}
function wsPrintVoucher(vno){
if(!((WS&&WS.vouchers)||[]).some(x=>x.vno===vno)){ wsVEnsure(vno).then(x=>{ if(x) wsPrintVoucher(vno); }); return; } // v107
const v=((WS&&WS.vouchers)||[]).find(x=>x.vno===vno)||{};
const retail=!!v.src_est; // v48: retail-origin → 3 options, default customer rate
const opt=(val,label,chk)=>`<label style="display:flex;align-items:center;gap:.5rem;padding:.5rem;border:1px solid var(--line);border-radius:8px;margin-bottom:.4rem;cursor:pointer;text-transform:none;font-weight:600"><input type="radio" name="wsprt" value="${val}" ${chk?'checked':''} style="width:auto"> ${label}</label>`;
openModal("🖨 Print — "+vno, `
${opt(0,"Without price (loader / driver ke liye)",!retail)}
${opt(1,"Wholesale rate (dealer ke liye)",false)}
${retail?opt(2,"Customer rate (retail estimate ka rate · customer ke liye)",true):""}
<div style="margin-top:.8rem"><button class="btn" onclick="(function(){ var m=0; try{ m=Number(document.querySelector('input[name=wsprt]:checked').value); }catch(e){} closeModal(); wsPrintVoucherData('${vno}', m); })()">🖨 Print</button></div>`);
}
function wsPrintVoucherData(vno, mode){ // mode: 0 = no price · 1 = wholesale rate · 2 = customer (retail) rate
const v=((WS&&WS.vouchers)||[]).find(x=>x.vno===vno);
if(!v){ wsVEnsure(vno).then(x=>{ if(x) wsPrintVoucherData(vno, mode); else toast("Voucher nahi mila."); }); return; } // v107
if(mode===true) mode=1; if(mode===false) mode=0;
const withPrice=mode>0, cust=mode===2;
const title=v.vtype==="SALE"?"ESTIMATE":v.vtype==="SRETURN"?"SALE RETURN":v.vtype==="HOLD"?"SALES ORDER":v.vtype; // v71.1: sale print par "ESTIMATE"
const rate=i=> cust? num(i.retail_price) : num(i.price);
const cItems=(v.items||[]).reduce((a,i)=>a+num(i.qty)*num(i.retail_price),0);
const itemsTotal= cust? cItems : num(v.items_total);
const disc= cust? num(v.retail_discount) : 0;
const grand= cust? Math.round(cItems + num(v.cartage) + num(v.unloading) - disc) : num(v.grand_total); // v89: customer print bhi round
const tq=(v.items||[]).reduce((a,i)=>a+num(i.qty),0);
const rows=(v.items||[]).map(i=>`<tr><td class="it">${esc(i.item_name)}${cust||!i.batch?"":` <span class="bt">· ${esc(i.batch)}</span>`}${i.narration?`<div class="nr">${esc(i.narration)}</div>`:""}</td><td class="r q">${qn(i.qty)}${num(i.pcs)>0?`<div style="font-size:11px;font-weight:normal">(${qn(i.pcs)} pcs)</div>`:""}</td><td class="r">${withPrice?money(rate(i)).replace("₹",""):""}</td><td class="c">${esc(i.unit||"Box").toUpperCase()}</td><td class="r">${withPrice?money(num(i.qty)*rate(i)).replace("₹",""):""}</td></tr>`).join("");
const extras=withPrice? [["Items total",itemsTotal],(!cust&&num(v.disc_pct))?["Discount "+num(v.disc_pct)+"%",-num(v.disc_amt)]:null,num(v.cartage)?["Cartage",num(v.cartage)]:null,num(v.unloading)?["Unloading",num(v.unloading)]:null,disc?["Discount",-disc]:null,(!cust&&num(v.round_off))?["Round off",num(v.round_off)]:null].filter(Boolean) : [];
const extraHtml=extras.length>1? extras.map(x=>`<div class="ex"><span>${x[0]}</span><span>${(x[1]<0?"-":"")+money(Math.abs(x[1])).replace("₹","")}</span></div>`).join("") : "";
const site=[v.delivery_address?esc(v.delivery_address):"", v.delivery_phone?'<b style="font-size:16px">Ph: '+esc(v.delivery_phone)+'</b>':""].filter(Boolean).join("<br>"); // v99: phone bold/bada
const p=wsPartyByCode(v.party_code)||{};
const who= cust? `${esc(v.customer_name||"")}${v.customer_phone?" · "+esc(v.customer_phone):""}` : `${esc(v.party_name)}${p.phone?" · "+esc(p.phone):""}`;
const half=(label)=>`<div class="half"><div class="top"><span class="copy">( ${label} )</span><h1>${title}</h1><span class="copy r2">${esc(v.vno)}${v.src_est?" · "+esc(v.src_est):""}</span></div>
<div class="box">
<div class="hd"><div class="pn">${who}${(!cust&&v.customer_name)?`<div class="sub">Customer: ${esc(v.customer_name)}${v.customer_phone?" · "+esc(v.customer_phone):""}</div>`:""}</div><div class="bn"><b>Bl.No.</b> &nbsp;${esc(v.vno)}</div><div class="bd"><b>Bl.Dt :</b> &nbsp;${fmtDate(v.vdate)}</div></div>
<table class="main"><thead><tr><th>Particulars</th><th class="q">Qnty</th><th>Rate</th><th>Per</th><th>Amount</th></tr></thead>
<tbody>${rows}<tr class="fill"><td></td><td></td><td></td><td></td><td></td></tr>
<tr class="tot"><td class="r">TOTAL</td><td class="r q">${qn(tq)}</td><td class="r" colspan="2">${withPrice?"Total":""}</td><td class="r">${withPrice?money(itemsTotal).replace("₹",""):""}</td></tr></tbody></table>
<div class="ft"><div class="site"><div class="sl">SITE AT</div><div class="sa">${site||"&nbsp;"}</div>${v.vtype==="HOLD"?`<div class="so">SALES ORDER — maal roka gaya hai, bill nahi bana.</div>`:""}${v.notes?`<div class="rm">Narration: ${esc(v.notes)}</div>`:""}<div class="as">Auth. Signatory</div></div>
<div class="gt">${extraHtml}<div class="gl">Grand Total</div><div class="gv">${withPrice?money(grand).replace("₹",""):""}</div></div></div>
</div>
<div class="meta">By ${esc(v.created_by)} · ${esc(String(v.created_at).slice(0,16).replace("T"," "))}${v.auto_person?" · Auto: <b>"+esc(v.auto_person)+"</b>":""}${v.status==="Cancelled"?" · <b style='color:#C0392B'>CANCELLED</b>":""}</div></div>`;
printHTML(`<!DOCTYPE html><html><head><title>${esc(v.vno)}</title><style>
@page{size:A4 landscape;margin:7mm}
html,body{margin:0;padding:0} body{font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#000}
.sheet{display:flex;width:100%;box-sizing:border-box;height:194mm}
.half{width:50%;box-sizing:border-box;padding:0 4mm;display:flex;flex-direction:column}
.half:first-child{border-right:2px dashed #000}
.top{display:flex;justify-content:space-between;align-items:flex-end;margin:0 0 2mm} .copy{font-size:10px} .r2{font-weight:bold;font-size:12px}
h1{font-size:20px;margin:0;letter-spacing:1px;text-align:center}
.box{border:2px solid #000;flex:1;display:flex;flex-direction:column}
.hd{display:flex;border-bottom:2px solid #000;font-size:13px} .hd>div{padding:2.5mm 2mm} .pn{flex:1;font-weight:bold;border-right:2px solid #000;font-size:14px} .bn{width:28%;border-right:2px solid #000;font-size:13px} .bd{width:30%;font-size:13px} .sub{font-weight:normal;font-size:11px;margin-top:1mm}
table.main{width:100%;border-collapse:collapse;flex:1;height:100%} table.main th,table.main td{border-right:2px solid #000;padding:1.5mm 2mm;vertical-align:top} table.main th:last-child,table.main td:last-child{border-right:0}
table.main th{border-bottom:2px solid #000;font-size:13px;text-align:center;padding:3mm 2mm}
table.main th:nth-child(1){width:42%} table.main th:nth-child(2){width:15%} table.main th:nth-child(3){width:14%} table.main th:nth-child(4){width:9%}
td.it{font-weight:bold;font-size:15px;text-transform:uppercase} .bt{font-size:12px;font-weight:bold} .nr{font-size:13px;font-style:italic;font-weight:bold;text-transform:none;color:#000} td.q{font-size:15px;font-weight:bold} .r{text-align:right;white-space:nowrap} .c{text-align:center} td{font-size:14px}
tr.fill td{height:100%} tr.tot td{border-top:2px solid #000;border-bottom:2px solid #000;font-weight:bold;font-size:14px;padding:2mm}
.ft{display:flex;min-height:30mm} .site{flex:1;border-right:2px solid #000;padding:2mm;position:relative;display:flex;flex-direction:column} .sl{font-weight:bold;font-size:14px} .sa{font-size:13px;margin-top:1.5mm;line-height:1.45} .so{font-weight:bold;font-size:11px;margin-top:1.5mm} .rm{font-size:14px;font-weight:bold;margin-top:1.5mm;text-transform:none} .as{margin-top:auto;text-align:right;font-weight:bold;font-size:12px;padding-top:3mm}
.gt{width:42%;padding:2mm;display:flex;flex-direction:column;justify-content:flex-end} .ex{display:flex;justify-content:space-between;font-size:12px;padding:.5mm 0} .gl{font-weight:bold;font-size:12px;margin-top:1mm} .gv{font-weight:bold;font-size:20px;text-align:right}
.meta{font-size:9px;color:#444;margin-top:1.5mm}
@media screen{body{background:#eee;padding:10px} .sheet{background:#fff;width:290mm;margin:auto;box-shadow:0 2px 8px #0003;padding:5mm}}
</style></head><body><div class="sheet">${half("ORIGINAL COPY")}${half("Duplicate Copy")}</div></body></html>`, true);
}

window._WS_BUILD="WS v57 — Admin cash any date";
window.vWSAcct=vWSAcct; window.wsLoad=wsLoad; window.wsReload=wsReload;
