// Empilement d'images du ciel, dans un Web Worker (l'interface reste fluide).
//
//  1. décodage à l'échelle choisie (JPEG du téléphone ou fichiers locaux)
//  2. soustraction du dark maître (moyenne des images noires)
//  3. détection des étoiles (fond local par tuiles, maxima locaux, centroïdes)
//  4. alignement sur l'image de référence : rotation + translation
//     (une monture alt-azimutale fait tourner le champ au fil du temps)
//  5. empilement : moyenne, ou sigma-clipping en deux passes (élimine avions, satellites)
//  6. rendu : fond neutralisé, étirement asinh, saturation
//
// Messages reçus : stack, render, export, cancel. Messages envoyés : progress, done, image, png, error.

let result = null;      // { w, h, rgb: Float32Array (moyenne, 0..255) }
let cancelled = false;

self.onmessage = async e => {
  const m = e.data;
  try {
    if (m.op === 'cancel') { cancelled = true; return; }
    if (m.op === 'stack') { cancelled = false; await stack(m); }
    if (m.op === 'render') post({ op: 'image', bitmap: render(m.opts) });
    if (m.op === 'export') post({ op: 'png', blob: await exportPng(m.opts) });
  } catch (err) {
    post({ op: 'error', msg: err?.message || String(err) });
  }
};

function post(msg) {
  const transfer = msg.bitmap ? [msg.bitmap] : [];
  self.postMessage(msg, transfer);
}

// ───────────── Décodage ─────────────
async function decode(blob, w, h) {
  const bmp = await createImageBitmap(blob, w ? { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' } : undefined);
  const W = bmp.width, H = bmp.height;
  const c = new OffscreenCanvas(W, H);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const d = ctx.getImageData(0, 0, W, H).data;
  const rgb = new Float32Array(W * H * 3);
  for (let i = 0, j = 0; i < d.length; i += 4, j += 3) { rgb[j] = d[i]; rgb[j + 1] = d[i + 1]; rgb[j + 2] = d[i + 2]; }
  return { w: W, h: H, rgb };
}

async function naturalSize(blob) {
  const bmp = await createImageBitmap(blob);
  const s = { w: bmp.width, h: bmp.height };
  bmp.close();
  return s;
}

// ───────────── Détection des étoiles ─────────────
function luminance(img) {
  const { w, h, rgb } = img;
  const L = new Float32Array(w * h);
  for (let i = 0, j = 0; i < L.length; i++, j += 3) L[i] = 0.2126 * rgb[j] + 0.7152 * rgb[j + 1] + 0.0722 * rgb[j + 2];
  return L;
}

function medianOf(arr) {
  const s = Float32Array.from(arr).sort();
  return s.length ? s[s.length >> 1] : 0;
}

/** Fond et bruit par tuiles de 64 px (gère les dégradés de pollution lumineuse). */
function backgroundTiles(L, w, h, T = 64) {
  const tx = Math.ceil(w / T), ty = Math.ceil(h / T);
  const bg = new Float32Array(tx * ty), sig = new Float32Array(tx * ty);
  const sample = [];
  for (let j = 0; j < ty; j++) for (let i = 0; i < tx; i++) {
    sample.length = 0;
    for (let y = j * T; y < Math.min(h, (j + 1) * T); y += 3)
      for (let x = i * T; x < Math.min(w, (i + 1) * T); x += 3) sample.push(L[y * w + x]);
    const med = medianOf(sample);
    const mad = medianOf(sample.map(v => Math.abs(v - med)));
    bg[j * tx + i] = med;
    sig[j * tx + i] = Math.max(0.5, 1.4826 * mad);
  }
  return { T, tx, bg, sig };
}

function detectStars(img, max = 60) {
  const { w, h } = img;
  const L = luminance(img);
  const B = backgroundTiles(L, w, h);
  img.noise = medianOf(B.sig);
  const stars = [];
  const R = 3, edge = 8;
  for (let y = edge; y < h - edge; y++) {
    const tyi = Math.floor(y / B.T) * B.tx;
    for (let x = edge; x < w - edge; x++) {
      const t = tyi + Math.floor(x / B.T);
      const bg = B.bg[t];
      const thr = bg + Math.max(5 * B.sig[t], 6);
      const v = L[y * w + x];
      if (v <= thr) continue;
      // maximum local sur 7×7
      let isMax = true;
      for (let dy = -R; dy <= R && isMax; dy++)
        for (let dx = -R; dx <= R; dx++) {
          if (!dx && !dy) continue;
          const u = L[(y + dy) * w + x + dx];
          if (u > v || (u === v && (dy < 0 || (dy === 0 && dx < 0)))) { isMax = false; break; }
        }
      if (!isMax) continue;
      // un pixel chaud est isolé : on veut au moins 3 voisins nettement au-dessus du fond
      let neigh = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
        if ((dx || dy) && L[(y + dy) * w + x + dx] > bg + (thr - bg) * 0.35) neigh++;
      if (neigh < 3) continue;
      // centroïde pondéré + forme (une traînée de satellite est très allongée)
      let sx = 0, sy = 0, sf = 0, sxx = 0, syy = 0, sxy = 0;
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const f = L[(y + dy) * w + x + dx] - bg;
        if (f > 0) { sx += f * dx; sy += f * dy; sf += f; sxx += f * dx * dx; syy += f * dy * dy; sxy += f * dx * dy; }
      }
      if (sf <= 0) continue;
      const mx = sx / sf, my = sy / sf;
      const a = sxx / sf - mx * mx, b = syy / sf - my * my, c = sxy / sf - mx * my;
      const q = Math.sqrt(((a - b) / 2) ** 2 + c * c);
      const l1 = (a + b) / 2 + q, l2 = Math.max(1e-3, (a + b) / 2 - q);
      if (l1 / l2 > 4) continue;
      stars.push({ x: x + mx, y: y + my, f: sf });
    }
  }
  stars.sort((a, b) => b.f - a.f);
  return stars.slice(0, max);
}

// ───────────── Alignement (rotation + translation) ─────────────
function pairs(stars, n) {
  const out = [];
  const m = Math.min(n, stars.length);
  for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) {
    const d = Math.hypot(stars[j].x - stars[i].x, stars[j].y - stars[i].y);
    if (d > 12) out.push({ i, j, d });
  }
  return out.sort((a, b) => a.d - b.d);
}

