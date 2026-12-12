// ============================================================
// KuchUnique backend (Cloudflare Worker + D1 database)
// Simple code: one file, easy for a beginner to read.
//
// What it does:
//   POST /apply                     -> save Apply to Buy form
//   GET  /admin                     -> private admin page
//   GET  /favicon.png               -> KU crown browser icon
//   GET  /api/admin/applications    -> list (password needed)
//   PATCH /api/admin/applications/5 -> approve/reject (password)
//
// Admin password = Cloudflare secret ADMIN_TOKEN.
// If that secret is not set, admin APIs stay closed.
// Never write the password in this file.
//
// Email = Resend, using the Cloudflare secret RESEND_API_KEY.
// A new application emails the owner and confirms to the customer.
// Approved/Rejected emails the customer and sends the owner a copy.
// Customer WhatsApp is a free wa.me button. It opens WhatsApp with
// the message ready; a person still presses Send.
// Owner WhatsApp alert = CallMeBot, personal use only, using the
// Cloudflare secret CALLMEBOT_API_KEY. It sends Akshay only the new
// application number and admin link, never customer details.
// Owner phone alert = Telegram bot, using the Cloudflare secret
// TELEGRAM_BOT_TOKEN. It sends only "New Application", never customer
// details. ntfy is NOT used any more: it rejected alerts with 429.
// Never write the bot token in this file or logs.
// Optional variable EMAIL_FROM can change the sender.
// Never write the API key in this file.
// ============================================================

import { LOGO_BASE64 } from "./logo.js";
import { FAVICON_BASE64 } from "./favicon.js";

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
const ADMIN_URL = "https://kuchunique-backend.kuchunique.workers.dev/admin";
const OWNER_EMAIL = "akshaymishra218@gmail.com";

// Basic safety headers for every Worker response.
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const headers = { ...SECURITY_HEADERS,
    "Content-Type": "application/json", "Vary": "Origin" };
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

// ---------- Simple rate limits ----------
// We store a hash of the IP address, never the raw IP address.
// Form: 5 valid applications per IP per hour.
// Admin: 10 wrong passwords lock that IP for 15 minutes, then it
// opens by itself. A correct password clears the wrong-try count.
async function ipHash(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const bytes = new TextEncoder().encode("kuchunique-security-v1:" + ip);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, "0")).join("");
}

async function securityRow(env, kind, hash) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS security_limits (
    kind TEXT NOT NULL, ip_hash TEXT NOT NULL, count INTEGER NOT NULL,
    window_started INTEGER NOT NULL, locked_until INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (kind, ip_hash))`).run();
  return env.DB.prepare(
    "SELECT * FROM security_limits WHERE kind = ? AND ip_hash = ?"
  ).bind(kind, hash).first();
}

async function saveSecurityRow(env, kind, hash, count, started, lockedUntil) {
  await env.DB.prepare(`INSERT OR REPLACE INTO security_limits
    (kind, ip_hash, count, window_started, locked_until)
    VALUES (?, ?, ?, ?, ?)`).bind(kind, hash, count, started, lockedUntil).run();
}

async function formLimitReached(request, env) {
  const hash = await ipHash(request);
  const now = Date.now();
  let row = await securityRow(env, "form", hash);
  if (!row || now - row.window_started >= 60 * 60 * 1000) {
    row = { count: 0, window_started: now };
  }
  if (row.count >= 5) return true;
  await saveSecurityRow(env, "form", hash, row.count + 1, row.window_started, 0);
  return false;
}

async function saveApplication(request, env, ctx) {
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

  if (await formLimitReached(request, env)) {
    return json(request, { ok: false,
      error: "Too many applications from this connection. Please try again after one hour." }, 429);
  }

  const result = await env.DB.prepare(
    `INSERT INTO applications
       (name, phone, email, city, state, interest, budget, social, occasion)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    app.name, app.phone, app.email, app.city, app.state,
    app.interest, app.budget, app.social, app.occasion
  ).run();

  const id = result.meta.last_row_id;

  // WhatsApp Akshay in the background, so it never delays the form.
  // Only the application number and admin link are sent.
  ctx.waitUntil(sendOwnerWhatsAppAlert(env, id));

  // Telegram alert. The backend sends it itself, so nobody has to keep
  // checking the database. It has a short timeout and catches its own
  // errors. Text is only "New Application"; no customer detail is
  // passed to this function.
  await sendTelegramAlert(env);

  // Email both sides. The database row is already saved, and the
  // email function catches its own errors, so an email problem can
  // never fail the customer's form.
  await sendOwnerNotification(env, { ...app, id });
  await sendCustomerEmail(env, { ...app, id }, "Received");

  return json(request, { ok: true, id }, 201);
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
  // Three simple versions of the same luxury layout.
  const words = {
    Received: {
      subject: "KuchUnique | Your application has been received",
      heading: "Application Received",
      message: "Thank you for applying to KuchUnique. Your application has been received and is now under review. After careful review, we will contact you personally with the decision.",
    },
    Approved: {
      subject: "KuchUnique | Your application has been approved",
      heading: "You Are Invited",
      message: "Your application has been approved. It is our pleasure to invite you to experience KuchUnique, a house created for those who understand true luxury. Our team will contact you personally with the next steps.",
    },
    Rejected: {
      subject: "KuchUnique | Update on your application",
      heading: "Thank You",
      message: "Thank you for your interest in KuchUnique and for taking the time to apply. After careful review, we are unable to extend an invitation at this time. We truly appreciate your understanding and wish you the very best.",
    },
  }[status];
  const subject = words.subject;
  const heading = words.heading;
  const message = words.message;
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

