// Draws her character as an SVG from a simple "look" description she can change herself.

export const LOOK_OPTIONS = {
  hair: ['long', 'short', 'pony', 'buns', 'bob', 'curly', 'mohawk', 'shaved'],
  eyes: ['round', 'sharp', 'sleepy', 'star', 'visor'],
  mouth: ['smile', 'grin', 'smirk', 'open', 'neutral'],
  hat: ['none', 'cap', 'beanie', 'crown', 'bandana'],
  glasses: ['none', 'round', 'shades', 'goggles'],
  top: ['hoodie', 'jacket', 'tee', 'armor'],
  headphones: ['yes', 'no'],
  earrings: ['yes', 'no'],
  freckles: ['yes', 'no'],
  blush: ['yes', 'no'],
};
export const LOOK_COLORS = ['skin', 'hairColor', 'eyeColor', 'topColor', 'accent'];
export const SKIN_TONES = { light: '#f6d3b8', fair: '#eec1a0', tan: '#d9a074', brown: '#a86b45', deep: '#6e4329', dark: '#4a2c1a' };

export const DEFAULT_LOOK = {
  hair: 'long', hairColor: '#b04dff', skin: 'tan', eyes: 'round', eyeColor: '#1fe0c4',
  mouth: 'grin', hat: 'none', glasses: 'none', top: 'hoodie', topColor: '#14c8ff',
  accent: '#c6ff1a', headphones: 'yes', earrings: 'yes', freckles: 'no', blush: 'yes', tag: '???',
};

