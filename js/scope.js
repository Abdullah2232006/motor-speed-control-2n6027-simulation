/**
 * Light-mode HTML5 Canvas Oscilloscope renderer.
 * Exported API: createOscilloscope(canvas) -> { render(simSnapshot, opts), resize() }
 */

const COLORS = {
  bg: '#f8fafc',
  grid: '#e2e8f0',
  axis: '#cbd5e1',
  tick: '#94a3b8',
  text: '#64748b',
  chA: '#2563eb',
  chB: '#059669',
  gate: '#d97706',
  zeroIdle: '#94a3b8',
};

const H_DIVS = 8;
const V_DIVS = 6; // -15V to +20V -> 6 divisions of 5V (~ -10V to +20V)
const V_PER_DIV = 5;
const V_MIN = -8;
const V_MAX = V_MIN + V_DIVS * V_PER_DIV; // +22V

function drawTrace(ctx, data, count, plotX, plotY, plotW, plotH, color, lineWidth) {
  if (!data || count < 2) return;
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const vSpan = V_MAX - V_MIN;
  for (let i = 0; i < count; i++) {
    const x = plotX + (i / (count - 1)) * plotW;
    const v = Math.max(V_MIN, Math.min(V_MAX, data[i]));
    const normY = (v - V_MIN) / vSpan;
    const y = plotY + plotH - normY * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

export function createOscilloscope(canvas) {
  const ctx = canvas.getContext('2d');
  let width = 300;
  let height = 158;
  let dpr = 1;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(120, Math.round(rect.width || canvas.clientWidth || 296));
    const h = Math.max(80, Math.round(rect.height || canvas.clientHeight || 158));
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    width = w;
    height = h;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function render(simSnapshot, options = {}) {
    const {
      showChA = true,
      showChB = false,
      showGate = false,
      powerOn = true,
    } = options;

    if (!width || !height) resize();

    const w = width;
    const h = height;
    const padL = 8;
    const padR = 8;
    const padT = 8;
    const padB = 8;
    const plotX = padL;
    const plotY = padT;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    // Background
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle division grid
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= H_DIVS; i++) {
      const x = Math.round(plotX + (i / H_DIVS) * plotW) + 0.5;
      ctx.moveTo(x, plotY);
      ctx.lineTo(x, plotY + plotH);
    }
    for (let j = 0; j <= V_DIVS; j++) {
      const y = Math.round(plotY + (j / V_DIVS) * plotH) + 0.5;
      ctx.moveTo(plotX, y);
      ctx.lineTo(plotX + plotW, y);
    }
    ctx.stroke();

    // 0V reference axis
    const zeroNorm = (0 - V_MIN) / (V_MAX - V_MIN);
    const zeroY = Math.round(plotY + plotH - zeroNorm * plotH) + 0.5;
    ctx.strokeStyle = COLORS.axis;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(plotX, zeroY);
    ctx.lineTo(plotX + plotW, zeroY);
    ctx.stroke();

    // Center vertical crosshair
    const midX = Math.round(plotX + plotW / 2) + 0.5;
    ctx.beginPath();
    ctx.moveTo(midX, plotY);
    ctx.lineTo(midX, plotY + plotH);
    ctx.stroke();

    // Small center-axis ticks
    ctx.strokeStyle = COLORS.tick;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < H_DIVS * 2; i++) {
      const tx = plotX + (i / (H_DIVS * 2)) * plotW;
      ctx.moveTo(tx, zeroY - 2.5);
      ctx.lineTo(tx, zeroY + 2.5);
    }
    ctx.stroke();

    // Scale labels
    let totalMs = 40;
    if (simSnapshot && simSnapshot.scopeTimeMs && simSnapshot.sampleCount > 1) {
      const span = simSnapshot.scopeTimeMs[simSnapshot.sampleCount - 1] - simSnapshot.scopeTimeMs[0];
      if (span > 0) totalMs = span;
    }
    const msPerDiv = totalMs / H_DIVS;
    const msLabel = Number.isInteger(msPerDiv) ? `${msPerDiv} ms/div` : `${msPerDiv.toFixed(1)} ms/div`;

    // Traces
    const active = Boolean(powerOn && simSnapshot && simSnapshot.isComplete);
    const count = simSnapshot ? (simSnapshot.sampleCount || 0) : 0;

    if (active && count >= 2) {
      // Draw secondary traces first so Ch A stays crisp on top
      if (showGate && simSnapshot.scopeGate) {
        drawTrace(ctx, simSnapshot.scopeGate, count, plotX, plotY, plotW, plotH, COLORS.gate, 1.6);
      }
      if (showChB && simSnapshot.scopeChB) {
        drawTrace(ctx, simSnapshot.scopeChB, count, plotX, plotY, plotW, plotH, COLORS.chB, 1.8);
      }
      if (showChA && simSnapshot.scopeChA) {
        drawTrace(ctx, simSnapshot.scopeChA, count, plotX, plotY, plotW, plotH, COLORS.chA, 2.1);
      }
    } else {
      // Flat 0V baseline when powered off or circuit incomplete
      ctx.strokeStyle = COLORS.zeroIdle;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(plotX, zeroY);
      ctx.lineTo(plotX + plotW, zeroY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Crisp minimal scale labels
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = COLORS.text;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(`${V_PER_DIV} V/div`, plotX + 4, plotY + 2);

    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'right';
    ctx.fillText(msLabel, plotX + plotW - 4, plotY + plotH - 2);

    // Subtle 0V marker on right edge
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillText('0V', plotX + 4, zeroY - 2);

    // Tiny inactive badge if off or not fully wired
    if (!active) {
      const label = !powerOn ? 'POWER OFF' : 'INCOMPLETE';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      const tw = ctx.measureText(label).width;
      const bw = tw + 12;
      const bh = 18;
      const bx = plotX + plotW / 2 - bw / 2;
      const by = plotY + plotH / 2 - bh / 2 - 14;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.fillStyle = COLORS.text;
      ctx.fillText(label, plotX + plotW / 2, by + bh / 2 + 0.5);
    }
  }

  resize();

  return { render, resize };
}
