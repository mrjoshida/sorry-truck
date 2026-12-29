import { evaluateRunBadges, type RunBadge } from '../core/Achievements';
import { SMALL_EARTH_CIRCUMFERENCE_M } from '../core/GameState';

export interface CitationPostcardData {
  apologiesOwed: number;
  apologiesYelled: number;
  maxStars: number;
  survivalSec: number;
  bestScore?: number;
  isNewPb?: boolean;
  propsSmashed?: number;
  treesFelled?: number;
  buildingsSmashed?: number;
  copsWrecked?: number;
  distanceMeters?: number;
  bigAirCount?: number;
  missionsCompleted?: number;
  truckerName?: string;
  ticketAlibi?: string;
  badges?: RunBadge[];
}

const POSTCARD_W = 1200;
const POSTCARD_H = 675;
const PHOTO_SPLIT_X = 768;
const FOOTER_DOMAIN = 'sorry.fwdbias.xyz';

function formatTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

/**
 * Word-wraps text into at most `maxLines` lines that each fit within `maxWidth`
 * according to `measureWidth`, ellipsizing the final line if it would overflow.
 */
export function wrapTextToLines(
  text: string,
  maxWidth: number,
  maxLines: number,
  measureWidth: (sample: string) => number,
): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned || maxLines <= 0 || maxWidth <= 0) return [];
  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';

  const clampWithEllipsis = (raw: string): string => {
    const suffix = '...';
    let candidate = raw.trimEnd();
    while (candidate.length > 1 && measureWidth(`${candidate}${suffix}`) > maxWidth) {
      candidate = candidate.slice(0, -1).trimEnd();
    }
    return `${candidate}${suffix}`;
  };

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = current ? `${current} ${word}` : word;
    if (measureWidth(next) <= maxWidth) {
      current = next;
      continue;
    }
    if (lines.length === maxLines - 1) {
      const remainder = current ? `${current} ${words.slice(i).join(' ')}` : words.slice(i).join(' ');
      lines.push(clampWithEllipsis(remainder));
      return lines;
    }
    if (current) {
      lines.push(current);
      current = word;
    } else {
      lines.push(clampWithEllipsis(word));
      current = '';
    }
  }
  if (current) {
    lines.push(measureWidth(current) <= maxWidth ? current : clampWithEllipsis(current));
  }
  return lines.slice(0, maxLines);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawSerratedTicketPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  toothW: number,
  toothH: number,
): void {
  const teeth = Math.max(8, Math.floor(w / toothW));
  const step = w / teeth;

  ctx.beginPath();
  ctx.moveTo(x, y + toothH);
  for (let i = 0; i < teeth; i++) {
    ctx.lineTo(x + i * step + step * 0.5, y);
    ctx.lineTo(x + (i + 1) * step, y + toothH);
  }
  ctx.lineTo(x + w, y + h - toothH);
  for (let i = teeth; i > 0; i--) {
    ctx.lineTo(x + i * step - step * 0.5, y + h);
    ctx.lineTo(x + (i - 1) * step, y + h - toothH);
  }
  ctx.closePath();
}

function drawCoverSnapshot(
  ctx: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  targetW: number,
  targetH: number,
): boolean {
  const sw = source.width;
  const sh = source.height;
  if (sw <= 0 || sh <= 0) return false;

  const srcAspect = sw / sh;
  const dstAspect = targetW / targetH;
  let sx = 0;
  let sy = 0;
  let cropW = sw;
  let cropH = sh;

  if (srcAspect > dstAspect) {
    cropW = sh * dstAspect;
    sx = (sw - cropW) * 0.5;
  } else {
    cropH = sw / dstAspect;
    sy = (sh - cropH) * 0.5;
  }

  try {
    ctx.drawImage(source, sx, sy, cropW, cropH, 0, 0, targetW, targetH);
    return true;
  } catch {
    return false;
  }
}