function transformFrom(a1, a2, b1, b2) {
  // envoie a1→b1, a2→b2 (rotation seule, échelle 1)
  const th = Math.atan2(b2.y - b1.y, b2.x - b1.x) - Math.atan2(a2.y - a1.y, a2.x - a1.x);
  const c = Math.cos(th), s = Math.sin(th);
  return { c, s, th, tx: b1.x - (c * a1.x - s * a1.y), ty: b1.y - (s * a1.x + c * a1.y) };
}

function matches(T, src, ref, tol) {
  const out = [];
  for (let k = 0; k < src.length; k++) {
    const p = src[k];
    const x = T.c * p.x - T.s * p.y + T.tx, y = T.s * p.x + T.c * p.y + T.ty;
    let best = -1, bd = tol * tol;
    for (let r = 0; r < ref.length; r++) {
      const d = (ref[r].x - x) ** 2 + (ref[r].y - y) ** 2;
      if (d < bd) { bd = d; best = r; }
    }
    if (best >= 0) out.push([k, best]);
  }
  return out;
}

function refine(src, ref, m) {
  let ax = 0, ay = 0, bx = 0, by = 0;
  for (const [k, r] of m) { ax += src[k].x; ay += src[k].y; bx += ref[r].x; by += ref[r].y; }
  ax /= m.length; ay /= m.length; bx /= m.length; by /= m.length;
  let sc = 0, ss = 0;
  for (const [k, r] of m) {
    const px = src[k].x - ax, py = src[k].y - ay, qx = ref[r].x - bx, qy = ref[r].y - by;
    sc += px * qx + py * qy; ss += px * qy - py * qx;
  }
  const th = Math.atan2(ss, sc), c = Math.cos(th), s = Math.sin(th);
  return { c, s, th, tx: bx - (c * ax - s * ay), ty: by - (s * ax + c * ay) };
}

