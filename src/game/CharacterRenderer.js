const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const lerp = (a, b, t) => a + (b - a) * t;

const smoothstep = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const TAU = Math.PI * 2;

function drawRitualFrame(ctx, x, y, w, h, notch) {
  const n = notch;
  ctx.beginPath();
  ctx.moveTo(x + n, y);
  ctx.lineTo(x + w - n, y);
  ctx.lineTo(x + w, y + n);
  ctx.lineTo(x + w, y + h - n);
  ctx.lineTo(x + w - n, y + h);
  ctx.lineTo(x + n, y + h);
  ctx.lineTo(x, y + h - n);
  ctx.lineTo(x, y + n);
  ctx.closePath();
}

function strokeNeon(ctx, width, alphaMain) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  ctx.strokeStyle = `rgba(255, 27, 45, ${Math.max(0, alphaMain * 0.22).toFixed(3)})`;
  ctx.lineWidth = width * 3;
  ctx.stroke();

  ctx.strokeStyle = `rgba(255, 27, 45, ${alphaMain.toFixed(3)})`;
  ctx.lineWidth = width;
  ctx.stroke();

  ctx.restore();
}

function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function ensureReceiptPattern(renderer) {
  if (renderer._receiptLines && renderer._receiptCrinkles) {
    return;
  }

  // Fixed "receipt text" so it feels like an object, not random noise each frame.
  renderer._receiptLines = [
    'SUPERMARKET / КАСА 3',
    '--------------------',
    'МОЛОКО 1Л      1 x 42',
    'ХЛIБ          2 x 15',
    'СИР          1 x 89',
    'ТОМАТИ       1 x 33',
    'ЧАЙ          1 x 57',
    '--------------------',
    'СУМА              251',
    'КАРТА **** 2468',
    'ДЯКУЄМО!',
  ];

  const rand = lcg(0x51a7d00d);
  renderer._receiptCrinkles = [];
  for (let i = 0; i < 22; i += 1) {
    const x = (rand() * 2 - 1) * 80;
    const y = (rand() * 2 - 1) * 160;
    const len = 18 + rand() * 48;
    const a = rand() * TAU;
    renderer._receiptCrinkles.push({
      x1: x,
      y1: y,
      x2: x + Math.cos(a) * len,
      y2: y + Math.sin(a) * len,
      w: 0.8 + rand() * 1.6,
      alpha: 0.08 + rand() * 0.18,
    });
  }
}

function ensureBurstBits(renderer, seed) {
  if (renderer._burstBitsSeed === seed && renderer._burstBits) {
    return;
  }

  renderer._burstBitsSeed = seed;
  const rand = lcg(seed || 1);
  renderer._burstBits = [];
  for (let i = 0; i < 44; i += 1) {
    const baseX = (rand() * 2 - 1) * 110;
    const baseY = (rand() * 2 - 1) * 190;
    const a = -Math.PI * 0.25 + rand() * Math.PI * 1.5;
    const speed = 90 + rand() * 280;
    renderer._burstBits.push({
      x: baseX,
      y: baseY,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed - 60,
      r: 2 + rand() * 4.6,
      rot: rand() * TAU,
      spin: (rand() * 2 - 1) * 7,
      alpha: 0.55 + rand() * 0.45,
    });
  }
}

function traceReceiptPath(ctx, w, h, bulgeX, bulgeY, flutter, teethAmp) {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const teeth = 16;

  ctx.beginPath();

  // Top serration.
  for (let i = 0; i <= teeth; i += 1) {
    const t = i / teeth;
    const x = lerp(-hw, hw, t);
    const zig = (i % 2 === 0 ? -1 : 1) * teethAmp + Math.sin(t * 10 + flutter) * 0.6;
    const y = -hh + zig;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }

  // Right edge (bulge out).
  ctx.bezierCurveTo(hw + bulgeX, -hh * 0.25, hw + bulgeX * 1.05, hh * 0.15, hw, hh - bulgeY);

  // Bottom serration.
  for (let i = teeth; i >= 0; i -= 1) {
    const t = i / teeth;
    const x = lerp(-hw, hw, t);
    const zig = (i % 2 === 0 ? 1 : -1) * teethAmp + Math.sin(t * 11 + flutter * 1.3) * 0.6;
    const y = hh + zig;
    ctx.lineTo(x, y);
  }

  // Left edge.
  ctx.bezierCurveTo(-hw - bulgeX, hh * 0.25, -hw - bulgeX * 1.05, -hh * 0.15, -hw, -hh + bulgeY);
  ctx.closePath();
}