function drawFallbackBackdrop(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#18202c';
  ctx.fillRect(0, 0, POSTCARD_W, POSTCARD_H);

  // Subtle horizon glow
  const sky = ctx.createLinearGradient(0, 0, 0, POSTCARD_H);
  sky.addColorStop(0, '#253447');
  sky.addColorStop(0.62, '#1a2330');
  sky.addColorStop(1, '#11151d');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, POSTCARD_W, POSTCARD_H);

  // Stylized curved road silhouette
  ctx.fillStyle = '#2c3138';
  ctx.beginPath();
  ctx.arc(380, 1080, 560, Math.PI * 1.15, Math.PI * 1.85);
  ctx.lineTo(780, POSTCARD_H);
  ctx.lineTo(0, POSTCARD_H);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#d4a63a';
  ctx.lineWidth = 4;
  ctx.setLineDash([22, 18]);
  ctx.beginPath();
  ctx.arc(380, 1080, 510, Math.PI * 1.25, Math.PI * 1.75);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawBumperSticker(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.translate(32, 30);
  ctx.rotate(-0.044);

  // Hard ink shadow
  drawRoundedRect(ctx, 5, 6, 250, 74, 8);
  ctx.fillStyle = '#12100e';
  ctx.fill();

  // Cream bumper sticker base
  drawRoundedRect(ctx, 0, 0, 250, 74, 8);
  ctx.fillStyle = '#f6f1e1';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#171310';
  ctx.stroke();

  // Inner pinstripe
  drawRoundedRect(ctx, 7, 7, 236, 60, 5);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#b9231d';
  ctx.stroke();

  ctx.fillStyle = '#c82924';
  ctx.font = '900 33px "Bungee", "Arial Black", Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText("I'm Sorrry!", 125, 39);
  ctx.restore();
}

function drawLiveBug(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  const x = PHOTO_SPLIT_X - 156;
  const y = 30;

  drawRoundedRect(ctx, x, y, 128, 34, 6);
  ctx.fillStyle = '#12151b';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#f6f1e1';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x + 20, y + 17, 6, 0, Math.PI * 2);
  ctx.fillStyle = '#e53935';
  ctx.fill();

  ctx.fillStyle = '#f6f1e1';
  ctx.font = '800 14px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('CH.04 LIVE', x + 34, y + 17.5);
  ctx.restore();
}

function drawDashcamFooter(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  drawRoundedRect(ctx, 28, POSTCARD_H - 64, 344, 36, 5);
  ctx.fillStyle = 'rgba(14, 17, 22, 0.82)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(246, 241, 225, 0.35)';
  ctx.stroke();

  ctx.fillStyle = '#f6f1e1';
  ctx.font = '700 13px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('SMALL EARTH PD · DASHCAM EXHIBIT A', 44, POSTCARD_H - 45.5);
  ctx.restore();
}

function drawTicketRow(
  ctx: CanvasRenderingContext2D,
  label: string,
  value: string,
  y: number,
  xLeft: number,
  xRight: number,
  options?: { valueColor?: string; valueFont?: string; labelColor?: string },
): void {
  const labelFont = '700 12px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
  const valueFont = options?.valueFont ?? '800 15px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';

  ctx.font = labelFont;
  ctx.fillStyle = options?.labelColor ?? '#4a4338';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(label, xLeft, y);
  const labelW = ctx.measureText(label).width;

  ctx.font = valueFont;
  ctx.fillStyle = options?.valueColor ?? '#1b1712';
  ctx.textAlign = 'right';
  ctx.fillText(value, xRight, y);
  const valueW = ctx.measureText(value).width;

  // Dotted leader
  const dotStart = xLeft + labelW + 8;
  const dotEnd = xRight - valueW - 8;
  if (dotEnd > dotStart + 6) {
    ctx.save();
    ctx.strokeStyle = '#beb49e';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(dotStart, y - 3);
    ctx.lineTo(dotEnd, y - 3);
    ctx.stroke();
    ctx.restore();
  }
}

