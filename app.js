/* Ciclos glaciales: casquetes, órbita y paleoclima (versión web).
 * Los datos los escribe casquetes_orbita_exportar_web.py; aquí se dibujan los mapas fotograma a fotograma
 * con las mismas reglas de color que la versión en Python (imagen_rgb, poner_velo, capa_geologia). */
'use strict';

const $ = (s) => document.querySelector(s);
const MAX_ZONAS = 3;
const ZONAS_DEFECTO = ['iberia', 'alpes', 'pirineos'];

// ---------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------
const num = (v, dec = 0) => v.toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec });
const ka = (v) => (v === 0 ? 'hoy' : `${num(v, v % 1 ? 1 : 0)} ka`);

async function json(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
async function binario(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}
async function gunzip(u8) {
  const s = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
function bits(bin, ref, n) {
  const [off] = ref;
  const out = new Uint8Array(n);
  for (let j = 0; j < n; j++) out[j] = (bin[off + (j >> 3)] >> (7 - (j & 7))) & 1;
  return out;
}
function relieve(bin, ref, nx, ny) {
  const [off, len] = ref;
  const d = new Int16Array(bin.slice(off, off + len).buffer);
  const z = new Float32Array(nx * ny);
  for (let i = 0; i < ny; i++) {
    let acc = 0;
    for (let j = 0; j < nx; j++) { acc += d[i * nx + j]; acc = (acc << 16) >> 16; z[i * nx + j] = acc; }
  }
  return z;
}
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

// Colores de imagen_rgb (casquetes_orbita_animacion.py)
const OCEANO_PROF = hex('#1d3a5a'), OCEANO_SOMERO = hex('#6d9fc2');
const TIERRA_BAJA = hex('#93a36b'), TIERRA_ALTA = hex('#b59a74');
const HIELO_BAJO = hex('#c9dceb'), HIELO_ALTO = hex('#ffffff');
const TINTE_PISM = [0.86, 0.80, 1.0], TINTE_ANALOGO = [1.0, 0.97, 0.90];
const COSTA = hex('#3a3a3a');

// Equal Earth (Šavrič et al. 2018), esfera unidad: lo mismo que casquetes_orbita_comun.py
const EE = { A1: 1.340264, A2: -0.081106, A3: 0.000893, A4: 0.003796, M: Math.sqrt(3) / 2 };
function equalEarth(lon, lat) {
  const { A1, A2, A3, A4, M } = EE;
  const th = Math.asin(M * Math.sin(lat * Math.PI / 180));
  const t2 = th * th, t6 = t2 * t2 * t2;
  const x = 2 * Math.sqrt(3) * (lon * Math.PI / 180) * Math.cos(th) / (3 * (9 * A4 * t6 * t2 + 7 * A3 * t6 + 3 * A2 * t2 + A1));
  const y = th * (A1 + A2 * t2 + A3 * t6 + A4 * t6 * t2);
  return [x, y];
}
function equalEarthInv(x, y) {
  const { A1, A2, A3, A4, M } = EE;
  let th = y;
  for (let k = 0; k < 12; k++) {
    const t2 = th * th, t6 = t2 * t2 * t2;
    const f = th * (A1 + A2 * t2 + A3 * t6 + A4 * t6 * t2) - y;
    const fp = A1 + 3 * A2 * t2 + 7 * A3 * t6 + 9 * A4 * t6 * t2;
    th -= f / fp;
  }
  const t2 = th * th, t6 = t2 * t2 * t2;
  const lon = 3 * x * (A1 + 3 * A2 * t2 + 7 * A3 * t6 + 9 * A4 * t6 * t2) / (2 * Math.sqrt(3) * Math.cos(th));
  const lat = Math.asin(Math.max(-1, Math.min(1, Math.sin(th) / M)));
  return [lon * 180 / Math.PI, lat * 180 / Math.PI];
}
const rhoDeLat = (lat) => 2 * Math.tan((90 - Math.abs(lat)) * Math.PI / 360);
function polarXY(lon, lat, h) {
  const r = rhoDeLat(lat), lo = lon * Math.PI / 180;
  return h === 'N' ? [r * Math.sin(lo), -r * Math.cos(lo)] : [r * Math.sin(lo), r * Math.cos(lo)];
}

// ---------------------------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------------------------
const E = {
  G: null, n: 0, idx: 0, t: 0, vista: 'clasica', zonas: ZONAS_DEFECTO.slice(),
  sim: true, geo: true, jugando: false, eligiendo: false, yaElegidas: false, velocidad: 4, escala: 'auto', paneles: [],
};
const PANELES = new Map();   // clave → panel cargado (promesa)
let HIELO = null;            // archivo hielo_mundo.gz (grupos)
const GRUPOS = new Map();    // grupo → promesa de Uint8Array con sus fotogramas

async function grupoHielo(g) {
  if (!GRUPOS.has(g)) {
    const [off, len] = E.G.hielo_grupos[g];
    const p = gunzip(HIELO.subarray(off, off + len)).then((d) => {
      const C = 360 * 720;
      for (let f = 1; f * C < d.length; f++) {
        const a = f * C, b = a - C;
        for (let c = 0; c < C; c++) d[a + c] = (d[a + c] + d[b + c]) & 255;
      }
      return d;
    });
    GRUPOS.set(g, p);
    if (GRUPOS.size > 8) GRUPOS.delete(GRUPOS.keys().next().value);
  }
  return GRUPOS.get(g);
}
async function hieloFotograma(k) {
  const N = E.G.hielo_grupo_n, g = Math.floor(k / N), C = 360 * 720;
  const d = await grupoHielo(g);
  const sig = g + 1;
  if (sig < E.G.hielo_grupos.length && !GRUPOS.has(sig)) grupoHielo(sig);
  if (g > 0 && !GRUPOS.has(g - 1)) grupoHielo(g - 1);
  return d.subarray((k - g * N) * C, (k - g * N + 1) * C);
}

// ---------------------------------------------------------------------------------------------
// Paneles de mapas
// ---------------------------------------------------------------------------------------------
function cargarPanel(clave) {
  if (!PANELES.has(clave)) {
    PANELES.set(clave, (async () => {
      const [meta, bin] = await Promise.all([json(`datos/paneles/${clave}.json`),
        binario(`datos/paneles/${clave}.gz`).then(gunzip)]);
      return prepararPanel(meta, bin);
    })());
  }
  return PANELES.get(clave);
}

function prepararPanel(m, bin) {
  const P = { m, bin, clave: m.clave, cacheMont: new Map(), cacheVelo: new Map(), cacheCorte: new Map() };
  let nx, ny;
  const lon = [], lat = [];  // por píxel (se guardan solo durante la preparación)
  if (m.proy === 'lonlat') {
    nx = m.nx; ny = m.ny;
  } else if (m.proy === 'polar') {
    nx = ny = m.n;
  } else {
    nx = m.W; ny = m.H;
  }
  P.nx = nx; P.ny = ny; P.N = nx * ny;
  P.dem = relieve(bin, m.dem, nx, ny);
  P.fuera = m.fuera ? bits(bin, m.fuera, P.N) : new Uint8Array(P.N);
  P.gm = m.gm ? bits(bin, m.gm, P.N) : null;
  // coordenadas de cada píxel y muestreo bilineal de la malla mundial (como Bilineal, periódica en longitud)
  const g = E.G.malla_mundo, MX = g.nx, MY = g.ny;
  P.c00 = new Int32Array(P.N); P.c01 = new Int32Array(P.N); P.c10 = new Int32Array(P.N); P.c11 = new Int32Array(P.N);
  P.wx = new Float32Array(P.N); P.wy = new Float32Array(P.N);
  P.sur = new Uint8Array(P.N);
  const ponerPixel = (p, lo, la) => {
    let fx = (lo - g.lon0) / g.paso - 0.5;
    let fy = (la - g.lat0) / g.paso - 0.5;
    fx = ((fx % MX) + MX) % MX; fx = Math.min(fx, MX - 1);
    fy = Math.max(0, Math.min(fy, MY - 1));
    const i0 = Math.floor(fy), j0 = Math.floor(fx);
    const i1 = Math.min(i0 + 1, MY - 1), j1 = (j0 + 1) % MX;
    P.c00[p] = i0 * MX + j0; P.c01[p] = i0 * MX + j1; P.c10[p] = i1 * MX + j0; P.c11[p] = i1 * MX + j1;
    P.wx[p] = fx - j0; P.wy[p] = fy - i0;
    if (la <= -55) P.sur[p] = 1;
  };
  if (m.proy === 'lonlat') {
    const [x0, x1, y0, y1] = m.ext, px = (x1 - x0) / nx, py = (y1 - y0) / ny;
    for (let i = 0; i < ny; i++) for (let j = 0; j < nx; j++) ponerPixel(i * nx + j, x0 + (j + 0.5) * px, y0 + (i + 0.5) * py);
  } else if (m.proy === 'polar') {
    const r = m.r, n = m.n;
    for (let i = 0; i < n; i++) {
      const y = -r + (2 * r * i) / (n - 1);
      for (let j = 0; j < n; j++) {
        const x = -r + (2 * r * j) / (n - 1);
        const rho = Math.hypot(x, y), colat = 2 * Math.atan(rho / 2) * 180 / Math.PI;
        let la, lo;
        if (m.h === 'N') { la = 90 - colat; lo = Math.atan2(x, -y) * 180 / Math.PI; }
        else { la = -90 + colat; lo = Math.atan2(x, y) * 180 / Math.PI; }
        ponerPixel(i * n + j, lo, la);
      }
    }
  } else {
    const { W, H, xm, ym } = m;
    for (let i = 0; i < H; i++) {
      const y = -ym + (2 * ym * i) / (H - 1);
      for (let j = 0; j < W; j++) {
        const x = -xm + (2 * xm * j) / (W - 1);
        let [lo, la] = equalEarthInv(x, y);
        if (!(Math.abs(lo) <= 180)) lo = 0;
        ponerPixel(i * W + j, lo, la);
      }
    }
  }
  // costa actual: tierra de hoy con algún vecino en el mar
  P.costa = new Uint8Array(P.N);
  for (let i = 0; i < ny; i++) for (let j = 0; j < nx; j++) {
    const p = i * nx + j;
    if (P.dem[p] <= 0 || P.fuera[p]) continue;
    if ((j > 0 && P.dem[p - 1] <= 0) || (j < nx - 1 && P.dem[p + 1] <= 0) ||
        (i > 0 && P.dem[p - nx] <= 0) || (i < ny - 1 && P.dem[p + nx] <= 0)) P.costa[p] = 1;
  }
  P.elev = new Float32Array(P.N);
  P.clase = new Uint8Array(P.N);   // bit 0 tierra, 1 hielo, 2 casquete
  P.lienzo = document.createElement('canvas');
  P.lienzo.width = nx; P.lienzo.height = ny;
  P.ctx = P.lienzo.getContext('2d');
  P.img = P.ctx.createImageData(nx, ny);
  // proporción ancho/alto en pantalla
  if (m.proy === 'lonlat') P.aspecto = nx * Math.cos(m.lat_aspecto * Math.PI / 180) / ny;
  else P.aspecto = nx / ny;
  return P;
}

function mascara(P, cache, refs, k) {
  if (k < 0) return null;
  if (!cache.has(k)) {
    cache.set(k, bits(P.bin, refs[k], P.N));
    if (cache.size > 40) cache.delete(cache.keys().next().value);
  }
  return cache.get(k);
}
function mascaraCorte(P, clave) {
  if (!clave || !P.m.cortes || !P.m.cortes[clave]) return null;
  if (!P.cacheCorte.has(clave)) P.cacheCorte.set(clave, bits(P.bin, P.m.cortes[clave], P.N));
  return P.cacheCorte.get(clave);
}

function dibujarPanel(P, k, codigos) {
  const G = E.G, m = P.m, N = P.N, nx = P.nx, ny = P.ny;
  const nivel = G.nivel[k], analogo = G.analogo[k], pism = G.sur_pism[k];
  const pasoE = G.paso_elev;
  const cuadro = m.cuadros;
  const mont = E.sim ? mascara(P, P.cacheMont, m.mont, cuadro.mont[k]) : null;
  const velo = mascara(P, P.cacheVelo, m.velo, cuadro.velo[k]);
  const dem = P.dem, elev = P.elev, clase = P.clase;
  const { c00, c01, c10, c11, wx, wy } = P;
  // 1. hielo, tierra y altura
  for (let p = 0; p < N; p++) {
    if (P.fuera[p]) { clase[p] = 0; elev[p] = 0; continue; }
    let hc = false, ev = 0;
    if (E.sim) {
      const a = codigos[c00[p]], b = codigos[c01[p]], c = codigos[c10[p]], d = codigos[c11[p]];
      if (a | b | c | d) {
        const x = wx[p], y = wy[p];
        const h = ((a ? 100 : 0) * (1 - x) + (b ? 100 : 0) * x) * (1 - y) + ((c ? 100 : 0) * (1 - x) + (d ? 100 : 0) * x) * y;
        if (h > 50) {
          hc = true;
          const ea = a ? (a - 1) * pasoE : 0, eb = b ? (b - 1) * pasoE : 0, ec = c ? (c - 1) * pasoE : 0, ed = d ? (d - 1) * pasoE : 0;
          ev = (ea * (1 - x) + eb * x) * (1 - y) + (ec * (1 - x) + ed * x) * y;
        }
      }
    }
    const z = dem[p];
    const hielo = hc || (mont !== null && mont[p] === 1);
    const tierra = z > nivel || hielo;
    elev[p] = hc ? Math.max(ev, 0) : hielo ? Math.max(z, 0) : tierra ? z : z - nivel;
    clase[p] = (tierra ? 1 : 0) | (hielo ? 2 : 0) | (hc ? 4 : 0);
  }
  // 2. color, sombreado, velo, costa y geología
  const geo = E.geo ? capaGeologia(P, k) : null;
  const borde = m.proy !== 'equal_earth';
  const tinteS = m.proy === 'polar' && m.h === 'S' && pism;
  const tinteMundo = m.proy === 'equal_earth' && pism;
  const out = P.img.data;
  for (let i = 0; i < ny; i++) {
    const fila = (ny - 1 - i) * nx;  // origen abajo, como imshow(origin="lower")
    for (let j = 0; j < nx; j++) {
      const p = i * nx + j, o = (fila + j) * 4;
      if (P.fuera[p]) { out[o + 3] = 0; continue; }
      const cl = clase[p], z = elev[p];
      let r, g, b, w;
      if (cl & 2) {
        w = Math.min(Math.max(z / 3800, 0), 1);
        r = HIELO_BAJO[0] + w * (HIELO_ALTO[0] - HIELO_BAJO[0]);
        g = HIELO_BAJO[1] + w * (HIELO_ALTO[1] - HIELO_BAJO[1]);
        b = HIELO_BAJO[2] + w * (HIELO_ALTO[2] - HIELO_BAJO[2]);
        if (tinteS) { r *= TINTE_PISM[0]; g *= TINTE_PISM[1]; b *= TINTE_PISM[2]; }
        else if (analogo) { r *= TINTE_ANALOGO[0]; g *= TINTE_ANALOGO[1]; b *= TINTE_ANALOGO[2]; }
      } else if (cl & 1) {
        w = Math.min(Math.max(z / 2500, 0), 1);
        r = TIERRA_BAJA[0] + w * (TIERRA_ALTA[0] - TIERRA_BAJA[0]);
        g = TIERRA_BAJA[1] + w * (TIERRA_ALTA[1] - TIERRA_BAJA[1]);
        b = TIERRA_BAJA[2] + w * (TIERRA_ALTA[2] - TIERRA_BAJA[2]);
      } else {
        w = Math.min(Math.max((z + 4000) / 4000, 0), 1);
        r = OCEANO_PROF[0] + w * (OCEANO_SOMERO[0] - OCEANO_PROF[0]);
        g = OCEANO_PROF[1] + w * (OCEANO_SOMERO[1] - OCEANO_PROF[1]);
        b = OCEANO_PROF[2] + w * (OCEANO_SOMERO[2] - OCEANO_PROF[2]);
      }
      if (cl & 3) {  // sombreado por gradiente (np.gradient)
        const gx = j === 0 ? elev[p + 1] - z : j === nx - 1 ? z - elev[p - 1] : (elev[p + 1] - elev[p - 1]) / 2;
        const gy = i === 0 ? elev[p + nx] - z : i === ny - 1 ? z - elev[p - nx] : (elev[p + nx] - elev[p - nx]) / 2;
        const s = Math.min(Math.max(1 - 0.0005 * (gx - gy), 0.82), 1.1);
        r *= s; g *= s; b *= s;
      }
      if (tinteMundo && (cl & 4) && P.sur[p]) { r *= TINTE_PISM[0]; g *= TINTE_PISM[1]; b *= TINTE_PISM[2]; }
      r = Math.min(r, 1); g = Math.min(g, 1); b = Math.min(b, 1);
      if (velo && velo[p]) { r = 0.35 * r + 0.403; g = 0.35 * g + 0.403; b = 0.35 * b + 0.403; }
      if (P.costa[p]) { r = 0.45 * r + 0.55 * COSTA[0]; g = 0.45 * g + 0.55 * COSTA[1]; b = 0.45 * b + 0.55 * COSTA[2]; }
      if (geo && geo[p]) {
        let a = 0.6;
        if (borde) {
          const interior = (j > 0 && geo[p - 1]) && (j < nx - 1 && geo[p + 1]) && (i > 0 && geo[p - nx]) && (i < ny - 1 && geo[p + nx]);
          a = interior ? 0.42 : 0.85;
        }
        r = r * (1 - a) + a; g = g * (1 - a) + a; b = b * (1 - a) + a;
      }
      out[o] = r * 255; out[o + 1] = g * 255; out[o + 2] = b * 255; out[o + 3] = 255;
    }
  }
  P.ctx.putImageData(P.img, 0, 0);
}

// Máscara de la geología que toca en este fotograma (o null): Batchelor y GLACIMONTIS
function capaGeologia(P, k) {
  const G = E.G, usa = P.m.geologia;
  const corte = usa.includes('batchelor') ? G.corte[k] : null;
  const gmOn = usa.includes('glacimontis') && G.gm[k] && P.gm;
  const mc = mascaraCorte(P, corte);
  if (!mc && !gmOn) return null;
  if (mc && !gmOn) return mc;
  if (!mc && gmOn) return P.gm;
  const clave = `${corte}+gm`;
  if (!P.cacheCorte.has(clave)) {
    const u = new Uint8Array(P.N);
    for (let p = 0; p < P.N; p++) u[p] = mc[p] | P.gm[p];
    P.cacheCorte.set(clave, u);
  }
  return P.cacheCorte.get(clave);
}
function usaGeologia(P, k) {
  const G = E.G, usa = P.m.geologia, r = new Set();
  if (usa.includes('batchelor') && G.corte[k] && P.m.cortes && P.m.cortes[G.corte[k]]) r.add('batchelor');
  if (usa.includes('glacimontis') && G.gm[k] && P.gm) r.add('glacimontis');
  return r;
}

// --- tarjeta de un panel en la página ---
function crearTarjeta(P) {
  const d = document.createElement('div');
  d.className = 'panel';
  d.innerHTML = '<h3></h3><div class="leyenda"></div><canvas></canvas>';
  P.tarjeta = d;
  P.h3 = d.querySelector('h3');
  P.ley = d.querySelector('.leyenda');
  P.canvas = d.querySelector('canvas');
  P.h3.textContent = P.m.nombre;
  return d;
}

function disposicion(paneles, ancho, altoTot, extra) {
  // como disposicion_zonas de la versión en Python: filas que hacen máxima la media geométrica de las áreas
  const k = paneles.length, gap = 18;
  const cand = { 1: [[[0]]], 2: [[[0, 1]], [[0], [1]]], 3: [[[0, 1, 2]], [[0], [1], [2]], [[0, 1], [2]], [[0], [1, 2]]] }[k];
  let mejor = null;
  for (const filas of cand) {
    let hs = filas.map((f) => Math.min((ancho - gap * (f.length - 1) - 4) / f.reduce((a, i) => a + paneles[i].aspecto, 0), altoTot - extra));
    const total = hs.reduce((a, b) => a + b, 0) + extra * filas.length;
    if (total > altoTot) { const esc = (altoTot - extra * filas.length) / hs.reduce((a, b) => a + b, 0); hs = hs.map((h) => h * esc); }
    const areas = [];
    filas.forEach((f, r) => f.forEach((i) => areas.push(hs[r] * hs[r] * paneles[i].aspecto)));
    const media = Math.exp(areas.reduce((a, x) => a + Math.log(Math.max(x, 1)), 0) / areas.length);
    if (!mejor || media > mejor.media * 1.005) mejor = { media, filas, hs };
  }
  return mejor;
}

function tamTarjetas(paneles) {
  const caja = $('#mapas');
  const ancho = caja.clientWidth;
  const altoVentana = window.innerHeight;
  let filas, alturas;
  if (ancho < 700) {  // pantalla estrecha: un mapa debajo de otro
    filas = paneles.map((_, i) => [i]);
    alturas = {};
    paneles.forEach((P, i) => { alturas[i] = Math.min((ancho - 4) / P.aspecto, altoVentana * 0.8); });
  } else if (E.vista === 'clasica') {
    const [pn, pe, ps] = paneles, gap = 18;
    let hN = (ancho - 2 * gap - 6) / (pn.aspecto + 0.72 * pe.aspecto + 0.72 * ps.aspecto);
    hN = Math.min(hN, Math.max(380, altoVentana - 220));
    filas = [[0, 1, 2]];
    alturas = { 0: hN, 1: 0.72 * hN, 2: 0.72 * hN };
  } else if (E.vista === 'mundo') {
    const P = paneles[0];
    filas = [[0]];
    alturas = { 0: Math.min((ancho - 4) / P.aspecto, Math.max(380, altoVentana - 200)) };
  } else {
    const d = disposicion(paneles, ancho, Math.max(560, altoVentana - 130), 92);
    filas = d.filas;
    alturas = {};
    d.filas.forEach((f, r) => f.forEach((i) => { alturas[i] = d.hs[r]; }));
  }
  caja.innerHTML = '';
  for (const f of filas) {
    const div = document.createElement('div');
    div.className = E.vista === 'clasica' ? 'fila arriba' : 'fila';
    f.forEach((i) => div.appendChild(paneles[i].tarjeta));
    caja.appendChild(div);
  }
  const dpr = window.devicePixelRatio || 1;
  paneles.forEach((P, i) => {
    const h = Math.max(120, Math.floor(alturas[i]));
    const w = Math.floor(h * P.aspecto);
    P.cw = w; P.ch = h;
    P.canvas.style.width = `${w}px`; P.canvas.style.height = `${h}px`;
    P.canvas.width = Math.round(w * dpr); P.canvas.height = Math.round(h * dpr);
    P.tarjeta.style.width = `${Math.max(w + 2, 230)}px`;
    P.dpr = dpr;
  });
}

// lon/lat → píxel de la tarjeta
function aPantalla(P, lon, lat) {
  const m = P.m, w = P.cw, h = P.ch;
  if (m.proy === 'lonlat') {
    const [x0, x1, y0, y1] = m.ext;
    return [(lon - x0) / (x1 - x0) * w, (y1 - lat) / (y1 - y0) * h];
  }
  if (m.proy === 'polar') {
    const [x, y] = polarXY(lon, lat, m.h);
    return [(x + m.r) / (2 * m.r) * w, (m.r - y) / (2 * m.r) * h];
  }
  const [x, y] = equalEarth(lon, lat);
  return [(x + m.xm) / (2 * m.xm) * w, (m.ym - y) / (2 * m.ym) * h];
}

function pintarTarjeta(P, k) {
  const c = P.canvas.getContext('2d'), m = P.m;
  c.setTransform(P.dpr, 0, 0, P.dpr, 0, 0);
  c.clearRect(0, 0, P.cw, P.ch);
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.drawImage(P.lienzo, 0, 0, P.cw, P.ch);
  c.lineWidth = 0.6;
  if (m.proy === 'polar') reticulaPolar(c, P);
  else if (m.proy === 'equal_earth') reticulaMundo(c, P);
  else ejesLonLat(c, P);
  for (const [nombre, lo, la] of (m.lugares || [])) rotulo(c, P, nombre, lo, la);
  if (P.clave === 'europa') {
    const t = m.textos[m.cuadros.txt[k]].split('\x00');
    const f = t[2] || '00';
    c.font = '11px sans-serif'; c.fillStyle = '#222'; c.textAlign = 'center';
    if (f[0] === '1') { const [x, y] = aPantalla(P, 9.6, 46.8); caja(c, x, y, ['Alpes: sin datos', 'antes de 142 ka']); }
    if (f[1] === '1') { const [x, y] = aPantalla(P, 0.6, 42.75); caja(c, x, y, ['Pirineos: sin datos']); }
  }
}
function caja(c, x, y, lineas) {
  c.font = '11px sans-serif';
  const w = Math.max(...lineas.map((l) => c.measureText(l).width)) + 8, h = lineas.length * 13 + 4;
  c.fillStyle = 'rgba(255,255,255,.7)'; c.fillRect(x - w / 2, y - h / 2, w, h);
  c.fillStyle = '#333'; c.textAlign = 'center'; c.textBaseline = 'middle';
  lineas.forEach((l, i) => c.fillText(l, x, y - h / 2 + 8.5 + i * 13));
}
function rotulo(c, P, nombre, lo, la) {
  const [x, y] = aPantalla(P, lo, la);
  if (x < 2 || y < 2 || x > P.cw - 2 || y > P.ch - 2) return;
  c.fillStyle = '#c0392b';
  c.beginPath(); c.arc(x, y, 2.4, 0, 2 * Math.PI); c.fill();
  c.font = '11px sans-serif';
  const w = c.measureText(nombre).width;
  const tx = P.clave === 'europa' ? x + 4 : x - w / 2, ty = P.clave === 'europa' ? y - 3 : y - 5;
  c.fillStyle = 'rgba(255,255,255,.58)';
  c.fillRect(tx - 2, ty - 10, w + 4, 12);
  c.fillStyle = '#222'; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  c.fillText(nombre, tx, ty);
}
function reticulaPolar(c, P) {
  const m = P.m, cx = P.cw / 2, cy = P.ch / 2, esc = P.cw / (2 * m.r);
  c.strokeStyle = 'rgba(255,255,255,.5)';
  for (const la of (m.h === 'N' ? [50, 60, 70, 80] : [-60, -70, -80])) {
    c.beginPath(); c.arc(cx, cy, rhoDeLat(la) * esc, 0, 2 * Math.PI); c.stroke();
  }
  c.strokeStyle = 'rgba(255,255,255,.4)';
  for (let lo = 0; lo < 360; lo += 30) {
    const [x1, y1] = aPantalla(P, lo, m.h === 'N' ? 89.9 : -89.9);
    const a = Math.atan2(...(() => { const [x, y] = polarXY(lo, m.h === 'N' ? 50 : -55, m.h); return [y, x]; })());
    c.beginPath(); c.moveTo(x1, y1); c.lineTo(cx + m.r * esc * Math.cos(a), cy - m.r * esc * Math.sin(a)); c.stroke();
  }
  c.strokeStyle = '#555'; c.lineWidth = 1;
  c.beginPath(); c.arc(cx, cy, m.r * esc - 0.5, 0, 2 * Math.PI); c.stroke();
}
function reticulaMundo(c, P) {
  c.strokeStyle = 'rgba(255,255,255,.5)';
  for (let la = -60; la <= 60; la += 30) {
    c.beginPath();
    for (let lo = -180; lo <= 180; lo += 3) { const [x, y] = aPantalla(P, lo, la); lo === -180 ? c.moveTo(x, y) : c.lineTo(x, y); }
    c.stroke();
  }
  for (let lo = -180; lo <= 180; lo += 60) {
    c.strokeStyle = Math.abs(lo) < 180 ? 'rgba(255,255,255,.5)' : '#555';
    c.lineWidth = Math.abs(lo) < 180 ? 0.6 : 1;
    c.beginPath();
    for (let la = -90; la <= 90; la += 2) { const [x, y] = aPantalla(P, lo, la); la === -90 ? c.moveTo(x, y) : c.lineTo(x, y); }
    c.stroke();
  }
}
function pasoBonito(rango, n) {
  const bruto = rango / n, p = Math.pow(10, Math.floor(Math.log10(bruto)));
  for (const f of [1, 2, 2.5, 5, 10]) if (f * p >= bruto) return f * p;
  return 10 * p;
}
function ejesLonLat(c, P) {
  const [x0, x1, y0, y1] = P.m.ext;
  c.font = '10px sans-serif'; c.fillStyle = 'rgba(30,30,30,.9)';
  const grados = (v) => `${num(v, v % 1 ? 1 : 0)}°`;
  const px = pasoBonito(x1 - x0, 5), py = pasoBonito(y1 - y0, 5);
  c.textBaseline = 'bottom'; c.textAlign = 'center';
  for (let v = Math.ceil(x0 / px) * px; v < x1; v += px) {
    const [x] = aPantalla(P, v, y0);
    if (x < 14 || x > P.cw - 14) continue;
    c.fillRect(x - 0.5, P.ch - 4, 1, 4);
    sombraTexto(c, grados(v), x, P.ch - 5);
  }
  c.textBaseline = 'middle'; c.textAlign = 'left';
  for (let v = Math.ceil(y0 / py) * py; v < y1; v += py) {
    const [, y] = aPantalla(P, x0, v);
    if (y < 10 || y > P.ch - 18) continue;
    c.fillRect(0, y - 0.5, 4, 1);
    sombraTexto(c, grados(v), 6, y);
  }
}
function sombraTexto(c, t, x, y) {
  c.save(); c.fillStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 3; c.strokeStyle = 'rgba(255,255,255,.75)';
  c.strokeText(t, x, y); c.restore(); c.fillText(t, x, y);
}

// ---------------------------------------------------------------------------------------------
// Órbita y eje
// ---------------------------------------------------------------------------------------------
function lienzoLogico(cv, xlim, ylim) {
  const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const c = cv.getContext('2d');
  const esc = Math.min(w / (xlim[1] - xlim[0]), h / (ylim[1] - ylim[0]));
  const ox = (w - esc * (xlim[1] - xlim[0])) / 2, oy = (h - esc * (ylim[1] - ylim[0])) / 2;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const X = (x) => ox + (x - xlim[0]) * esc, Y = (y) => oy + (ylim[1] - y) * esc;
  return { c, X, Y, esc, w, h };
}
function dibujarOrbita(k) {
  const G = E.G;
  const { c, X, Y, w, h } = lienzoLogico($('#orbita'), [-2.05, 2.05], [-1.7, 1.6]);
  c.clearRect(0, 0, w, h);
  const e = G.e[k], varpi = G.varpi[k];
  const ee = Math.min(e * G.exageracion_e, 0.8), thp = (varpi + 180) * Math.PI / 180, p = 1 - ee * ee;
  c.strokeStyle = '#333'; c.lineWidth = 1.3; c.beginPath();
  for (let i = 0; i <= 400; i++) {
    const th = 2 * Math.PI * i / 400, r = p / (1 + ee * Math.cos(th - thp));
    i ? c.lineTo(X(r * Math.cos(th)), Y(r * Math.sin(th))) : c.moveTo(X(r * Math.cos(th)), Y(r * Math.sin(th)));
  }
  c.stroke();
  const rp = 1 - ee, ra = 1 + ee;
  c.setLineDash([4, 3]); c.strokeStyle = '#999'; c.lineWidth = 0.8; c.beginPath();
  c.moveTo(X(rp * Math.cos(thp)), Y(rp * Math.sin(thp))); c.lineTo(X(-ra * Math.cos(thp)), Y(-ra * Math.sin(thp))); c.stroke();
  c.setLineDash([]);
  c.fillStyle = '#f5b301'; c.strokeStyle = '#d08a00'; c.beginPath(); c.arc(X(0), Y(0), 7, 0, 2 * Math.PI); c.fill(); c.stroke();
  c.fillStyle = '#c0392b'; c.beginPath(); c.arc(X(rp * Math.cos(thp)), Y(rp * Math.sin(thp)), 3, 0, 2 * Math.PI); c.fill();
  const ux = Math.cos(thp), uy = Math.sin(thp);
  c.font = '11px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('perihelio', X(0.6 * rp * ux - 0.24 * uy), Y(0.6 * rp * uy + 0.24 * ux));
  const nombres = ['Eq. marzo', 'Sol. junio', 'Eq. sept.', 'Sol. dic.'];
  [0, 90, 180, 270].forEach((lam, i) => {
    const the = (lam + 180) * Math.PI / 180, re = p / (1 + ee * Math.cos(the - thp));
    const x = re * Math.cos(the), y = re * Math.sin(the);
    c.fillStyle = '#2f6db5'; c.beginPath(); c.arc(X(x), Y(y), 3.5, 0, 2 * Math.PI); c.fill();
    c.font = '10.5px sans-serif';
    c.fillText(nombres[i], X(x + 0.36 * Math.cos(the)), Y(y + 0.14 * Math.sin(the)));
  });
  c.strokeStyle = '#888'; c.fillStyle = '#888'; c.lineWidth = 0.8;
  c.beginPath(); c.moveTo(X(1.15), Y(-1.55)); c.lineTo(X(1.7), Y(-1.55)); c.stroke();
  c.beginPath(); c.moveTo(X(1.7), Y(-1.55)); c.lineTo(X(1.62), Y(-1.51)); c.lineTo(X(1.62), Y(-1.59)); c.fill();
  c.font = '10px sans-serif'; c.textAlign = 'right'; c.fillText('hacia el punto vernal', X(1.75), Y(-1.43));
  dibujarEje(k);
}
function dibujarEje(k) {
  const { c, X, Y, w, h, esc } = lienzoLogico($('#eje'), [-1.6, 1.6], [-1.75, 1.5]);
  c.clearRect(0, 0, w, h);
  const obl = E.G.obl[k], a = obl * Math.PI / 180;
  c.fillStyle = '#cfe0ef'; c.strokeStyle = '#2f6db5'; c.lineWidth = 1;
  c.beginPath(); c.arc(X(0), Y(0), esc, 0, 2 * Math.PI); c.fill(); c.stroke();
  const ux = -Math.sin(a), uy = Math.cos(a), vx = uy, vy = -ux;
  const linea = (x1, y1, x2, y2, col, lw) => { c.strokeStyle = col; c.lineWidth = lw; c.beginPath(); c.moveTo(X(x1), Y(y1)); c.lineTo(X(x2), Y(y2)); c.stroke(); };
  linea(-1.35 * ux, -1.35 * uy, 1.35 * ux, 1.35 * uy, '#222', 1.4);
  linea(-vx, -vy, vx, vy, '#2f6db5', 0.8);
  const la = (90 - obl) * Math.PI / 180, cx = Math.sin(la) * ux, cy = Math.sin(la) * uy, hw = Math.cos(la);
  linea(cx - hw * vx, cy - hw * vy, cx + hw * vx, cy + hw * vy, '#c0392b', 0.8);
  linea(-1.6, 0, -1.08, 0, '#f5b301', 1.2);
  c.fillStyle = '#f5b301'; c.beginPath(); c.moveTo(X(-1.05), Y(0)); c.lineTo(X(-1.16), Y(0.06)); c.lineTo(X(-1.16), Y(-0.06)); c.fill();
  c.fillStyle = '#222'; c.font = '11px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'top';
  c.fillText(`oblicuidad ${num(obl, 2)}°`, X(0), Y(-1.2));
}

// ---------------------------------------------------------------------------------------------
// Series
// ---------------------------------------------------------------------------------------------
const SERIES = [
  { clave: 'insol_65N_21jun', color: 'insol', etiqueta: ['Q 65°N 21 jun', '(W m⁻²)'] },
  { clave: 'mar', color: 'mar', etiqueta: ['Nivel del mar', '(m, vs. hoy)'], ylim: [-150, 40] },
  { clave: 'dT', color: 'dT', etiqueta: ['ΔT EPICA', '(°C)'] },
  { clave: 'ngrip', color: 'ngrip', etiqueta: ['δ¹⁸O NGRIP', '(‰)'] },
];
let FONDO_SERIES = null;

function rangoSeries() {
  if (E.escala !== 'auto') return [Number(E.escala), 0];
  return [E.t > 150 ? 800 : 150, 0];
}
function interp(xs, ys, x) {
  if (!xs.length || x < xs[0] || x > xs[xs.length - 1]) return NaN;
  let lo = 0, hi = xs.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  const w = xs[hi] === xs[lo] ? 0 : (x - xs[lo]) / (xs[hi] - xs[lo]);
  return ys[lo] + w * (ys[hi] - ys[lo]);
}
function geometriaSeries() {
  const cv = $('#series'), dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth, h = cv.clientHeight;
  const [x0, x1] = rangoSeries();
  const L = 92, R = 58, T = 20, B = 36, gap = 8;
  const alto = (h - T - B - gap * 3) / 4;
  const ejes = SERIES.map((s, i) => ({ ...s, y0: T + i * (alto + gap), alto }));
  const X = (v) => L + (x0 - v) / (x0 - x1) * (w - L - R);
  return { cv, dpr, w, h, x0, x1, L, R, T, B, ejes, X };
}
function limites(xs, ys, x0, x1, pad = 0.06) {
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < xs.length; i++) if (xs[i] >= x1 - 1 && xs[i] <= x0 + 1) { mn = Math.min(mn, ys[i]); mx = Math.max(mx, ys[i]); }
  if (!isFinite(mn)) return [0, 1];
  const d = (mx - mn) || 1;
  return [mn - pad * d, mx + pad * d];
}
function prepararSeries() {
  const g = geometriaSeries(), S = E.G.series, col = E.G.colores;
  const fondo = document.createElement('canvas');
  fondo.width = Math.round(g.w * g.dpr); fondo.height = Math.round(g.h * g.dpr);
  const c = fondo.getContext('2d');
  c.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
  c.font = '11px sans-serif';
  const { X, x0, x1, L, w } = g;
  const largo = x0 - x1;
  for (const ax of g.ejes) {
    const s = S[ax.clave];
    ax.lim = ax.ylim || (s ? limites(s[0], s[1], x0, x1) : [0, 1]);
    ax.Y = (v) => ax.y0 + ax.alto * (1 - (v - ax.lim[0]) / (ax.lim[1] - ax.lim[0]));
    c.save(); c.beginPath(); c.rect(L, ax.y0, w - L - g.R, ax.alto); c.clip();
    for (const [a, b] of E.G.eventos) { c.fillStyle = 'rgba(242,230,201,.45)'; c.fillRect(X(Math.max(a, b)), ax.y0, X(Math.min(a, b)) - X(Math.max(a, b)), ax.alto); }
    if (ax.clave === 'mar') {
      const { glac140, paleomist } = E.G.limites;
      c.fillStyle = 'rgba(251,238,224,.6)'; c.fillRect(X(glac140), ax.y0, X(paleomist) - X(glac140), ax.alto);
    }
    c.strokeStyle = '#bbb'; c.setLineDash([1.5, 2]); c.lineWidth = 0.6;
    for (const [a] of E.G.mis) { if (a > x1 && a < x0) { c.beginPath(); c.moveTo(X(a), ax.y0); c.lineTo(X(a), ax.y0 + ax.alto); c.stroke(); } }
    c.setLineDash([]);
    // rejilla y marcas
    const pasoY = pasoBonito(ax.lim[1] - ax.lim[0], 3);
    c.strokeStyle = 'rgba(0,0,0,.08)'; c.fillStyle = '#333'; c.textAlign = 'right'; c.textBaseline = 'middle';
    for (let v = Math.ceil(ax.lim[0] / pasoY) * pasoY; v <= ax.lim[1]; v += pasoY) {
      c.beginPath(); c.moveTo(L, ax.Y(v)); c.lineTo(w - g.R, ax.Y(v)); c.stroke();
    }
    if (ax.clave === 'mar' && S.mar_sig && s) {
      c.fillStyle = 'rgba(47,109,181,.10)'; c.beginPath();
      const [ex, ey] = s, [sx, sy] = S.mar_sig;
      const sig = (x) => interp(sx, sy, x);
      let first = true;
      for (let i = 0; i < ex.length; i++) { if (ex[i] < x1 - 1 || ex[i] > x0 + 1) continue; const v = ey[i] + (sig(ex[i]) || 0); first ? c.moveTo(X(ex[i]), ax.Y(v)) : c.lineTo(X(ex[i]), ax.Y(v)); first = false; }
      for (let i = ex.length - 1; i >= 0; i--) { if (ex[i] < x1 - 1 || ex[i] > x0 + 1) continue; c.lineTo(X(ex[i]), ax.Y(ey[i] - (sig(ex[i]) || 0))); }
      c.fill();
    }
    if (s) linea(c, s[0], s[1], X, ax.Y, x0, x1, '#c8c8c8', 0.9);
    if (ax.clave === 'mar' && S.mar_rec) {
      c.strokeStyle = col.mar_rec; c.fillStyle = col.mar_rec; c.lineWidth = 0.8;
      linea(c, S.mar_rec[0], S.mar_rec[1], X, ax.Y, x0, x1, col.mar_rec, 0.8);
      S.mar_rec[0].forEach((x, i) => { if (x <= x0 && x >= x1) c.fillRect(X(x) - 2, ax.Y(S.mar_rec[1][i]) - 2, 4, 4); });
    }
    if (ax.clave === 'dT' && S.co2) {
      ax.lim2 = limites(S.co2[0], S.co2[1], x0, x1);
      ax.Y2 = (v) => ax.y0 + ax.alto * (1 - (v - ax.lim2[0]) / (ax.lim2[1] - ax.lim2[0]));
      linea(c, S.co2[0], S.co2[1], X, ax.Y2, x0, x1, '#d8e8dc', 0.9);
    }
    c.restore();
    // ejes
    c.strokeStyle = '#999'; c.lineWidth = 0.8; c.strokeRect(L, ax.y0, w - L - g.R, ax.alto);
    c.fillStyle = '#333'; c.textAlign = 'right'; c.textBaseline = 'middle'; c.font = '10.5px sans-serif';
    for (let v = Math.ceil(ax.lim[0] / pasoY) * pasoY; v <= ax.lim[1]; v += pasoY) c.fillText(num(v, pasoY % 1 ? 1 : 0), L - 4, ax.Y(v));
    c.save(); c.fillStyle = col[ax.color]; c.font = '11px sans-serif'; c.textAlign = 'center';
    c.translate(16, ax.y0 + ax.alto / 2); c.rotate(-Math.PI / 2);
    c.fillText(ax.etiqueta[0], 0, -2); c.fillText(ax.etiqueta[1], 0, 11); c.restore();
    if (ax.lim2) {
      const p2 = pasoBonito(ax.lim2[1] - ax.lim2[0], 3);
      c.fillStyle = col.co2; c.textAlign = 'left';
      for (let v = Math.ceil(ax.lim2[0] / p2) * p2; v <= ax.lim2[1]; v += p2) c.fillText(num(v), w - g.R + 4, ax.Y2(v));
      c.save(); c.translate(w - 10, ax.y0 + ax.alto / 2); c.rotate(-Math.PI / 2); c.textAlign = 'center'; c.fillText('CO₂ (ppm)', 0, 0); c.restore();
    }
    if (ax.clave === 'mar') {
      c.font = '10px sans-serif'; c.textAlign = 'right'; c.textBaseline = 'alphabetic';
      c.fillStyle = col.mar; sombraTexto(c, 'línea azul: Spratt y Lisiecki 2016 (±1σ)', w - g.R - 4, ax.y0 + ax.alto - 4);
      if (S.mar_rec) { c.fillStyle = col.mar_rec; sombraTexto(c, 'cuadrados: nivel del mar equivalente al hielo de PaleoMIST', w - g.R - 4, ax.y0 + ax.alto - 16); }
      const { glac140, paleomist } = E.G.limites;
      if (x1 < glac140 && x0 > paleomist) { c.fillStyle = '#a0602a'; c.textAlign = 'center'; c.fillText('mapas aprox.', (X(glac140) + X(paleomist)) / 2, ax.y0 + 12); }
    }
  }
  // MIS y eventos
  const a0 = g.ejes[0];
  c.font = '10.5px sans-serif'; c.fillStyle = '#666'; c.textAlign = 'center'; c.textBaseline = 'bottom';
  for (const [a, b, n] of E.G.mis) {
    if (a < x0 && b > x1) {
      const cx = (Math.max(a, x1) + Math.min(b, x0)) / 2;
      const txt = largo <= 300 ? `MIS ${n}` : n;
      if (X(Math.min(b, x0)) - X(Math.max(a, x1)) > -c.measureText(txt).width - 4) continue;
      c.fillText(txt, X(cx), a0.y0 - 3);
    }
  }
  c.fillStyle = '#9a7b3a'; c.font = '10px sans-serif';
  for (const [a, b, n] of E.G.eventos) {
    if (largo > 300 && n !== 'Eemiense') continue;
    if (Math.min(a, b) < x0 && Math.max(a, b) > x1) c.fillText(n, X((a + b) / 2), a0.y0 + a0.alto - 3);
  }
  // eje de tiempo
  const ult = g.ejes[3];
  const px = pasoBonito(largo, 10);
  c.fillStyle = '#333'; c.textBaseline = 'top'; c.font = '10.5px sans-serif';
  for (let v = 0; v <= x0; v += px) { if (v < x1) continue; c.fillText(num(v), X(v), ult.y0 + ult.alto + 4); }
  c.fillText('Edad (miles de años antes de 1950)', (L + w - g.R) / 2, ult.y0 + ult.alto + 19);
  FONDO_SERIES = { g, fondo };
}
function linea(c, xs, ys, X, Y, x0, x1, color, lw, desde) {
  c.strokeStyle = color; c.lineWidth = lw; c.beginPath();
  let first = true;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    if (x < x1 - 1 || x > x0 + 1) continue;
    if (desde !== undefined && x < desde) continue;
    first ? c.moveTo(X(x), Y(ys[i])) : c.lineTo(X(x), Y(ys[i]));
    first = false;
  }
  c.stroke();
}
function dibujarSeries() {
  if (!FONDO_SERIES) prepararSeries();
  const { g, fondo } = FONDO_SERIES, S = E.G.series, col = E.G.colores, t = E.t;
  const cv = g.cv;
  cv.width = fondo.width; cv.height = fondo.height;
  const c = cv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(fondo, 0, 0);
  c.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
  for (const ax of g.ejes) {
    c.save(); c.beginPath(); c.rect(g.L, ax.y0, g.w - g.L - g.R, ax.alto); c.clip();
    const s = S[ax.clave];
    if (s) {
      linea(c, s[0], s[1], g.X, ax.Y, g.x0, g.x1, col[ax.color], 1.3, t);
      const v = interp(s[0], s[1], t);
      if (isFinite(v)) { c.fillStyle = col[ax.color]; c.beginPath(); c.arc(g.X(t), ax.Y(v), 3.5, 0, 2 * Math.PI); c.fill(); }
    }
    if (ax.Y2 && S.co2) {
      linea(c, S.co2[0], S.co2[1], g.X, ax.Y2, g.x0, g.x1, col.co2, 1.1, t);
      const v = interp(S.co2[0], S.co2[1], t);
      if (isFinite(v)) { c.fillStyle = col.co2; c.beginPath(); c.arc(g.X(t), ax.Y2(v), 3, 0, 2 * Math.PI); c.fill(); }
    }
    if (t <= g.x0 && t >= g.x1) { c.strokeStyle = '#111'; c.lineWidth = 1; c.beginPath(); c.moveTo(g.X(t), ax.y0); c.lineTo(g.X(t), ax.y0 + ax.alto); c.stroke(); }
    c.restore();
  }
}