// Send one email through Resend. Returns a simple result.
// No RESEND_API_KEY secret = email stays off, nothing is sent.
// Errors are caught here, so email can never break the website form.
async function sendResendEmail(env, to, email) {
  if (!env.RESEND_API_KEY) return "not_set_up";
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + env.RESEND_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM || "KuchUnique <care@kuchunique.com>",
        to: [to],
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

async function sendCustomerEmail(env, app, status) {
  return sendResendEmail(env, app.email, customerEmail(app, status));
}

// Short owner alert for a new application. Full details stay in admin.
async function sendOwnerNotification(env, app) {
  const subject = `KuchUnique | New application #${app.id}`;
  const html = `<!doctype html><html><body style="margin:0;background:#ece5d8;font-family:Georgia,'Times New Roman',serif;color:#17130e">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:36px 14px">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fbf8f1;border:1px solid #c9a45c">
    <tr><td align="center" style="background:#11100e;padding:28px 30px 22px">
      <img src="${LOGO_URL}" width="96" alt="KuchUnique" style="display:block;border:0">
      <div style="color:#d8b96e;letter-spacing:6px;font-size:20px;margin-top:12px">KUCHUNIQUE</div>
    </td></tr>
    <tr><td style="padding:38px 46px 16px">
      <div style="color:#a47c2c;letter-spacing:4px;font-size:11px;text-align:center">NEW PRIVATE APPLICATION</div>
      <h1 style="font-weight:normal;font-size:32px;text-align:center;margin:16px 0 8px">Application #${app.id}</h1>
      <div style="width:54px;height:1px;background:#c9a45c;margin:18px auto"></div>
      <p style="font-size:16px;line-height:1.9;color:#4d463c">
        <b>Name:</b> ${esc(app.name)}<br>
        <b>City / State:</b> ${esc(app.city)}, ${esc(app.state)}<br>
        <b>Interest:</b> ${esc(app.interest)}<br>
        <b>Phone:</b> ${esc(app.phone)}<br>
        <b>Email:</b> ${esc(app.email)}
      </p>
    </td></tr>
    <tr><td align="center" style="padding:16px 40px 40px">
      <a href="${ADMIN_URL}" style="display:inline-block;background:#11100e;color:#e5c97d;text-decoration:none;letter-spacing:3px;font-size:12px;padding:15px 28px">OPEN ADMIN</a>
    </td></tr>
  </table></td></tr></table></body></html>`;
  const text = `KUCHUNIQUE\nNew private application #${app.id}\n\nName: ${app.name}\nCity / State: ${app.city}, ${app.state}\nInterest: ${app.interest}\nPhone: ${app.phone}\nEmail: ${app.email}\n\nOpen admin: ${ADMIN_URL}`;
  return sendResendEmail(env, OWNER_EMAIL, { subject, html, text });
}

// Short owner copy when an application is Approved or Rejected.
async function sendOwnerStatusCopy(env, app, status) {
  const subject = `KuchUnique | Application #${app.id} ${status}`;
  const place = app.city + (app.state ? ", " + app.state : "");
  const html = `<!doctype html><html><body style="margin:0;background:#ece5d8;font-family:Georgia,'Times New Roman',serif;color:#17130e">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:36px 14px">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fbf8f1;border:1px solid #c9a45c">
    <tr><td align="center" style="background:#11100e;padding:28px 30px 22px">
      <img src="${LOGO_URL}" width="96" alt="KuchUnique" style="display:block;border:0">
      <div style="color:#d8b96e;letter-spacing:6px;font-size:20px;margin-top:12px">KUCHUNIQUE</div>
    </td></tr>
    <tr><td style="padding:38px 46px 16px;text-align:center">
      <div style="color:#a47c2c;letter-spacing:4px;font-size:11px">APPLICATION UPDATE</div>
      <h1 style="font-weight:normal;font-size:32px;margin:16px 0 8px">Application #${app.id} ${esc(status)}</h1>
      <p style="font-size:16px;line-height:1.9;color:#4d463c">${esc(app.name)}<br>${esc(place)}<br>${esc(app.interest)}</p>
    </td></tr>
    <tr><td align="center" style="padding:16px 40px 40px">
      <a href="${ADMIN_URL}" style="display:inline-block;background:#11100e;color:#e5c97d;text-decoration:none;letter-spacing:3px;font-size:12px;padding:15px 28px">OPEN ADMIN</a>
    </td></tr>
  </table></td></tr></table></body></html>`;
  const text = `KUCHUNIQUE\nApplication #${app.id} ${status}\n\n${app.name}\n${place}\n${app.interest}\n\nOpen admin: ${ADMIN_URL}`;
  return sendResendEmail(env, OWNER_EMAIL, { subject, html, text });
}

// Automatic WhatsApp alert to Akshay only, through CallMeBot.
// No CALLMEBOT_API_KEY secret = alert stays off, form works as normal.
// Privacy: only application number and admin link go to CallMeBot.
// Never add customer name, phone, email, city or any form detail here.
// Never log the API key or the full CallMeBot URL.
async function sendOwnerWhatsAppAlert(env, id) {
  if (!env.CALLMEBOT_API_KEY) return;
  try {
    const text = `KuchUnique: new application #${id}. Open admin: ${ADMIN_URL}`;
    const params = new URLSearchParams({
      phone: "+919768475780",
      text: text,
      apikey: env.CALLMEBOT_API_KEY,
    });
    await fetch("https://api.callmebot.com/whatsapp.php?" + params, {
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    // WhatsApp alert problem must never affect the saved application.
  }
}

// ---------- Telegram alert to Akshay ----------
// Small settings table in the same D1 database. It remembers which
// Telegram chat to alert, so Akshay never has to find a chat ID himself.
async function ensureSettings(env) {
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)"
  ).run();
}
async function getSetting(env, key) {
  await ensureSettings(env);
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?")
    .bind(key).first();
  return row ? row.value : "";
}
async function setSetting(env, key, value) {
  await ensureSettings(env);
  await env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) " +
    "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).bind(key, value).run();
}