function drawThermalTicket(ctx: CanvasRenderingContext2D, data: CitationPostcardData): void {
  const ticketW = 414;
  const ticketH = 602;
  const toothW = 18;
  const toothH = 10;

  ctx.save();
  ctx.translate(966, POSTCARD_H * 0.5);
  ctx.rotate(0.032);
  ctx.translate(-ticketW * 0.5, -ticketH * 0.5);

  // Hard offset drop shadow for physical paper feel
  ctx.save();
  ctx.translate(9, 12);
  drawSerratedTicketPath(ctx, 0, 0, ticketW, ticketH, toothW, toothH);
  ctx.fillStyle = 'rgba(8, 10, 14, 0.48)';
  ctx.fill();
  ctx.restore();

  // Thermal cream paper body
  drawSerratedTicketPath(ctx, 0, 0, ticketW, ticketH, toothW, toothH);
  ctx.fillStyle = '#f6f1e1';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#221c15';
  ctx.stroke();

  // Subtle thermal paper horizontal fiber lines
  ctx.save();
  drawSerratedTicketPath(ctx, 0, 0, ticketW, ticketH, toothW, toothH);
  ctx.clip();
  ctx.fillStyle = 'rgba(130, 118, 92, 0.045)';
  for (let ly = 18; ly < ticketH; ly += 6) {
    ctx.fillRect(0, ly, ticketW, 1);
  }
  ctx.restore();

  const padL = 28;
  const padR = ticketW - 28;

  // Header
  ctx.fillStyle = '#6c6252';
  ctx.font = '700 11px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('SMALL EARTH SHERIFF DEPT · UNIT #404', ticketW * 0.5, 42);

  ctx.fillStyle = '#181410';
  ctx.font = '900 28px "Bungee", "Arial Black", Impact, sans-serif';
  ctx.fillText('COUNTY CITATION', ticketW * 0.5, 76);

  ctx.fillStyle = '#6c6252';
  ctx.font = '700 11px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
  const docket = String(Math.abs(Math.round(data.apologiesOwed + data.apologiesYelled * 73)) % 9000 + 1000);
  ctx.fillText(`CASE NO. SRRY-${docket} · EXHIBIT A`, ticketW * 0.5, 96);

  // Tear divider
  ctx.save();
  ctx.strokeStyle = '#8b816e';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(padL, 114);
  ctx.lineTo(padR, 114);
  ctx.stroke();
  ctx.restore();

  // Primary score callout
  ctx.fillStyle = '#5a5042';
  ctx.font = '700 11px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('TOTAL APOLOGIES OWED', padL, 138);

  if (data.isNewPb) {
    drawRoundedRect(ctx, padR - 64, 122, 64, 20, 3);
    ctx.fillStyle = '#c82924';
    ctx.fill();
    ctx.fillStyle = '#f6f1e1';
    ctx.font = '800 10px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('NEW PB', padR - 32, 136);
  }

  ctx.fillStyle = '#19140f';
  ctx.font = '900 38px "Bungee", "Arial Black", Impact, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`$${Math.max(0, Math.round(data.apologiesOwed)).toLocaleString()}`, padL, 178);

  // Crooked red BUSTED stamp overlapping top-right of score block
  ctx.save();
  ctx.translate(ticketW - 104, 166);
  ctx.rotate(-0.19);
  drawRoundedRect(ctx, -68, -26, 136, 52, 6);
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(196, 39, 32, 0.9)';
  ctx.stroke();
  drawRoundedRect(ctx, -61, -20, 122, 40, 4);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(196, 39, 32, 0.78)';
  ctx.stroke();
  ctx.fillStyle = 'rgba(196, 39, 32, 0.92)';
  ctx.font = '900 26px "Bungee", "Arial Black", Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('BUSTED', 0, 1);
  ctx.restore();

  // Itemized citation rows
  const copsWrecked = String(Math.max(0, Math.round(data.copsWrecked ?? 0)));
  const globeLaps = (Math.max(0, data.distanceMeters ?? 0) / SMALL_EARTH_CIRCUMFERENCE_M).toFixed(1);
  const bestScore = Math.max(data.bestScore ?? 0, data.apologiesOwed);

  let rowY = 212;
  const rowStep = 19;
  drawTicketRow(ctx, 'SORRYS YELLED', String(Math.max(0, Math.round(data.apologiesYelled))), rowY, padL, padR);
  rowY += rowStep;
  drawTicketRow(ctx, 'COPS WRECKED', copsWrecked, rowY, padL, padR, {
    valueColor: '#b9231d',
  });
  rowY += rowStep;
  drawTicketRow(ctx, 'GLOBE LAPS', globeLaps, rowY, padL, padR);
  rowY += rowStep;
  drawTicketRow(ctx, 'TIME ON RUN', formatTime(data.survivalSec), rowY, padL, padR);
  rowY += rowStep;
  drawTicketRow(ctx, 'BEST RUN', `$${Math.max(0, Math.round(bestScore)).toLocaleString()}`, rowY, padL, padR);
  if (typeof data.missionsCompleted === 'number') {
    rowY += rowStep;
    drawTicketRow(ctx, 'MISSIONS', String(Math.max(0, Math.round(data.missionsCompleted))), rowY, padL, padR);
  }
  if (typeof data.propsSmashed === 'number') {
    rowY += rowStep;
    drawTicketRow(ctx, 'PROPS WRECKED', String(Math.max(0, Math.round(data.propsSmashed))), rowY, padL, padR);
  }

  // Divider before stamps
  const stampDividerY = rowY + 10;
  ctx.save();
  ctx.strokeStyle = '#8b816e';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(padL, stampDividerY);
  ctx.lineTo(padR, stampDividerY);
  ctx.stroke();
  ctx.restore();

  // Earned red-ink run stamps (2x2 grid)
  const badges =
    data.badges ??
    evaluateRunBadges({
      treesFelled: data.treesFelled ?? 0,
      apologiesYelled: data.apologiesYelled,
      bigAirCount: data.bigAirCount ?? 0,
      buildingsSmashed: data.buildingsSmashed ?? 0,
      apologiesOwed: data.apologiesOwed,
      maxStars: data.maxStars,
    });

  ctx.fillStyle = '#5a5042';
  ctx.font = '700 11px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('ENDORSEMENT STAMPS', padL, stampDividerY + 16);

  const gridTop = stampDividerY + 24;
  const colGap = 10;
  const rowGap = 8;
  const cellW = (padR - padL - colGap) * 0.5;
  const cellH = 38;

  badges.slice(0, 4).forEach((badge, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const bx = padL + col * (cellW + colGap);
    const by = gridTop + row * (cellH + rowGap);

    ctx.save();
    drawRoundedRect(ctx, bx, by, cellW, cellH, 4);
    if (badge.earned) {
      ctx.fillStyle = 'rgba(196, 39, 32, 0.08)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#b9231d';
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(140, 128, 108, 0.06)';
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#a39a86';
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = badge.earned ? '#b9231d' : '#8a806f';
    ctx.font = '800 11px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const prefix = badge.earned ? '✓ ' : '□ ';
    ctx.fillText(`${prefix}${badge.label}`, bx + 8, by + 16);

    ctx.fillStyle = badge.earned ? '#7f2420' : '#9c9281';
    ctx.font = '700 9px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
    ctx.fillText(badge.hint, bx + 8, by + 30);
    ctx.restore();
  });

  // Optional 2-line wrapped ALIBI statement above the signature block
  const alibiText = (data.ticketAlibi || '').trim();
  if (alibiText) {
    const alibiDividerY = gridTop + cellH * 2 + rowGap + 9;
    ctx.save();
    ctx.strokeStyle = '#beb49e';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, alibiDividerY);
    ctx.lineTo(padR, alibiDividerY);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.font = 'italic 700 10.5px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
    ctx.fillStyle = '#3b3329';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const wrapped = wrapTextToLines(
      `ALIBI: "${alibiText}"`,
      padR - padL,
      2,
      (sample) => ctx.measureText(sample).width,
    );
    wrapped.forEach((line, i) => {
      ctx.fillText(line, padL, alibiDividerY + 15 + i * 14);
    });
    ctx.restore();
  }

  // Signature block
  const sigY = 524;
  const signer = (data.truckerName || '').trim() || 'Sorrry Steve';
  ctx.save();
  ctx.fillStyle = '#1f2438';
  ctx.font = 'italic 700 24px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'left';
  ctx.fillText(signer.slice(0, 18), padL + 8, sigY);
  ctx.restore();

  ctx.strokeStyle = '#262018';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padL, sigY + 6);
  ctx.lineTo(padR, sigY + 6);
  ctx.stroke();

  ctx.fillStyle = '#6c6252';
  ctx.font = '700 10px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('TRUCKER SIGNATURE (WITH REGRET)', padL, sigY + 21);

  // Domain footer
  ctx.fillStyle = '#756a58';
  ctx.font = '700 10.5px "JetBrains Mono", "SFMono-Regular", Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(FOOTER_DOMAIN, ticketW * 0.5, ticketH - 22);

  ctx.restore();
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export type TicketSaveResult = 'shared' | 'saved' | 'cancelled' | 'failed';

