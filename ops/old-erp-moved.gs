// PURANE ERP (Apps Script) ke Code.gs mein — doGet() ki SABSE PEHLI line par ye paste karo:
//
//   function doGet(e){
//     if (erpMoved_()) return erpMovedPage_();      // <-- ye line add
//     ... purana code ...
//
// Phir Script Properties mein  ERP_MOVED = 1  set karo (Project Settings → Script properties).
// Wapas purana chalana ho to ERP_MOVED hata do. Bridge (doPost) waise hi chalta rahega — IMS/B2B/Docs/Tasks ke liye.

function erpMoved_(){ return PropertiesService.getScriptProperties().getProperty("ERP_MOVED") === "1"; }
function erpMovedPage_(){
  var url = "https://bsc-erp-web.vercel.app";
  var html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>BSC ERP</title>'
    + '<style>body{font-family:system-ui,Arial;background:#0B1220;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center}'
    + '.c{padding:2rem;max-width:420px}h1{font-size:1.6rem;margin:0 0 .6rem}a.b{display:inline-block;margin-top:1.2rem;background:#E8B23B;color:#000;font-weight:700;padding:.9rem 1.6rem;border-radius:12px;text-decoration:none;font-size:1.1rem}p{opacity:.85}</style></head>'
    + '<body><div class="c"><h1>ERP naye system par shift ho gaya hai</h1><p>Ab yahan entries nahi hongi. Naya ERP kholo aur wahi username / password use karo.</p>'
    + '<a class="b" href="' + url + '">Naya ERP kholo →</a><p style="font-size:.85rem;margin-top:1.4rem">Link phone ki home screen par save kar lo.</p></div></body></html>';
  return HtmlService.createHtmlOutput(html).setTitle("BSC ERP").addMetaTag("viewport","width=device-width,initial-scale=1");
}
