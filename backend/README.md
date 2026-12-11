# KuchUnique Backend - Simple Guide

## Kya bana hai?
1. Website ka Apply to Buy form
2. Cloudflare Worker (form receive karta hai)
3. Cloudflare D1 database (application save hoti hai)
4. Private admin page (approve / reject)

Flow: Customer form bharta hai -> Worker check karta hai ->
D1 database ki `applications` table me ek row save hoti hai.

## Files (sirf 3 main files)
- `worker.js` - saara backend code, comments ke saath
- `schema.sql` - database table
- `wrangler.toml` - Cloudflare settings

## Live naam
- Worker: `kuchunique-backend`
- Database: `kuchunique`
- Form API: `https://kuchunique-backend.kuchunique.workers.dev/apply`
- Admin: `https://kuchunique-backend.kuchunique.workers.dev/admin`

## Admin password (ek baar set karna hai)
Password code me kabhi mat likho.

Cloudflare Dashboard -> Workers & Pages -> `kuchunique-backend`
-> Settings -> Variables and Secrets -> Add secret:
- Name: `ADMIN_TOKEN`
- Value: apna strong private password

Jab tak ye secret set nahi hoga, admin data band rahega.
Secret set karne ke baad admin page par wahi password daalo.

## Data kahan dikhega?
- Admin page par, ya
- Cloudflare Dashboard -> Workers & Pages -> D1 -> `kuchunique`
  -> `applications` table

Status: New, Under Review, Approved, Rejected.

## Future me
Products aur orders ki tables baad me `schema.sql` me add hongi.

## Email (Resend, free)
Nayi application database me save hote hi owner ko notification aur
customer ko confirmation email jayegi. Email fail ho jaye to bhi
customer ka form fail nahi hoga. Approved ya Rejected par status
CHANGE hone par hi customer ko luxury email aur owner ko short copy
jayegi; dobara Save se duplicate nahi.

## WhatsApp (free button)
Admin me har application par WhatsApp Customer button hai. Form ke
baad customer ko Confirm on WhatsApp button milta hai. Ye free wa.me
link hai: WhatsApp khulta hai, message ready milta hai, insaan ko
Send dabana padta hai. Background me automatic WhatsApp nahi jata.
Automatic ke liye WhatsApp Business API setup, approval aur possible
per message cost lagega.

## Admin WhatsApp alert (CallMeBot, sirf Akshay ke liye)
Nayi application save hote hi Akshay ko automatic WhatsApp alert
jayega, lekin pehle ek baar ye setup karna hai:
1. Phone me CallMeBot number +34 644 43 38 04 contact save karo.
2. Us number par WhatsApp se ye message bhejo:
   I allow callmebot to send me messages
3. Bot APIKEY bhejega. Wo key code ya chat me kabhi mat likho.
4. Cloudflare Dashboard -> Workers & Pages -> kuchunique-backend
   -> Settings -> Variables and Secrets -> Add secret:
   Name: CALLMEBOT_API_KEY, Value: bot wali key. Phir Deploy dabao.

Alert me sirf application number aur admin link jata hai.
Customer ka naam, phone, email, city ya form detail kabhi nahi jati.
Key set nahi hai to alert band rahega, form aur email normal chalenge.
CallMeBot free hai lekin sirf personal use ke liye hai.

Resend account, kuchunique.com domain verification aur Cloudflare
secret RESEND_API_KEY set hai.
Sender default: KuchUnique <care@kuchunique.com>
Badalna ho to Cloudflare variable EMAIL_FROM set karo.

API key code ya chat me kabhi mat likho.
Admin URL alag private link hai, website par uska button nahi hai:
https://kuchunique-backend.kuchunique.workers.dev/admin