// One Telegram Bot API call. The token is inside the URL, so never log
// the URL or the error itself. Callers log only the status number.
// Telegram can be slow sometimes: 5 seconds was too short and gave
// status 0. So wait up to 12 seconds, and if the network fails, try
// one more time. A real answer like 401 is never retried.
async function telegramApi(env, method, data) {
  // Copying from BotFather can add spaces, quotes or backticks. A real
  // token never has spaces, so remove spaces and outside quotes only;
  // never change the token itself, and never log it.
  const token = clean(env.TELEGRAM_BOT_TOKEN, 300)
    .replace(/\s+/g, "")
    .replace(/^["'`]+|["'`]+$/g, "");
  if (!token) return null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data || {}),
        signal: AbortSignal.timeout(12000),
      });
      // Status number only. 401/404 usually means the copied token is wrong.
      console.log("telegram " + method + " status " + response.status);
      return { status: response.status, body: await response.json().catch(() => ({})) };
    } catch {
      console.log("telegram " + method + " status 0 attempt " + attempt);
      if (attempt === 1) await new Promise((r) => setTimeout(r, 500));
    }
  }
  return { status: 0, body: {} };
}

// Instant alert on a new application. Text is exactly "New Application".
// No token or not connected yet = alert stays off, form works as normal.
// Any Telegram problem is caught here and can never fail the form.
async function sendTelegramAlert(env) {
  try {
    const chatId = await getSetting(env, "telegram_chat_id");
    if (!chatId) return;
    const result = await telegramApi(env, "sendMessage",
      { chat_id: chatId, text: "New Application" });
    if (result) console.log("telegram alert status " + result.status);
  } catch {
    console.log("telegram alert: failed");
  }
}

