# MoochTV

The kids open **moochtv.com**, tap the app that's asking for a code, and the code shows up. Nobody has to text Dad.

## How it works

- Every streaming account uses an address at `@moochtv.com` (for example `codes@moochtv.com`).
- Mail to moochtv.com goes to an inbound email service (Postmark), which posts it to `/api/ingest`.
- Texted codes are posted to `/api/ingest` by an iPhone Shortcuts automation on Dad's phone.
- MoochTV pulls out the code, keeps it for 15 minutes, and shows it on the page behind a family PIN.
- Every email and text that arrives (codes or not, such as password resets and billing) is kept in the **parent mailbox** at `/parent` for 30 days, behind a separate parent PIN.

## Setup (about 30 minutes)

### 1. Deploy on Vercel
1. In Vercel: **Add New → Project → Import** `memphison/moochtv`. Framework preset: **Other**. Deploy.
2. **Storage → Marketplace → Upstash (Redis)** → create a free database and connect it to the project. This adds the Redis env vars.
3. **Settings → Environment Variables**, add:
   - `INGEST_KEY`: a long random string (e.g. run `openssl rand -hex 24`). Keep it secret.
   - `FAMILY_PIN`: the PIN the kids type once (4–6 digits).
   - `PARENT_PIN`: a different PIN only you know, for the parent mailbox.
4. **Settings → Domains** → add `moochtv.com`. Redeploy.

### 2. Receive email (Postmark inbound)
1. Create a free Postmark account and a server. Open its **Default Inbound Stream → Settings**.
2. Webhook URL: `https://moochtv.com/api/ingest?key=YOUR_INGEST_KEY`
3. Inbound domain: `moochtv.com`.
4. In Vercel **Domains → moochtv.com → DNS records**, add an **MX** record: name `@`, value `inbound.postmarkapp.com`, priority `10`.
5. Send a test email containing "your code is 123456" to `codes@moochtv.com`, then open `/parent`.

### 3. Catch texted codes on your iPhone
1. **Shortcuts → Automation → + → Message**. Message contains: `code`. Choose **Run Immediately** and turn off **Notify When Run**.
2. Add action **Get Contents of URL**:
   - URL: `https://moochtv.com/api/ingest`
   - Method: **POST**
   - Headers: `x-mooch-key` = your `INGEST_KEY`
   - Request Body: **JSON** with `text` = *Shortcut Input → Content* (the message), and `source` = `text`.
3. Text yourself "Netflix code 4321" from another phone to test.

### 4. Point the streaming accounts at the new address
Change each service's account email to `codes@moochtv.com` (or one address per service like `netflix@moochtv.com`; all of them land in MoochTV). Where a service asks "email or text?", pick email.

### 5. Kids' phones
Open moochtv.com in Safari → Share → **Add to Home Screen**. Enter the family PIN once.

## Development

```
npm test
```

No dependencies. API routes live in `api/`, shared code in `lib/`, the page in `public/`.