// ---------------------------------------------------------------------------------------------
// Dibujo de un fotograma
// ---------------------------------------------------------------------------------------------
let PEDIDO = null, DIBUJANDO = false;
async function mostrar(k) {
  PEDIDO = k;
  if (DIBUJANDO) return;
  DIBUJANDO = true;
  try {
    while (PEDIDO !== null) {
      const kk = PEDIDO; PEDIDO = null;
      const codigos = await hieloFotograma(kk);
      E.idx = kk;
      E.t = E.G.edades[kk];
      for (const P of E.paneles) { dibujarPanel(P, kk, codigos); pintarTarjeta(P, kk); }
      textos(kk);
      if (!document.body.classList.contains('eligiendo')) {
        dibujarOrbita(kk);
        const [x0] = rangoSeries();
        if (FONDO_SERIES && FONDO_SERIES.g.x0 !== x0) FONDO_SERIES = null;
        dibujarSeries();
      }
      if (!$('#selector').hidden && E.vista === 'zonas') dibujarSelector(kk, codigos);
      await new Promise((r) => requestAnimationFrame(r));
    }
  } finally { DIBUJANDO = false; }
}

function textos(k) {
  const G = E.G, t = G.edades[k];
  $('#edad').textContent = t > 0.05 ? `Hace ${num(t, 1)} mil años` : 'Hoy (1950)';
  $('#tiempo').value = String(E.n - 1 - k);
  for (const P of E.paneles) {
    const tx = P.m.textos[P.m.cuadros.txt[k]];
    if (P.clave === 'europa') {
      const [tit, ley] = tx.split('\x00');
      P.h3.textContent = tit;
      P.ley.textContent = ley;
    } else {
      P.ley.textContent = P.clave === 'norte' ? `${tx}\nLínea gris: costa actual · hielo marino: no se dibuja` : tx;
    }
    P.ley.style.whiteSpace = 'pre-line';
  }
  const fu = $('#fuente');
  fu.textContent = `Casquetes: ${G.fuentes[G.fuente[k]]}`;
  fu.classList.toggle('aprox', !!G.analogo[k]);
  // geología usada por los mapas visibles (como _texto_geologia)
  const usadas = new Set();
  for (const P of E.paneles) for (const u of usaGeologia(P, k)) usadas.add(u);
  const partes = [];
  if (usadas.has('batchelor')) {
    const c = G.cortes.find((x) => x.clave === G.corte[k]);
    partes.push(`casquetes en ${c.etiqueta} (${num(c.ventana[0], c.ventana[0] % 1 ? 1 : 0)}-${num(c.ventana[1], c.ventana[1] % 1 ? 1 : 0)} ka; Batchelor et al. 2019)`);
  }
  if (usadas.has('glacimontis')) partes.push('glaciares de montaña en su máximo local, entre 57 y 14 ka (GLACIMONTIS, Lima et al. 2026)');
  $('#geo').textContent = partes.length && E.geo ? `Blanco translúcido: extensión según la geología: ${partes.join('; ')}` : '';
  const filas = G.info[k].map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('');
  $('#datos').innerHTML = filas;
}

