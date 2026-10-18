// Temporary measurement script. Not part of the app.
const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const LOWER = 'abcdefghijklmnopqrstuvwxyz0123456789';

const CASES = [
  ['tinyurl.com', 'https://tinyurl.com/', [5, 6, 7, 8], LOWER],
  ['ow.ly', 'https://ow.ly/', [5], ALNUM],
  ['bit.ly', 'https://bit.ly/', [5, 6, 7], ALNUM],
  ['is.gd', 'https://is.gd/', [5, 6], ALNUM],
  ['v.gd', 'https://v.gd/', [5, 6], ALNUM],
  ['rb.gy', 'https://rb.gy/', [6, 7, 8], ALNUM],
  ['shorturl.at', 'https://shorturl.at/', [5, 6], LOWER],
  ['t.ly', 'https://t.ly/', [4, 5, 6], ALNUM],
  ['cutt.ly', 'https://cutt.ly/', [6, 7], ALNUM],
  ['tiny.cc', 'https://tiny.cc/', [6, 8], ALNUM],
  ['rebrand.ly', 'https://rebrand.ly/', [6, 7], ALNUM],
  ['s.id', 'https://s.id/', [5, 6], ALNUM],
  ['clck.ru', 'https://clck.ru/', [5, 6], ALNUM],
  ['urlz.fr', 'https://urlz.fr/', [4, 5], ALNUM],
  ['x.gd', 'https://x.gd/', [5, 6], ALNUM],
  ['chg.pn', 'https://chg.pn/', [5, 6], ALNUM],
  ['surl.li', 'https://surl.li/', [5, 6], ALNUM],
  ['po.st', 'https://po.st/', [5, 6], ALNUM],
  ['bit.do', 'https://bit.do/', [5, 6], ALNUM],
  ['shorturl.gg', 'https://shorturl.gg/', [6, 7], ALNUM],
];

const SAMPLES = Number(process.env.SAMPLES ?? 8);

const slug = (len, pool) =>
  Array.from({ length: len }, () => pool[Math.floor(Math.random() * pool.length)]).join('');

async function probe(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; wwwhatever/0.1)' },
    });
    const location = res.headers.get('location');
    let snippet = '';
    if (res.status === 200) {
      // See what a 200 actually is: a redirect page, or a "not found" page?
      try {
        const text = await res.text();
        snippet = text.replace(/\s+/g, ' ').slice(0, 160);
      } catch {
        snippet = '';
      }
    } else {
      try {
        await res.body?.cancel();
      } catch {}
    }
    return { status: res.status, location, snippet };
  } catch (error) {
    return { status: 0, location: null, snippet: String(error.cause ?? error).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

const rows = [];

for (const [name, base, lengths, pool] of CASES) {
  for (const len of lengths) {
    const statuses = {};
    const destinations = new Set();
    let redirects = 0;
    let sample200 = '';

    const jobs = [];
    for (let i = 0; i < SAMPLES; i += 1) {
      jobs.push(probe(base + slug(len, pool)).then((r) => {
        const key = r.status === 0 ? 'err' : String(r.status);
        statuses[key] = (statuses[key] || 0) + 1;
        if (r.status >= 300 && r.status < 400 && r.location) {
          redirects += 1;
          try {
            destinations.add(new URL(r.location, base).hostname);
          } catch {}
        }
        if (r.status === 200 && !sample200) sample200 = r.snippet;
      }));
    }

    for (let i = 0; i < jobs.length; i += 3) await Promise.all(jobs.slice(i, i + 3));

    rows.push({ name, len, redirects, distinct: destinations.size, statuses, sample200 });
  }
}

for (const r of rows) {
  const flag = r.redirects >= 3 && r.distinct >= Math.max(2, r.redirects - 1) ? '  <-- viable' : '';
  console.log(
    `${r.name.padEnd(13)} len=${r.len}  3xx=${String(r.redirects).padStart(2)}/${SAMPLES}  distinctDest=${String(r.distinct).padStart(2)}  statuses=${JSON.stringify(r.statuses)}${flag}`,
  );
  if (r.sample200) console.log(`   200-body: ${r.sample200}`);
}