function align(src, ref, scale) {
  if (src.length < 3 || ref.length < 3) return null;
  const tol = Math.max(1.5, 2.5 * scale);
  const ps = pairs(src, 30), pr = pairs(ref, 30);
  const need = Math.min(src.length, ref.length);
  let best = null, bestN = 0;
  for (const a of ps) {
    const dtol = 1.5 + a.d * 0.004;
    // recherche dichotomique des paires de même longueur
    let lo = 0, hi = pr.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pr[mid].d < a.d - dtol) lo = mid + 1; else hi = mid; }
    for (let k = lo; k < pr.length && pr[k].d <= a.d + dtol; k++) {
      const b = pr[k];
      for (const [r1, r2] of [[b.i, b.j], [b.j, b.i]]) {
        const T = transformFrom(src[a.i], src[a.j], ref[r1], ref[r2]);
        const m = matches(T, src, ref, tol);
        if (m.length > bestN) { bestN = m.length; best = T; }
      }
    }
    if (bestN >= Math.max(8, need * 0.7)) break;
  }
  const minOk = Math.min(6, Math.max(3, Math.floor(need * 0.5)));
  if (!best || bestN < minOk) return null;
  // affinage par moindres carrés sur les étoiles appariées (2 fois)
  let T = best;
  for (let it = 0; it < 2; it++) {
    const m = matches(T, src, ref, tol);
    if (m.length >= 3) T = refine(src, ref, m);
  }
  T.n = matches(T, src, ref, tol).length;
  return T;
}

// ───────────── Empilement ─────────────
/** Échantillonne l'image source à la position (dans le repère de référence) x,y. */
function warpInto(img, T, fn) {
  const { w, h, rgb } = img;
  // inverse : p_src = Rᵀ (p_ref − t)
  const c = T.c, s = T.s, tx = T.tx, ty = T.ty;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - tx, dy = y - ty;
      const sx = c * dx + s * dy, sy = -s * dx + c * dy;
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) continue;
      const fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * w + x0) * 3, i10 = i00 + 3, i01 = i00 + w * 3, i11 = i01 + 3;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      fn(y * w + x,
        rgb[i00] * w00 + rgb[i10] * w10 + rgb[i01] * w01 + rgb[i11] * w11,
        rgb[i00 + 1] * w00 + rgb[i10 + 1] * w10 + rgb[i01 + 1] * w01 + rgb[i11 + 1] * w11,
        rgb[i00 + 2] * w00 + rgb[i10 + 2] * w10 + rgb[i01 + 2] * w01 + rgb[i11 + 2] * w11);
    }
  }
}