// Connect flow, admin password needed (checked in adminApi before this).
// Step 1 makes a short secret code and a Telegram link. Akshay opens the
// link and presses Start, so the bot receives that code from his phone.
// Step 2 finds that code and saves his chat. A stranger who only knows
// the bot name cannot connect, because he does not know the code.
async function telegramCode(request, env) {
  const me = await telegramApi(env, "getMe", {});
  if (!me) return json(request, { ok: false, error: "Telegram bot token is not set in Cloudflare yet." }, 503);
  if (me.status !== 200 || !me.body.result || !me.body.result.username) {
    // Status 0 = network/timeout, not a wrong token.
    const error = me.status === 0
      ? "Telegram network timeout (status 0). Token mat badlo, thodi der baad step 1 phir dabao."
      : "Telegram token check failed (status " + me.status + "). Copy the BotFather token again exactly into Cloudflare.";
    return json(request, { ok: false, error }, 502);
  }
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const random = crypto.getRandomValues(new Uint8Array(10));
  const code = "KU_" + Array.from(random, (n) => letters[n % letters.length]).join("");
  await setSetting(env, "telegram_connect_code", code);
  await setSetting(env, "telegram_connect_expires", String(Date.now() + 10 * 60 * 1000));
  return json(request, { ok: true, code,
    link: "https://t.me/" + me.body.result.username + "?start=" + code });
}

async function telegramConnect(request, env) {
  const code = await getSetting(env, "telegram_connect_code");
  const expires = Number(await getSetting(env, "telegram_connect_expires"));
  if (!code || Date.now() > expires) {
    return json(request, { ok: false, error: "Code expired. Press step 1 again." }, 400);
  }
  const updates = await telegramApi(env, "getUpdates",
    { timeout: 0, limit: 100, allowed_updates: ["message"] });
  if (!updates) return json(request, { ok: false, error: "Telegram bot token is not set in Cloudflare yet." }, 503);
  if (updates.status !== 200 || !Array.isArray(updates.body.result)) {
    return json(request, { ok: false, error: "Telegram check failed. Please try again." }, 502);
  }
  // Latest private chat that sent our exact code (Start button sends
  // "/start CODE"; typing the code by hand also works).
  let chatId = "";
  for (const update of updates.body.result) {
    const m = update.message;
    if (m && m.chat && m.chat.type === "private" &&
        (m.text === code || m.text === "/start " + code)) {
      chatId = String(m.chat.id);
    }
  }
  if (!chatId) {
    return json(request, { ok: false, error: "Code not found yet. Open the Telegram link, press Start, then press step 2 again." }, 400);
  }
  await setSetting(env, "telegram_chat_id", chatId);
  await setSetting(env, "telegram_connect_code", "");
  const hello = await telegramApi(env, "sendMessage",
    { chat_id: chatId, text: "KuchUnique alerts connected" });
  // Never return or log the chat ID.
  return json(request, { ok: true, connected: true,
    confirmation: !!hello && hello.status === 200 });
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
  const hash = await ipHash(request);
  const now = Date.now();
  let row = await securityRow(env, "admin", hash);
  if (row && row.locked_until > now) {
    return json(request, { ok: false,
      error: "Too many wrong passwords. Please try again after 15 minutes." }, 429);
  }
  if (!isAdmin(request, env)) {
    // Old wrong tries do not count forever.
    if (!row || now - row.window_started >= 15 * 60 * 1000) {
      row = { count: 0, window_started: now };
    }
    const count = row.count + 1;
    await saveSecurityRow(env, "admin", hash, count, row.window_started,
      count >= 10 ? now + 15 * 60 * 1000 : 0);
    return json(request, { ok: false, error: "Wrong password." }, 401);
  }
  // Correct password: clear this IP's wrong-try count.
  await env.DB.prepare(
    "DELETE FROM security_limits WHERE kind = ? AND ip_hash = ?"
  ).bind("admin", hash).run();

  if (request.method === "POST" && url.pathname === "/api/admin/telegram/code") {
    return telegramCode(request, env);
  }
  if (request.method === "POST" && url.pathname === "/api/admin/telegram/connect") {
    return telegramConnect(request, env);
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
    // Clear email result for the admin page:
    // no_change = same status, so no duplicate email is sent.
    // not_needed = New / Under Review, these never email the customer.
    // not_set_up comes only from sendCustomerEmail, when the key is missing.
    let email = app.status === status ? "no_change" : "not_needed";
    let adminEmail = email;
    if (app.status !== status && ["Approved", "Rejected"].includes(status)) {
      email = await sendCustomerEmail(env, app, status);
      adminEmail = await sendOwnerStatusCopy(env, app, status);
    }
    return json(request, { ok: true, id: Number(match[1]), status, email, admin_email: adminEmail });
  }

  return json(request, { ok: false, error: "Not found." }, 404);
}

