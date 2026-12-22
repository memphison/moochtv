// Cloudflare Email Worker for MoochTV.
// Paste this into a Worker in the Cloudflare dashboard, then set two Worker variables:
//   INGEST_URL  = https://moochtv.com/api/ingest
//   INGEST_KEY  = the same INGEST_KEY you set in Vercel (add it as a Secret)
// Optional:
//   FORWARD_TO  = your personal address (must be a verified destination in Email Routing)
//                 to also get a normal copy of your own family's email. Mail for other
//                 families is never copied.

export default {
  async email(message, env, ctx) {
    // Keep under Vercel's 4.5 MB request limit; codes are always in the text parts near the top.
    const raw = (await new Response(message.raw).text()).slice(0, 3_000_000);

    const res = await fetch(env.INGEST_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mooch-key': env.INGEST_KEY },
      body: JSON.stringify({ raw, envelopeFrom: message.from, envelopeTo: message.to }),
    });
    let result = {};
    if (res.ok) {
      result = await res.json();
    } else {
      console.log('MoochTV ingest failed', res.status, await res.text());
      result.forward = message.to.toLowerCase().startsWith('codes@');
    }

    if (result.reject) {
      message.setReject('No such MoochTV address');
      return;
    }

    if (env.FORWARD_TO && result.forward) {
      try {
        await message.forward(env.FORWARD_TO);
      } catch (e) {
        console.log('forward failed', String(e));
      }
    }
  },
};