async function stack({ lights, darks = [], scale: wanted = 'auto', method = 'mean', kappa = 2.5 }) {
  if (!lights.length) throw new Error('aucune image à empiler');
  const t0 = performance.now();

  // Échelle : « auto » limite à ~4 Mpx pour rester raisonnable en mémoire
  const nat = await naturalSize(lights[0].blob);
  let scale = wanted === 'auto' ? Math.min(1, Math.sqrt(4e6 / (nat.w * nat.h))) : +wanted;
  const W = Math.round(nat.w * scale), H = Math.round(nat.h * scale);
  const load = async blob => {
    const img = await decode(blob, scale < 1 ? W : 0, scale < 1 ? H : 0);
    if (img.w !== W || img.h !== H) throw new Error('les images n\'ont pas toutes la même taille');
    return img;
  };

  // Dark maître
  let dark = null;
  for (let i = 0; i < darks.length; i++) {
    if (cancelled) throw new Error('annulé');
    post({ op: 'progress', phase: 'dark', i: i + 1, n: darks.length });
    const img = await load(darks[i].blob);
    if (!dark) dark = new Float32Array(img.rgb.length);
    for (let k = 0; k < dark.length; k++) dark[k] += img.rgb[k] / darks.length;
  }
  const calibrated = async blob => {
    const img = await load(blob);
    if (dark) for (let k = 0; k < dark.length; k++) img.rgb[k] -= dark[k];
    return img;
  };

  // Passe 1 : détection, alignement, moyenne.
  // Pour le sigma-clipping il faut aussi une référence par pixel :
  //  • petite série (≤ 24) : médiane + MAD, robustes (avec peu d'images, moyenne et écart-type
  //    ne peuvent pas écarter une valeur aberrante : son écart reste < (N−1)/√N σ) ;
  //    on garde pour cela la luminance alignée de chaque image (1 octet par pixel) ;
  //  • grande série : moyenne et écart-type cumulés, suffisants.
  const N = W * H;
  const sum = new Float32Array(N * 3);
  const robust = method === 'sigma' && lights.length >= 3 && lights.length <= 24;
  const lumStack = robust ? new Uint8Array(N * lights.length) : null;   // 0 = pas de donnée
  const sumL = method === 'sigma' && !robust ? new Float32Array(N) : null;
  const sumL2 = method === 'sigma' && !robust ? new Float32Array(N) : null;
  const cnt = new Uint16Array(N);
  const frames = [];
  const noises = [];
  let ref = null, slot = 0;

  for (let i = 0; i < lights.length; i++) {
    if (cancelled) throw new Error('annulé');
    const img = await calibrated(lights[i].blob);
    const stars = detectStars(img);
    let T = null;
    if (!ref) {
      if (stars.length < 3) {
        frames.push({ id: lights[i].id, ok: false, stars: stars.length, why: 'pas assez d\'étoiles' });
        post({ op: 'progress', phase: 'align', i: i + 1, n: lights.length, frame: frames.at(-1) });
        continue;
      }
      ref = stars;
      T = { c: 1, s: 0, th: 0, tx: 0, ty: 0, n: stars.length };
    } else {
      T = align(stars, ref, scale);
    }
    const f = { id: lights[i].id, ok: !!T, stars: stars.length };
    if (T) {
      Object.assign(f, { dx: T.tx / scale, dy: T.ty / scale, rot: T.th * 180 / Math.PI, matched: T.n, T, blob: lights[i].blob });
      noises.push(img.noise);
      const off = slot++ * N;
      warpInto(img, T, (p, r, g, b) => {
        sum[p * 3] += r; sum[p * 3 + 1] += g; sum[p * 3 + 2] += b; cnt[p]++;
        if (sumL || lumStack) {
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          if (lumStack) lumStack[off + p] = l < 0 ? 1 : l > 253 ? 255 : (l + 1.5) | 0;
          else { sumL[p] += l; sumL2[p] += l * l; }
        }
      });
    } else f.why = 'alignement impossible';
    frames.push(f);
    post({ op: 'progress', phase: 'align', i: i + 1, n: lights.length, frame: strip(f) });
  }

  const used = frames.filter(f => f.ok);
  if (!used.length) throw new Error('aucune image n\'a pu être alignée (pas assez d\'étoiles ?)');
  const crop = fullyCovered(cnt, W, H, used.length);

  const rgb = new Float32Array(N * 3);
  if (method === 'sigma' && used.length >= 3) {
    // Passe 2 : on refait la moyenne en ignorant les pixels à plus de κ·σ de la référence
    let mean, sd;
    const floor = Math.max(0.5, medianOf(noises));   // bruit typique d'une image : σ minimal
    if (lumStack) {
      post({ op: 'progress', phase: 'median', i: 0, n: 1 });
      mean = new Float32Array(N); sd = new Float32Array(N);
      const v = new Float32Array(slot), dev = new Float32Array(slot);
      for (let p = 0; p < N; p++) {
        let n = 0;
        for (let k = 0; k < slot; k++) { const x = lumStack[k * N + p]; if (x) v[n++] = x - 1; }
        if (!n) continue;
        const s = v.subarray(0, n).sort();
        const med = n & 1 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2;
        for (let k = 0; k < n; k++) dev[k] = Math.abs(s[k] - med);
        const d = dev.subarray(0, n).sort();
        const mad = n & 1 ? d[n >> 1] : (d[n / 2 - 1] + d[n / 2]) / 2;
        mean[p] = med;
        sd[p] = Math.max(1.4826 * mad, floor);
      }
    } else {
      mean = sumL; sd = sumL2;
      for (let p = 0; p < N; p++) {
        const n = cnt[p];
        if (!n) continue;
        const m = mean[p] / n;
        mean[p] = m;
        sd[p] = Math.max(Math.sqrt(Math.max(0, sd[p] / n - m * m)), floor);
      }
    }
    sum.fill(0); cnt.fill(0);
    for (let i = 0; i < used.length; i++) {
      if (cancelled) throw new Error('annulé');
      post({ op: 'progress', phase: 'sigma', i: i + 1, n: used.length });
      const img = await calibrated(used[i].blob);
      warpInto(img, used[i].T, (p, r, g, b) => {
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (Math.abs(l - mean[p]) > kappa * sd[p]) return;
        sum[p * 3] += r; sum[p * 3 + 1] += g; sum[p * 3 + 2] += b; cnt[p]++;
      });
    }
  }
  for (let p = 0; p < N; p++) {
    const n = cnt[p];
    if (n) { rgb[p * 3] = sum[p * 3] / n; rgb[p * 3 + 1] = sum[p * 3 + 1] / n; rgb[p * 3 + 2] = sum[p * 3 + 2] / n; }
  }

  // on rogne les bords couverts par une partie seulement des images (plus bruités)
  const { x0, y0, x1, y1 } = crop;
  const cw = x1 - x0, ch = y1 - y0;
  const rgbC = new Float32Array(cw * ch * 3), cntC = new Uint16Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    rgbC.set(rgb.subarray(((y + y0) * W + x0) * 3, ((y + y0) * W + x1) * 3), y * cw * 3);
    cntC.set(cnt.subarray((y + y0) * W + x0, (y + y0) * W + x1), y * cw);
  }
  result = { w: cw, h: ch, rgb: rgbC, coverage: cntC, stats: {} };
  result.bg = fitBackground(result);
  post({
    op: 'done', w: cw, h: ch, scale, used: used.length, total: lights.length, darks: darks.length,
    frames: frames.map(strip), seconds: (performance.now() - t0) / 1000,
  });
}

