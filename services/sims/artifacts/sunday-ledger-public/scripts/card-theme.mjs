// Special looks for the card graphics (game card, TD card, prop sheet).
// data.theme comes from src/game_theme.py: Thanksgiving Eve, Thanksgiving Day, Black Friday and the
// Thursday / Sunday / Monday night games. With no theme every value below is the standard site look.
// Contract: themeKit(theme, px) -> { vars, css, cls, ribbon, marker, note, foot }
//   vars + css go at the end of the template's <style>; cls on <body>; ribbon under the team-colour bar;
//   marker beside the top row of a table; note in the footer fine print; foot beside it.

export const BASE = {
  page: '#f3f5ed', page2: '#f3f5ed', card: '#fbfcf7', ink: '#18363a', head: '#1e3a2f', mute: '#627b79', faint: '#91a19a',
  rule: '#dce5db', rule_soft: '#e6ece2', accent: '#c8643b', ribbon: '#1e3a2f', ribbon_ink: '#fbfcf7', state: '#e9efe7',
  good_bg: '#d6ecd9', good_fg: '#1d5a33', some_bg: '#f7ecc4', some_fg: '#7a5b06', none_bg: '#eceee8', none_fg: '#5d6a66',
  good_dot: '#2f8a4f', some_dot: '#d9a91c', none_dot: '#9aa5a1', logo: 'transparent',
  bad_bg: '#f6dcd3', bad_fg: '#8a3418',
};
const FONT_FACES = [
  ['DM Sans', 500, 'dm-sans-latin-500-normal'], ['DM Sans', 600, 'dm-sans-latin-600-normal'], ['DM Sans', 700, 'dm-sans-latin-700-normal'],
  ['DM Mono', 400, 'dm-mono-latin-400-normal'], ['DM Mono', 500, 'dm-mono-latin-500-normal'],
  ['Newsreader', 500, 'newsreader-latin-500-normal'], ['Newsreader', 600, 'newsreader-latin-600-normal'],
];
/** @font-face rules for the site fonts the payload carries (data.fonts: file stem -> woff2 data URL). */
export const fontFaces = (fonts) => FONT_FACES.filter(([, , file]) => fonts?.[file]).map(([family, weight, file]) =>
  `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;src:url(${fonts[file]}) format('woff2')}`).join('');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const alpha = (hex, a) => {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

export function themeKit(theme, px = (v) => `${v}px`) {
  const p = { ...BASE, ...(theme?.palette ?? {}) };
  if (theme) for (const k of ['good', 'some', 'none']) p[`${k}_dot`] = theme.palette?.[`${k}_dot`] ?? p[`${k}_fg`];
  const vars = `:root{${Object.entries(p).map(([k, v]) => `--${k.replace(/_/g, '-')}:${v}`).join(';')}}`;
  if (!theme) return { vars, css: '', cls: '', ribbon: '', marker: '', note: '', foot: '' };
  const art = theme.art ?? {};
  const img = (src, cls) => (src ? `<img class="${cls}" src="${esc(src)}" alt="">` : '');
  const common = `
.ribbon{flex:0 0 auto;display:flex;align-items:center;gap:${px(18)};height:${px(74)};padding:0 ${px(36)};background:var(--ribbon);color:var(--ribbon-ink);overflow:hidden}
.ribbon .lab{font:600 ${px(33)}/1 'Newsreader',Georgia,serif;white-space:nowrap}
.ribbon .tagline{font:500 ${px(15)}/1.2 'DM Mono',Menlo,monospace;letter-spacing:.09em;text-transform:uppercase;opacity:.86;white-space:nowrap}
.ribbon .art{margin-left:auto;display:flex;align-items:center;gap:${px(16)};height:100%}
.ribbon .art img{height:${px(54)};width:auto}
.ribbon .art img.hero{height:${px(66)}}
.mk{flex:0 0 auto;height:${px(30)};width:${px(30)};margin-left:${px(10)}}
.footart{height:${px(32)};width:auto;margin-right:${px(16)}}
.logochip{background:var(--logo);border-radius:${px(12)}}${theme.treatment === 'lights' ? `
/* Dark looks: no box behind a logo. A thin light outline that follows its shape keeps dark logos readable. */
.logochip,.team img{filter:drop-shadow(0 0 ${px(1.2)} rgba(255,255,255,.95)) drop-shadow(0 0 ${px(1.2)} rgba(255,255,255,.95)) drop-shadow(0 0 ${px(0.8)} rgba(255,255,255,.9))}` : ''}`;
  const treatments = {
    // A menu card on a gingham tablecloth.
    harvest: `
body{background-color:var(--page);background-image:linear-gradient(90deg,rgba(255,255,255,.3) 50%,transparent 50%),linear-gradient(rgba(255,255,255,.3) 50%,transparent 50%);background-size:${px(34)} ${px(34)}}
.card{border-color:var(--head);box-shadow:0 ${px(8)} ${px(26)} rgba(40,14,10,.35)}
.ribbon{border-bottom:${px(4)} solid var(--accent)}
.row{border-top-style:dashed}.pick{border-bottom-style:dashed}`,
    // The night before: a dusk sky behind a warm card.
    dusk: `
body{background:radial-gradient(${px(3)} ${px(3)} at 12% 1.4%,#fbe9c9 50%,transparent 51%),radial-gradient(${px(2.4)} ${px(2.4)} at 38% .8%,#fbe9c9 50%,transparent 51%),radial-gradient(${px(3)} ${px(3)} at 71% 1.6%,#fbe9c9 50%,transparent 51%),radial-gradient(${px(2.4)} ${px(2.4)} at 93% .9%,#fbe9c9 50%,transparent 51%),radial-gradient(${px(2.6)} ${px(2.6)} at 55% 99%,#fbe9c9 50%,transparent 51%),radial-gradient(${px(2.4)} ${px(2.4)} at 22% 99.2%,#fbe9c9 50%,transparent 51%),linear-gradient(180deg,var(--page),var(--page2))}
.card{border-color:${alpha(p.accent, 0.55)};box-shadow:0 ${px(8)} ${px(30)} rgba(20,8,24,.45)}
.ribbon{border-bottom:${px(4)} solid var(--accent)}`,
    // A till receipt: torn edges, dashed rules, sale-tag chips.
    receipt: `
body{background:var(--page)}
.card{border:0;border-radius:0;box-shadow:none;--z:${px(13)};
-webkit-mask:conic-gradient(from -45deg at bottom,#0000,#000 1deg 89deg,#0000 90deg) bottom/calc(var(--z)*2) 51% repeat-x,conic-gradient(from 135deg at top,#0000,#000 1deg 89deg,#0000 90deg) top/calc(var(--z)*2) 51% repeat-x;
mask:conic-gradient(from -45deg at bottom,#0000,#000 1deg 89deg,#0000 90deg) bottom/calc(var(--z)*2) 51% repeat-x,conic-gradient(from 135deg at top,#0000,#000 1deg 89deg,#0000 90deg) top/calc(var(--z)*2) 51% repeat-x}
.bar{flex-basis:${px(22)};height:${px(22)}}
.ribbon{background:var(--ribbon);border-bottom:${px(8)} solid;border-image:repeating-linear-gradient(-45deg,var(--ribbon-ink) 0 ${px(12)},var(--ribbon) ${px(12)} ${px(24)}) 8}
.ribbon .lab{font:700 ${px(31)}/1 'DM Sans','Helvetica Neue',Arial,sans-serif;letter-spacing:.14em;text-transform:uppercase}
h1,h2{font-family:'DM Sans','Helvetica Neue',Arial,sans-serif;font-weight:700;letter-spacing:.06em;text-transform:uppercase}
h1{font-size:${px(40)}}
h2{font-size:${px(25)}}
.foot,.picks,.row{border-top-style:dashed}section,.pick{border-bottom-style:dashed}
.edge,.tag{border-radius:${px(4)};clip-path:polygon(${px(13)} 0,100% 0,100% 100%,${px(13)} 100%,0 50%);padding-left:${px(22)}}
.foot{padding-bottom:${px(30)}}`,
    // Under the lights: dark card, glow in the game's night colour.
    lights: `
body{background:radial-gradient(ellipse 62% 30% at 0% 0%,${alpha(p.accent, 0.42)},transparent 70%),radial-gradient(ellipse 62% 30% at 100% 0%,${alpha(p.accent, 0.42)},transparent 70%),linear-gradient(180deg,var(--page2),var(--page) 38%)}
.card{box-shadow:0 0 ${px(60)} ${alpha(p.accent, 0.22)}}
.ribbon{background:linear-gradient(90deg,var(--ribbon),var(--card) 92%);border-left:${px(8)} solid var(--accent);border-bottom:${px(2)} solid var(--rule)}
.ribbon .lab{font:700 ${px(29)}/1 'DM Sans','Helvetica Neue',Arial,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#fff}
.ribbon .tagline{background:var(--accent);color:var(--page);opacity:1;font-weight:500;border-radius:999px;padding:${px(7)} ${px(13)}}
.ribbon .art img.hero{height:${px(70)};align-self:flex-end}
h2{border-left:${px(5)} solid var(--accent);padding-left:${px(12)}}
.brand img{border-radius:${px(9)};box-shadow:0 0 0 ${px(1.5)} var(--rule)}`,
  };
  const ribbon = `<div class="ribbon"><span class="lab">${esc(theme.label)}</span>${theme.tagline ? `<span class="tagline">${esc(theme.tagline)}</span>` : ''}<span class="art">${(art.side ?? []).map((s) => img(s, 'side')).join('')}${img(art.hero, 'hero')}</span></div>`;
  return {
    vars, css: common + (treatments[theme.treatment] ?? ''), cls: `themed t-${esc(theme.treatment)}${p.logo !== 'transparent' ? ' logochips' : ''}`,
    ribbon, marker: img(art.marker, 'mk'), note: theme.marker_note ?? '', foot: img(art.foot, 'footart'),
  };
}

export default themeKit;
