(() => {
  const $ = (id) => document.getElementById(id);

  const state = {
    image: null,
    imageData: null,
    crop: null,
    cellW: 8,
    cellH: 8,
    offsetX: 0,
    offsetY: 0,
    inset: 0.28,
    square: true,
    showGrid: true,
    mode: "pan",
    resultZoom: 4,
    result: null,
    sourceCanvas: null,
    view: { scale: 1, x: 0, y: 0 },
    drag: null,
    rebuildTimer: 0,
    bgColor: null,
    queue: [],
    queueIndex: -1,
    palette: [],
    sourceName: "image.png",
    folder: "",
    folderFiles: [],
    dirHandle: null,
  };

  const history = { stack: [], index: -1, quiet: false };

  const ZOOM_STEPS = [0.25, 0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64];

  const t = (key, vars) => (window.PixelI18n ? PixelI18n.t(key, vars) : key);

  const source = $("source");
  const sctx = source.getContext("2d", { alpha: false });
  const out1 = $("out1");
  const outZ = $("outZ");

  function disableSmoothing(ctx) {
    ctx.imageSmoothingEnabled = false;
    ctx.mozImageSmoothingEnabled = false;
    ctx.webkitImageSmoothingEnabled = false;
    ctx.msImageSmoothingEnabled = false;
  }

  function nextZoom(current, dir) {
    if (dir > 0) {
      return ZOOM_STEPS.find((s) => s > current + 1e-6) || ZOOM_STEPS[ZOOM_STEPS.length - 1];
    }
    const prev = [...ZOOM_STEPS].reverse().find((s) => s < current - 1e-6);
    return prev || ZOOM_STEPS[0];
  }

  function snapZoom(scale) {
    let best = ZOOM_STEPS[0];
    let dist = Infinity;
    for (const s of ZOOM_STEPS) {
      const d = Math.abs(s - scale);
      if (d < dist) {
        dist = d;
        best = s;
      }
    }
    return best;
  }

  function viewOrigin() {
    return {
      x: Math.round(state.view.x),
      y: Math.round(state.view.y),
    };
  }

  function updateZoomLabel() {
    const label = $("zoomLabel");
    if (!label) return;
    const z = state.view.scale;
    label.textContent = z < 1 ? `${z * 100}%` : `${z}×`;
  }

  function fitCanvas() {
    const wrap = source.parentElement;
    source.width = Math.max(1, Math.round(wrap.clientWidth));
    source.height = Math.max(1, Math.round(wrap.clientHeight));
    source.style.width = wrap.clientWidth + "px";
    source.style.height = wrap.clientHeight + "px";
    drawSource();
  }

  function worldFromEvent(e) {
    const rect = source.getBoundingClientRect();
    const origin = viewOrigin();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    return {
      x: (sx - origin.x) / state.view.scale,
      y: (sy - origin.y) / state.view.scale,
    };
  }

  function clampCrop() {
    if (!state.image || !state.crop) return;
    const w = state.image.width;
    const h = state.image.height;
    let { x, y, w: cw, h: ch } = state.crop;
    x = Math.max(0, Math.min(w - 1, x));
    y = Math.max(0, Math.min(h - 1, y));
    cw = Math.max(1, Math.min(w - x, cw));
    ch = Math.max(1, Math.min(h - y, ch));
    state.crop = { x, y, w: cw, h: ch };
  }

  function currentCrop() {
    if (state.crop) return state.crop;
    if (!state.image) return { x: 0, y: 0, w: 1, h: 1 };
    return { x: 0, y: 0, w: state.image.width, h: state.image.height };
  }

  function setStatus(html) {
    $("status").innerHTML = html;
  }

  function updateOffsetRanges() {
    $("offXRange").max = Math.max(1, state.cellW);
    $("offYRange").max = Math.max(1, state.cellH);
    $("offXRange").value = state.offsetX;
    $("offYRange").value = state.offsetY;
  }

  function syncInputs() {
    $("cellW").value = round(state.cellW, 3);
    $("cellH").value = round(state.cellH, 3);
    $("cellWRange").value = Math.min(64, state.cellW);
    $("cellHRange").value = Math.min(64, state.cellH);
    $("offX").value = round(state.offsetX, 2);
    $("offY").value = round(state.offsetY, 2);
    $("inset").value = state.inset;
    $("insetRange").value = state.inset;
    $("square").checked = state.square;
    $("showGrid").checked = state.showGrid;
    updateOffsetRanges();
  }

  function round(v, n) {
    const p = 10 ** n;
    return Math.round(v * p) / p;
  }

  function snapshot() {
    return {
      cellW: state.cellW,
      cellH: state.cellH,
      offsetX: state.offsetX,
      offsetY: state.offsetY,
      inset: state.inset,
      square: state.square,
      crop: state.crop ? { ...state.crop } : null,
      imageData: state.imageData,
      bgColor: state.bgColor ? state.bgColor.slice() : null,
    };
  }

  function sameSnap(a, b) {
    if (!a || !b) return false;
    return (
      a.cellW === b.cellW &&
      a.cellH === b.cellH &&
      a.offsetX === b.offsetX &&
      a.offsetY === b.offsetY &&
      a.inset === b.inset &&
      a.square === b.square &&
      a.imageData === b.imageData &&
      ((a.crop && b.crop && a.crop.x === b.crop.x && a.crop.y === b.crop.y && a.crop.w === b.crop.w && a.crop.h === b.crop.h) ||
        (!a.crop && !b.crop))
    );
  }

  function pushHistory() {
    if (history.quiet || !state.imageData) return;
    const cur = snapshot();
    if (sameSnap(history.stack[history.index], cur)) return;
    history.stack = history.stack.slice(0, history.index + 1);
    history.stack.push(cur);
    if (history.stack.length > 60) history.stack.shift();
    history.index = history.stack.length - 1;
    refreshHistoryButtons();
  }

  function pixelsToCanvas(imageData) {
    const c = document.createElement("canvas");
    c.width = imageData.width;
    c.height = imageData.height;
    c.getContext("2d").putImageData(imageData, 0, 0);
    return c;
  }

  function restoreSnap(s) {
    if (!s) return;
    history.quiet = true;
    state.cellW = s.cellW;
    state.cellH = s.cellH;
    state.offsetX = s.offsetX;
    state.offsetY = s.offsetY;
    state.inset = s.inset;
    state.square = s.square;
    state.bgColor = s.bgColor ? s.bgColor.slice() : null;
    state.crop = s.crop ? { ...s.crop } : null;
    if (s.imageData && s.imageData !== state.imageData) {
      state.imageData = s.imageData;
      state.sourceCanvas = pixelsToCanvas(s.imageData);
      state.image = state.sourceCanvas;
      state.autoZoomed = false;
      fitView();
    }
    syncInputs();
    updateBgSwatch();
    scheduleRebuild();
    drawSource();
    history.quiet = false;
  }

  function canUndo() {
    if (!state.imageData || history.index < 0) return false;
    if (!sameSnap(history.stack[history.index], snapshot())) return true;
    return history.index > 0;
  }

  function canRedo() {
    return history.index >= 0 && history.index < history.stack.length - 1;
  }

  function refreshHistoryButtons() {
    const back = $("undoBtn");
    const forward = $("redoBtn");
    if (back) back.disabled = !canUndo();
    if (forward) forward.disabled = !canRedo();
  }

  let toastTimer = 0;
  function toast(message) {
    const el = $("toast");
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2800);
  }

  function undo() {
    if (!canUndo()) {
      toast(t("historyEmpty"));
      refreshHistoryButtons();
      return;
    }
    const cur = snapshot();
    if (!sameSnap(history.stack[history.index], cur)) {
      restoreSnap(history.stack[history.index]);
    } else {
      history.index -= 1;
      restoreSnap(history.stack[history.index]);
    }
    toast(t("undone"));
    refreshHistoryButtons();
  }

  function redo() {
    if (!canRedo()) {
      toast(t("historyEmpty"));
      refreshHistoryButtons();
      return;
    }
    history.index += 1;
    restoreSnap(history.stack[history.index]);
    toast(t("redone"));
    refreshHistoryButtons();
  }

  function hexColor(c) {
    return (
      "#" +
      [c[0], c[1], c[2]]
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("")
    );
  }

  function updateBgSwatch() {
    const el = $("bgSwatch");
    const hexEl = $("bgHex");
    if (!el) return;
    if (state.bgColor) {
      const hex = hexColor(state.bgColor);
      el.style.background = hex;
      el.title = hex;
      if (hexEl) hexEl.textContent = hex;
    } else {
      el.style.background = "";
      el.title = "";
      if (hexEl) hexEl.textContent = "";
    }
  }

  function loadFromUrl(url, cors) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      if (cors) img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(t("loadFail")));
      img.src = url;
    });
  }

  function imageToCanvas(img) {
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    disableSmoothing(ctx);
    ctx.drawImage(img, 0, 0);
    return c;
  }

  function centerView() {
    if (!state.image) return;
    state.view.x = Math.round((source.width - state.image.width * state.view.scale) / 2);
    state.view.y = Math.round((source.height - state.image.height * state.view.scale) / 2);
    updateZoomLabel();
  }

  function fitView() {
    if (!state.image) return;
    const pad = 40;
    const sx = (source.width - pad) / state.image.width;
    const sy = (source.height - pad) / state.image.height;
    const fit = Math.max(0.25, Math.min(sx, sy));
    const integerFit = Math.floor(fit);
    state.view.scale = integerFit >= 1 ? integerFit : snapZoom(fit);
    centerView();
  }

  function setViewScale(scale, around) {
    const next = Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], scale));
    const origin = viewOrigin();
    const cx = around ? around.x : source.width / 2;
    const cy = around ? around.y : source.height / 2;
    const wx = (cx - origin.x) / state.view.scale;
    const wy = (cy - origin.y) / state.view.scale;
    state.view.scale = next;
    state.view.x = Math.round(cx - wx * state.view.scale);
    state.view.y = Math.round(cy - wy * state.view.scale);
    updateZoomLabel();
    drawSource();
  }

  async function setImage(img, opts) {
    state.image = img;
    try {
      state.sourceCanvas = imageToCanvas(img);
      state.imageData = state.sourceCanvas.getContext("2d").getImageData(0, 0, img.width, img.height);
    } catch (err) {
      setStatus('<span class="warn">' + t("cors") + "</span>");
      state.imageData = null;
      return;
    }
    state.crop = { x: 0, y: 0, w: img.width, h: img.height };
    state.autoZoomed = false;
    $("empty").style.display = "none";
    fitView();
    history.quiet = true;
    if (opts && opts.keepGrid) {
      syncInputs();
      scheduleRebuild();
      drawSource();
    } else {
      autoDetect();
    }
    history.quiet = false;
    history.stack = [];
    history.index = -1;
    pushHistory();
  }

  function autoDetect() {
    if (!state.imageData) return;
    const found = PixelDetect.detectGrid(state.imageData, currentCrop());
    state.cellW = found.cellW;
    state.cellH = found.square || state.square ? found.cellW : found.cellH;
    if (found.square) state.square = true;
    state.offsetX = found.offsetX;
    state.offsetY = found.offsetY;
    syncInputs();
    const conf = Math.round(found.confidence * 100);
    const note = found.alreadyOneToOne ? t("already1") : t("confidence", { n: conf });
    setStatus(
      t("statusDetect", {
        w: state.image.width,
        h: state.image.height,
        cw: round(state.cellW, 3),
        ch: round(state.cellH, 3),
        note,
      })
    );
    scheduleRebuild();
    drawSource();
    pushHistory();
  }

  function applyTargetSize() {
    const crop = currentCrop();
    const tw = parseInt($("outW").value, 10);
    const th = parseInt($("outH").value, 10);
    if (tw > 0) {
      state.cellW = (crop.w - state.offsetX) / tw;
      if (state.square) state.cellH = state.cellW;
    }
    if (th > 0 && !state.square) {
      state.cellH = (crop.h - state.offsetY) / th;
    } else if (th > 0 && !(tw > 0)) {
      state.cellH = (crop.h - state.offsetY) / th;
      if (state.square) state.cellW = state.cellH;
    }
    syncInputs();
    scheduleRebuild();
    drawSource();
    pushHistory();
  }

  function rebuild() {
    if (!state.imageData) return;
    const crop = currentCrop();
    const built = PixelDetect.reconstruct(state.imageData, {
      cellW: state.cellW,
      cellH: state.cellH,
      offsetX: state.offsetX,
      offsetY: state.offsetY,
      inset: state.inset,
      crop,
    });
    state.result = built;
    if (!state.autoZoomed) {
      const z = built.cols <= 32 ? 8 : 4;
      state.resultZoom = z;
      document.querySelectorAll("[data-zoom]").forEach((b) =>
        b.classList.toggle("active", parseInt(b.dataset.zoom, 10) === z)
      );
      state.autoZoomed = true;
    }
    paintResult();
    const colors = PixelDetect.uniqueColors(built.imageData);
    $("resultSize").textContent = `${built.cols}×${built.rows}`;
    const rem = Math.max(built.remainderX, built.remainderY);
    const remNote =
      rem > 1.2
        ? `<span class="warn">${t("remain", { n: round(rem, 1) })}</span>`
        : `<span class="ok">${t("gridOk")}</span>`;
    setStatus(
      t("statusDone", {
        w: state.image.width,
        h: state.image.height,
        cw: round(state.cellW, 3),
        ch: round(state.cellH, 3),
        out: `<span class="ok">${built.cols}×${built.rows}</span>`,
        note: remNote,
      })
    );
    $("stats").innerHTML = [
      `${t("source")} ${state.image.width}×${state.image.height}`,
      `${t("frame")} ${Math.round(crop.w)}×${Math.round(crop.h)}`,
      `${t("cell")} ${round(state.cellW, 3)} × ${round(state.cellH, 3)}`,
      `${t("offset")} ${round(state.offsetX, 2)}, ${round(state.offsetY, 2)}`,
      `${t("colors")} ${colors}`,
    ].join("<br>");
    $("dlBtn").disabled = false;
    renderPalette(built.imageData);
  }

  function scheduleRebuild() {
    clearTimeout(state.rebuildTimer);
    state.rebuildTimer = setTimeout(rebuild, 40);
  }

  function paintResult() {
    if (!state.result) return;
    const src = state.result.imageData;
    out1.width = src.width;
    out1.height = src.height;
    out1.style.width = src.width + "px";
    out1.style.height = src.height + "px";
    out1.getContext("2d").putImageData(src, 0, 0);

    const z = Math.max(1, state.resultZoom);
    const tmp = document.createElement("canvas");
    tmp.width = src.width;
    tmp.height = src.height;
    tmp.getContext("2d").putImageData(src, 0, 0);

    outZ.width = src.width * z;
    outZ.height = src.height * z;
    outZ.style.width = outZ.width + "px";
    outZ.style.height = outZ.height + "px";
    const cz = outZ.getContext("2d");
    disableSmoothing(cz);
    cz.clearRect(0, 0, outZ.width, outZ.height);
    cz.drawImage(tmp, 0, 0, outZ.width, outZ.height);
  }

  function drawChecker(ctx, w, h) {
    ctx.fillStyle = "#12151a";
    ctx.fillRect(0, 0, w, h);
  }

  function visibleSourceRect(origin, z) {
    const imgW = state.image.width;
    const imgH = state.image.height;
    const x0 = Math.max(0, Math.floor(-origin.x / z));
    const y0 = Math.max(0, Math.floor(-origin.y / z));
    const x1 = Math.min(imgW, Math.ceil((source.width - origin.x) / z) + 1);
    const y1 = Math.min(imgH, Math.ceil((source.height - origin.y) / z) + 1);
    return { x0, y0, x1, y1, imgW, imgH };
  }

  function blitNearest(origin, z) {
    const { x0, y0, x1, y1, imgW } = visibleSourceRect(origin, z);
    const visW = x1 - x0;
    const visH = y1 - y0;
    if (visW <= 0 || visH <= 0 || !state.imageData) return;
    const outW = visW * z;
    const outH = visH * z;
    if (outW < 1 || outH < 1 || outW * outH > 8e6) return;
    const src = state.imageData.data;
    const out = sctx.createImageData(outW, outH);
    const dst = out.data;
    for (let y = 0; y < visH; y++) {
      for (let x = 0; x < visW; x++) {
        const si = ((y0 + y) * imgW + (x0 + x)) * 4;
        const r = src[si];
        const g = src[si + 1];
        const b = src[si + 2];
        const a = src[si + 3];
        for (let dy = 0; dy < z; dy++) {
          let di = ((y * z + dy) * outW + x * z) * 4;
          for (let dx = 0; dx < z; dx++) {
            dst[di] = r;
            dst[di + 1] = g;
            dst[di + 2] = b;
            dst[di + 3] = a;
            di += 4;
          }
        }
      }
    }
    sctx.putImageData(out, Math.round(origin.x + x0 * z), Math.round(origin.y + y0 * z));
  }

  function drawCrispImage(origin, z) {
    const { x0, y0, x1, y1 } = visibleSourceRect(origin, z);
    const visW = x1 - x0;
    const visH = y1 - y0;
    if (visW <= 0 || visH <= 0) return;
    if (Number.isInteger(z) && z >= 1 && state.imageData) {
      blitNearest(origin, z);
      return;
    }
    disableSmoothing(sctx);
    sctx.drawImage(
      state.sourceCanvas || state.image,
      x0,
      y0,
      visW,
      visH,
      origin.x + x0 * z,
      origin.y + y0 * z,
      visW * z,
      visH * z
    );
  }

  function drawSource() {
    const w = source.width;
    const h = source.height;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    disableSmoothing(sctx);
    drawChecker(sctx, w, h);
    if (!state.image) return;

    const z = state.view.scale;
    const origin = viewOrigin();
    const dw = state.image.width * z;
    const dh = state.image.height * z;
    drawCrispImage(origin, z);

    const toX = (px) => origin.x + px * z;
    const toY = (py) => origin.y + py * z;
    const crop = currentCrop();
    sctx.fillStyle = "rgba(8, 10, 12, 0.55)";
    sctx.fillRect(origin.x, origin.y, dw, toY(crop.y) - origin.y);
    sctx.fillRect(origin.x, toY(crop.y), toX(crop.x) - origin.x, crop.h * z);
    sctx.fillRect(toX(crop.x + crop.w), toY(crop.y), origin.x + dw - toX(crop.x + crop.w), crop.h * z);
    sctx.fillRect(origin.x, toY(crop.y + crop.h), dw, origin.y + dh - toY(crop.y + crop.h));

    sctx.strokeStyle = "#7eb8ff";
    sctx.lineWidth = 1;
    sctx.strokeRect(
      Math.round(toX(crop.x)) + 0.5,
      Math.round(toY(crop.y)) + 0.5,
      Math.round(crop.w * z),
      Math.round(crop.h * z)
    );

    if (state.showGrid && state.cellW * z >= 3 && state.cellH * z >= 3) {
      const originX = crop.x + state.offsetX;
      const originY = crop.y + state.offsetY;
      const cols = Math.round((crop.x + crop.w - originX) / state.cellW);
      const rows = Math.round((crop.y + crop.h - originY) / state.cellH);
      const maxLines = 900;
      if (cols + rows < maxLines) {
        const x0 = Math.round(toX(originX));
        const y0 = Math.round(toY(originY));
        const x1 = Math.round(toX(originX + cols * state.cellW));
        const y1 = Math.round(toY(originY + rows * state.cellH));
        sctx.fillStyle = "rgba(215, 242, 90, 0.55)";
        for (let i = 0; i <= cols; i++) {
          const x = Math.round(toX(originX + i * state.cellW));
          sctx.fillRect(x, y0, 1, y1 - y0);
        }
        for (let j = 0; j <= rows; j++) {
          const y = Math.round(toY(originY + j * state.cellH));
          sctx.fillRect(x0, y, x1 - x0, 1);
        }
      }
    }

    if (state.drag && state.drag.rect) {
      const r = state.drag.rect;
      const rx = toX(r.x);
      const ry = toY(r.y);
      sctx.fillStyle = "rgba(215, 242, 90, 0.18)";
      sctx.strokeStyle = "#d7f25a";
      sctx.lineWidth = 1;
      sctx.fillRect(rx, ry, r.w * z, r.h * z);
      sctx.strokeRect(Math.round(rx) + 0.5, Math.round(ry) + 0.5, Math.round(r.w * z), Math.round(r.h * z));
    }
  }

  function normRect(a, b) {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
  }

  function applyMeasure(rect) {
    if (rect.w < 1 || rect.h < 1) return;
    const crop = currentCrop();
    if (state.mode === "crop") {
      state.crop = rect;
      clampCrop();
      pushHistory();
      return;
    }
    if (state.mode === "measure1") {
      state.cellW = rect.w;
      state.cellH = state.square ? rect.w : rect.h;
      state.offsetX = ((rect.x - crop.x) % state.cellW + state.cellW) % state.cellW;
      state.offsetY = ((rect.y - crop.y) % state.cellH + state.cellH) % state.cellH;
    }
    if (state.mode === "measureN") {
      const n = Math.max(1, parseInt($("gridN").value, 10) || 1);
      const m = Math.max(1, parseInt($("gridM").value, 10) || 1);
      state.cellW = rect.w / n;
      state.cellH = state.square ? state.cellW : rect.h / m;
      state.offsetX = ((rect.x - crop.x) % state.cellW + state.cellW) % state.cellW;
      state.offsetY = ((rect.y - crop.y) % state.cellH + state.cellH) % state.cellH;
    }
    syncInputs();
    pushHistory();
  }

  function pickBackground(p) {
    if (!state.imageData) return;
    const w = state.imageData.width;
    const h = state.imageData.height;
    const x = Math.min(w - 1, Math.max(0, Math.floor(p.x)));
    const y = Math.min(h - 1, Math.max(0, Math.floor(p.y)));
    const i = (y * w + x) * 4;
    const d = state.imageData.data;
    state.bgColor = [d[i], d[i + 1], d[i + 2]];
    updateBgSwatch();
  }

  function cropEmpty() {
    if (!state.imageData) return;
    pushHistory();
    const src = state.imageData;
    const w = src.width;
    const h = src.height;
    const data = new Uint8ClampedArray(src.data);
    const bg = state.bgColor;
    const tol = 18;
    if (bg) {
      for (let i = 0; i < data.length; i += 4) {
        if (
          Math.abs(data[i] - bg[0]) <= tol &&
          Math.abs(data[i + 1] - bg[1]) <= tol &&
          Math.abs(data[i + 2] - bg[2]) <= tol
        ) {
          data[i] = 0;
          data[i + 1] = 0;
          data[i + 2] = 0;
          data[i + 3] = 0;
        }
      }
    }
    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] < 8) continue;
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x + 1 > x1) x1 = x + 1;
        if (y + 1 > y1) y1 = y + 1;
      }
    }
    if (x1 <= x0 || y1 <= y0) {
      setStatus('<span class="warn">' + t("cropBgHint") + "</span>");
      return;
    }
    const nw = x1 - x0;
    const nh = y1 - y0;
    if (!bg && nw === w && nh === h && x0 === 0 && y0 === 0) {
      setStatus('<span class="warn">' + t("cropBgHint") + "</span>");
      return;
    }
    const next = new ImageData(nw, nh);
    for (let y = 0; y < nh; y++) {
      const si = ((y0 + y) * w + x0) * 4;
      const di = y * nw * 4;
      next.data.set(data.subarray(si, si + nw * 4), di);
    }
    state.imageData = next;
    state.sourceCanvas = pixelsToCanvas(next);
    state.image = state.sourceCanvas;
    state.crop = { x: 0, y: 0, w: nw, h: nh };
    state.autoZoomed = false;
    fitView();
    history.quiet = true;
    autoDetect();
    history.quiet = false;
    pushHistory();
  }

  source.addEventListener("wheel", (e) => {
    if (!state.image) return;
    e.preventDefault();
    const rect = source.getBoundingClientRect();
    const around = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    setViewScale(nextZoom(state.view.scale, e.deltaY < 0 ? 1 : -1), around);
  }, { passive: false });

  source.addEventListener("pointerdown", (e) => {
    if (!state.image) return;
    source.setPointerCapture(e.pointerId);
    const p = worldFromEvent(e);
    if (state.mode === "eyedrop" || e.altKey) {
      pickBackground(p);
      return;
    }
    if (state.mode === "palettePick") {
      pickPaletteAt(state.imageData, p.x, p.y);
      return;
    }
    const pan = state.mode === "pan" || e.button === 1 || e.shiftKey;
    if (pan) {
      state.drag = { type: "pan", x: e.clientX, y: e.clientY, vx: state.view.x, vy: state.view.y };
      source.classList.add("panning");
      return;
    }
    state.drag = { type: state.mode, start: p, rect: { x: p.x, y: p.y, w: 0, h: 0 } };
  });

  source.addEventListener("pointermove", (e) => {
    if (!state.drag) return;
    if (state.drag.type === "pan") {
      state.view.x = Math.round(state.drag.vx + (e.clientX - state.drag.x));
      state.view.y = Math.round(state.drag.vy + (e.clientY - state.drag.y));
      drawSource();
      return;
    }
    const p = worldFromEvent(e);
    state.drag.rect = normRect(state.drag.start, p);
    drawSource();
  });

  function endDrag() {
    if (!state.drag) return;
    if (state.drag.rect && state.drag.type !== "pan") {
      applyMeasure(state.drag.rect);
      scheduleRebuild();
    }
    state.drag = null;
    source.classList.remove("panning");
    drawSource();
  }

  source.addEventListener("pointerup", endDrag);
  source.addEventListener("pointercancel", endDrag);

  function setToolMode(mode) {
    state.mode = mode;
    document.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
    const drop = $("paletteDropBtn");
    if (drop) drop.classList.toggle("active", mode === "palettePick");
    source.classList.toggle("pan", mode === "pan");
    source.classList.toggle("eyedrop", mode === "eyedrop" || mode === "palettePick");
    out1.classList.toggle("picking", mode === "palettePick");
    outZ.classList.toggle("picking", mode === "palettePick");
  }

  document.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setToolMode(btn.dataset.mode));
  });

  document.querySelectorAll("[data-zoom]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.resultZoom = parseInt(btn.dataset.zoom, 10);
      document.querySelectorAll("[data-zoom]").forEach((b) => b.classList.toggle("active", b === btn));
      paintResult();
    });
  });

  function bindNum(id, rangeId, key, { lockSquare } = {}) {
    const apply = (v) => {
      const n = parseFloat(v);
      if (!Number.isFinite(n)) return;
      state[key] = n;
      if (lockSquare && state.square && key === "cellW") state.cellH = n;
      if (lockSquare && state.square && key === "cellH") state.cellW = n;
      syncInputs();
      scheduleRebuild();
      drawSource();
    };
    $(id).addEventListener("change", () => pushHistory());
    $(id).addEventListener("input", (e) => apply(e.target.value));
    if (rangeId) {
      $(rangeId).addEventListener("change", pushHistory);
      $(rangeId).addEventListener("input", (e) => apply(e.target.value));
    }
  }

  bindNum("cellW", "cellWRange", "cellW", { lockSquare: true });
  bindNum("cellH", "cellHRange", "cellH", { lockSquare: true });
  bindNum("offX", "offXRange", "offsetX");
  bindNum("offY", "offYRange", "offsetY");
  bindNum("inset", "insetRange", "inset");

  $("square").addEventListener("change", (e) => {
    state.square = e.target.checked;
    if (state.square) {
      state.cellH = state.cellW;
      syncInputs();
      scheduleRebuild();
      drawSource();
    }
    pushHistory();
  });

  $("showGrid").addEventListener("change", (e) => {
    state.showGrid = e.target.checked;
    drawSource();
  });

  $("autoBtn").addEventListener("click", autoDetect);
  $("cropBgBtn").addEventListener("click", cropEmpty);
  $("bgSwatch").addEventListener("click", () => {
    const btn = document.querySelector('[data-mode="eyedrop"]');
    if (btn) btn.click();
  });
  $("fitBtn").addEventListener("click", applyTargetSize);
  $("roundCellBtn").addEventListener("click", () => {
    state.cellW = Math.max(1, Math.round(state.cellW));
    state.cellH = state.square ? state.cellW : Math.max(1, Math.round(state.cellH));
    state.offsetX = Math.round(state.offsetX) % state.cellW;
    state.offsetY = Math.round(state.offsetY) % state.cellH;
    syncInputs();
    scheduleRebuild();
    drawSource();
    pushHistory();
  });

  const drop = $("drop");
  drop.addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", (e) => {
    addFiles(e.target.files);
  });

  ["dragenter", "dragover"].forEach((ev) => {
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.add("drag");
    });
  });
  ["dragleave", "drop"].forEach((ev) => {
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.remove("drag");
    });
  });
  drop.addEventListener("drop", (e) => {
    addFiles(e.dataTransfer.files);
  });

  let dragDepth = 0;
  function showDropOverlay(on) {
    const el = $("dropOverlay");
    if (el) el.hidden = !on;
  }
  function isImageName(name) {
    return /\.(png|jpe?g|gif|webp|bmp)$/i.test(name || "");
  }
  window.addEventListener("dragenter", (e) => {
    if (!e.dataTransfer || ![...e.dataTransfer.types].includes("Files")) return;
    dragDepth += 1;
    showDropOverlay(true);
  });
  window.addEventListener("dragover", (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) showDropOverlay(false);
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    showDropOverlay(false);
    addFiles(e.dataTransfer && e.dataTransfer.files);
  });

  let lastDropAt = 0;
  function takeDrop() {
    const now = Date.now();
    if (now - lastDropAt < 500) return false;
    lastDropAt = now;
    return true;
  }

  function addFiles(list) {
    if (!list || !list.length) return;
    const images = [...list].filter((f) => (f.type && f.type.startsWith("image/")) || isImageName(f.name));
    if (!images.length || !takeDrop()) return;
    if (images.length > 1) toast(t("useFolder"));
    state.sourceName = images[0].name || "image.png";
    readFile(images[0]);
  }

  async function openDroppedPath(path) {
    const api = tauri();
    if (!api || !isImageName(path) || !takeDrop()) return;
    const name = path.split(/[\\/]/).pop() || "image.png";
    state.sourceName = name;
    const bytes = new Uint8Array(await api.invoke("read_dropped", { path }));
    const url = URL.createObjectURL(new Blob([bytes]));
    try {
      await setImage(await loadFromUrl(url, false));
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function enableOsDrop() {
    const api = tauri();
    const listen = api && window.__TAURI__.event && window.__TAURI__.event.listen;
    if (!listen) return;
    listen("tauri://drag-enter", () => showDropOverlay(true));
    listen("tauri://drag-over", () => showDropOverlay(true));
    listen("tauri://drag-leave", () => showDropOverlay(false));
    listen("tauri://drag-drop", (event) => {
      showDropOverlay(false);
      const paths = (event.payload && event.payload.paths) || [];
      const images = paths.filter(isImageName);
      if (!images.length) return;
      if (images.length > 1) toast(t("useFolder"));
      openDroppedPath(images[0]).catch((err) => toast(err.message || String(err)));
    });
  }

  function readFile(file) {
    state.sourceName = file.name || state.sourceName || "image.png";
    const url = URL.createObjectURL(file);
    return loadFromUrl(url, false).then((img) => {
      URL.revokeObjectURL(url);
      return setImage(img);
    });
  }

  $("urlBtn").addEventListener("click", async () => {
    const url = $("url").value.trim();
    if (!url) return;
    try {
      state.sourceName = decodeURIComponent(url.split("/").pop().split("?")[0] || "image.png");
      await setImage(await loadFromUrl(url, true));
    } catch (err) {
      setStatus(`<span class="warn">${err.message}. ${t("dropFile")}</span>`);
    }
  });

  window.addEventListener("paste", (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        file && (state.sourceName = file.name || "pasted.png");
        readFile(file);
        return;
      }
    }
  });

  $("demoBtn").addEventListener("click", async () => {
    state.sourceName = "demo.png";
    const url = await PixelDetect.makeDemoUpscaled();
    await setImage(await loadFromUrl(url, false));
  });

  function downloadResult(scale, suffix) {
    if (!state.result) return;
    const src = state.result.imageData;
    const tmp = document.createElement("canvas");
    tmp.width = src.width;
    tmp.height = src.height;
    tmp.getContext("2d").putImageData(src, 0, 0);
    const out = document.createElement("canvas");
    out.width = src.width * scale;
    out.height = src.height * scale;
    const ctx = out.getContext("2d");
    disableSmoothing(ctx);
    ctx.drawImage(tmp, 0, 0, out.width, out.height);
    out.toBlob((blob) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `pixel-1to1_${src.width}x${src.height}${suffix}.png`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
  }

  $("dlBtn").addEventListener("click", () => downloadResult(1, ""));

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function u16(n) {
    return new Uint8Array([n & 255, (n >>> 8) & 255]);
  }

  function u32(n) {
    return new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]);
  }

  function zipStore(files) {
    const chunks = [];
    const centrals = [];
    let offset = 0;
    for (const file of files) {
      const name = new TextEncoder().encode(file.name);
      const data = file.data;
      const crc = crc32(data);
      const local = new Uint8Array(30 + name.length + data.length);
      local.set([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 8, 0, 0, 0, 0, 0, 0], 0);
      local.set(u32(crc), 14);
      local.set(u32(data.length), 18);
      local.set(u32(data.length), 22);
      local.set(u16(name.length), 26);
      local.set(name, 30);
      local.set(data, 30 + name.length);
      chunks.push(local);
      const central = new Uint8Array(46 + name.length);
      central.set([0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0, 8, 0, 0, 0, 0, 0, 0], 0);
      central.set(u32(crc), 16);
      central.set(u32(data.length), 20);
      central.set(u32(data.length), 24);
      central.set(u16(name.length), 28);
      central.set(u32(offset), 42);
      central.set(name, 46);
      centrals.push(central);
      offset += local.length;
    }
    const centerSize = centrals.reduce((s, c) => s + c.length, 0);
    const end = new Uint8Array(22);
    end.set([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0], 0);
    end.set(u16(files.length), 8);
    end.set(u16(files.length), 10);
    end.set(u32(centerSize), 12);
    end.set(u32(offset), 16);
    const total = offset + centerSize + 22;
    const out = new Uint8Array(total);
    let p = 0;
    for (const c of chunks) {
      out.set(c, p);
      p += c.length;
    }
    for (const c of centrals) {
      out.set(c, p);
      p += c.length;
    }
    out.set(end, p);
    return out;
  }

  function resultPng(imageData, scale) {
    const tmp = document.createElement("canvas");
    tmp.width = imageData.width;
    tmp.height = imageData.height;
    tmp.getContext("2d").putImageData(imageData, 0, 0);
    const out = document.createElement("canvas");
    out.width = imageData.width * scale;
    out.height = imageData.height * scale;
    const ctx = out.getContext("2d");
    disableSmoothing(ctx);
    ctx.drawImage(tmp, 0, 0, out.width, out.height);
    return new Promise((resolve) => out.toBlob((blob) => {
      blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)));
    }));
  }

  function saveBlob(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function useManualGrid() {
    const el = $("gridManual");
    return !!(el && el.checked);
  }

  async function packImageData(imageData, base) {
    const data = await resultPng(imageData, 1);
    return [{
      name: `${base}_${imageData.width}x${imageData.height}.png`,
      data,
    }];
  }

  function tauri() {
    return window.__TAURI__ && window.__TAURI__.core ? window.__TAURI__.core : null;
  }

  function joinPath(folder, ...parts) {
    const sep = folder.includes("\\") ? "\\" : "/";
    return [folder.replace(/[\\/]+$/, ""), ...parts].join(sep);
  }

  function stemName(name) {
    return String(name || "image").replace(/\.[^.]+$/, "") || "image";
  }

  function renderFolderList() {
    const root = $("queue");
    if (!root) return;
    root.innerHTML = "";
    const files = state.folderFiles;
    if ($("packQueueBtn")) $("packQueueBtn").disabled = !files.length;
    if ($("showFolderBtn")) $("showFolderBtn").disabled = !state.folder && !state.dirHandle;
    files.forEach((item, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "queue-item" + (i === state.queueIndex ? " active" : "");
      b.textContent = item.name;
      b.addEventListener("click", () => openListed(i, false));
      root.appendChild(b);
    });
    const pathEl = $("folderPath");
    if (pathEl) pathEl.textContent = state.folder || "";
  }

  async function chooseFolder() {
    const api = tauri();
    if (api) {
      const path = await api.invoke("pick_folder");
      if (!path) return false;
      state.folder = path;
      state.dirHandle = null;
      state.folderFiles = await api.invoke("list_images", { folder: path });
      state.queueIndex = -1;
      renderFolderList();
      if (!state.folderFiles.length) toast(t("folderEmpty"));
      return true;
    }
    if (window.showDirectoryPicker) {
      const dir = await window.showDirectoryPicker({ mode: "readwrite" });
      const files = [];
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === "file" && /\.(png|jpe?g|webp|gif|bmp)$/i.test(name)) {
          files.push({ name, handle });
        }
      }
      files.sort((a, b) => a.name.localeCompare(b.name));
      state.dirHandle = dir;
      state.folder = dir.name;
      state.folderFiles = files;
      state.queueIndex = -1;
      renderFolderList();
      if (!files.length) toast(t("folderEmpty"));
      return true;
    }
    toast(t("noFolder"));
    return false;
  }

  async function loadListed(item) {
    if (item.path && tauri()) {
      const bytes = new Uint8Array(await tauri().invoke("read_file", { path: item.path }));
      const url = URL.createObjectURL(new Blob([bytes]));
      try {
        return await loadFromUrl(url, false);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (item.handle) {
      const file = await item.handle.getFile();
      const url = URL.createObjectURL(file);
      try {
        return await loadFromUrl(url, false);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (item.file) return readFile(item.file);
    return null;
  }

  function detectAndBuild(imageData) {
    const manual = useManualGrid();
    const found = manual ? null : PixelDetect.detectGrid(imageData);
    const cellW = manual ? state.cellW : found.cellW;
    const cellH = manual
      ? state.square
        ? state.cellW
        : state.cellH
      : found.square || state.square
        ? found.cellW
        : found.cellH;
    return PixelDetect.reconstruct(imageData, {
      cellW,
      cellH,
      offsetX: manual ? state.offsetX : found.offsetX,
      offsetY: manual ? state.offsetY : found.offsetY,
      inset: state.inset,
      crop: { x: 0, y: 0, w: imageData.width, h: imageData.height },
    });
  }

  async function writeBytes(fileName, bytes) {
    const api = tauri();
    if (api && state.folder && !state.dirHandle) {
      const path = joinPath(state.folder, "pixel-1to1", fileName);
      return api.invoke("write_file", { path, bytes: Array.from(bytes) });
    }
    if (state.dirHandle) {
      const sub = await state.dirHandle.getDirectoryHandle("pixel-1to1", { create: true });
      const handle = await sub.getFileHandle(fileName, { create: true });
      const stream = await handle.createWritable();
      await stream.write(bytes);
      await stream.close();
      return state.folder + "/pixel-1to1/" + fileName;
    }
    saveBlob(new Blob([bytes], { type: "application/octet-stream" }), fileName);
    return fileName;
  }

  async function writeScales(imageData, base) {
    const files = await packImageData(imageData, base);
    const paths = [];
    for (const file of files) paths.push(await writeBytes(file.name, file.data));
    return paths;
  }

  async function openListed(i, andSave) {
    const item = state.folderFiles[i];
    if (!item) return null;
    state.queueIndex = i;
    renderFolderList();
    state.sourceName = item.name;
    const img = await loadListed(item);
    if (!img) return null;
    const canvas = imageToCanvas(img);
    const imageData = canvas.getContext("2d").getImageData(0, 0, img.width, img.height);
    const built = detectAndBuild(imageData);
    await setImage(img, { keepGrid: useManualGrid() });
    if (andSave) {
      const paths = await writeScales(built.imageData, stemName(item.name));
      return paths[paths.length - 1] || "";
    }
    return "";
  }

  async function exportCurrent() {
    if (!state.imageData) return;
    if (!state.folder && !state.dirHandle) {
      const ok = await chooseFolder();
      if (!ok) return;
    }
    rebuild();
    const imageData = state.result && state.result.imageData;
    if (!imageData) return;
    const paths = await writeScales(imageData, stemName(state.sourceName));
    if (!paths.length) return;
    toast(t("savedTo", { path: paths[paths.length - 1] || paths[0] }));
  }

  $("folderBtn").addEventListener("click", () => {
    chooseFolder().catch((err) => toast(err.message || String(err)));
  });

  $("showFolderBtn").addEventListener("click", async () => {
    if (!state.folder) return;
    const api = tauri();
    if (!api) {
      toast(state.folder);
      return;
    }
    try {
      await api.invoke("open_folder", { path: state.folder });
    } catch (err) {
      toast(err.message || String(err));
    }
  });

  $("packQueueBtn").addEventListener("click", async () => {
    if (!state.folderFiles.length) {
      toast(t("folderEmpty"));
      return;
    }
    const btn = $("packQueueBtn");
    btn.disabled = true;
    try {
      let last = "";
      for (let i = 0; i < state.folderFiles.length; i++) {
        const item = state.folderFiles[i];
        toast(t("processing", { n: i + 1, total: state.folderFiles.length, name: item.name }));
        setStatus(t("processing", { n: i + 1, total: state.folderFiles.length, name: item.name }));
        try {
          last = (await openListed(i, true)) || last;
        } catch (err) {
          toast((item.name || "") + " — " + (err.message || err));
        }
        await new Promise((r) => requestAnimationFrame(r));
      }
      const out = state.folder ? joinPath(state.folder, "pixel-1to1") : last;
      toast(t("folderDone", { n: state.folderFiles.length, path: out }));
      setStatus(t("folderDone", { n: state.folderFiles.length, path: out }));
    } catch (err) {
      toast(err.message || String(err));
    } finally {
      btn.disabled = !state.folderFiles.length;
    }
  });

  function renderPalette(imageData) {
    const root = $("palette");
    if (!root) return;
    const colors = PixelDetect.listColors(imageData);
    state.palette = colors;
    root.innerHTML = "";
    if (!colors.length) {
      root.textContent = t("paletteEmpty");
      $("paletteBtn").disabled = true;
      return;
    }
    $("paletteBtn").disabled = false;
    const current = state.picked ? hexColor(state.picked) : "";
    colors.slice(0, 256).forEach((c) => {
      const hex = hexColor([c.r, c.g, c.b]);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swatch" + (hex === current ? " active" : "");
      b.dataset.hex = hex;
      b.innerHTML = `<i style="background:${hex}"></i>`;
      b.addEventListener("click", () => showPicked([c.r, c.g, c.b]));
      root.appendChild(b);
    });
  }

  function showPicked(rgb) {
    state.picked = [rgb[0], rgb[1], rgb[2]];
    const hex = hexColor(state.picked);
    const sw = $("pickedSwatch");
    const label = $("pickedHex");
    const copy = $("copyColorBtn");
    if (sw) sw.style.background = hex;
    if (label) label.textContent = hex;
    if (copy) copy.disabled = false;
    document.querySelectorAll("#palette .swatch").forEach((el) => {
      el.classList.toggle("active", el.dataset.hex === hex);
    });
  }

  function pickPaletteAt(imageData, x, y) {
    if (!imageData) return;
    const px = Math.min(imageData.width - 1, Math.max(0, Math.floor(x)));
    const py = Math.min(imageData.height - 1, Math.max(0, Math.floor(y)));
    const i = (py * imageData.width + px) * 4;
    const d = imageData.data;
    if (d[i + 3] < 8) return;
    showPicked([d[i], d[i + 1], d[i + 2]]);
  }

  function pickPaletteFromCanvas(canvas, event) {
    if (state.mode !== "palettePick") return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((event.clientX - rect.left) * canvas.width) / rect.width;
    const y = ((event.clientY - rect.top) * canvas.height) / rect.height;
    if (canvas === out1 || canvas === outZ) {
      const src = state.result && state.result.imageData;
      if (!src) return;
      const scale = canvas === outZ ? Math.max(1, state.resultZoom) : 1;
      pickPaletteAt(src, x / scale, y / scale);
      return;
    }
  }

  $("paletteDropBtn").addEventListener("click", () => {
    setToolMode(state.mode === "palettePick" ? "pan" : "palettePick");
  });
  $("copyColorBtn").addEventListener("click", async () => {
    if (!state.picked) return;
    const hex = hexColor(state.picked);
    try {
      await navigator.clipboard.writeText(hex);
    } catch (_) {}
    toast(t("copied") + " " + hex);
  });
  [out1, outZ].forEach((canvas) => {
    canvas.addEventListener("pointerdown", (e) => pickPaletteFromCanvas(canvas, e));
  });

  $("paletteBtn").addEventListener("click", async () => {
    if (!state.palette.length) return;
    const lines = ["GIMP Palette", "Name: Pixel 1:1", "Columns: 16", "#"];
    for (const c of state.palette) {
      lines.push(`${String(c.r).padStart(3)} ${String(c.g).padStart(3)} ${String(c.b).padStart(3)} ${hexColor([c.r, c.g, c.b])}`);
    }
    const bytes = new TextEncoder().encode(lines.join("\n"));
    const name = stemName(state.sourceName) + ".gpl";
    let where = name;
    try {
      if (state.folder || state.dirHandle) where = await writeBytes(name, bytes);
      else if (tauri()) {
        where = await tauri().invoke("save_file", { name, bytes: Array.from(bytes) });
        if (!where) return;
      } else {
        saveBlob(new Blob([bytes], { type: "text/plain" }), name);
        where = name;
      }
    } catch (err) {
      toast(err.message || String(err));
      return;
    }
    toast(t("paletteSaved") + " — " + where);
  });

  $("zoomIn").addEventListener("click", () => setViewScale(nextZoom(state.view.scale, 1)));
  $("zoomOut").addEventListener("click", () => setViewScale(nextZoom(state.view.scale, -1)));
  $("zoomFit").addEventListener("click", () => {
    fitView();
    drawSource();
  });
  $("zoom1").addEventListener("click", () => {
    state.view.scale = 1;
    centerView();
    drawSource();
  });

  window.addEventListener("keydown", (e) => {
    const tag = document.activeElement && document.activeElement.tagName;
    const urlField = document.activeElement && document.activeElement.id === "url";
    const undoKey = (e.ctrlKey || e.metaKey) && !e.altKey && e.code === "KeyZ";
    const redoKey = (e.ctrlKey || e.metaKey) && !e.altKey && (e.code === "KeyY" || (e.code === "KeyZ" && e.shiftKey));
    if (undoKey || redoKey) {
      if (urlField) return;
      e.preventDefault();
      e.stopPropagation();
      if (redoKey && !(undoKey && !e.shiftKey)) redo();
      else undo();
      return;
    }
    if (!state.image) return;
    if (tag === "INPUT" || tag === "SELECT") return;
    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      setViewScale(nextZoom(state.view.scale, 1));
      return;
    }
    if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      setViewScale(nextZoom(state.view.scale, -1));
      return;
    }
    if (e.key === "0") {
      e.preventDefault();
      fitView();
      drawSource();
      return;
    }
    if (e.key === "1" && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      state.view.scale = 1;
      centerView();
      drawSource();
      return;
    }
    if (e.key === "ArrowLeft") {
      state.offsetX = round(Math.max(0, state.offsetX - 0.5), 2);
    } else if (e.key === "ArrowRight") {
      state.offsetX = round(state.offsetX + 0.5, 2);
    } else if (e.key === "ArrowUp") {
      state.offsetY = round(Math.max(0, state.offsetY - 0.5), 2);
    } else if (e.key === "ArrowDown") {
      state.offsetY = round(state.offsetY + 0.5, 2);
    } else if (e.key === "[") {
      state.cellW = Math.max(0.5, round(state.cellW - 0.05, 3));
      if (state.square) state.cellH = state.cellW;
    } else if (e.key === "]") {
      state.cellW = round(state.cellW + 0.05, 3);
      if (state.square) state.cellH = state.cellW;
    } else if (e.key === "g" || e.key === "G") {
      state.showGrid = !state.showGrid;
    } else if (e.key === "Enter") {
      rebuild();
    } else {
      return;
    }
    e.preventDefault();
    syncInputs();
    scheduleRebuild();
    drawSource();
    pushHistory();
  }, true);

  $("undoBtn").addEventListener("click", undo);
  $("redoBtn").addEventListener("click", redo);

  window.addEventListener("resize", fitCanvas);

  (function setupResultResize() {
    const handle = $("resultResizer");
    const pane = document.querySelector(".result-pane");
    const key = "pixel11-result-width";
    let drag = null;

    function clampWidth(px) {
      const sidebar = 292;
      const minStage = 220;
      const max = Math.max(260, window.innerWidth - sidebar - minStage);
      return Math.round(Math.min(max, Math.max(240, px)));
    }

    function applyWidth(px) {
      document.documentElement.style.setProperty("--result-w", clampWidth(px) + "px");
      fitCanvas();
    }

    const saved = parseInt(localStorage.getItem(key) || "", 10);
    if (saved) applyWidth(saved);

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      drag = { x: e.clientX, w: pane.getBoundingClientRect().width };
      handle.classList.add("dragging");
      handle.setPointerCapture(e.pointerId);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    });

    handle.addEventListener("pointermove", (e) => {
      if (!drag) return;
      applyWidth(drag.w + (drag.x - e.clientX));
    });

    function endDrag(e) {
      if (!drag) return;
      drag = null;
      handle.classList.remove("dragging");
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      const w = Math.round(pane.getBoundingClientRect().width);
      localStorage.setItem(key, String(w));
      if (e && handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
    }

    handle.addEventListener("pointerup", endDrag);
    handle.addEventListener("pointercancel", endDrag);
    handle.addEventListener("dblclick", () => {
      applyWidth(340);
      localStorage.setItem(key, "340");
    });
  })();

  (function setupPreviewHeight() {
    const handle = $("previewResizer");
    const box = $("preview1");
    const views = document.querySelector(".result-views");
    const key = "pixel11-preview1-height";
    let drag = null;

    function clampHeight(px) {
      const available = views ? views.clientHeight : 0;
      const max = available > 220 ? available - 120 : 640;
      return Math.round(Math.min(max, Math.max(80, px)));
    }

    function applyHeight(px) {
      document.documentElement.style.setProperty("--preview1-h", clampHeight(px) + "px");
    }

    const saved = parseInt(localStorage.getItem(key) || "", 10);
    if (saved) applyHeight(saved);

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      drag = { y: e.clientY, h: box.getBoundingClientRect().height };
      handle.classList.add("dragging");
      handle.setPointerCapture(e.pointerId);
      document.body.style.cursor = "row-resize";
      document.body.style.userSelect = "none";
    });

    handle.addEventListener("pointermove", (e) => {
      if (!drag) return;
      applyHeight(drag.h + (e.clientY - drag.y));
    });

    function endDrag(e) {
      if (!drag) return;
      drag = null;
      handle.classList.remove("dragging");
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      localStorage.setItem(key, String(Math.round(box.getBoundingClientRect().height)));
      if (e && handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
    }

    handle.addEventListener("pointerup", endDrag);
    handle.addEventListener("pointercancel", endDrag);
    handle.addEventListener("dblclick", () => {
      applyHeight(220);
      localStorage.setItem(key, "220");
    });
  })();

  function setupPaneRow(handleId, boxId, otherId, cssVar, storageKey, fallback) {
    const handle = $(handleId);
    const box = $(boxId);
    const other = $(otherId);
    const pane = document.querySelector(".result-pane");
    const views = document.querySelector(".result-views");
    if (!handle || !box || !pane) return;
    let drag = null;

    function maxHeight() {
      const paneR = pane.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(pane).paddingBottom) || 0;
      const boxH = box.getBoundingClientRect().height;
      const edge = (other || box).getBoundingClientRect().bottom;
      const overflow = Math.max(0, edge - (paneR.bottom - pad));
      const spare = Math.max(0, views.getBoundingClientRect().height - 48);
      return Math.max(0, Math.round(boxH + spare - overflow));
    }

    function clampHeight(px) {
      return Math.round(Math.min(maxHeight(), Math.max(0, px)));
    }

    function applyHeight(px) {
      document.documentElement.style.setProperty(cssVar, clampHeight(px) + "px");
    }

    const saved = parseInt(localStorage.getItem(storageKey) || "", 10);
    if (saved) applyHeight(saved);

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      drag = { y: e.clientY, h: box.getBoundingClientRect().height };
      handle.classList.add("dragging");
      handle.setPointerCapture(e.pointerId);
      document.body.style.cursor = "row-resize";
      document.body.style.userSelect = "none";
    });

    handle.addEventListener("pointermove", (e) => {
      if (!drag) return;
      applyHeight(drag.h - (e.clientY - drag.y));
    });

    function endDrag(e) {
      if (!drag) return;
      drag = null;
      handle.classList.remove("dragging");
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      localStorage.setItem(storageKey, String(Math.round(box.getBoundingClientRect().height)));
      if (e && handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
    }

    handle.addEventListener("pointerup", endDrag);
    handle.addEventListener("pointercancel", endDrag);
    handle.addEventListener("dblclick", () => {
      applyHeight(fallback);
      localStorage.setItem(storageKey, String(fallback));
    });
  }

  setupPaneRow("paletteResizer", "paletteBox", null, "--palette-h", "pixel11-palette-h5", 220);

  function fillLangGrid(root, onPick) {
    root.innerHTML = "";
    PixelI18n.LANGS.forEach((lang) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lang-chip" + (lang.id === PixelI18n.current() ? " active" : "");
      b.textContent = lang.label;
      b.addEventListener("click", () => onPick(lang.id));
      root.appendChild(b);
    });
  }

  function refreshLangChips() {
    document.querySelectorAll(".lang-grid").forEach((grid) => {
      grid.querySelectorAll(".lang-chip").forEach((chip, i) => {
        chip.classList.toggle("active", PixelI18n.LANGS[i] && PixelI18n.LANGS[i].id === PixelI18n.current());
      });
    });
  }

  function chooseLang(id) {
    PixelI18n.set(id);
    $("langOverlay").hidden = true;
    $("langPop").hidden = true;
    refreshLangChips();
    if (!state.image) setStatus(t("noImage"));
    else if (state.result) rebuild();
    else autoDetect();
  }

  fillLangGrid($("langGridFirst"), chooseLang);
  fillLangGrid($("langGridPop"), chooseLang);

  $("langBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    $("langPop").hidden = !$("langPop").hidden;
  });
  document.addEventListener("click", (e) => {
    const wrap = document.querySelector(".lang-wrap");
    if (wrap && !wrap.contains(e.target)) $("langPop").hidden = true;
  });

  const savedLang = PixelI18n.saved();
  if (savedLang) {
    PixelI18n.set(savedLang);
    $("langOverlay").hidden = true;
  } else {
    PixelI18n.set("en", false);
    $("langOverlay").hidden = false;
  }
  if (!state.image) setStatus(t("noImage"));

  enableOsDrop();
  fitCanvas();
  updateZoomLabel();
})();
