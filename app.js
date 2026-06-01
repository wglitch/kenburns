const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);

const state = {
  slides: [],
  order: [],
  orderIndex: -1,
  active: 0,
  autoPlaying: true,
  duration: 9000,
  timer: 0,
  uiTimer: 0,
  detector: null,
  requestId: 0,
};

const els = {
  stage: document.querySelector("#stage"),
  slideA: document.querySelector("#slideA"),
  slideB: document.querySelector("#slideB"),
  emptyState: document.querySelector("#emptyState"),
  fileInput: document.querySelector("#fileInput"),
  folderInput: document.querySelector("#folderInput"),
  prevButton: document.querySelector("#prevButton"),
  nextButton: document.querySelector("#nextButton"),
  fullscreenButton: document.querySelector("#fullscreenButton"),
};

const slideEls = [els.slideA, els.slideB];
const contexts = slideEls.map((canvas) => canvas.getContext("2d"));

initFaceDetector();
bindEvents();

function bindEvents() {
  els.fileInput.addEventListener("change", () => loadFiles(els.fileInput.files));
  els.folderInput.addEventListener("change", () => loadFiles(els.folderInput.files));
  els.prevButton.addEventListener("click", previousSlide);
  els.nextButton.addEventListener("click", () => nextSlide());
  els.fullscreenButton.addEventListener("click", toggleFullscreen);
  els.stage.addEventListener("mousemove", handlePointerMove);
  els.stage.addEventListener("click", showUiBriefly);
  els.stage.addEventListener("touchstart", showUiBriefly, { passive: true });
  els.stage.addEventListener("mouseleave", hideUi);
  window.addEventListener("resize", redrawCanvases);
  document.addEventListener("keydown", handleKeydown);
  document.addEventListener("fullscreenchange", updateFullscreenButton);
  resizeCanvases();
}

function initFaceDetector() {
  if ("FaceDetector" in window) {
    try {
      state.detector = new FaceDetector({ fastMode: true, maxDetectedFaces: 8 });
    } catch {
      state.detector = null;
    }
  }
}

function loadFiles(fileList) {
  const files = [...fileList]
    .filter((file) => imageTypes.has(file.type) || /\.(avif|gif|jpe?g|png|webp)$/i.test(file.name))
    .sort((a, b) => a.name.localeCompare(b.name, "sv"));

  if (!files.length) return;

  clearTimeout(state.timer);
  state.slides.forEach((slide) => URL.revokeObjectURL(slide.url));
  state.slides = files.map((file) => ({
    file,
    name: cleanName(file.webkitRelativePath || file.name),
    url: URL.createObjectURL(file),
    focus: null,
  }));
  state.order = shuffleIndexes(state.slides.length);
  state.orderIndex = -1;
  state.autoPlaying = true;
  state.active = 0;

  slideEls.forEach((img) => {
    img.classList.remove("visible", "animate");
  });

  els.emptyState.classList.add("hidden");
  showUiBriefly();
  nextSlide(true);
}

async function showSlide(index, immediate = false) {
  if (!state.slides[index]) return;

  const requestId = ++state.requestId;
  const incoming = slideEls[state.active];
  const outgoing = slideEls[1 - state.active];
  const slide = state.slides[index];
  const timing = createSlideTiming();

  incoming.classList.remove("visible", "animate");
  const image = await loadImage(slide.url);
  const focus = await getFocusPoint(slide, image);
  if (requestId !== state.requestId) return;

  drawStaticCanvas(incoming, image, focus);
  applyMotion(incoming, focus, image, timing);
  state.duration = timing.duration;
  incoming.style.animationDuration = `${timing.duration + 1800}ms`;
  incoming.classList.add("animate");

  if (immediate) {
    incoming.style.transitionDuration = "0ms";
    requestAnimationFrame(() => {
      incoming.classList.add("visible");
      requestAnimationFrame(() => {
        incoming.style.transitionDuration = "";
      });
    });
  } else {
    incoming.classList.add("visible");
  }

  outgoing.classList.remove("visible");
  window.setTimeout(() => outgoing.classList.remove("animate"), 1700);
  state.active = 1 - state.active;
  scheduleNext();
}

