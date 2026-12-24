(() => {
  /* =========================================================
     LIVE ASCII VIDEO PARTICLE PORTRAIT ENGINE
     ========================================================= */
  const video = document.getElementById("sourceVideo");
  const fallbackPhoto = document.getElementById("fallbackPhoto");
  const canvas = document.getElementById("asciiCanvas");
  const ctx = canvas.getContext("2d");
  const asciiFallback = document.getElementById("asciiFallback");
  const fallbackVideo = document.getElementById("fallbackVideo");
  const replayScatterBtn = document.getElementById("replayScatterBtn");
  const toggleVideoBtn = document.getElementById("toggleVideoBtn");

  // Offscreen sampling canvas
  const sampleCanvas = document.createElement("canvas");
  const sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });

  const ASCII_CHARS = " .,:;-=+*#%@";

  // Precompute tone lookup table (lifted midtones + contrast + brightness) for 60fps clarity
  const TONE_LUT = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const gamma = Math.pow(v / 255, 0.9) * 255;
    TONE_LUT[v] = Math.max(0, Math.min(255, Math.round(((gamma - 128) * 1.24 + 128) * 1.12)));
  }

  let cw = 0;
  let ch = 0;
  let cols = 0;
  let rows = 0;
  let cellW = 7;
  let cellH = 8.5;
  let offsetX = 0;
  let offsetY = 0;
  let totalW = 0;
  let totalH = 0;
  let bgVignette = null;
  let particles = [];
  let burstStart = performance.now();
  let hasDrawnFrame = false;
  let userPaused = false;
  let pointer = { x: -9999, y: -9999, active: false };
  let engineStarted = false;
  let taintedFallback = false;
  let lastFrameTime = 0;
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 480;
  const pointerTarget = { x: 0, y: 0 };
  let eyeLookX = 0;
  let eyeLookY = 0;

  function setupGrid() {
    const dpr = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    cw = window.innerWidth;
    ch = window.innerHeight;
    canvas.width = Math.floor(cw * dpr);
    canvas.height = Math.floor(ch * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Media aspect ratio (portrait video ~ 9:16)
    const vw = (video && video.videoWidth) || (fallbackPhoto && fallbackPhoto.naturalWidth) || 540;
    const vh = (video && video.videoHeight) || (fallbackPhoto && fallbackPhoto.naturalHeight) || 960;
    const mediaAspect = vw / vh;

    // Fit portrait nicely below caption and above controls
    const availH = Math.max(320, ch - 140);
    const availW = cw * 0.94;
    let drawH = availH;
    let drawW = drawH * mediaAspect;
    if (drawW > availW) {
      drawW = availW;
      drawH = drawW / mediaAspect;
    }

    // Fine cell pitch for sharp facial details on mobile & laptop
    cellW = isMobile ? 6.2 : cw < 960 ? 4.5 : 5;
    cellH = cellW * 1.22;

    cols = Math.max(44, Math.floor(drawW / cellW));
    rows = Math.max(54, Math.floor(drawH / cellH));
    if (isMobile) {
      cols = Math.min(cols, 72);
      rows = Math.min(rows, 112);
    }

    sampleCanvas.width = cols;
    sampleCanvas.height = rows;

    totalW = cols * cellW;
    totalH = rows * cellH;
    offsetX = (cw - totalW) * 0.5;
    offsetY = Math.max(96, (ch - totalH) * 0.54);

    // Precompute normalized elliptical edge vignette for subtle photo layer
    bgVignette = ctx.createRadialGradient(0, 0, 0.35, 0, 0, 1);
    bgVignette.addColorStop(0, "rgba(0,0,0,0)");
    bgVignette.addColorStop(0.68, "rgba(0,0,0,0.48)");
    bgVignette.addColorStop(1, "rgba(0,0,0,1)");

    buildParticles();
  }

  function buildParticles() {
    const centerX = cw * 0.5;
    const centerY = ch * 0.52;
    particles = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tx = offsetX + c * cellW;
        const ty = offsetY + r * cellH;
        const angle = Math.random() * Math.PI * 2;
        const radius = 14 + Math.random() * Math.min(cw, ch) * 0.34;
        const sx = centerX + Math.cos(angle) * radius;
        const sy = centerY + Math.sin(angle) * radius;

        particles.push({
          c,
          r,
          tx,
          ty,
          px: sx,
          py: sy,
          sx,
          sy,
          vx: 0,
          vy: 0,
          delay: Math.random() * 0.36,
          phase: Math.random() * Math.PI * 2
        });
      }
    }
    burstStart = performance.now();
    hasDrawnFrame = false;
  }

  function triggerBurst() {
    const centerX = cw * 0.5;
    const centerY = ch * 0.52;
    for (const p of particles) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 10 + Math.random() * Math.min(cw, ch) * 0.36;
      p.sx = centerX + Math.cos(angle) * radius;
      p.sy = centerY + Math.sin(angle) * radius;
      p.px = p.sx;
      p.py = p.sy;
      p.vx = 0;
      p.vy = 0;
      p.delay = Math.random() * 0.38;
    }
    burstStart = performance.now();
    hasDrawnFrame = true;
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function drawAsciiFrame(now) {
    if (taintedFallback) return;
    const frameInterval = isMobile ? 1000 / 30 : 1000 / 60;
    if (now - lastFrameTime < frameInterval) {
      requestAnimationFrame(drawAsciiFrame);
      return;
    }
    lastFrameTime = now;

    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, cw, ch);

    const videoReady = Boolean(video && video.readyState >= 2 && video.videoWidth > 0);
    const photoReady = Boolean(fallbackPhoto && fallbackPhoto.complete && fallbackPhoto.naturalWidth > 0);
    const media = videoReady ? video : photoReady ? fallbackPhoto : null;

    if (!media) {
      requestAnimationFrame(drawAsciiFrame);
      return;
    }

    let pixels;
    try {
      sampleCtx.drawImage(media, 0, 0, cols, rows);
      pixels = sampleCtx.getImageData(0, 0, cols, rows).data;
    } catch (err) {
      if (err && err.name === "SecurityError") {
        // Browser blocked canvas pixel read on file:// protocol — activate visual fallback
        taintedFallback = true;
        canvas.style.display = "none";
        if (asciiFallback) {
          asciiFallback.hidden = false;
          if (fallbackVideo) fallbackVideo.play().catch(() => {});
        }
        return;
      }
      requestAnimationFrame(drawAsciiFrame);
      return;
    }

    if (!hasDrawnFrame) {
      burstStart = now;
      hasDrawnFrame = true;
    }

    const elapsed = (now - burstStart) / 1000;
    const t = now * 0.0018;
    const targetLookX = pointer.active ? ((pointer.x / cw) * 2 - 1) : 0;
    const targetLookY = pointer.active ? ((pointer.y / ch) * 2 - 1) : 0;
    eyeLookX += (targetLookX - eyeLookX) * 0.12;
    eyeLookY += (targetLookY - eyeLookY) * 0.12;

    // Subtle feathered photo underglow so face & details read clearly under ASCII particles
    const bgAlpha = 0.2 * easeOutCubic(Math.max(0, Math.min(1, elapsed / 1.5)));
    if (bgAlpha > 0.005) {
      ctx.save();
      ctx.globalAlpha = bgAlpha;
      ctx.drawImage(media, offsetX, offsetY, totalW, totalH);
      ctx.restore();

      if (bgVignette) {
        ctx.save();
        ctx.translate(offsetX + totalW * 0.5, offsetY + totalH * 0.5);
        ctx.scale(totalW * 0.52, totalH * 0.52);
        ctx.fillStyle = bgVignette;
        ctx.fillRect(-1.05, -1.05, 2.1, 2.1);
        ctx.restore();
      }
    }

    const fontSize = Math.max(6, Math.round(cellH * 1.06));
    ctx.font = `700 ${fontSize}px "JetBrains Mono", monospace`;
    ctx.textBaseline = "top";

    const halfCols = cols * 0.5;
    const centerRow = rows * 0.56;
    const halfRows = rows * 0.5;

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const idx = (p.r * cols + p.c) * 4;
      const rawR = pixels[idx];
      const rawG = pixels[idx + 1];
      const rawB = pixels[idx + 2];

      const rawMax = Math.max(rawR, rawG, rawB);
      const rawMin = Math.min(rawR, rawG, rawB);
      const sat = rawMax > 0 ? (rawMax - rawMin) / rawMax : 0;
      const rawLum = 0.299 * rawR + 0.587 * rawG + 0.114 * rawB;

      let r = TONE_LUT[rawR];
      let g = TONE_LUT[rawG];
      let b = TONE_LUT[rawB];

      // Gentle outer vignette while keeping the face & subject bright
      const nx = (p.c - halfCols) / halfCols;
      const ny = (p.r - centerRow) / halfRows;
      const edgeDist = Math.sqrt(nx * nx * 1.05 + ny * ny * 0.85);
      let mask = Math.max(0.45, 1 - Math.max(0, edgeDist - 0.78) * 0.65);

      if (ny < -0.35 && sat < 0.16 && rawLum > 180) {
        mask *= 0.75;
      }

      r = Math.round(r * mask);
      g = Math.round(g * mask);
      b = Math.round(b * mask);

      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < 8) continue;

      const charIndex = Math.min(
        ASCII_CHARS.length - 1,
        Math.max(1, Math.floor((lum / 235) * (ASCII_CHARS.length - 1)))
      );
      const chGlyph = ASCII_CHARS[charIndex];

      // Convergence from scattered burst to portrait target
      const localProgress = Math.max(0, Math.min(1, (elapsed - p.delay) / 1.45));
      const eased = easeOutCubic(localProgress);

      // Gentle hair/edge shimmer once assembled
      const shimmer = localProgress >= 1 ? Math.sin(t + p.phase) * 0.5 : 0;
      let goalX = p.sx + (p.tx - p.sx) * eased + shimmer;
      let goalY = p.sy + (p.ty - p.sy) * eased;

      // Move the eye-region pixels toward the pointer for a gaze-follow effect.
      const px = p.c / Math.max(1, cols - 1);
      const py = p.r / Math.max(1, rows - 1);
      const leftEye = ((px - 0.43) / 0.095) ** 2 + ((py - 0.43) / 0.085) ** 2 < 1;
      const rightEye = ((px - 0.61) / 0.095) ** 2 + ((py - 0.43) / 0.085) ** 2 < 1;
      if (leftEye || rightEye) {
        goalX += eyeLookX * (isMobile ? 2.2 : 4.5);
        goalY += eyeLookY * (isMobile ? 1.8 : 3.2);
      }

      // Interactive pointer/touch shatter physics
      if (pointer.active && localProgress > 0.75) {
        const dx = p.px - pointer.x;
        const dy = p.py - pointer.y;
        const distSq = dx * dx + dy * dy;
        const maxR = 76;
        if (distSq < maxR * maxR && distSq > 1) {
          const dist = Math.sqrt(distSq);
          const force = (1 - dist / maxR) * 14;
          p.vx += (dx / dist) * force;
          p.vy += (dy / dist) * force;
        }
      }

      p.vx *= 0.84;
      p.vy *= 0.84;
      p.px += (goalX - p.px) * 0.24 + p.vx;
      p.py += (goalY - p.py) * 0.24 + p.vy;

      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillText(chGlyph, p.px, p.py);
    }

    requestAnimationFrame(drawAsciiFrame);
  }

  function ensureVideoPlaying() {
    if (!video || userPaused) return;
    if (video.paused) {
      video.play().catch(() => {});
    }
  }

  function syncPlayButton() {
    if (!toggleVideoBtn) return;
    const targetVid = taintedFallback && fallbackVideo ? fallbackVideo : video;
    toggleVideoBtn.textContent = targetVid && targetVid.paused ? "▶ Play" : "❚❚ Pause";
  }

  function startAsciiScene() {
    if (engineStarted) return;
    engineStarted = true;
    setupGrid();
    ensureVideoPlaying();
    requestAnimationFrame(drawAsciiFrame);
  }

  startAsciiScene();

  window.addEventListener("resize", () => {
    if (engineStarted && !taintedFallback) setupGrid();
  });
  document.addEventListener("visibilitychange", () => {
    if (!video || taintedFallback) return;
    if (document.hidden) {
      video.pause();
    } else if (!userPaused) {
      ensureVideoPlaying();
    }
  });
  if (video) {
    video.addEventListener("loadedmetadata", () => {
      if (engineStarted && !taintedFallback) setupGrid();
    });
    video.addEventListener("loadeddata", ensureVideoPlaying);
    video.addEventListener("canplay", ensureVideoPlaying);
    video.addEventListener("play", syncPlayButton);
    video.addEventListener("pause", syncPlayButton);
  }
  if (fallbackPhoto) {
    fallbackPhoto.addEventListener("load", () => {
      if (engineStarted && !taintedFallback) setupGrid();
    });
  }

  if (replayScatterBtn) {
    replayScatterBtn.addEventListener("click", () => {
      if (!taintedFallback) triggerBurst();
    });
  }

  if (toggleVideoBtn) {
    toggleVideoBtn.addEventListener("click", () => {
      const targetVid = taintedFallback && fallbackVideo ? fallbackVideo : video;
      if (targetVid.paused) {
        userPaused = false;
        targetVid.play().catch(() => {});
        toggleVideoBtn.textContent = "❚❚ Pause";
      } else {
        userPaused = true;
        targetVid.pause();
        toggleVideoBtn.textContent = "▶ Play";
      }
    });
  }

  // Pointer & touch shatter interactions
  canvas.addEventListener("pointerdown", ensureVideoPlaying);
  canvas.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = e.clientX - rect.left;
    pointer.y = e.clientY - rect.top;
    pointer.active = true;
  });
  canvas.addEventListener("pointerleave", () => {
    pointer.active = false;
  });
})();
