// ============================================================
// KuchUnique backend (Cloudflare Worker + D1 database)
// Simple code: one file, easy for a beginner to read.
//
// What it does:
//   POST /apply                     -> save Apply to Buy form
//   GET  /admin                     -> private admin page
//   GET  /api/admin/applications    -> list (password needed)
//   PATCH /api/admin/applications/5 -> approve/reject (password)
//
// Admin password = Cloudflare secret ADMIN_TOKEN.
// If that secret is not set, admin APIs stay closed.
// Never write the password in this file.
//
// Customer email = Resend, ready but OFF until the Cloudflare
// secret RESEND_API_KEY is set and kuchunique.com DNS is verified
// in Resend (SPF + DKIM). Optional variable EMAIL_FROM can change
// the sender. Never write the API key in this file.
// ============================================================

import { LOGO_BASE64 } from "./logo.js";

const ALLOWED_ORIGINS = [
  "https://kuchunique.com",
  "https://www.kuchunique.com",
];
const STATUSES = ["New", "Under Review", "Approved", "Rejected"];
// Same list as the website State dropdown.
const STATES = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Andaman and Nicobar Islands",
  "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Jammu and Kashmir",
  "Ladakh",
  "Lakshadweep",
  "Puducherry"
];
const LOGO_URL = "https://kuchunique-backend.kuchunique.workers.dev/logo.png";

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const headers = { "Content-Type": "application/json", "Vary": "Origin" };
  if (ALLOWED_ORIGINS.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type";
  }
  return headers;
}

function json(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders(request),
  });
}

// Clean one form field: text only, trimmed, limited length.
function clean(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

async function saveApplication(request, env) {
  const origin = request.headers.get("Origin") || "";
  if (!ALLOWED_ORIGINS.includes(origin)) {
    return json(request, { ok: false, error: "Not allowed." }, 403);
  }

  let data;
  try {
    data = await request.json();
  } catch {
    return json(request, { ok: false, error: "Invalid form data." }, 400);
  }

  // Spam trap: real customers never see/fill this hidden field.
  // Name is unusual on purpose, so browser autofill does not fill it.
  // Never return success here: nothing was saved in the database.
  if (clean(data.ku_trap, 100)) {
    return json(request, { ok: false, error: "Your application could not be submitted. Please try again." }, 400);
  }

  const app = {
    name: clean(data.name, 120),
    phone: clean(data.phone, 30),
    email: clean(data.email, 160).toLowerCase(),
    city: clean(data.city, 100),
    state: clean(data.state, 80),
    interest: clean(data.collection || data.interest, 40),
    budget: clean(data.budget, 100),
    social: clean(data.social, 300),
    occasion: clean(data.why || data.occasion, 2000),
  };

  if (!app.name || !app.phone || !app.city || !app.occasion) {
    return json(request, { ok: false, error: "Please fill all required fields." }, 400);
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(app.email)) {
    return json(request, { ok: false, error: "Please enter a valid email." }, 400);
  }
  if (!/^[+0-9][0-9\s()\-]{6,29}$/.test(app.phone)) {
    return json(request, { ok: false, error: "Please enter a valid phone number." }, 400);
  }
  if (!STATES.includes(app.state)) {
    return json(request, { ok: false, error: "Please select your state." }, 400);
  }
  if (!["Women", "Men", "Women and Men"].includes(app.interest)) {
    return json(request, { ok: false, error: "Please select a collection." }, 400);
  }

  const result = await env.DB.prepare(
    `INSERT INTO applications
       (name, phone, email, city, state, interest, budget, social, occasion)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    app.name, app.phone, app.email, app.city, app.state,
    app.interest, app.budget, app.social, app.occasion
  ).run();

  return json(request, { ok: true, id: result.meta.last_row_id }, 201);
}

// ---------- Customer email (Approved / Rejected) ----------
// Escape customer text before putting it inside email HTML.
function esc(value) {
  return String(value || "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// One luxury email layout. Only the words change for Approved/Rejected.
// Email apps need simple table layout and inline style, so keep it this way.
function customerEmail(app, status) {
  const approved = status === "Approved";
  const subject = approved
    ? "KuchUnique | Your application has been approved"
    : "KuchUnique | Update on your application";
  const heading = approved ? "You Are Invited" : "Thank You";
  const message = approved
    ? "Your application has been approved. It is our pleasure to invite you to experience KuchUnique, a house created for those who understand true luxury. Our team will contact you personally with the next steps."
    : "Thank you for your interest in KuchUnique and for taking the time to apply. After careful review, we are unable to extend an invitation at this time. We truly appreciate your understanding and wish you the very best.";
  const html = `<!doctype html><html><body style="margin:0;background:#ece5d8;font-family:Georgia,'Times New Roman',serif;color:#17130e">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:36px 14px">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fbf8f1;border:1px solid #c9a45c">
    <tr><td align="center" style="background:#11100e;padding:34px 30px 26px">
      <img src="${LOGO_URL}" width="120" alt="KuchUnique" style="display:block;border:0">
      <div style="color:#d8b96e;letter-spacing:6px;font-size:22px;margin-top:14px">KUCHUNIQUE</div>
      <div style="color:#a99f8d;letter-spacing:3px;font-size:10px;margin-top:9px">FEELS LIKE ROYAL, BE LIKE ROYAL</div>
    </td></tr>
    <tr><td style="padding:46px 52px 18px;text-align:center">
      <div style="color:#a47c2c;letter-spacing:4px;font-size:11px">PRIVATE APPLICATION</div>
      <h1 style="font-weight:normal;font-size:38px;margin:18px 0 10px">${heading}</h1>
      <div style="width:54px;height:1px;background:#c9a45c;margin:18px auto"></div>
      <p style="font-size:17px;line-height:1.8;margin:0">Dear ${esc(app.name)},</p>
      <p style="font-size:16px;line-height:1.9;color:#4d463c">${message}</p>
      <p style="font-size:13px;letter-spacing:2px;color:#8a7a5c;margin-top:30px">APPLICATION #${app.id} &middot; ${esc(app.interest).toUpperCase()}</p>
    </td></tr>
    <tr><td align="center" style="padding:18px 40px 42px">
      <a href="https://kuchunique.com" style="display:inline-block;background:#11100e;color:#e5c97d;text-decoration:none;letter-spacing:3px;font-size:12px;padding:15px 28px">VISIT KUCHUNIQUE</a>
      <p style="font-size:12px;line-height:1.7;color:#8b8172;margin:30px 0 0">With compliments,<br><span style="letter-spacing:3px;color:#17130e">KUCHUNIQUE</span><br>Wear Your Crown</p>
    </td></tr>
  </table></td></tr></table></body></html>`;
  const text = `KUCHUNIQUE\nFeels Like Royal, Be Like Royal\n\nDear ${app.name},\n\n${message}\n\nApplication #${app.id}\nhttps://kuchunique.com\n\nWith compliments,\nKuchUnique`;
  return { subject, html, text };
}

// Send through Resend. Returns a simple result for the admin page.
// No RESEND_API_KEY secret = email stays off, nothing is sent.
async function sendCustomerEmail(env, app, status) {
  if (!env.RESEND_API_KEY) return "not_set_up";
  const email = customerEmail(app, status);
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + env.RESEND_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM || "KuchUnique <care@kuchunique.com>",
        to: [app.email],
        subject: email.subject,
        html: email.html,
        text: email.text,
      }),
    });
    return response.ok ? "sent" : "error";
  } catch {
    return "error";
  }
}