const col = (v, fallback) => {
  if (!v) return fallback;
  v = String(v).trim().toLowerCase();
  if (SKIN_TONES[v]) return SKIN_TONES[v];
  if (/^#[0-9a-f]{3,8}$/.test(v) || /^[a-z]{3,20}$/.test(v)) return v;
  return fallback;
};
const escXml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

// Darken/lighten a hex colour for shading (named colours pass through untouched)
function shade(c, amt) {
  if (!/^#[0-9a-f]{6}$/i.test(c)) return c;
  const n = parseInt(c.slice(1), 16);
  const f = x => Math.max(0, Math.min(255, Math.round(x + amt * 255)));
  const r = f(n >> 16), g = f((n >> 8) & 255), b = f(n & 255);
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

export function normalizeLook(look) {
  const out = { ...DEFAULT_LOOK, ...(look || {}) };
  for (const [k, opts] of Object.entries(LOOK_OPTIONS)) if (!opts.includes(out[k])) out[k] = DEFAULT_LOOK[k];
  out.tag = String(out.tag ?? '').slice(0, 14);
  return out;
}

export function describeLook(look) {
  const l = normalizeLook(look);
  const bits = [`${l.hair} ${l.hairColor} hair`, `${l.skin} skin`, `${l.eyes} ${l.eyeColor} eyes`, `a ${l.mouth}`,
    `a ${l.topColor} ${l.top}`];
  if (l.hat !== 'none') bits.push(`a ${l.hat}`);
  if (l.glasses !== 'none') bits.push(`${l.glasses} glasses`);
  if (l.headphones === 'yes') bits.push('headphones');
  if (l.earrings === 'yes') bits.push('earrings');
  if (l.freckles === 'yes') bits.push('freckles');
  bits.push(`a ${l.accent} spray-paint background`);
  if (l.tag) bits.push(`your tag "${l.tag}" sprayed behind you`);
  return bits.join(', ');
}

export function renderAvatar(look, { size = 200, bg = true, font = "'Permanent Marker', cursive" } = {}) {
  const l = normalizeLook(look);
  const skin = col(l.skin, '#d9a074'), skinS = shade(skin, -0.12);
  const hair = col(l.hairColor, '#b04dff'), hairS = shade(hair, -0.15), hairL = shade(hair, 0.18);
  const eye = col(l.eyeColor, '#1fe0c4');
  const top = col(l.topColor, '#14c8ff'), topS = shade(top, -0.18);
  const acc = col(l.accent, '#c6ff1a');
  const ink = '#14121a';
  const S = `stroke="${ink}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"`;
  const p = [];

  if (bg) {
    // spray burst + drips + tag
    p.push(`<path d="M120 14 L138 48 L176 30 L168 70 L210 74 L180 102 L214 130 L172 136 L184 176 L146 160 L130 200 L112 162 L74 182 L82 142 L36 140 L66 110 L30 80 L74 72 L62 32 L102 50 Z" fill="${acc}" opacity=".92"/>`);
    for (const [x, h] of [[70, 46], [96, 30], [150, 54], [176, 26]]) p.push(`<rect x="${x}" y="150" width="9" height="${h}" rx="4.5" fill="${acc}" opacity=".9"/>`);
    if (l.tag) p.push(`<text x="120" y="44" text-anchor="middle" font-family="${escXml(font)}" font-size="30" fill="#fff" stroke="${ink}" stroke-width="2.5" paint-order="stroke" transform="rotate(-8 120 40)">${escXml(l.tag)}</text>`);
  }

  // hair behind the head
  if (l.hair === 'long') p.push(`<path d="M66 104 C60 60 180 60 174 104 L182 196 C150 206 90 206 58 196 Z" fill="${hairS}" ${S}/>`);
  if (l.hair === 'bob') p.push(`<path d="M66 104 C62 60 178 60 174 104 L176 158 C150 168 90 168 64 158 Z" fill="${hairS}" ${S}/>`);
  if (l.hair === 'pony') p.push(`<path d="M160 76 C200 70 206 130 186 170 C176 140 176 110 158 96 Z" fill="${hairS}" ${S}/>`);
  if (l.hair === 'curly') for (const [x, y] of [[70, 120], [66, 150], [80, 176], [170, 120], [174, 150], [160, 176]]) p.push(`<circle cx="${x}" cy="${y}" r="17" fill="${hairS}" ${S}/>`);

  // body / outfit
  p.push(`<path d="M34 240 C38 196 78 176 120 176 C162 176 202 196 206 240 Z" fill="${top}" ${S}/>`);
  if (l.top === 'hoodie') p.push(`<path d="M86 182 C96 204 144 204 154 182" fill="none" ${S}/><path d="M108 200 L106 228 M132 200 L134 228" ${S} fill="none"/>`);
  if (l.top === 'jacket') p.push(`<path d="M120 182 L120 240 M98 180 L120 214 L142 180" fill="none" ${S}/><rect x="146" y="206" width="22" height="7" rx="3" fill="${acc}" ${S}/>`);
  if (l.top === 'tee') p.push(`<path d="M100 180 C108 194 132 194 140 180" fill="${skin}" ${S}/>`);
  if (l.top === 'armor') p.push(`<path d="M56 206 L94 190 L120 200 L146 190 L184 206 L176 236 L64 236 Z" fill="${topS}" ${S}/><circle cx="120" cy="214" r="9" fill="${acc}" ${S}/>`);

  // neck, ears, head
  p.push(`<path d="M106 150 L106 182 C114 190 126 190 134 182 L134 150 Z" fill="${skinS}" ${S}/>`);
  p.push(`<ellipse cx="74" cy="114" rx="9" ry="12" fill="${skin}" ${S}/><ellipse cx="166" cy="114" rx="9" ry="12" fill="${skin}" ${S}/>`);
  p.push(`<ellipse cx="120" cy="110" rx="46" ry="54" fill="${skin}" ${S}/>`);
  if (l.earrings === 'yes') p.push(`<circle cx="72" cy="132" r="6" fill="none" stroke="${acc}" stroke-width="3"/><circle cx="168" cy="132" r="6" fill="none" stroke="${acc}" stroke-width="3"/>`);

  // blush & freckles
  if (l.blush === 'yes') p.push(`<ellipse cx="94" cy="132" rx="9" ry="5" fill="#ff6b9a" opacity=".45"/><ellipse cx="146" cy="132" rx="9" ry="5" fill="#ff6b9a" opacity=".45"/>`);
  if (l.freckles === 'yes') for (const [x, y] of [[96, 124], [102, 128], [90, 128], [144, 124], [138, 128], [150, 128]]) p.push(`<circle cx="${x}" cy="${y}" r="1.6" fill="${skinS}"/>`);

  // eyes
  const eyeAt = (x) => {
    switch (l.eyes) {
      case 'sharp': return `<path d="M${x - 11} 112 Q${x} 101 ${x + 11} 108 Q${x} 120 ${x - 11} 112 Z" fill="#fff" ${S}/><circle cx="${x + 1}" cy="111" r="5" fill="${eye}"/><circle cx="${x + 1}" cy="111" r="2.2" fill="${ink}"/>`;
      case 'sleepy': return `<path d="M${x - 10} 112 Q${x} 120 ${x + 10} 112" fill="#fff" ${S}/><circle cx="${x}" cy="114" r="3.5" fill="${eye}"/><path d="M${x - 11} 111 L${x + 11} 111" ${S}/>`;
      case 'star': return `<path d="M${x} 101 L${x + 3.5} 108.5 L${x + 11} 109 L${x + 5} 114 L${x + 7} 122 L${x} 117.5 L${x - 7} 122 L${x - 5} 114 L${x - 11} 109 L${x - 3.5} 108.5 Z" fill="${eye}" ${S}/>`;
      case 'visor': return '';
      default: return `<ellipse cx="${x}" cy="112" rx="9" ry="11" fill="#fff" ${S}/><circle cx="${x + 1}" cy="113" r="6" fill="${eye}"/><circle cx="${x + 1}" cy="113" r="2.6" fill="${ink}"/><circle cx="${x + 3.5}" cy="109.5" r="2" fill="#fff"/>`;
    }
  };
  p.push(eyeAt(101), eyeAt(139));
  if (l.eyes === 'visor') p.push(`<rect x="82" y="102" width="76" height="20" rx="10" fill="${eye}" ${S}/><path d="M90 108 L150 108" stroke="#fff" stroke-width="3" opacity=".6" stroke-linecap="round"/>`);
  // brows
  p.push(`<path d="M90 96 Q101 90 111 95 M129 95 Q139 90 150 96" fill="none" ${S}/>`);
  // mouth
  const mouths = {
    smile: `<path d="M106 138 Q120 150 134 138" fill="none" ${S}/>`,
    grin: `<path d="M104 136 Q120 156 136 136 Z" fill="#fff" ${S}/>`,
    smirk: `<path d="M108 141 Q124 146 136 134" fill="none" ${S}/>`,
    open: `<ellipse cx="120" cy="142" rx="8" ry="7" fill="#7a1f3d" ${S}/>`,
    neutral: `<path d="M110 142 L130 142" ${S}/>`,
  };
  p.push(mouths[l.mouth]);

  // hair in front
  const front = {
    long: `<path d="M72 108 C66 52 174 52 168 108 C156 84 132 76 118 74 C110 88 92 98 72 108 Z" fill="${hair}" ${S}/><path d="M72 108 C70 140 72 160 66 186 M168 108 C170 140 168 160 174 186" fill="none" stroke="${hair}" stroke-width="12" stroke-linecap="round"/>`,
    short: `<path d="M72 106 C66 50 174 50 168 106 C150 82 112 80 72 106 Z" fill="${hair}" ${S}/>`,
    pony: `<path d="M72 106 C66 52 174 52 168 106 C150 78 100 80 72 106 Z" fill="${hair}" ${S}/><circle cx="164" cy="80" r="7" fill="${acc}" ${S}/>`,
    buns: `<circle cx="84" cy="64" r="19" fill="${hair}" ${S}/><circle cx="156" cy="64" r="19" fill="${hair}" ${S}/><path d="M72 106 C66 54 174 54 168 106 C146 84 96 84 72 106 Z" fill="${hair}" ${S}/>`,
    bob: `<path d="M70 112 C62 50 178 50 170 112 L170 98 C150 90 90 90 70 98 Z" fill="${hair}" ${S}/>`,
    curly: [[84, 70], [104, 60], [126, 58], [146, 64], [162, 80], [76, 88], [166, 98]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="16" fill="${hair}" ${S}/>`).join(''),
    mohawk: `<path d="M104 70 L110 20 L120 56 L128 14 L134 58 L144 26 L140 74 Z" fill="${hair}" ${S}/><path d="M78 96 C82 72 158 72 162 96" fill="none" stroke="${hairS}" stroke-width="4" opacity=".5"/>`,
    shaved: `<path d="M76 100 C74 58 166 58 164 100 C140 84 100 84 76 100 Z" fill="${hair}" opacity=".55"/>`,
  };
  p.push(front[l.hair]);
  if (['long', 'short', 'pony', 'bob'].includes(l.hair)) p.push(`<path d="M100 70 C110 66 130 66 140 70" stroke="${hairL}" stroke-width="4" fill="none" stroke-linecap="round" opacity=".8"/>`);

  // glasses
  if (l.glasses === 'round') p.push(`<circle cx="101" cy="112" r="14" fill="none" ${S}/><circle cx="139" cy="112" r="14" fill="none" ${S}/><path d="M115 111 L125 111" ${S}/>`);
  if (l.glasses === 'shades') p.push(`<path d="M84 104 L116 104 L114 120 Q100 128 88 120 Z M124 104 L156 104 L152 120 Q140 128 126 120 Z" fill="${ink}"/><path d="M116 106 L124 106" ${S}/><path d="M90 108 L100 108" stroke="${acc}" stroke-width="3" stroke-linecap="round"/>`);
  if (l.glasses === 'goggles') p.push(`<path d="M74 84 L166 84" stroke="${ink}" stroke-width="7"/><circle cx="102" cy="82" r="13" fill="${eye}" ${S}/><circle cx="138" cy="82" r="13" fill="${eye}" ${S}/><circle cx="98" cy="78" r="4" fill="#fff" opacity=".8"/><circle cx="134" cy="78" r="4" fill="#fff" opacity=".8"/>`);

  // hats
  if (l.hat === 'cap') p.push(`<path d="M72 92 C70 44 170 44 168 92 Z" fill="${acc}" ${S}/><path d="M72 92 C100 84 150 84 196 96 C170 102 110 100 72 92 Z" fill="${shade(acc, -0.2)}" ${S}/>`);
  if (l.hat === 'beanie') p.push(`<path d="M72 90 C70 36 170 36 168 90 Z" fill="${acc}" ${S}/><rect x="68" y="82" width="104" height="18" rx="8" fill="${shade(acc, -0.2)}" ${S}/><circle cx="120" cy="38" r="9" fill="${acc}" ${S}/>`);
  if (l.hat === 'crown') p.push(`<path d="M88 72 L92 40 L106 58 L120 34 L134 58 L148 40 L152 72 Z" fill="#ffd21f" ${S}/><circle cx="120" cy="60" r="4" fill="${acc}"/>`);
  if (l.hat === 'bandana') p.push(`<path d="M72 92 C76 72 164 72 168 92 C150 86 90 86 72 92 Z" fill="${acc}" ${S}/><path d="M166 86 L186 78 L180 96 Z" fill="${acc}" ${S}/>`);

  // headphones
  if (l.headphones === 'yes') p.push(`<path d="M68 112 C62 34 178 34 172 112" fill="none" stroke="${ink}" stroke-width="9" stroke-linecap="round"/><path d="M68 112 C62 34 178 34 172 112" fill="none" stroke="${acc}" stroke-width="4" stroke-linecap="round"/><rect x="58" y="98" width="20" height="32" rx="9" fill="${ink}"/><rect x="162" y="98" width="20" height="32" rx="9" fill="${ink}"/><rect x="62" y="104" width="10" height="20" rx="5" fill="${acc}"/><rect x="168" y="104" width="10" height="20" rx="5" fill="${acc}"/>`);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="${size}" height="${size}" role="img" aria-label="Her character">${p.join('')}</svg>`;
}
