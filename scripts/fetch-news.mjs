// Builds news.json for the TwoDo app from public RSS/Atom feeds.
// Runs daily in GitHub Actions. Edit FEEDS to change sources, topics or how many headlines each gives.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MARKETS = /stock|share ?market|shares|wall street|nzx|s&p|nasdaq|dow\b|dollar|kiwi|reserve bank|rbnz|ocr|interest rate|mortgage|bond|yield|oil price/i;
const ECONOMY = /econom|inflation|jobs|unemploy|growth|gdp|trade|tariff|budget|energy|housing|wages|spending/i;

export const FEEDS = [
  { topic: 'World',      source: 'BBC News', url: 'https://feeds.bbci.co.uk/news/world/rss.xml',      take: 2 },
  { topic: 'World',      source: 'RNZ',      url: 'https://www.rnz.co.nz/rss/world.xml',              take: 1 },
  { topic: 'Markets',    source: 'RNZ',      url: 'https://www.rnz.co.nz/rss/business.xml',           take: 2, prefer: MARKETS },
  { topic: 'Markets',    source: 'BBC News', url: 'https://feeds.bbci.co.uk/news/business/rss.xml',   take: 1, prefer: MARKETS },
  { topic: 'Economy',    source: 'RNZ',      url: 'https://www.rnz.co.nz/rss/business.xml',           take: 1, prefer: ECONOMY },
  { topic: 'Economy',    source: 'BBC News', url: 'https://feeds.bbci.co.uk/news/business/rss.xml',   take: 1, prefer: ECONOMY },
  { topic: 'Tech and AI', source: 'BBC News', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', take: 1 },
  { topic: 'Tech and AI', source: 'The Verge', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', take: 1 },
];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  }
  return ENTITIES[e.toLowerCase()] ?? m;
});
const unCdata = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
const clean = s => decode(unCdata(s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const tag = (block, name) => { const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i')); return m ? m[1] : ''; };

function linkOf(block) {
  const t = clean(tag(block, 'link'));
  if (/^https?:\/\//i.test(t)) return t;
  for (const m of block.matchAll(/<link\b[^>]*>/gi)) {
    const href = m[0].match(/href="([^"]+)"/i), rel = m[0].match(/rel="([^"]+)"/i);
    if (href && (!rel || rel[1] === 'alternate')) return decode(href[1]);
  }
  const g = clean(tag(block, 'guid'));
  return /^https?:\/\//i.test(g) ? g : '';
}

export function parseFeed(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.map(b => {
    const title = clean(tag(b, 'title'));
    let summary = clean(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content'));
    if (summary.length > 220) summary = summary.slice(0, 220).replace(/\s+\S*$/, '') + '\u2026';
    if (summary.toLowerCase() === title.toLowerCase()) summary = '';
    let url = linkOf(b).replace(/^http:\/\//i, 'https://');
    if (!/^https:\/\//.test(url)) url = '';
    const when = Date.parse(clean(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date')));
    return { title, summary, url, when: Number.isFinite(when) ? when : null };
  }).filter(i => i.title);
}

export function pickItems(items, feed, used, now = Date.now()) {
  const fresh = items.filter(i => !used.has(i.title.toLowerCase()) && (i.when === null || now - i.when < 3 * 864e5));
  const liked = feed.prefer ? fresh.filter(i => feed.prefer.test(i.title + ' ' + i.summary)) : [];
  const rest = fresh.filter(i => !liked.includes(i));
  return liked.concat(rest).slice(0, feed.take).map(i => { used.add(i.title.toLowerCase()); return { topic: feed.topic, title: i.title.slice(0, 200), summary: i.summary, source: feed.source, url: i.url }; });
}

async function grab(feed) {
  const r = await fetch(feed.url, {
    headers: { 'User-Agent': 'TwoDo-news/1.0 (personal headline reader)', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return parseFeed(await r.text());
}

async function main() {
  const results = await Promise.allSettled(FEEDS.map(grab));
  const used = new Set(), news = [];
  FEEDS.forEach((f, i) => {
    const r = results[i];
    if (r.status !== 'fulfilled') { console.warn('Skipped', f.url, '-', r.reason && r.reason.message); return; }
    news.push(...pickItems(r.value, f, used));
  });
  if (news.length < 3) { console.error('Too few headlines found. Keeping the previous news.json.'); process.exitCode = 1; return; }
  writeFileSync('news.json', JSON.stringify({ generated: new Date().toISOString(), news }, null, 2) + '\n');
  console.log('Wrote', news.length, 'headlines');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