function isAdmin(request, env) {
  // No secret set = admin closed. This is intentional.
  if (!env.ADMIN_TOKEN) return false;
  return request.headers.get("Authorization") === "Bearer " + env.ADMIN_TOKEN;
}

async function adminApi(request, env, url) {
  if (!env.ADMIN_TOKEN) {
    return json(request, { ok: false, error: "Admin password is not set yet." }, 503);
  }
  if (!isAdmin(request, env)) {
    return json(request, { ok: false, error: "Wrong password." }, 401);
  }

  if (request.method === "GET" && url.pathname === "/api/admin/applications") {
    const rows = await env.DB.prepare(
      "SELECT * FROM applications ORDER BY id DESC LIMIT 500"
    ).all();
    return json(request, { ok: true, applications: rows.results });
  }

  const match = url.pathname.match(/^\/api\/admin\/applications\/(\d+)$/);
  if (request.method === "PATCH" && match) {
    const data = await request.json().catch(() => ({}));
    const status = clean(data.status, 30);
    const notes = clean(data.notes, 2000);
    if (!STATUSES.includes(status)) {
      return json(request, { ok: false, error: "Invalid status." }, 400);
    }
    // Read the old status first. Email goes only when status CHANGES
    // to Approved or Rejected, so Save again never sends a duplicate.
    const app = await env.DB.prepare(
      "SELECT * FROM applications WHERE id = ?"
    ).bind(Number(match[1])).first();
    if (!app) {
      return json(request, { ok: false, error: "Application not found." }, 404);
    }
    const result = await env.DB.prepare(
      "UPDATE applications SET status = ?, notes = ? WHERE id = ?"
    ).bind(status, notes, Number(match[1])).run();
    // Success only if the database really changed one row.
    if (!result.meta.changes) {
      return json(request, { ok: false, error: "Application not found." }, 404);
    }
    let email = "not_needed";
    if (app.status !== status && ["Approved", "Rejected"].includes(status)) {
      email = await sendCustomerEmail(env, app, status);
    }
    return json(request, { ok: true, id: Number(match[1]), status, email });
  }

  return json(request, { ok: false, error: "Not found." }, 404);
}