// ---------------------------------------------------------------------------------------------
// Vistas
// ---------------------------------------------------------------------------------------------
function clavesVista() {
  if (E.vista === 'clasica') return ['norte', 'europa', 'sur'];
  if (E.vista === 'mundo') return ['mundo'];
  return E.zonas.slice(0, MAX_ZONAS);
}
let VERSION_VISTA = 0;
async function montarVista() {
  const version = ++VERSION_VISTA;
  document.querySelectorAll('.vistas button').forEach((b) => b.classList.toggle('activa', b.dataset.vista === E.vista));
  const eligiendo = E.vista === 'zonas' && (E.eligiendo || !E.zonas.length);
  document.body.classList.toggle('eligiendo', eligiendo);
  $('#selector').hidden = !eligiendo;
  $('#barra-zonas').hidden = !(E.vista === 'zonas' && !eligiendo);
  avisoCarga(true);
  if (eligiendo) {
    // paso 1: solo el mapamundi y la tabla para elegir
    E.paneles = [];
    $('#mapas').innerHTML = '';
    await prepararSelector();
    if (version !== VERSION_VISTA) return;
    pintarTablaZonas();
    avisoCarga(false);
    guardarHash();
    mostrar(E.idx);
    return;
  }
  FONDO_SERIES = null;  // por si cambió el tamaño mientras estaba oculto
  const claves = clavesVista();
  const paneles = await Promise.all(claves.map(cargarPanel));
  if (version !== VERSION_VISTA) return;
  for (const P of paneles) if (!P.tarjeta) crearTarjeta(P);
  E.paneles = paneles;
  tamTarjetas(paneles);
  if (E.vista === 'zonas') {
    const nombres = E.zonas.map((k) => (E.G.zonas.find((z) => z.clave === k) || { nombre: k }).nombre);
    $('#zonas-actuales').textContent = `Zonas: ${nombres.join(' · ')}`;
  }
  avisoCarga(false);
  guardarHash();
  mostrar(E.idx);
}
function verZonasElegidas() {
  if (!E.zonas.length) return;
  if (document.fullscreenElement) document.exitFullscreen();
  E.eligiendo = false;
  montarVista();
  window.scrollTo({ top: 0 });
}
function cambiarZonas() {
  E.eligiendo = true;
  montarVista();
  window.scrollTo({ top: 0 });
}
function avisoCarga(si) { $('#cargando').hidden = !si; }