function nextSlide(immediate = false) {
  if (!state.slides.length) return;

  state.autoPlaying = true;
  state.orderIndex += 1;
  if (state.orderIndex >= state.order.length) {
    state.order = shuffleIndexes(state.slides.length, state.order[state.order.length - 1]);
    state.orderIndex = 0;
  }
  showSlide(state.order[state.orderIndex], immediate);
}

function previousSlide() {
  if (!state.slides.length) return;

  state.autoPlaying = false;
  clearTimeout(state.timer);
  state.orderIndex -= 1;
  if (state.orderIndex < 0) {
    state.orderIndex = state.order.length - 1;
  }
  showSlide(state.order[state.orderIndex]);
}

function scheduleNext() {
  clearTimeout(state.timer);
  if (!state.autoPlaying || state.slides.length < 2) return;
  state.timer = window.setTimeout(nextSlide, state.duration);
}

async function toggleFullscreen() {
  if (!document.fullscreenElement) {
    await els.stage.requestFullscreen?.();
  } else {
    await document.exitFullscreen?.();
  }
}

function updateFullscreenButton() {
  els.fullscreenButton.textContent = document.fullscreenElement ? "Stäng helskärm" : "Helskärm";
}

function handleKeydown(event) {
  if (event.key === "ArrowRight") nextSlide();
  if (event.key === "ArrowLeft") previousSlide();
  if (event.key === " ") {
    event.preventDefault();
    showUiBriefly();
  }
  if (event.key.toLowerCase() === "f") toggleFullscreen();
  showUiBriefly();
}

function handlePointerMove(event) {
  const revealZone = Math.max(150, window.innerHeight * 0.18);
  if (window.innerHeight - event.clientY <= revealZone) {
    showUiBriefly();
  }
}

function showUiBriefly() {
  els.stage.classList.add("show-ui");
  clearTimeout(state.uiTimer);
  state.uiTimer = window.setTimeout(() => {
    if (state.slides.length) els.stage.classList.remove("show-ui");
  }, 2600);
}

function hideUi() {
  clearTimeout(state.uiTimer);
  if (state.slides.length) {
    els.stage.classList.remove("show-ui");
  }
}

async function getFocusPoint(slide, img) {
  if (slide.focus) return slide.focus;

  const portrait = img.naturalHeight > img.naturalWidth * 1.18;
  const fallback = { x: 0.5, y: portrait ? 0.42 : 0.48, face: false };
  if (!state.detector) {
    slide.focus = fallback;
    return slide.focus;
  }

  try {
    const faces = await state.detector.detect(img);
    if (!faces.length) {
      slide.focus = fallback;
      return slide.focus;
    }

    const box = combinedFaceBox(faces);
    slide.focus = {
      x: clamp((box.x + box.width / 2) / img.naturalWidth, portrait ? 0.32 : 0.26, portrait ? 0.68 : 0.74),
      y: clamp((box.y + box.height * 0.44) / img.naturalHeight, portrait ? 0.2 : 0.22, portrait ? 0.62 : 0.68),
      face: true,
    };
  } catch {
    slide.focus = fallback;
  }

  return slide.focus;
}

function combinedFaceBox(faces) {
  return faces.reduce((box, face) => {
    const source = face.boundingBox;
    const x1 = Math.min(box.x, source.x);
    const y1 = Math.min(box.y, source.y);
    const x2 = Math.max(box.x + box.width, source.x + source.width);
    const y2 = Math.max(box.y + box.height, source.y + source.height);
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  }, faces[0].boundingBox);
}

function createSlideTiming() {
  const duration = randomBetween(8500, 11000);
  return {
    duration,
    motion: randomBetween(0.9, 1.08) * (duration / 10000),
  };
}

