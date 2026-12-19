# MoochTV

The kids open **moochtv.com**, tap the app that's asking for a code, and the code shows up. Nobody has to text Dad.

## How it works

- Every streaming account uses an address at `@moochtv.com` (for example `codes@moochtv.com`).
- Mail to moochtv.com is caught by Cloudflare Email Routing; a small Cloudflare Email Worker posts it to `/api/ingest`.
- Texted codes are posted to `/api/ingest` by an iPhone Shortcuts automation on Dad's phone.
- MoochTV pulls out the code, keeps it for 15 minutes, and shows it on the page behind the Mooch Pass (`FAMILY_PIN`).
- Every email and text that arrives (codes or not, such as password resets and billing) is kept in **Benefactor HQ** (`/parent`) for 30 days, behind the Benefactor PIN (`PARENT_PIN`).

## Setup (about 30 minutes)

Order: 1 Vercel → 2 Cloudflare email → 3 iPhone → 4 accounts → 5 kids' phones.

### 1. Deploy on Vercel
1. In Vercel: **Add New → Project → Import** `memphison/moochtv`. Framework preset: **Other**. Deploy.
2. **Storage → Marketplace → Upstash (Redis)** → create a free database and connect it to the project. This adds the Redis env vars.
3. **Settings → Environment Variables**, add:
   - `INGEST_KEY`: a long random string (e.g. run `openssl rand -hex 24`). Keep it secret.
   - `FAMILY_PIN`: the PIN the kids type once (4–6 digits).
   - `PARENT_PIN`: a different PIN only you know, for the parent mailbox.
4. **Settings → Domains** → add `moochtv.com`. Redeploy.

### 2. Receive email (Cloudflare Email Routing, free)
Cloudflare accepts a Gmail signup and costs nothing. It needs moochtv.com's DNS on Cloudflare.

1. **Move DNS to Cloudflare.** Create a free Cloudflare account → **Add a domain** → `moochtv.com` (Free plan). Cloudflare shows two nameservers. In Vercel: **Domains → moochtv.com → Nameservers → custom**, paste them. Wait until Cloudflare says the domain is **Active** (minutes to a few hours).
2. **Keep the site on Vercel.** In Cloudflare **DNS → Records** add, both with the cloud icon **grey (DNS only)**:
   - `A` · `@` · `76.76.21.21`
   - `CNAME` · `www` · `cname.vercel-dns.com`
3. **Turn on Email Routing.** Cloudflare → moochtv.com → **Email → Email Routing → Get started / Enable**. Let it add its MX and TXT records.
   Optional: under **Destination addresses**, add and verify your personal Gmail so you also get a normal copy of every email.
4. **Create the Email Worker.** Cloudflare → **Workers & Pages → Create → Worker** (start from "Hello World"), name it `moochtv-email`, Deploy, then **Edit code**: replace everything with [`cloudflare/email-worker.js`](cloudflare/email-worker.js) and Deploy.
5. **Worker settings → Variables and Secrets**, add:
   - `INGEST_URL` (text): `https://www.moochtv.com/api/ingest`
   - `INGEST_KEY` (secret): the same value as in Vercel
   - `FORWARD_TO` (text, optional): your verified personal Gmail
6. **Route the mail.** Email Routing → **Routing rules → Catch-all address** → Action **Send to a Worker** → `moochtv-email` → enable. Now any address `@moochtv.com` goes to MoochTV.
7. **Test:** from your Gmail, send "your code is 123456" with subject "Netflix test" to `codes@moochtv.com`. Within seconds it should show under the Netflix tile, and in `/parent`.

<details><summary>Other inbound services (if you ever skip Cloudflare)</summary>

`/api/ingest` also accepts Postmark, Mailgun and SendGrid inbound webhooks: point their webhook at `https://www.moochtv.com/api/ingest?key=YOUR_INGEST_KEY`.
</details>

### 3. Catch texted codes on your iPhone
One automation catches every text with a code; MoochTV decides what the kids see.

1. **Shortcuts → Automation → + → Message**. Message contains: `code`. Choose **Run Immediately** and turn off **Notify When Run**.
2. Add action **Get Contents of URL**:
   - URL: `https://www.moochtv.com/api/ingest`
   - Method: **POST**
   - Headers: `x-mooch-key` = your `INGEST_KEY`
   - Request Body: **JSON** with `text` = *Shortcut Input → Content* (the message), and `source` = `text`.
3. Text yourself "Netflix code 4321" from another phone to test.

What MoochTV keeps: texts naming Netflix, Disney+, Hulu, HBO Max / Max, Paramount+ or Peacock.
What it throws away, without storing anything: every other text (bank, doctor, work codes) and Apple Account codes, which unlock far more than Apple TV. For Apple TV, use Family Sharing instead.

### 4. Point the streaming accounts at the new address
Change each service's account email to `codes@moochtv.com` (or one address per service like `netflix@moochtv.com`; all of them land in MoochTV). Where a service asks "email or text?", pick email.

### 5. Kids' phones
Open moochtv.com in Safari → Share → **Add to Home Screen**. Enter the family PIN once.

## Development

```
npm test
```

No dependencies. API routes live in `api/`, shared code in `lib/`, the page in `public/`.