// ---------------------------------------------------------------------------------------------
// Selector de zonas: mapamundi y tabla
// ---------------------------------------------------------------------------------------------
let MUNDO_SEL = null;
async function prepararSelector() {
  if (!MUNDO_SEL) MUNDO_SEL = await cargarPanel('mundo');
  tamSelector();
}
function tamSelector() {
  const cv = $('#mapa-sel'), P = MUNDO_SEL;
  if (!P) return;
  const caja = $('#mapa-sel-caja');
  const lleno = document.fullscreenElement === caja;
  let w = caja.clientWidth - (lleno ? 40 : 0);
  w = Math.min(w, (window.innerHeight - (lleno ? 40 : 230)) * P.aspecto);
  const h = w / P.aspecto, dpr = window.devicePixelRatio || 1;
  cv.style.width = `${w}px`; cv.style.height = `${h}px`;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  P.selW = w; P.selH = h; P.selDpr = dpr;
}
function cajaEnPantalla(P, z, w, h) {
  // contorno de la caja de una zona (lat0, lon0, lat1, lon1) en el mapamundi de selección
  const [la0, lo0, la1, lo1] = z.caja, pts = [], n = 24;
  const a = (lo, la) => { const [x, y] = equalEarth(lo, la); return [(x + P.m.xm) / (2 * P.m.xm) * w, (P.m.ym - y) / (2 * P.m.ym) * h]; };
  for (let i = 0; i <= n; i++) pts.push(a(lo0 + (lo1 - lo0) * i / n, la0));
  for (let i = 0; i <= n; i++) pts.push(a(lo1, la0 + (la1 - la0) * i / n));
  for (let i = 0; i <= n; i++) pts.push(a(lo1 - (lo1 - lo0) * i / n, la1));
  for (let i = 0; i <= n; i++) pts.push(a(lo0, la1 - (la1 - la0) * i / n));
  return pts;
}
function dibujarSelector(k, codigos) {
  const P = MUNDO_SEL;
  if (!P || !P.selW) return;
  if (!E.paneles.includes(P)) dibujarPanel(P, k, codigos);
  const cv = $('#mapa-sel'), c = cv.getContext('2d'), w = P.selW, h = P.selH;
  c.setTransform(P.selDpr, 0, 0, P.selDpr, 0, 0);
  c.clearRect(0, 0, w, h);
  c.imageSmoothingEnabled = true;
  c.drawImage(P.lienzo, 0, 0, w, h);
  const zonas = E.G.zonas;
  // las grandes primero, para que las pequeñas queden encima
  const orden = zonas.slice().sort((a, b) => area(b) - area(a));
  for (const z of orden) {
    const pts = cajaEnPantalla(P, z, w, h);
    const sel = E.zonas.includes(z.clave), sobre = HOVER === z.clave;
    c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath();
    c.fillStyle = sel ? 'rgba(232,120,30,.30)' : sobre ? 'rgba(255,255,255,.28)' : 'rgba(255,255,255,.06)';
    c.fill();
    c.strokeStyle = sel ? '#c25a12' : sobre ? '#fff' : 'rgba(255,255,255,.75)';
    c.lineWidth = sel ? 2 : sobre ? 1.6 : 1;
    if (z.tipo_panel === 'polar') c.setLineDash([4, 3]);
    c.stroke(); c.setLineDash([]);
  }
  c.font = '11px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'bottom';
  for (const z of zonas) {
    if (z.tipo_panel === 'polar') continue;
    const pts = cajaEnPantalla(P, z, w, h);
    const x = (Math.min(...pts.map((p) => p[0])) + Math.max(...pts.map((p) => p[0]))) / 2;
    const y = Math.min(...pts.map((p) => p[1])) - 2;
    if (E.zonas.includes(z.clave) || HOVER === z.clave) {
      c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.6)'; c.strokeText(z.nombre, x, y);
      c.fillStyle = '#fff'; c.fillText(z.nombre, x, y);
    }
  }
}
const area = (z) => Math.abs((z.caja[2] - z.caja[0]) * (z.caja[3] - z.caja[1]));
let HOVER = null;
function zonaEn(ev) {
  const P = MUNDO_SEL, cv = $('#mapa-sel'), r = cv.getBoundingClientRect();
  const x = (ev.clientX - r.left) / r.width * 2 * P.m.xm - P.m.xm;
  const y = P.m.ym - (ev.clientY - r.top) / r.height * 2 * P.m.ym;
  const [lo, la] = equalEarthInv(x, y);
  if (!(Math.abs(lo) <= 180)) return null;
  const dentro = E.G.zonas.filter((z) => la >= z.caja[0] && la <= z.caja[2] && lo >= z.caja[1] && lo <= z.caja[3]);
  dentro.sort((a, b) => area(a) - area(b));
  return dentro[0] || null;
}
function alternarZona(clave) {
  const i = E.zonas.indexOf(clave);
  if (i >= 0) E.zonas.splice(i, 1);
  else if (E.zonas.length < MAX_ZONAS) E.zonas.push(clave);
  else return;
  pintarTablaZonas();
  redibujarSelector();
  guardarHash();
}
function pintarTablaZonas() {
  const lleno = E.zonas.length >= MAX_ZONAS;
  const clase = (t) => (t.includes('simulación') && t.includes('geología') ? 'ambos' : t.includes('solo geología') ? 'geo' : '');
  const celda = (corto, largo) => `<td title="${(largo || '').replace(/"/g, '&quot;')}">${corto || '—'}</td>`;
  $('#tabla-zonas').innerHTML = E.G.zonas.map((z) => {
    const sel = E.zonas.includes(z.clave);
    return `<tr data-clave="${z.clave}" class="${sel ? 'elegida' : lleno ? 'inactiva' : ''}" title="Fuentes: ${z.fuentes}">
      <td><input type="checkbox" ${sel ? 'checked' : ''} ${!sel && lleno ? 'disabled' : ''} aria-label="${z.nombre}"></td>
      <td class="nombre">${z.nombre}</td>
      ${celda(z.casq_c, z.casquetes)}${celda(z.sim_c, z.simulacion)}${celda(z.geo_c, z.geologia)}
      <td><span class="tipo ${clase(z.tipo)}">${z.tipo}</span></td></tr>`;
  }).join('');
  $('#contador').textContent = E.zonas.length ? `${E.zonas.length} de ${MAX_ZONAS} elegidas.` : 'Ninguna elegida todavía.';
  for (const b of [$('#ver-zonas'), $('#ver-zonas-amp')]) {
    b.disabled = !E.zonas.length;
    b.textContent = E.zonas.length ? `Ver ${E.zonas.length === 1 ? 'la zona elegida' : `las ${E.zonas.length} zonas elegidas`} →` : 'Elige al menos una zona';
  }
}