function applyMotion(canvas, focus, image, timing) {
  const portrait = image.naturalHeight > image.naturalWidth * 1.18;
  const hasFace = Boolean(focus.face);
  const span = (portrait ? 0.038 : hasFace ? 0.088 : 0.118) * timing.motion;
  const zoomSpan = (portrait ? 0.056 : hasFace ? 0.068 : 0.058) * timing.motion;
  const baseScale = portrait ? 1.012 : 1.02;
  const zoomIn = Math.random() > 0.38;
  const driftX = clamp((0.5 - focus.x) * (portrait ? 2.1 : hasFace ? 3.8 : 3.2), -1, 1) * span;
  const driftY = clamp((0.5 - focus.y) * (portrait ? 1.8 : hasFace ? 3.0 : 2.4), -1, 1) * span;
  const wanderX = (Math.random() - 0.5) * span * (portrait ? 0.45 : hasFace ? 1.2 : 2.0);
  const wanderY = (Math.random() - 0.5) * span * (portrait ? 0.36 : hasFace ? 0.8 : 1.25);
  const fromX = driftX - wanderX;
  const fromY = driftY - wanderY;
  const toX = driftX + wanderX;
  const toY = driftY + wanderY;
  const panFactor = portrait ? 14 : hasFace ? 34 : 46;

  canvas.style.setProperty("--from-scale", zoomIn ? baseScale : baseScale + zoomSpan);
  canvas.style.setProperty("--to-scale", zoomIn ? baseScale + zoomSpan : baseScale);
  canvas.style.setProperty("--from-x", `${(zoomIn ? fromX : toX) * panFactor}%`);
  canvas.style.setProperty("--from-y", `${(zoomIn ? fromY : toY) * panFactor}%`);
  canvas.style.setProperty("--to-x", `${(zoomIn ? toX : fromX) * panFactor}%`);
  canvas.style.setProperty("--to-y", `${(zoomIn ? toY : fromY) * panFactor}%`);
}

function resizeCanvases() {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  slideEls.forEach((canvas) => {
    const width = Math.max(1, Math.round(window.innerWidth * ratio));
    const height = Math.max(1, Math.round(window.innerHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    canvas.style.width = `${window.innerWidth}px`;
    canvas.style.height = `${window.innerHeight}px`;
  });
}

function redrawCanvases() {
  resizeCanvases();
  slideEls.forEach((canvas) => {
    if (canvas.renderImage && canvas.renderFocus) {
      drawStaticCanvas(canvas, canvas.renderImage, canvas.renderFocus);
    }
  });
}

function drawStaticCanvas(canvas, image, focus) {
  const ctx = contexts[slideEls.indexOf(canvas)];
  if (!ctx) return;

  const width = canvas.width;
  const height = canvas.height;
  const portrait = image.naturalHeight > image.naturalWidth * 1.18;
  const cover = Math.max(width / image.naturalWidth, height / image.naturalHeight) * (portrait ? 1.045 : 1.08);
  const drawWidth = Math.ceil(image.naturalWidth * cover) + 4;
  const drawHeight = Math.ceil(image.naturalHeight * cover) + 4;
  const focusX = focus.x * drawWidth;
  const focusY = focus.y * drawHeight;
  const maxX = 2;
  const minX = width - drawWidth - 2;
  const maxY = 2;
  const minY = height - drawHeight - 2;
  const x = clamp(width * 0.5 - focusX, minX, maxX);
  const y = clamp(height * 0.5 - focusY, minY, maxY);

  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, Math.floor(x), Math.floor(y), drawWidth, drawHeight);
  canvas.renderImage = image;
  canvas.renderFocus = focus;
}

function loadImage(url) {
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(image);
    image.src = url;
  });
}

function shuffleIndexes(length, avoidFirst = -1) {
  const indexes = Array.from({ length }, (_, index) => index);
  for (let index = indexes.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [indexes[index], indexes[swapIndex]] = [indexes[swapIndex], indexes[index]];
  }
  if (indexes.length > 1 && indexes[0] === avoidFirst) {
    [indexes[0], indexes[1]] = [indexes[1], indexes[0]];
  }
  return indexes;
}

function cleanName(name) {
  return name.split(/[\\/]/).pop();
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}
