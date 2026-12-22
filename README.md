# MoochTV

The kids open **moochtv.com**, tap the app that's asking for a code, and the code shows up. Nobody has to text Dad.

## How it works

- Every streaming account uses an address at `@moochtv.com` (for example `codes@moochtv.com`).
- Mail to moochtv.com is caught by Cloudflare Email Routing; a small Cloudflare Email Worker posts it to `/api/ingest`.
- Texted codes can optionally be posted to `/api/ingest` by an iPhone Shortcuts automation.
- Each family has its own address, Mooch Pass, Benefactor PIN and mailbox. `FAMILY_PIN` and `PARENT_PIN` belong to the original family, which uses `codes@`.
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

### 3. Texted codes (optional, not needed by other families)
Skip this if every account sends its codes by email, which is the simpler setup: remove the phone number from the streaming account.

To forward texts from an iPhone, make one automation per service that texts you (for example `Netflix` and `Peacock`):

1. **Shortcuts → Automation → + → Message**. Message contains: the service's name. Choose **Run Immediately** and turn off **Notify When Run**.
2. Add action **Get Contents of URL**:
   - URL: `https://www.moochtv.com/api/ingest`
   - Method: **POST**
   - Headers: `x-mooch-key` = your `INGEST_KEY`
   - Request Body: **JSON** with `text` = *Shortcut Input → Content* (the message), and `source` = `text`.
3. Text yourself "Netflix code 4321" from another phone to test.

As a backup, the server throws away, without storing, any text that doesn't name a streaming service, plus Apple Account codes. Texts always go to the original family.

### 4. Point the streaming accounts at the new address
Change each service's account email to `codes@moochtv.com` (or one address per service like `netflix@moochtv.com`; all of them land in MoochTV). Where a service asks "email or text?", pick email.

### 5. Kids' phones
Open moochtv.com in Safari → Share → **Add to Home Screen**. Enter the family PIN once.

## Other families

Another family needs no Shortcut, no Vercel and no Cloudflare. Everything comes by email.

One-time change: in Cloudflare **Email Routing → Routing rules**, turn on the **Catch-all address** with **Send to a Worker → `moochtv-email`** (step 2.6), and redeploy the Worker with the current [`cloudflare/email-worker.js`](cloudflare/email-worker.js). The older Worker copies every family's email to `FORWARD_TO`.

1. In Benefactor HQ, open **Other families**, type a name and tap **Add**. "Smith" gets `smith@moochtv.com`, a Benefactor PIN and a Mooch Pass.
2. Tap **Send setup link** and text it to their Benefactor.
3. They change the email on each streaming account to their address, remove the phone number from those accounts, and invite their kids from the same page.

### Texts without a Shortcut (optional)

Give a family its own rented US number and point the number's incoming-message webhook (HTTP POST) at `https://www.moochtv.com/api/ingest?key=YOUR_INGEST_KEY`. The format is Twilio's. Then save the number under that family in **Other families**, and have them use it as the phone number on their streaming accounts.

- Each family needs its own number: it tells MoochTV whose text it is, and Netflix allows a verified number on only one account.
- On Twilio, ask support to enable receiving from short codes. Twilio doesn't guarantee that verification codes arrive, so test each service first.
- Texts that don't name a streaming service show only in Benefactor HQ. Apple Account codes are dropped.

Each family sees only its own codes and mail. The original Benefactor runs the database, so could technically read any of it. Mail to an address no family owns is bounced.

Netflix's "temporary access code" email has a **Get Code** button instead of a code. Kids see that button on the Netflix tile. Other links in emails show only in Benefactor HQ.

## Development

```
npm test
```

No dependencies. API routes live in `api/`, shared code in `lib/`, the page in `public/`.