// ---------------------------------------------------------------------------------------------
// Reproducción, enlaces y arranque
// ---------------------------------------------------------------------------------------------
function indiceDeEdad(t) {
  const ed = E.G.edades;
  let best = 0;
  for (let i = 1; i < ed.length; i++) if (Math.abs(ed[i] - t) < Math.abs(ed[best] - t)) best = i;
  return best;
}
let ULT = 0, T_CONT = 0;
function bucle(ts) {
  if (!E.jugando) return;
  const dt = ULT ? (ts - ULT) / 1000 : 0;
  ULT = ts;
  T_CONT = Math.max(0, T_CONT - E.velocidad * Math.min(dt, 0.25));
  const k = indiceDeEdad(T_CONT);
  if (k !== E.idx && !DIBUJANDO) mostrar(k);
  if (T_CONT <= 0 && E.idx === 0) { parar(); return; }
  requestAnimationFrame(bucle);
}
function jugar() {
  if (E.idx === 0) { E.idx = E.n - 1; }
  T_CONT = E.G.edades[E.idx];
  E.jugando = true; ULT = 0;
  $('#play').textContent = '❚❚'; $('#play').setAttribute('aria-label', 'Parar');
  requestAnimationFrame(bucle);
}
function parar() {
  E.jugando = false;
  $('#play').textContent = '▶'; $('#play').setAttribute('aria-label', 'Reproducir');
  guardarHash();
}

