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
// ============================================================

const ALLOWED_ORIGINS = [
  "https://kuchunique.com",
  "https://www.kuchunique.com",
];
const STATUSES = ["New", "Under Review", "Approved", "Rejected"];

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
  if (!["Women", "Men", "Women and Men"].includes(app.interest)) {
    return json(request, { ok: false, error: "Please select a collection." }, 400);
  }

  const result = await env.DB.prepare(
    `INSERT INTO applications
       (name, phone, email, city, interest, budget, social, occasion)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    app.name, app.phone, app.email, app.city,
    app.interest, app.budget, app.social, app.occasion
  ).run();

  return json(request, { ok: true, id: result.meta.last_row_id }, 201);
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
    await env.DB.prepare(
      "UPDATE applications SET status = ?, notes = ? WHERE id = ?"
    ).bind(status, notes, Number(match[1])).run();
    return json(request, { ok: true });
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
    return '<div class="card"><b>'+esc(a.name)+'</b> <small>#'+a.id+' | '+esc(a.created_at)+' | '+esc(a.status)+'</small>'
    +'<p>'+esc(a.phone)+' | '+esc(a.email)+' | '+esc(a.city)+'<br>'+esc(a.interest)+' | Budget: '+esc(a.budget)+'<br>'+esc(a.social)+'</p>'
    +'<p>'+esc(a.occasion)+'</p>'
    +'<select id="s'+a.id+'">'+['New','Under Review','Approved','Rejected'].map(function(s){return '<option '+(s===a.status?'selected':'')+'>'+s+'</option>'}).join('')+'</select>'
    +'<textarea id="n'+a.id+'" placeholder="Your notes">'+esc(a.notes)+'</textarea>'
    +'<button onclick="saveApp('+a.id+')">Save</button></div>';
  }).join('');
}
async function saveApp(id){
  await fetch('/api/admin/applications/'+id,{method:'PATCH',headers:headers(),
    body:JSON.stringify({status:document.getElementById('s'+id).value,notes:document.getElementById('n'+id).value})});
  loadApps();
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