const ADMIN_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>KuchUnique Admin</title>
<style>
body{font-family:Arial,sans-serif;max-width:900px;margin:30px auto;padding:0 16px;background:#f5f0e8;color:#111}
.card{background:#fff;border:1px solid #ddd5c8;padding:18px;margin:14px 0}
button,input,select,textarea{font:inherit;padding:9px;margin:4px 4px 4px 0}
small{color:#6f6a63} textarea{width:100%;box-sizing:border-box}
.saved{color:#137333;font-weight:bold} .failed{color:#b3261e;font-weight:bold}
</style></head><body>
<h1>KUCHUNIQUE Admin</h1>
<p>Private applications. Enter the admin password set in Cloudflare.</p>
<input id="password" type="password" placeholder="Admin password">
<button onclick="loadApps()">Open</button>
<p id="msg"></p><div id="list"></div>
<script>
function esc(s){return String(s||'').replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function headers(){return {'Authorization':'Bearer '+document.getElementById('password').value,'Content-Type':'application/json'}}
async function loadApps(){
  const r=await fetch('/api/admin/applications',{headers:headers()});
  const d=await r.json();
  if(!d.ok){document.getElementById('msg').textContent=d.error;return}
  document.getElementById('msg').textContent=d.applications.length+' applications';
  document.getElementById('list').innerHTML=d.applications.map(function(a){
    return '<div class="card"><b>'+esc(a.name)+'</b> <small>#'+a.id+' | '+esc(a.created_at)+' | <span id="status'+a.id+'">'+esc(a.status)+'</span></small>'
    +'<p>'+esc(a.phone)+' | '+esc(a.email)+' | '+esc(a.city)+(a.state?', '+esc(a.state):'')+'<br>'+esc(a.interest)+' | Budget: '+esc(a.budget)+'<br>'+esc(a.social)+'</p>'
    +'<p>'+esc(a.occasion)+'</p>'
    +'<select id="s'+a.id+'">'+['New','Under Review','Approved','Rejected'].map(function(s){return '<option '+(s===a.status?'selected':'')+'>'+s+'</option>'}).join('')+'</select>'
    +'<textarea id="n'+a.id+'" placeholder="Your notes">'+esc(a.notes)+'</textarea>'
    +'<button id="save'+a.id+'" onclick="saveApp('+a.id+')">Save</button> <span id="saveMsg'+a.id+'"></span></div>';
  }).join('');
}
// Save one application and always show what happened.
// No page reload here, otherwise the Saved message would disappear.
async function saveApp(id){
  const button=document.getElementById('save'+id);
  const msg=document.getElementById('saveMsg'+id);
  const status=document.getElementById('s'+id).value;
  button.disabled=true; button.textContent='Saving...';
  msg.className=''; msg.textContent='Saving...';
  try{
    const r=await fetch('/api/admin/applications/'+id,{method:'PATCH',headers:headers(),
      body:JSON.stringify({status:status,notes:document.getElementById('n'+id).value})});
    const d=await r.json();
    if(!r.ok||!d.ok) throw new Error(d.error||'Save failed. Please try again.');
    document.getElementById('status'+id).textContent=d.status;
    msg.className='saved'; msg.textContent='Saved: '+d.status+(d.email==='sent'?' | Email sent':d.email==='not_set_up'?' | Email not set up yet':d.email==='error'?' | Email error':'');
  }catch(error){
    msg.className='failed'; msg.textContent='Error: '+error.message;
  }finally{
    button.disabled=false; button.textContent='Save';
  }
}
</script></body></html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS" && url.pathname === "/apply") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    if (request.method === "POST" && url.pathname === "/apply") {
      return saveApplication(request, env);
    }
    if (request.method === "GET" && url.pathname === "/logo.png") {
      // Public logo for customer emails.
      const bytes = Uint8Array.from(atob(LOGO_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, { headers: {
        "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
    }
    if (request.method === "GET" && url.pathname === "/admin") {
      return new Response(ADMIN_PAGE, {
        headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex" },
      });
    }
    if (url.pathname.startsWith("/api/admin/")) {
      return adminApi(request, env, url);
    }
    if (url.pathname === "/") {
      return json(request, { ok: true, service: "KuchUnique backend" });
    }
    return json(request, { ok: false, error: "Not found." }, 404);
  },
};
