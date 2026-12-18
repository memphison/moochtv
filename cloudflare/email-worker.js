// Cloudflare Email Worker for MoochTV.
// Paste this into a Worker in the Cloudflare dashboard, then set two Worker variables:
//   INGEST_URL  = https://moochtv.com/api/ingest
//   INGEST_KEY  = the same INGEST_KEY you set in Vercel (add it as a Secret)
// Optional:
//   FORWARD_TO  = your personal address (must be a verified destination in Email Routing)
//                 to also get a normal copy of every email.

export default {
  async email(message, env, ctx) {
    // Keep under Vercel's 4.5 MB request limit; codes are always in the text parts near the top.
    const raw = (await new Response(message.raw).text()).slice(0, 3_000_000);

    const res = await fetch(env.INGEST_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mooch-key': env.INGEST_KEY },
      body: JSON.stringify({ raw, envelopeFrom: message.from, envelopeTo: message.to }),
    });
    if (!res.ok) console.log('MoochTV ingest failed', res.status, await res.text());

    if (env.FORWARD_TO) {
      try {
        await message.forward(env.FORWARD_TO);
      } catch (e) {
        console.log('forward failed', String(e));
      }
    }
  },
};