function traceTearPath(ctx, h, seed, amount) {
  const rand = lcg(seed || 1);
  const hh = h * 0.5;
  const segs = 20;
  const amp = 6 + amount * 14;
  ctx.beginPath();
  for (let i = 0; i <= segs; i += 1) {
    const t = i / segs;
    const y = lerp(-hh, hh, t);
    const jitter = (rand() * 2 - 1) * amp;
    const x = jitter + Math.sin(t * 6.2) * (amp * 0.3);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

export class CharacterRenderer {
  drawScene(ctx, width, height, wind, time, state) {
    ensureReceiptPattern(this);
    this.drawBackground(ctx, width, height, wind, time);

    const x = width * 0.5;
    const y = height * 0.56;

    this.drawReceipt(ctx, x, y, width, height, wind, time, state);
  }

  drawBackground(ctx, width, height, wind, time) {
    ctx.fillStyle = '#040000';
    ctx.fillRect(0, 0, width, height);

    const vignette = ctx.createRadialGradient(
      width * 0.52,
      height * 0.42,
      Math.min(width, height) * 0.14,
      width * 0.52,
      height * 0.42,
      Math.max(width, height) * 0.78,
    );
    vignette.addColorStop(0, `rgba(255, 27, 45, ${(0.06 + wind * 0.12).toFixed(3)})`);
    vignette.addColorStop(1, 'rgba(0, 0, 0, 0.92)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    const rays = 34;
    const cx = width * 0.52;
    const cy = height * 0.4;
    const jitter = Math.sin(time * 0.35) * 0.12;

    ctx.save();
    ctx.globalAlpha = 0.12 + wind * 0.18;
    ctx.strokeStyle = 'rgba(255, 27, 45, 0.55)';
    ctx.lineWidth = 1;
    for (let i = 0; i < rays; i += 1) {
      const a = (i / rays) * TAU + jitter;
      const len = Math.max(width, height) * (0.68 + 0.06 * Math.sin(i * 2.2));
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 44, cy + Math.sin(a) * 44);
      ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      ctx.stroke();
    }
    ctx.restore();

    const inset = Math.min(22, Math.min(width, height) * 0.06);
    drawRitualFrame(ctx, inset, inset, width - inset * 2, height - inset * 2, 16);
    strokeNeon(ctx, 2, 0.52 + wind * 0.28);

    // A subtle altar line.
    const altarY = height * 0.82;
    ctx.save();
    ctx.globalAlpha = 0.32 + wind * 0.22;
    ctx.strokeStyle = 'rgba(255, 27, 45, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(inset * 1.3, altarY);
    ctx.lineTo(width - inset * 1.3, altarY);
    ctx.stroke();
    ctx.restore();
  }

  drawReceipt(ctx, x, y, width, height, wind, time, state) {
    const pressure = state?.pressure ?? 0;
    const mode = state?.state ?? 'ready';
    const burstT = state?.stateTimer ?? 0;
    const seed = state?.burstSeed ?? 1;

    const w = Math.min(320, Math.max(220, 0.56 * Math.min(width, height) + 40));
    const h = Math.min(520, Math.max(330, w * 1.55));

    const gust = smoothstep(0.12, 0.9, wind);
    const puff = smoothstep(0.02, 1, pressure);

    const pushX = wind * 24;
    const pushY = -pressure * 10 + Math.sin(time * 1.6) * (1.5 + wind * 3);
    const lean = wind * 0.18 + Math.sin(time * 2.3) * 0.03 * (1 - gust);

    // Inflate via scale + side bulge.
    const scaleX = 1 + puff * 0.14;
    const scaleY = 1 - puff * 0.05;
    const bulgeX = w * (0.04 + puff * 0.085) + Math.sin(time * 3.6) * gust * 3.2;
    const bulgeY = h * (0.008 + puff * 0.028);
    const teethAmp = 4 + puff * 4 + gust * 1.4;
    const flutter = time * (1.2 + gust * 2.2);

    // Paper colors (keeps the ritual palette but reads as "receipt").
    const paperBase = `rgba(245, 232, 220, ${(0.95 - puff * 0.12).toFixed(3)})`;
    const paperEdge = `rgba(255, 27, 45, ${(0.22 + puff * 0.35).toFixed(3)})`;
    const ink = `rgba(10, 0, 0, ${(0.85 - puff * 0.18).toFixed(3)})`;

    const drawIntact = (extraSep = 0, extraRot = 0, clipRect = null) => {
      ctx.save();
      ctx.translate(x + pushX + extraSep, y + pushY);
      ctx.rotate(lean + extraRot);
      ctx.scale(scaleX, scaleY);

      if (clipRect) {
        ctx.beginPath();
        ctx.rect(clipRect.x, clipRect.y, clipRect.w, clipRect.h);
        ctx.clip();
      }

      // Body path.
      traceReceiptPath(ctx, w, h, bulgeX, bulgeY, flutter, teethAmp);

      // Fill with shading.
      ctx.save();
      ctx.clip();
      const shade = ctx.createLinearGradient(-w * 0.6, -h * 0.4, w * 0.6, h * 0.3);
      shade.addColorStop(0, 'rgba(0, 0, 0, 0.16)');
      shade.addColorStop(0.45, paperBase);
      shade.addColorStop(0.72, 'rgba(255, 231, 231, 0.18)');
      shade.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
      ctx.fillStyle = shade;
      ctx.fillRect(-w, -h, w * 2, h * 2);

      // Soft highlight when pressurized.
      if (puff > 0.05) {
        const hl = ctx.createRadialGradient(0, -h * 0.1, w * 0.12, 0, -h * 0.1, w * 0.7);
        hl.addColorStop(0, `rgba(255, 231, 231, ${(0.1 + puff * 0.18).toFixed(3)})`);
        hl.addColorStop(1, 'rgba(255, 231, 231, 0)');
        ctx.fillStyle = hl;
        ctx.fillRect(-w, -h, w * 2, h * 2);
      }

      // Crinkles.
      for (let i = 0; i < this._receiptCrinkles.length; i += 1) {
        const c = this._receiptCrinkles[i];
        const wig = Math.sin(time * 2.1 + i) * (0.6 + puff * 1.8);
        ctx.strokeStyle = `rgba(0, 0, 0, ${(c.alpha + puff * 0.08).toFixed(3)})`;
        ctx.lineWidth = c.w;
        ctx.beginPath();
        ctx.moveTo(c.x1 + wig, c.y1 - wig * 0.2);
        ctx.lineTo(c.x2 + wig, c.y2 - wig * 0.2);
        ctx.stroke();
      }

      ctx.restore(); // clip

      // Outline.
      traceReceiptPath(ctx, w, h, bulgeX, bulgeY, flutter, teethAmp);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
      ctx.lineWidth = 6;
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Neon edge.
      ctx.save();
      ctx.strokeStyle = paperEdge;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.restore();

      // Inner inset line.
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = 'rgba(255, 27, 45, 0.14)';
      ctx.lineWidth = 1;
      traceReceiptPath(ctx, w * 0.96, h * 0.96, bulgeX * 0.7, bulgeY * 0.7, flutter, teethAmp * 0.7);
      ctx.stroke();
      ctx.restore();

      // Text.
      ctx.save();
      traceReceiptPath(ctx, w, h, bulgeX, bulgeY, flutter, teethAmp);
      ctx.clip();

      const fontSize = 13 + Math.round(w / 120);
      ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, \"Liberation Mono\", \"Courier New\", monospace`;
      ctx.fillStyle = ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';

      const padX = -w * 0.43;
      const startY = -h * 0.42;
      const lineH = (fontSize + 4) * (1 + puff * 0.04);
      for (let i = 0; i < this._receiptLines.length; i += 1) {
        const line = this._receiptLines[i];
        const drift = Math.sin(time * 2.8 + i * 0.9) * (0.4 + gust * 1.2) + puff * 0.6 * Math.sin(i * 1.7);
        const warp = Math.sin((i / (this._receiptLines.length - 1)) * Math.PI) * puff * 8;
        ctx.globalAlpha = 0.92 - i * 0.025;
        ctx.fillText(line, padX + drift + warp, startY + i * lineH);
      }
      ctx.globalAlpha = 1;

      // A subtle barcode.
      const bcY = h * 0.26;
      ctx.globalAlpha = 0.32 + puff * 0.18;
      for (let i = 0; i < 30; i += 1) {
        const bx = padX + i * (w * 0.03);
        const bw = i % 3 === 0 ? 2 : 1;
        ctx.fillRect(bx, bcY, bw, 44 + (i % 4) * 3);
      }
      ctx.globalAlpha = 1;

      ctx.restore(); // text clip
      ctx.restore();
    };

    // Shadow / pressure glow.
    ctx.save();
    ctx.translate(x + pushX, y + pushY + h * 0.46);
    ctx.fillStyle = `rgba(255, 27, 45, ${(0.06 + puff * 0.16).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(wind * 12, 0, (w * 0.33) * (1 + puff * 0.35), 14 - puff * 4, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    if (mode === 'burst') {
      const p = easeOutCubic(burstT / 1.05);
      ensureBurstBits(this, seed);

      const sep = p * 50;
      const rot = p * 0.24;

      // Two halves, clipped.
      drawIntact(-sep, -rot, { x: -w, y: -h, w: w * 0.5, h: h * 2 });
      drawIntact(sep, rot, { x: 0, y: -h, w: w * 0.5, h: h * 2 });

      // Tear edge.
      ctx.save();
      ctx.translate(x + pushX, y + pushY);
      ctx.rotate(lean);
      ctx.scale(scaleX, scaleY);

      traceTearPath(ctx, h * 0.98, seed, p);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = `rgba(255, 27, 45, ${(0.55 - p * 0.2).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      // Bits flying out.
      const t = burstT;
      const alpha = 1 - clamp(t / 1.2, 0, 1);
      ctx.save();
      ctx.translate(x + pushX, y + pushY);
      ctx.globalAlpha = alpha;
      for (let i = 0; i < this._burstBits.length; i += 1) {
        const b = this._burstBits[i];
        const px = b.x + b.vx * t;
        const py = b.y + b.vy * t + 280 * t * t;
        const rr = b.rot + b.spin * t;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(rr);
        ctx.fillStyle = `rgba(245, 232, 220, ${(0.75 * b.alpha).toFixed(3)})`;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.rect(-b.r, -b.r * 0.55, b.r * 2, b.r * 1.1);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();

      // Pop ring.
      ctx.save();
      ctx.translate(x + pushX, y + pushY);
      ctx.globalAlpha = 0.3 * alpha;
      ctx.strokeStyle = 'rgba(255, 27, 45, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 0, w * (0.18 + p * 0.36), h * (0.1 + p * 0.2), 0, 0, TAU);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (mode === 'fail') {
      // Show a stressed receipt that "gives up".
      const p = easeOutCubic(clamp(burstT / 1.1, 0, 1));
      const wob = Math.sin(time * 9) * (1 - p) * 2;
      ctx.save();
      ctx.globalAlpha = 1 - p * 0.25;
      drawIntact(wob, wob * 0.01, null);

      ctx.translate(x + pushX, y + pushY);
      ctx.rotate(-0.03 + wob * 0.01);
      ctx.font = '900 24px Georgia, \"Times New Roman\", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = `rgba(255, 27, 45, ${(0.65 - p * 0.2).toFixed(3)})`;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
      ctx.lineWidth = 6;
      ctx.strokeText('НЕ ВСТИГ', 0, 0);
      ctx.fillText('НЕ ВСТИГ', 0, 0);
      ctx.restore();
      return;
    }

    // Normal intact receipt.
    drawIntact();
  }
}