const strip = f => { const { T, blob, ...rest } = f; return rest; };

/** Plus grand rectangle (approché) où chaque pixel est couvert par toutes les images. */
function fullyCovered(cnt, W, H, n) {
  let x0 = 0, y0 = 0, x1 = W, y1 = H;
  const bad = (xa, ya, xb, yb) => {   // proportion de pixels incomplets sur un bord
    let k = 0, t = 0;
    for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) { t++; if (cnt[y * W + x] < n) k++; }
    return t ? k / t : 0;
  };
  for (let it = 0; it < W + H && x1 - x0 > W / 3 && y1 - y0 > H / 3; it++) {
    const sides = [
      ['t', bad(x0, y0, x1, y0 + 1)], ['b', bad(x0, y1 - 1, x1, y1)],
      ['l', bad(x0, y0, x0 + 1, y1)], ['r', bad(x1 - 1, y0, x1, y1)],
    ].sort((a, b) => b[1] - a[1]);
    if (sides[0][1] <= 0.002) break;
    const s = sides[0][0];
    if (s === 't') y0++; else if (s === 'b') y1--; else if (s === 'l') x0++; else x1--;
  }
  return { x0, y0, x1, y1 };
}

// ───────────── Fond de ciel (pollution lumineuse) ─────────────
// Médiane par tuile, puis surface du 2ᵉ degré ajustée par moindres carrés en écartant
// les tuiles trop brillantes (galaxie, nébuleuse) : on garde le signal, on retire le dégradé.
const basis = (u, v) => [1, u, v, u * u, u * v, v * v];