const ADMIN_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>KuchUnique Admin</title>
<!-- Browser tab logo: owner transparent file, no background -->
<link rel="icon" type="image/png" sizes="900x900" href="/favicon.png?v=3">
<style>
body{font-family:Arial,sans-serif;max-width:900px;margin:30px auto;padding:0 16px;background:#f5f0e8;color:#111}
.card{background:#fff;border:1px solid #ddd5c8;padding:18px;margin:14px 0}
button,input,select,textarea{font:inherit;padding:9px;margin:4px 4px 4px 0}
small{color:#6f6a63} textarea{width:100%;box-sizing:border-box}
.saved{color:#137333;font-weight:bold} .failed{color:#b3261e;font-weight:bold}
.wa{display:inline-block;background:#128c4a;color:#fff;text-decoration:none;padding:10px 14px;margin:4px 4px 4px 0;font-weight:bold}
</style></head><body>
<h1>KUCHUNIQUE Admin</h1>
<p>Private applications. Enter the admin password set in Cloudflare.</p>
<input id="password" type="password" placeholder="Admin password">
<button onclick="loadApps()">Open</button>
<div class="card"><b>Telegram alert</b>
<p>Upar admin password daalo. Step 1 dabao, jo Telegram link aaye use kholo aur Start dabao. Phir yahan wapas aakar step 2 dabao.</p>
<button onclick="telegramStep1()">1. Get Telegram link</button> <span id="tgLink"></span><br>
<button onclick="telegramStep2()">2. Connect Telegram</button>
<p id="tgMsg"></p></div>
<p id="msg"></p><div id="list"></div>
<script>
function esc(s){return String(s||'').replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function headers(){return {'Authorization':'Bearer '+document.getElementById('password').value,'Content-Type':'application/json'}}
var appsById={};
// WhatsApp needs country code plus number, with no spaces or plus sign.
// A plain 10 digit Indian number gets 91 added in front.
function whatsappNumber(phone){
  var n=String(phone||'').replace(/\\D/g,'');
  if(n.indexOf('00')===0)n=n.slice(2);
  if(n.length===11&&n.charAt(0)==='0')n=n.slice(1);
  if(n.length===10)n='91'+n;
  return n;
}
// Free wa.me link. It only opens WhatsApp with the message ready.
// Akshay still presses Send inside WhatsApp.
function whatsappLink(a,status){
  var messages={
    'New':'Hello '+a.name+', thank you for applying to KuchUnique. Your application #'+a.id+' has been received and is under review. We will contact you personally with the decision. KuchUnique',
    'Under Review':'Hello '+a.name+', your KuchUnique application #'+a.id+' is under review. We will contact you personally with the decision. Thank you for your patience. KuchUnique',
    'Approved':'Hello '+a.name+', your KuchUnique application #'+a.id+' has been approved. You are invited to experience KuchUnique. Our team will contact you personally with the next steps. KuchUnique',
    'Rejected':'Hello '+a.name+', thank you for applying to KuchUnique. After careful review of application #'+a.id+', we are unable to extend an invitation at this time. We truly appreciate your understanding. KuchUnique'
  };
  return 'https://wa.me/'+whatsappNumber(a.phone)+'?text='+encodeURIComponent(messages[status]||messages['New']);
}
async function telegramStep1(){
  const msg=document.getElementById('tgMsg'); msg.className=''; msg.textContent='Wait...';
  try{
    const r=await fetch('/api/admin/telegram/code',{method:'POST',headers:headers()});
    const d=await r.json(); if(!d.ok) throw new Error(d.error||'Failed');
    document.getElementById('tgLink').innerHTML='<a target="_blank" rel="noopener" href="'+esc(d.link)+'">Open Telegram bot</a>';
    msg.textContent='Link kholo, Start dabao, phir step 2 dabao. Code 10 minute ke liye hai.';
  }catch(e){msg.className='failed';msg.textContent='Error: '+e.message}
}
async function telegramStep2(){
  const msg=document.getElementById('tgMsg'); msg.className=''; msg.textContent='Connecting...';
  try{
    const r=await fetch('/api/admin/telegram/connect',{method:'POST',headers:headers()});
    const d=await r.json(); if(!d.ok) throw new Error(d.error||'Failed');
    msg.className='saved'; msg.textContent=d.confirmation?'Connected. Telegram par confirmation bhi aaya hoga.':'Connected, lekin confirmation message nahi gaya.';
  }catch(e){msg.className='failed';msg.textContent='Error: '+e.message}
}
async function loadApps(){
  const r=await fetch('/api/admin/applications',{headers:headers()});
  const d=await r.json();
  if(!d.ok){document.getElementById('msg').textContent=d.error;return}
  document.getElementById('msg').textContent=d.applications.length+' applications';
  appsById={}; d.applications.forEach(function(a){appsById[a.id]=a});
  document.getElementById('list').innerHTML=d.applications.map(function(a){
    return '<div class="card"><b>'+esc(a.name)+'</b> <small>#'+a.id+' | '+esc(a.created_at)+' | <span id="status'+a.id+'">'+esc(a.status)+'</span></small>'
    +'<p>'+esc(a.phone)+' | '+esc(a.email)+' | '+esc(a.city)+(a.state?', '+esc(a.state):'')+'<br>'+esc(a.interest)+' | Budget: '+esc(a.budget)+'<br>'+esc(a.social)+'</p>'
    +'<p>'+esc(a.occasion)+'</p>'
    +'<select id="s'+a.id+'">'+['New','Under Review','Approved','Rejected'].map(function(s){return '<option '+(s===a.status?'selected':'')+'>'+s+'</option>'}).join('')+'</select>'
    +'<textarea id="n'+a.id+'" placeholder="Your notes">'+esc(a.notes)+'</textarea>'
    +'<button id="save'+a.id+'" onclick="saveApp('+a.id+')">Save</button>'
    +'<a class="wa" id="wa'+a.id+'" target="_blank" rel="noopener" href="'+whatsappLink(a,a.status)+'">WhatsApp Customer</a> <span id="saveMsg'+a.id+'"></span></div>';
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
    if(appsById[id]){appsById[id].status=d.status;document.getElementById('wa'+id).href=whatsappLink(appsById[id],d.status)}
    const emailText={'sent':' | Customer email sent','no_change':' | No status change, email already handled','not_needed':' | No email for this status','not_set_up':' | Email not set up yet','error':' | Customer email error'}[d.email]||'';
    const adminText=d.admin_email==='sent'?' | Admin email sent':(d.admin_email==='error'?' | Admin email error':'');
    msg.className=(d.email==='error'||d.admin_email==='error')?'failed':'saved'; msg.textContent='Saved: '+d.status+emailText+adminText;
  }catch(error){
    msg.className='failed'; msg.textContent='Error: '+error.message;
  }finally{
    button.disabled=false; button.textContent='Save';
  }
}
</script></body></html>`;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS" && url.pathname === "/apply") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    if (request.method === "POST" && url.pathname === "/apply") {
      return saveApplication(request, env, ctx);
    }
    if (request.method === "GET" && url.pathname === "/logo.png") {
      // Public logo for customer emails.
      const bytes = Uint8Array.from(atob(LOGO_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, { headers: {
        ...SECURITY_HEADERS,
        "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
    }
    if (request.method === "GET" &&
        (url.pathname === "/favicon.png" || url.pathname === "/favicon.ico")) {
      // Owner exact transparent KU file. Do not add a background.
      const bytes = Uint8Array.from(atob(FAVICON_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, { headers: {
        ...SECURITY_HEADERS,
        "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
    }
    if (request.method === "GET" && url.pathname === "/admin") {
      return new Response(ADMIN_PAGE, {
        headers: { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8",
          "X-Robots-Tag": "noindex", "Cache-Control": "no-store" },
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