function guardarHash() {
  const p = new URLSearchParams();
  p.set('vista', E.vista);
  if (E.vista === 'zonas') { p.set('zonas', E.zonas.join(',')); if (E.eligiendo) p.set('elegir', '1'); }
  p.set('t', String(E.G.edades[E.idx]));
  history.replaceState(null, '', `#${p.toString()}`);
}
function leerHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (['clasica', 'mundo', 'zonas'].includes(p.get('vista'))) E.vista = p.get('vista');
  const validas = new Set(E.G.zonas.map((z) => z.clave));
  if (p.get('zonas')) {
    const z = p.get('zonas').split(',').filter((x) => validas.has(x));
    if (z.length) { E.zonas = [...new Set(z)].slice(0, MAX_ZONAS); E.yaElegidas = true; }
  }
  if (p.get('elegir') === '1') E.yaElegidas = false;
  E.eligiendo = E.vista === 'zonas' && !E.yaElegidas;
  const t = parseFloat(p.get('t'));
  E.idx = isFinite(t) ? indiceDeEdad(t) : indiceDeEdad(21);
}

function marcasBarra() {
  const n = E.n, ed = E.G.edades, caja = $('#marcas');
  const marcas = caja.clientWidth < 520 ? [798, 142, 21, 0] : [798, 600, 400, 300, 200, 142, 100, 50, 21, 0];
  caja.innerHTML = marcas.map((t) => {
    const k = indiceDeEdad(t), pos = (n - 1 - k) / (n - 1) * 100;
    const tr = pos < 3 ? 'translateX(0)' : pos > 97 ? 'translateX(-100%)' : 'translateX(-50%)';
    return `<span style="left:${pos}%;transform:${tr}">${ka(ed[k])}</span>`;
  }).join('');
}

