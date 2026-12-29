// Writes an animated "typing" SVG that cycles through a few GitHub stats.
// Usage: GITHUB_TOKEN=... node typing-stats.mjs <user> <out-dir>
// Produces <out-dir>/typing.svg (light) and <out-dir>/typing-dark.svg (dark).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [user, outDir = 'dist'] = process.argv.slice(2);
const token = process.env.GITHUB_TOKEN;
if (!user || !token) {
  console.error('Usage: GITHUB_TOKEN=... node typing-stats.mjs <user> [out-dir]');
  process.exit(1);
}

const query = `query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      contributionCalendar { totalContributions }
    }
    repositories(first: 100, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
      totalCount
      nodes {
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name } }
        }
      }
    }
  }
}`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query, variables: { login: user } }),
});
const json = await res.json();
if (!res.ok || json.errors || !json.data?.user) {
  console.error('GraphQL request failed:', JSON.stringify(json.errors ?? json));
  process.exit(1);
}

const u = json.data.user;
const cc = u.contributionsCollection;
const repos = u.repositories;
const stars = repos.nodes.reduce((sum, r) => sum + r.stargazerCount, 0);
const langSizes = new Map();
for (const r of repos.nodes) {
  for (const e of r.languages.edges) {
    langSizes.set(e.node.name, (langSizes.get(e.node.name) ?? 0) + e.size);
  }
}
const topLangs = [...langSizes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name);

const n = (v) => v.toLocaleString('en-US');
const plural = (v, one, many) => `${n(v)} ${v === 1 ? one : many}`;

const langList = topLangs.length > 1 ? `${topLangs.slice(0, -1).join(', ')} and ${topLangs.at(-1)}` : topLangs[0];

const lines = [
  `${plural(cc.contributionCalendar.totalContributions, 'contribution', 'contributions')} in the last year`,
  `${plural(cc.totalCommitContributions, 'commit', 'commits')} and ${plural(cc.totalPullRequestContributions, 'pull request', 'pull requests')}`,
  plural(repos.totalCount, 'public repository', 'public repositories'),
  langList ? `Mostly ${langList}` : null,
  stars > 0 ? `${plural(stars, 'star', 'stars')} earned` : null,
  u.followers.totalCount > 0 ? plural(u.followers.totalCount, 'follower', 'followers') : null,
].filter(Boolean);

// Layout and timing.
const W = 560;
const H = 40;
const FONT_SIZE = 18;
const CHAR_W = FONT_SIZE * 0.6; // monospace advance; textLength pins it
const TYPE = 0.07; // seconds per typed character
const ERASE = 0.03; // seconds per erased character
const HOLD = 1.8; // seconds a finished line stays
const GAP = 0.4; // seconds of blank between lines

const slots = lines.map((text) => text.length * TYPE + HOLD + text.length * ERASE + GAP);
const total = slots.reduce((a, b) => a + b, 0);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const r = (v) => Math.round(v * 10000) / 10000;

function svg(from, to) {
  const cursorColor = to;
  let start = 0;
  const parts = [];
  lines.forEach((text, i) => {
    const len = text.length;
    const width = len * CHAR_W;
    const x0 = (W - width) / 2;
    const frames = [];
    for (let k = 0; k <= len; k++) frames.push([start + k * TYPE, k]);
    const eraseStart = start + len * TYPE + HOLD;
    for (let k = 1; k <= len; k++) frames.push([eraseStart + k * ERASE, len - k]);
    const end = start + slots[i];
    // Pad the cycle: 0 chars before this slot and after it.
    const pts = [];
    if (start > 0) pts.push([0, 0]);
    pts.push(...frames);
    if (end < total) pts.push([end, 0]);
    pts.push([total, 0]);
    // Deduplicate equal times (keep the last value for a time).
    const dedup = [];
    for (const p of pts) {
      if (dedup.length && Math.abs(dedup[dedup.length - 1][0] - p[0]) < 1e-9) dedup[dedup.length - 1] = p;
      else dedup.push(p);
    }
    const keyTimes = dedup.map((p) => r(p[0] / total)).join(';');
    const widths = dedup.map((p) => r(p[1] * CHAR_W + (p[1] === len ? 2 : 0))).join(';');
    const cursorX = dedup.map((p) => r(x0 + p[1] * CHAR_W + 2)).join(';');
    const cursorOn = dedup.map((p, j) => (p[0] >= start && p[0] < end && j < dedup.length - 1 ? 1 : 0)).join(';');
    const anim = `dur="${r(total)}s" repeatCount="indefinite" calcMode="discrete" keyTimes="${keyTimes}"`;
    parts.push(`
  <clipPath id="c${i}"><rect x="${r(x0)}" y="0" height="${H}" width="0"><animate attributeName="width" ${anim} values="${widths}"/></rect></clipPath>
  <text x="${r(x0)}" y="${H / 2}" textLength="${r(width)}" lengthAdjust="spacing" fill="url(#g)" clip-path="url(#c${i})">${esc(text)}</text>
  <rect y="${(H - FONT_SIZE * 1.15) / 2}" width="2" height="${r(FONT_SIZE * 1.15)}" fill="${cursorColor}" opacity="0"><animate attributeName="x" ${anim} values="${cursorX}"/><animate attributeName="opacity" ${anim} values="${cursorOn}"/></rect>`);
    start = end;
  });
  const label = lines.join('. ') + '.';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
  <title>${esc(label)}</title>
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
  <style>text{font:600 ${FONT_SIZE}px ui-monospace,'JetBrains Mono','DejaVu Sans Mono',Menlo,Consolas,monospace;dominant-baseline:central}</style>${parts.join('')}
</svg>
`;
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'typing.svg'), svg('#2f6f86', '#6d3fc0'));
writeFileSync(join(outDir, 'typing-dark.svg'), svg('#7fb6c8', '#b69cf0'));
console.log(lines.join('\n'));