export function canNativeShareTicket(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    typeof File !== 'undefined'
  );
}

/**
 * Composites a 1200x675 shareable PNG County Citation postcard from the live WebGL frame
 * and run stats, shares via native Web Share API when supported (cancelling cleanly on abort),
 * or falls back to browser download and optional clipboard image copy.
 * Call `onBeforeCapture` to force a synchronous WebGL render before pixel capture so
 * `preserveDrawingBuffer: false` contexts never produce blank snapshots.
 */
export async function saveCitationPostcard(
  canvas: HTMLCanvasElement,
  data: CitationPostcardData,
  onBeforeCapture?: () => void,
): Promise<TicketSaveResult> {
  const out = document.createElement('canvas');
  out.width = POSTCARD_W;
  out.height = POSTCARD_H;
  const ctx = out.getContext('2d');
  if (!ctx) return 'failed';

  // Render synchronously right before reading pixels (preserveDrawingBuffer: false resilience)
  onBeforeCapture?.();

  // Fill dark slate base across full postcard
  drawFallbackBackdrop(ctx);

  // Left ~64% live WebGL snapshot (extends slightly beneath tilted ticket edge)
  const drawW = 860;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, drawW, POSTCARD_H);
  ctx.clip();
  drawCoverSnapshot(ctx, canvas, drawW, POSTCARD_H);

  // Subtle dark edge vignette on photo side
  const vignette = ctx.createRadialGradient(
    PHOTO_SPLIT_X * 0.48,
    POSTCARD_H * 0.5,
    180,
    PHOTO_SPLIT_X * 0.48,
    POSTCARD_H * 0.5,
    560,
  );
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(8, 10, 14, 0.56)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, drawW, POSTCARD_H);

  // Seamless shadow ramp transitioning into the right citation column
  const seam = ctx.createLinearGradient(680, 0, 860, 0);
  seam.addColorStop(0, 'rgba(14, 18, 24, 0)');
  seam.addColorStop(1, 'rgba(14, 18, 24, 0.92)');
  ctx.fillStyle = seam;
  ctx.fillRect(680, 0, 180, POSTCARD_H);
  ctx.restore();

  // Right backing surface behind the tilted thermal ticket
  const rightBg = ctx.createLinearGradient(PHOTO_SPLIT_X, 0, POSTCARD_W, POSTCARD_H);
  rightBg.addColorStop(0, '#1e242e');
  rightBg.addColorStop(1, '#12161d');
  ctx.fillStyle = rightBg;
  ctx.fillRect(PHOTO_SPLIT_X - 8, 0, POSTCARD_W - PHOTO_SPLIT_X + 8, POSTCARD_H);

  // Subtle diagonal hazard stripe accent edge between photo and ticket backing
  ctx.fillStyle = '#c82924';
  ctx.fillRect(PHOTO_SPLIT_X - 10, 0, 3, POSTCARD_H);

  drawBumperSticker(ctx);
  drawLiveBug(ctx);
  drawDashcamFooter(ctx);
  drawThermalTicket(ctx, data);

  const blob = await canvasToPngBlob(out);
  if (!blob) return 'failed';

  // Prefer native one-tap share sheet with the rendered PNG on mobile browsers.
  if (canNativeShareTicket()) {
    try {
      const file = new File([blob], 'im-sorry-citation.png', { type: 'image/png' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: "I'm Sorrry! County Citation",
          text: `I owed $${Math.max(0, Math.round(data.apologiesOwed)).toLocaleString()} in I'm Sorrry! (${Math.max(0, Math.round(data.apologiesYelled))} apologies yelled)`,
          files: [file],
        });
        return 'shared';
      }
    } catch (err) {
      if (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to file download on non-abort share errors.
    }
  }

  let downloaded = false;
  try {
    triggerDownload(blob, 'im-sorry-citation.png');
    downloaded = true;
  } catch {
    downloaded = false;
  }

  let copied = false;
  try {
    if (
      typeof ClipboardItem !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      typeof navigator.clipboard?.write === 'function'
    ) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      copied = true;
    }
  } catch {
    copied = false;
  }

  return downloaded || copied ? 'saved' : 'failed';
}