function creditos() {
  json('datos/creditos.json').then((l) => {
    $('#lista-fuentes').innerHTML = l.map((f) => `<li><b>${f.nombre}</b>. ${f.cita}${f.licencia ? `. Licencia: ${f.licencia}` : ''}${f.pagina ? `. <a href="${f.pagina}" target="_blank" rel="noopener">Página de los datos</a>` : ''}</li>`).join('');
  }).catch(() => {});
  $('#generado').textContent = `Datos exportados el ${E.G.generado}.`;
}

async function iniciar() {
  if (typeof DecompressionStream === 'undefined') {
    $('#cargando').textContent = 'Este navegador es demasiado antiguo para la página (falta DecompressionStream). Prueba con uno actualizado.';
    return;
  }
  try {
    [E.G, HIELO] = await Promise.all([json('datos/global.json'), binario('datos/hielo_mundo.gz')]);
  } catch (e) {
    $('#cargando').textContent = `No se han podido cargar los datos (${e.message}).`;
    return;
  }
  E.n = E.G.edades.length;
  $('#tiempo').max = String(E.n - 1);
  $('#exag').textContent = `(excentricidad ×${E.G.exageracion_e})`;
  leerHash();
  marcasBarra();
  creditos();
  // controles
  $('#tiempo').addEventListener('input', (ev) => { if (E.jugando) parar(); mostrar(E.n - 1 - Number(ev.target.value)); });
  $('#tiempo').addEventListener('change', guardarHash);
  $('#play').addEventListener('click', () => (E.jugando ? parar() : jugar()));
  $('#velocidad').addEventListener('change', (ev) => { E.velocidad = Number(ev.target.value); });
  $('#capa-sim').addEventListener('change', (ev) => { E.sim = ev.target.checked; mostrar(E.idx); });
  $('#capa-geo').addEventListener('change', (ev) => { E.geo = ev.target.checked; mostrar(E.idx); });
  document.querySelectorAll('.vistas button').forEach((b) => b.addEventListener('click', () => {
    const antes = E.vista;
    E.vista = b.dataset.vista;
    // «Zonas» desde otra vista: a los mapas si ya se eligieron; pulsado otra vez, vuelve al mapamundi para elegir
    if (E.vista === 'zonas') E.eligiendo = antes === 'zonas' ? true : !E.yaElegidas;
    montarVista();
  }));
  document.querySelectorAll('.escala button').forEach((b) => b.addEventListener('click', () => {
    E.escala = b.dataset.escala;
    document.querySelectorAll('.escala button').forEach((x) => x.classList.toggle('activa', x === b));
    FONDO_SERIES = null; dibujarSeries();
  }));
  $('#tabla-zonas').addEventListener('change', (ev) => {
    const tr = ev.target.closest('tr'); if (tr) alternarZona(tr.dataset.clave);
  });
  $('#tabla-zonas').addEventListener('click', (ev) => {
    if (ev.target.tagName === 'INPUT') return;
    const tr = ev.target.closest('tr'); if (tr) alternarZona(tr.dataset.clave);
  });
  const cv = $('#mapa-sel');
  cv.addEventListener('mousemove', (ev) => {
    const z = zonaEn(ev), pista = $('#sel-pista');
    const nuevo = z ? z.clave : null;
    if (z) {
      const r = $('#mapa-sel-caja').getBoundingClientRect();
      pista.hidden = false;
      pista.textContent = `${z.nombre} · ${z.tipo}`;
      pista.style.left = `${ev.clientX - r.left + 12}px`; pista.style.top = `${ev.clientY - r.top + 12}px`;
    } else pista.hidden = true;
    if (nuevo !== HOVER) { HOVER = nuevo; redibujarSelector(); }
  });
  cv.addEventListener('mouseleave', () => { HOVER = null; $('#sel-pista').hidden = true; redibujarSelector(); });
  cv.addEventListener('click', (ev) => { const z = zonaEn(ev); if (z) alternarZona(z.clave); });
  $('#ampliar').addEventListener('click', () => {
    const caja = $('#mapa-sel-caja');
    if (caja.requestFullscreen) caja.requestFullscreen();
  });
  $('#cerrar-ampliado').addEventListener('click', () => document.exitFullscreen());
  $('#ver-zonas').addEventListener('click', () => { E.yaElegidas = true; verZonasElegidas(); });
  $('#ver-zonas-amp').addEventListener('click', () => { E.yaElegidas = true; verZonasElegidas(); });
  $('#cambiar-zonas').addEventListener('click', cambiarZonas);
  document.addEventListener('fullscreenchange', () => {
    $('#botones-ampliado').hidden = !document.fullscreenElement;
    tamSelector(); redibujarSelector();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.target.tagName === 'INPUT' && ev.target.type !== 'range') return;
    if (ev.target.tagName === 'SELECT') return;
    if (ev.code === 'Space') { ev.preventDefault(); E.jugando ? parar() : jugar(); }
    if (ev.code === 'ArrowLeft' && ev.target.type !== 'range') mostrar(Math.min(E.n - 1, E.idx + 1));
    if (ev.code === 'ArrowRight' && ev.target.type !== 'range') mostrar(Math.max(0, E.idx - 1));
  });
  let tRes = null;
  window.addEventListener('resize', () => {
    clearTimeout(tRes);
    tRes = setTimeout(() => { marcasBarra(); tamTarjetas(E.paneles); if (!$('#selector').hidden) tamSelector(); FONDO_SERIES = null; mostrar(E.idx); }, 150);
  });
  await montarVista();
}
function redibujarSelector() {
  if (!MUNDO_SEL || $('#selector').hidden) return;
  hieloFotograma(E.idx).then((c) => dibujarSelector(E.idx, c));
}

iniciar();
