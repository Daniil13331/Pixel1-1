/**
 * Pixel-art grid detection and reconstruction.
 * Finds the logical pixel size of an upscaled sprite and samples each cell.
 */

(function (global) {
  const MIN_PERIOD = 2;
  const MAX_PERIOD = 96;

  function rgbDist2(d, i, j) {
    const dr = d[i] - d[j];
    const dg = d[i + 1] - d[j + 1];
    const db = d[i + 2] - d[j + 2];
    return dr * dr + dg * dg + db * db;
  }

  function gcdInt(a, b) {
    a = Math.abs(Math.round(a));
    b = Math.abs(Math.round(b));
    while (b) {
      const t = a % b;
      a = b;
      b = t;
    }
    return a;
  }

  function edgeEnergy(imageData) {
    const { width: w, height: h, data } = imageData;
    const col = new Float64Array(w);
    const row = new Float64Array(h);
    const yStep = Math.max(1, Math.floor(h / 900));
    const xStep = Math.max(1, Math.floor(w / 900));

    for (let y = 0; y < h; y += yStep) {
      for (let x = 1; x < w; x++) {
        const i = (y * w + x) * 4;
        if (data[i + 3] < 8 && data[i - 1] < 8) continue;
        col[x] += rgbDist2(data, i, i - 4);
      }
    }
    for (let y = 1; y < h; y++) {
      for (let x = 0; x < w; x += xStep) {
        const i = (y * w + x) * 4;
        const j = ((y - 1) * w + x) * 4;
        if (data[i + 3] < 8 && data[j + 3] < 8) continue;
        row[y] += rgbDist2(data, i, j);
      }
    }
    return { col, row };
  }

  function runLengthPeriod(imageData, axis) {
    const { width: w, height: h, data } = imageData;
    const hist = new Map();
    const thresh = 40;
    if (axis === "x") {
      const yStep = Math.max(1, Math.floor(h / 80));
      for (let y = 0; y < h; y += yStep) {
        let run = 1;
        for (let x = 1; x <= w; x++) {
          const same =
            x < w && rgbDist2(data, (y * w + x) * 4, (y * w + x - 1) * 4) < thresh;
          if (same) run++;
          else {
            if (run >= MIN_PERIOD && run <= MAX_PERIOD) {
              hist.set(run, (hist.get(run) || 0) + 1);
            }
            run = 1;
          }
        }
      }
    } else {
      const xStep = Math.max(1, Math.floor(w / 80));
      for (let x = 0; x < w; x += xStep) {
        let run = 1;
        for (let y = 1; y <= h; y++) {
          const same =
            y < h &&
            rgbDist2(data, (y * w + x) * 4, ((y - 1) * w + x) * 4) < thresh;
          if (same) run++;
          else {
            if (run >= MIN_PERIOD && run <= MAX_PERIOD) {
              hist.set(run, (hist.get(run) || 0) + 1);
            }
            run = 1;
          }
        }
      }
    }

    const entries = [...hist.entries()].sort((a, b) => b[1] - a[1]);
    if (!entries.length) return null;
    const top = entries.slice(0, 14).map((e) => e[0]);
    let g = 0;
    for (const v of top) g = g ? gcdInt(g, v) : v;
    const mode = entries[0][0];
    if (g >= MIN_PERIOD) return g;
    return mode;
  }

  function mean(arr) {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }

  function autocorrAt(arr, period) {
    const n = arr.length;
    const m = mean(arr);
    let acc = 0;
    let c = 0;
    const pInt = Math.floor(period);
    const frac = period - pInt;
    for (let i = 0; i < n - pInt - 1; i++) {
      const a = arr[i] - m;
      const b =
        frac === 0
          ? arr[i + pInt] - m
          : (arr[i + pInt] - m) * (1 - frac) + (arr[i + pInt + 1] - m) * frac;
      acc += a * b;
      c++;
    }
    return c ? acc / c : 0;
  }

  function autocorrPeaks(arr) {
    const n = arr.length;
    const maxP = Math.min(MAX_PERIOD, Math.floor(n / 4));
    const scores = new Float64Array(maxP + 1);
    let peak = -Infinity;
    for (let p = MIN_PERIOD; p <= maxP; p++) {
      const s = autocorrAt(arr, p);
      scores[p] = s;
      if (s > peak) peak = s;
    }
    const peaks = [];
    const thresh = peak * 0.38;
    for (let p = MIN_PERIOD; p <= maxP; p++) {
      const s = scores[p];
      if (s < thresh) continue;
      const prev = p > MIN_PERIOD ? scores[p - 1] : -Infinity;
      const next = p < maxP ? scores[p + 1] : -Infinity;
      if (s >= prev && s >= next) peaks.push(p);
    }
    return { peaks, scores, peak, maxP };
  }

  function boundaryScore(edges, period, offset) {
    let bound = 0;
    let boundN = 0;
    let inner = 0;
    let innerN = 0;
    const n = edges.length;
    const step = Math.max(1, Math.floor(n / 480));
    for (let x = 0; x < n; x += step) {
      const phase = (((x - offset) % period) + period) % period;
      const dist = Math.min(phase, period - phase);
      if (dist <= 0.7) {
        bound += edges[x];
        boundN++;
      } else if (dist > period * 0.22) {
        inner += edges[x];
        innerN++;
      }
    }
    if (!boundN || !innerN) return 0;
    return bound / boundN / (inner / innerN + 1e-9);
  }

  function bestOffsetFor(edges, period) {
    let bestO = 0;
    let bestS = -Infinity;
    const steps = Math.max(10, Math.round(period * 2));
    for (let i = 0; i < steps; i++) {
      const o = (i / steps) * period;
      const s = boundaryScore(edges, period, o);
      if (s > bestS) {
        bestS = s;
        bestO = o;
      }
    }
    return { offset: Math.round(bestO * 100) / 100, score: bestS };
  }

  const COMMON_SIZES = [
    16, 20, 24, 32, 40, 48, 64, 80, 96, 128, 160, 192, 224, 256, 320, 384, 512,
  ];

  function expandCandidates(peaks, length) {
    const set = new Set();
    const add = (p) => {
      if (p >= MIN_PERIOD && p <= Math.min(MAX_PERIOD, length / 3)) {
        set.add(Math.round(p * 1000) / 1000);
      }
    };
    for (const p of peaks) {
      add(p);
      for (let d = 2; d <= 8; d++) add(p / d);
    }
    for (const p of [...set]) {
      const cols0 = Math.round(length / p);
      for (let d = -16; d <= 16; d++) {
        const cols = cols0 + d;
        if (cols >= 4 && cols <= length / 2) add(length / cols);
      }
    }
    for (const cols of COMMON_SIZES) {
      if (cols >= 4 && cols <= length / 2) add(length / cols);
    }
    return [...set];
  }

  function pickPeriod(edges, extraPeaks) {
    const n = edges.length;
    const ac = autocorrPeaks(edges);
    const peaks = new Set([...(extraPeaks || []), ...ac.peaks]);
    const candidates = expandCandidates(peaks, n);
    if (!candidates.length) {
      return { period: 1, offset: 0, score: 0 };
    }

    const evaluated = candidates.map((p) => {
      const { offset, score } = bestOffsetFor(edges, p);
      return { period: p, offset, score };
    });

    const maxS = Math.max(...evaluated.map((e) => e.score));
    const near = evaluated.filter((e) => e.score >= maxS * 0.78);
    near.sort((a, b) => a.period - b.period);
    let best = near[0];

    const snappedCols = Math.max(4, Math.round(n / best.period));
    const snapped = n / snappedCols;
    if (Math.abs(snapped - best.period) > 0.002 && snapped >= MIN_PERIOD) {
      const ev = bestOffsetFor(edges, snapped);
      if (ev.score >= best.score * 0.96) best = { period: snapped, offset: ev.offset, score: ev.score };
    }
    return best;
  }

  function cropImageData(src, crop) {
    const x0 = Math.max(0, Math.floor(crop.x));
    const y0 = Math.max(0, Math.floor(crop.y));
    const w = Math.min(src.width - x0, Math.floor(crop.w));
    const h = Math.min(src.height - y0, Math.floor(crop.h));
    if (w <= 2 || h <= 2) return src;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    const tmp = document.createElement("canvas");
    tmp.width = src.width;
    tmp.height = src.height;
    tmp.getContext("2d").putImageData(src, 0, 0);
    ctx.drawImage(tmp, x0, y0, w, h, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  }

  function detectGrid(imageData, crop) {
    const region = crop ? cropImageData(imageData, crop) : imageData;
    const { col, row } = edgeEnergy(region);
    const runX = runLengthPeriod(region, "x");
    const runY = runLengthPeriod(region, "y");
    const x = pickPeriod(col, runX ? [runX] : []);
    const y = pickPeriod(row, runY ? [runY] : []);

    let cellW = x.period;
    let cellH = y.period;
    const squareLikely =
      Math.abs(cellW - cellH) / Math.max(cellW, cellH, 1e-6) < 0.12;
    if (squareLikely) {
      const mid = (cellW + cellH) / 2;
      cellW = mid;
      cellH = mid;
    }

    const alreadyOneToOne = cellW < 1.45 && cellH < 1.45;
    const confidence = Math.max(
      0,
      Math.min(1, (Math.min(x.score, y.score) - 1) / 8)
    );

    return {
      cellW: Math.round(cellW * 1000) / 1000,
      cellH: Math.round(cellH * 1000) / 1000,
      offsetX: x.offset,
      offsetY: y.offset,
      confidence,
      alreadyOneToOne,
      square: squareLikely,
    };
  }

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function colorKey(r, g, b) {
    return ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
  }

  function dist2(a, b) {
    const dr = a[0] - b[0];
    const dg = a[1] - b[1];
    const db = a[2] - b[2];
    return dr * dr + dg * dg + db * db;
  }

  function sampleCell(data, w, h, x0, y0, x1, y1) {
    const ix0 = clamp(Math.floor(x0), 0, w - 1);
    const iy0 = clamp(Math.floor(y0), 0, h - 1);
    const ix1 = clamp(Math.ceil(x1), ix0 + 1, w);
    const iy1 = clamp(Math.ceil(y1), iy0 + 1, h);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rx = Math.max(0.75, (x1 - x0) / 2);
    const ry = Math.max(0.75, (y1 - y0) / 2);
    const buckets = new Map();
    let best = null;
    let bestScore = -1;

    for (let y = iy0; y < iy1; y++) {
      for (let x = ix0; x < ix1; x++) {
        const i = (y * w + x) * 4;
        const color = [data[i], data[i + 1], data[i + 2], data[i + 3]];
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        const falloff = Math.min(1, Math.hypot(dx, dy));
        const weight = 1 + 3 * (1 - falloff);
        const key = colorKey(color[0], color[1], color[2]);
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = { count: 0, color, center: Infinity };
          buckets.set(key, bucket);
        }
        bucket.count += weight;
        if (falloff < bucket.center) {
          bucket.color = color;
          bucket.center = falloff;
        }
        if (bucket.count > bestScore) {
          bestScore = bucket.count;
          best = bucket.color;
        }
      }
    }

    if (!best) {
      const sx = clamp(Math.floor(cx), 0, w - 1);
      const sy = clamp(Math.floor(cy), 0, h - 1);
      const i = (sy * w + sx) * 4;
      return [data[i], data[i + 1], data[i + 2], data[i + 3]];
    }
    return best;
  }

  function centerVariance(data, w, h, x0, y0, x1, y1) {
    const ix0 = clamp(Math.floor(x0), 0, w - 1);
    const iy0 = clamp(Math.floor(y0), 0, h - 1);
    const ix1 = clamp(Math.ceil(x1), ix0 + 1, w);
    const iy1 = clamp(Math.ceil(y1), iy0 + 1, h);
    let n = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    const stepX = Math.max(1, Math.floor((ix1 - ix0) / 4));
    const stepY = Math.max(1, Math.floor((iy1 - iy0) / 4));
    for (let y = iy0; y < iy1; y += stepY) {
      for (let x = ix0; x < ix1; x += stepX) {
        const i = (y * w + x) * 4;
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        n++;
      }
    }
    if (n < 2) return 0;
    const mr = r / n;
    const mg = g / n;
    const mb = b / n;
    let v = 0;
    for (let y = iy0; y < iy1; y += stepY) {
      for (let x = ix0; x < ix1; x += stepX) {
        const i = (y * w + x) * 4;
        const dr = data[i] - mr;
        const dg = data[i + 1] - mg;
        const db = data[i + 2] - mb;
        v += dr * dr + dg * dg + db * db;
      }
    }
    return v / n;
  }

  function refineOrigin(data, w, h, originX, originY, cellW, cellH, cols, rows) {
    const score = (ox, oy) => {
      const stepC = Math.max(1, Math.floor(cols / 28));
      const stepR = Math.max(1, Math.floor(rows / 28));
      let v = 0;
      let n = 0;
      for (let gy = 0; gy < rows; gy += stepR) {
        for (let gx = 0; gx < cols; gx += stepC) {
          const x0 = ox + gx * cellW + cellW * 0.3;
          const y0 = oy + gy * cellH + cellH * 0.3;
          const x1 = ox + (gx + 1) * cellW - cellW * 0.3;
          const y1 = oy + (gy + 1) * cellH - cellH * 0.3;
          if (x1 - x0 < 1 || y1 - y0 < 1) continue;
          v += centerVariance(data, w, h, x0, y0, x1, y1);
          n++;
        }
      }
      return n ? v / n : Infinity;
    };

    const base = score(originX, originY);
    let bestX = originX;
    let bestY = originY;
    let best = base;
    if (base < 8) return { x: originX, y: originY };
    for (let step = -6; step <= 6; step++) {
      if (step === 0) continue;
      const ox = originX + (step / 16) * cellW;
      const s = score(ox, originY);
      if (s < best) {
        best = s;
        bestX = ox;
      }
    }
    for (let step = -6; step <= 6; step++) {
      if (step === 0) continue;
      const oy = originY + (step / 16) * cellH;
      const s = score(bestX, oy);
      if (s < best) {
        best = s;
        bestY = oy;
      }
    }
    if (best > base * 0.82) return { x: originX, y: originY };
    return { x: bestX, y: bestY };
  }

  function coalesceColors(imageData) {
    const { data } = imageData;
    const counts = new Map();
    for (let i = 0; i < data.length; i += 4) {
      const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      const entry = counts.get(key);
      if (entry) entry.n++;
      else counts.set(key, { n: 1, c: [data[i], data[i + 1], data[i + 2], data[i + 3]] });
    }
    if (counts.size < 2) return;
    const colors = [...counts.values()].sort((a, b) => b.n - a.n);
    const kept = [];
    const limit = 16 * 16 * 2;
    for (const color of colors) {
      let host = null;
      for (const k of kept) {
        const dr = Math.abs(color.c[0] - k.c[0]);
        const dg = Math.abs(color.c[1] - k.c[1]);
        const db = Math.abs(color.c[2] - k.c[2]);
        if (dr <= 16 && dg <= 16 && db <= 16 && dist2(color.c, k.c) <= limit && k.n > color.n) {
          host = k;
          break;
        }
      }
      if (host) color.to = host.c;
      else kept.push(color);
    }
    const map = new Map();
    for (const color of colors) {
      if (!color.to) continue;
      const key = (color.c[0] << 16) | (color.c[1] << 8) | color.c[2];
      map.set(key, color.to);
    }
    if (!map.size) return;
    for (let i = 0; i < data.length; i += 4) {
      const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      const to = map.get(key);
      if (!to) continue;
      data[i] = to[0];
      data[i + 1] = to[1];
      data[i + 2] = to[2];
    }
  }

  function isBlend(c, a, b) {
    const ab = dist2(a, b);
    if (ab < 45 * 45) return false;
    const ac = dist2(a, c);
    const cb = dist2(c, b);
    if (ac < 10 * 10 || cb < 10 * 10) return false;
    return Math.sqrt(ac) + Math.sqrt(cb) < Math.sqrt(ab) * 1.12;
  }

  function debend(imageData) {
    const { width, height, data } = imageData;
    const counts = new Map();
    for (let i = 0; i < data.length; i += 4) {
      const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const at = (x, y) => {
      const i = (y * width + x) * 4;
      return [data[i], data[i + 1], data[i + 2], data[i + 3]];
    };
    for (let pass = 0; pass < 3; pass++) {
      const next = new Uint8ClampedArray(data);
      let changed = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const c = at(x, y);
          const key = (c[0] << 16) | (c[1] << 8) | c[2];
          const own = counts.get(key) || 0;
          const pairs = [];
          if (x > 0 && x + 1 < width) pairs.push([at(x - 1, y), at(x + 1, y)]);
          if (y > 0 && y + 1 < height) pairs.push([at(x, y - 1), at(x, y + 1)]);
          let replacement = null;
          let best = Infinity;
          for (const [a, b] of pairs) {
            if (!isBlend(c, a, b)) continue;
            const na = counts.get((a[0] << 16) | (a[1] << 8) | a[2]) || 0;
            const nb = counts.get((b[0] << 16) | (b[1] << 8) | b[2]) || 0;
            if (own * 3 >= na && own * 3 >= nb) continue;
            const da = dist2(c, a);
            const db = dist2(c, b);
            if (da < best) {
              best = da;
              replacement = a;
            }
            if (db < best) {
              best = db;
              replacement = b;
            }
          }
          if (!replacement) continue;
          const i = (y * width + x) * 4;
          next[i] = replacement[0];
          next[i + 1] = replacement[1];
          next[i + 2] = replacement[2];
          next[i + 3] = replacement[3];
          changed++;
        }
      }
      if (!changed) break;
      data.set(next);
    }
  }

  function reconstruct(imageData, opts) {
    const { width, height, data } = imageData;
    const cellW = Math.max(0.5, opts.cellW);
    const cellH = Math.max(0.5, opts.cellH);
    const crop = opts.crop || { x: 0, y: 0, w: width, h: height };
    let originX = crop.x + (opts.offsetX || 0);
    let originY = crop.y + (opts.offsetY || 0);
    const usableW = crop.x + crop.w - (opts.offsetX || 0);
    const usableH = crop.y + crop.h - (opts.offsetY || 0);
    const cols = Math.max(1, Math.round(usableW / cellW));
    const rows = Math.max(1, Math.round(usableH / cellH));
    if (cellW > 1.45 || cellH > 1.45) {
      const refined = refineOrigin(data, width, height, originX, originY, cellW, cellH, cols, rows);
      originX = refined.x;
      originY = refined.y;
    }
    const inset = opts.inset == null ? 0.3 : opts.inset;
    const out = new ImageData(cols, rows);
    const od = out.data;

    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const x0 = originX + gx * cellW;
        const y0 = originY + gy * cellH;
        const x1 = x0 + cellW;
        const y1 = y0 + cellH;
        const padX = cellW * inset;
        const padY = cellH * inset;
        const color = sampleCell(data, width, height, x0 + padX, y0 + padY, x1 - padX, y1 - padY);
        const i = (gy * cols + gx) * 4;
        od[i] = color[0];
        od[i + 1] = color[1];
        od[i + 2] = color[2];
        od[i + 3] = color[3];
      }
    }

    if (cellW > 1.45 || cellH > 1.45) {
      coalesceColors(out);
      debend(out);
    }

    const remX = Math.abs(usableW - cols * cellW);
    const remY = Math.abs(usableH - rows * cellH);
    return {
      imageData: out,
      cols,
      rows,
      remainderX: remX,
      remainderY: remY,
    };
  }

  function uniqueColors(imageData) {
    const seen = new Set();
    const { data } = imageData;
    for (let i = 0; i < data.length; i += 4) {
      seen.add(
        (data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3]
      );
    }
    return seen.size;
  }

  function listColors(imageData) {
    const counts = new Map();
    const { data } = imageData;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 8) continue;
      const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([key, n]) => ({
        r: (key >> 16) & 255,
        g: (key >> 8) & 255,
        b: key & 255,
        n,
      }));
  }

  function makeDemoUpscaled() {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const dw = 161;
        const dh = 161;
        const dst = document.createElement("canvas");
        dst.width = dw;
        dst.height = dh;
        const dctx = dst.getContext("2d");
        dctx.imageSmoothingEnabled = false;
        dctx.drawImage(img, 0, 0, dw, dh);
        resolve(dst.toDataURL("image/png"));
      };
      img.onerror = () => reject(new Error("demo.png"));
      img.src = "demo.png";
    });
  }

  global.PixelDetect = {
    detectGrid,
    reconstruct,
    uniqueColors,
    listColors,
    makeDemoUpscaled,
  };
})(window);