function solve(A, b) {
  const n = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    if (Math.abs(M[i][i]) < 1e-12) return null;
    for (let r = 0; r < n; r++) if (r !== i) {
      const f = M[r][i] / M[i][i];
      for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

function fitBackground({ rgb, w, h, coverage }) {
  const gx = 16, gy = Math.max(4, Math.round(16 * h / w));
  const tw = w / gx, th = h / gy;
  const tiles = [];
  for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
    const vals = [[], [], []];
    for (let y = Math.floor(j * th); y < Math.floor((j + 1) * th); y += 2)
      for (let x = Math.floor(i * tw); x < Math.floor((i + 1) * tw); x += 2) {
        const p = y * w + x;
        if (!coverage[p]) continue;
        for (let c = 0; c < 3; c++) vals[c].push(rgb[p * 3 + c]);
      }
    if (vals[0].length < 20) continue;
    tiles.push({ u: (i + 0.5) / gx - 0.5, v: (j + 0.5) / gy - 0.5, m: vals.map(medianOf), keep: true });
  }
  if (tiles.length < 12) return null;
  let coef = null;
  for (let it = 0; it < 4; it++) {
    const kept = tiles.filter(t => t.keep);
    coef = [0, 1, 2].map(c => {
      const A = Array.from({ length: 6 }, () => new Array(6).fill(0)), b = new Array(6).fill(0);
      for (const t of kept) {
        const f = basis(t.u, t.v);
        for (let r = 0; r < 6; r++) { b[r] += f[r] * t.m[c]; for (let s = 0; s < 6; s++) A[r][s] += f[r] * f[s]; }
      }
      return solve(A, b);
    });
    if (coef.some(c => !c)) return null;
    // résidus sur la somme des canaux, écart robuste
    const res = tiles.map(t => {
      const f = basis(t.u, t.v);
      return t.m.reduce((s, m, c) => s + m - f.reduce((a, x, k) => a + x * coef[c][k], 0), 0);
    });
    const sig = 1.4826 * medianOf(res.filter((_, k) => tiles[k].keep).map(Math.abs)) + 1e-3;
    tiles.forEach((t, k) => { t.keep = res[k] < 2 * sig && res[k] > -3 * sig; });
  }
  return { coef, w, h };
}

/** Valeur du fond modélisé au pixel (x, y), canal c. */
function bgAt(bg, c, x, y) {
  const u = x / bg.w - 0.5, v = y / bg.h - 0.5, k = bg.coef[c];
  return k[0] + k[1] * u + k[2] * v + k[3] * u * u + k[4] * u * v + k[5] * v * v;
}

// ───────────── Rendu ─────────────
function channelStats({ rgb, w, h, coverage, bg }, flatten) {
  const step = Math.max(1, Math.floor((w * h) / 200000));
  const st = [];
  for (let c = 0; c < 3; c++) {
    const s = [];
    for (let p = 0; p < w * h; p += step) {
      if (!coverage[p]) continue;
      s.push(flatten ? rgb[p * 3 + c] - bgAt(bg, c, p % w, (p / w) | 0) : rgb[p * 3 + c]);
    }
    s.sort((a, b) => a - b);
    const med = s[s.length >> 1] ?? 0;
    const mad = medianOf(s.map(v => Math.abs(v - med)));
    st.push({ med, sig: Math.max(0.05, 1.4826 * mad), hi: s[Math.floor(s.length * 0.9995)] ?? 255 });
  }
  return st;
}

/**
 * opts : black (−2..4, en sigma sous/au-dessus du fond), stretch (0..1), sat (0..2), maxW (aperçu)
 */
function renderPixels(opts, maxW = 0) {
  const { w, h, rgb, bg } = result;
  const flatten = !!(opts.flatten && bg);
  const stats = result.stats[flatten] ??= channelStats(result, flatten);
  const step = maxW && w > maxW ? Math.ceil(w / maxW) : 1;
  const W = Math.floor(w / step), H = Math.floor(h / step);
  const black = stats.map(s => s.med + (opts.black ?? 0) * s.sig);
  const white = Math.max(...stats.map((s, c) => s.hi - black[c]), 1);
  const k = 1 + 400 * (opts.stretch ?? 0.5) ** 2;       // force de l'étirement asinh
  const norm = Math.asinh(k);
  const LUT = new Uint8ClampedArray(4097);
  for (let i = 0; i <= 4096; i++) LUT[i] = 255 * Math.asinh(k * i / 4096) / norm;
  const sat = opts.sat ?? 1;
  const out = new Uint8ClampedArray(W * H * 4);
  const bgRow = flatten ? [0, 1, 2].map(() => new Float32Array(W)) : null;   // fond modélisé, ligne courante
  for (let Y = 0; Y < H; Y++) {
    const y = Y * step;
    if (flatten) for (let c = 0; c < 3; c++) for (let X = 0; X < W; X++) bgRow[c][X] = bgAt(bg, c, X * step, y);
    for (let X = 0; X < W; X++) {
      const p = y * w + X * step;
      let r = rgb[p * 3], g = rgb[p * 3 + 1], b = rgb[p * 3 + 2];
      if (flatten) { r -= bgRow[0][X]; g -= bgRow[1][X]; b -= bgRow[2][X]; }
      r = (r - black[0]) / white; g = (g - black[1]) / white; b = (b - black[2]) / white;
      if (sat !== 1) { const l = (r + g + b) / 3; r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat; }
      const o = (Y * W + X) * 4;
      out[o] = LUT[Math.max(0, Math.min(4096, Math.round(r * 4096)))];
      out[o + 1] = LUT[Math.max(0, Math.min(4096, Math.round(g * 4096)))];
      out[o + 2] = LUT[Math.max(0, Math.min(4096, Math.round(b * 4096)))];
      out[o + 3] = 255;
    }
  }
  return { W, H, out };
}

function render(opts) {
  if (!result) throw new Error('rien à afficher');
  const { W, H, out } = renderPixels(opts, opts.maxW || 1600);
  const c = new OffscreenCanvas(W, H);
  c.getContext('2d').putImageData(new ImageData(out, W, H), 0, 0);
  return c.transferToImageBitmap();
}

async function exportPng(opts) {
  if (!result) throw new Error('rien à exporter');
  const { W, H, out } = renderPixels(opts, 0);
  const c = new OffscreenCanvas(W, H);
  c.getContext('2d').putImageData(new ImageData(out, W, H), 0, 0);
  return c.convertToBlob({ type: 'image/png' });
}
