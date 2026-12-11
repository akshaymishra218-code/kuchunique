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

## Customer email (Resend, free)
Code ready hai, lekin abhi OFF hai. Approved ya Rejected par status
CHANGE hone par hi luxury email jayegi; dobara Save se duplicate nahi.

Chalu karne ke liye:
1. Free Resend account banao
2. Resend me kuchunique.com domain verify karo (DNS me SPF + DKIM)
3. Cloudflare Worker secret set karo: RESEND_API_KEY
4. Sender default: KuchUnique <care@kuchunique.com>
   Badalna ho to Cloudflare variable EMAIL_FROM set karo

API key code ya chat me kabhi mat likho.
Admin URL alag private link hai, website par uska button nahi hai:
https://kuchunique-backend.kuchunique.workers.dev/admin
