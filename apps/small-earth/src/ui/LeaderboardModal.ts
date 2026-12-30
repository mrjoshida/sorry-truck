import { SMALL_EARTH_CIRCUMFERENCE_M, type GameSnapshot } from '../core/GameState';
import { BUILD_ID } from '@sorry-truck/shared/assets/BuildVersion';
import { evaluateRunBadges } from '../core/Achievements';
import { fetchLeaderboard, submitScore, type LeaderboardScore } from '@sorry-truck/shared/api/leaderboardClient';
import { canNativeShareTicket, type TicketSaveResult } from './TicketPostcard';
import {
  canNativeShareHighlightGif,
  shareOrSaveHighlightGif,
} from '../render/HighlightGifExporter';

export type ReplayUiState = 'idle' | 'loading' | 'ready' | 'unavailable';

export interface LeaderboardUpdateHooks {
  isUpdateAvailable: () => boolean;
  reloadNow: () => void;
}

const PLAYER_ID_STORAGE_KEY = 'sorry_truck_player_id';
const PLAYER_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function generatePlayerId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function getOrCreatePlayerId(): string | undefined {
  try {
    const existing = localStorage.getItem(PLAYER_ID_STORAGE_KEY);
    if (existing && PLAYER_ID_PATTERN.test(existing)) {
      return existing;
    }
    const created = generatePlayerId();
    localStorage.setItem(PLAYER_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return undefined;
  }
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

function renderScores(listEl: HTMLElement, scores: LeaderboardScore[]): void {
  if (scores.length === 0) {
    listEl.innerHTML = '<li class="lb-empty">No citations filed yet. Be the first!</li>';
    return;
  }
  listEl.innerHTML = scores
    .slice(0, 10)
    .map(
      (s, idx) => `
      <li>
        <span class="lb-rank">${idx + 1}.</span>
        <span class="lb-name">${escapeHtml(s.name)}</span>
        <span class="lb-time">${formatTime(s.survivalSec)}</span>
        <span class="lb-cash">$${s.apologiesOwed.toLocaleString()}</span>
      </li>`,
    )
    .join('');
}

function formatSubmitError(rawError?: string): string {
  switch (rawError) {
    case 'implausible_score':
      return 'County clerk refused that total. Try filing a fresh run!';
    case 'rate_limited':
      return 'Hold your horses! Too many tickets filed this minute.';
    case 'invalid_name':
      return 'Sign your trucker handle before filing.';
    case 'invalid_player_id':
      return 'Browser badge looks smudged. Reload and try filing again.';
    case 'invalid_json':
    case 'invalid_numbers':
    case 'out_of_range':
      return 'Citation form got smudged. Try submitting again.';
    case 'store_unavailable':
    case 'store_write_failed':
      return 'Dispatch ledger is down right now. Try again shortly.';
    default:
      return rawError || 'Submission failed';
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => {
    const map: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return map[ch] ?? ch;
  });
}

let supportsDisplayTransition: boolean | undefined;
function canTransitionDisplay(): boolean {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit(): boolean {
  return Boolean(window.CSS?.supports?.('overlay', 'auto')) && canTransitionDisplay();
}

async function closeTopLayer(dialog: HTMLDialogElement): Promise<void> {
  if (!dialog.open) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 400)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  dialog.close();
}

/**
 * Manages the native <dialog> BUSTED County Citation and standalone Most Wanted clipboard
 * following Modern Web Guidance (showModal, top-layer entry/exit transitions, returnValue reset,
 * and Safari closedby="any" light-dismiss fallback).
 */
export class LeaderboardModal {
  private readonly bustedDialog: HTMLDialogElement;
  private readonly lbDialog: HTMLDialogElement;
  private readonly infoDialog: HTMLDialogElement;
  private readonly submitForm: HTMLFormElement;
  private readonly nameInput: HTMLInputElement;
  private readonly submitBtn: HTMLButtonElement;
  private readonly submitStatus: HTMLElement;
  private readonly bustedList: HTMLElement;
  private readonly modalList: HTMLElement;
  private readonly badgesEl: HTMLElement;
  private readonly saveTicketBtn: HTMLButtonElement;
  private readonly replayGifEl: HTMLImageElement | null;
  private readonly replayLoadingEl: HTMLElement | null;
  private readonly replayLabelEl: HTMLElement | null;
  private readonly saveGifBtn: HTMLButtonElement | null;
  private readonly updateNoticeEl: HTMLElement | null;
  private readonly reloadUpdateBtn: HTMLButtonElement | null;
  private readonly updateHooks?: LeaderboardUpdateHooks;
  private replayGifUrl: string | null = null;
  private replayGifBlob: Blob | null = null;
  private replayGifLabel = 'HIGHWAY MAYHEM';
  private replayState: ReplayUiState = 'idle';
  private saveGifResetTimer: number | null = null;
  private lastSnapshot: GameSnapshot | null = null;
  private lastBestScore = 0;
  private lastIsNewPb = false;
  private lastTicketAlibi = '';
  private submittedForRun = false;
  private receiptGeneration = 0;

  constructor(
    onPlayAgain: () => void,
    onSaveTicket?: (
      snap: GameSnapshot,
      truckerName: string,
      bestScore: number,
      isNewPb: boolean,
      ticketAlibi?: string,
    ) => Promise<TicketSaveResult>,
    updateHooks?: LeaderboardUpdateHooks,
  ) {
    this.updateHooks = updateHooks;
    this.bustedDialog = document.getElementById('busted-dialog') as HTMLDialogElement;
    this.lbDialog = document.getElementById('leaderboard-dialog') as HTMLDialogElement;
    this.infoDialog = document.getElementById('info-dialog') as HTMLDialogElement;
    this.submitForm = document.getElementById('score-submit-form') as HTMLFormElement;
    this.nameInput = document.getElementById('player-name-input') as HTMLInputElement;
    this.submitBtn = document.getElementById('score-submit-btn') as HTMLButtonElement;
    this.submitStatus = document.getElementById('score-submit-status')!;
    this.bustedList = document.getElementById('busted-lb-list')!;
    this.modalList = document.getElementById('modal-lb-list')!;
    this.badgesEl = document.getElementById('rcpt-badges')!;
    this.saveTicketBtn = document.getElementById('btn-save-ticket') as HTMLButtonElement;
    this.replayGifEl = document.getElementById('rcpt-replay-gif') as HTMLImageElement | null;
    this.replayLoadingEl = document.getElementById('rcpt-replay-loading');
    this.replayLabelEl = document.getElementById('rcpt-replay-label');
    this.saveGifBtn = document.getElementById('btn-save-gif') as HTMLButtonElement | null;
    this.updateNoticeEl = document.getElementById('rcpt-update-notice');
    this.reloadUpdateBtn = document.getElementById('btn-reload-update') as HTMLButtonElement | null;
    if (this.reloadUpdateBtn) {
      this.reloadUpdateBtn.addEventListener('click', () => {
        this.updateHooks?.reloadNow();
      });
    }
    const defaultSaveLabel = canNativeShareTicket() ? 'SHARE TICKET' : 'SAVE TICKET';
    this.saveTicketBtn.textContent = defaultSaveLabel;
    if (this.saveGifBtn) {
      const getDefaultGifLabel = () =>
        canNativeShareHighlightGif() ? 'SHARE GIF' : 'SAVE REPLAY GIF';
      this.saveGifBtn.textContent = getDefaultGifLabel();
      this.saveGifBtn.addEventListener('click', async () => {
        if (!this.replayGifBlob || !this.saveGifBtn) return;
        const activeBlob = this.replayGifBlob;
        const defaultGifLabel = getDefaultGifLabel();
        if (this.saveGifResetTimer !== null) {
          window.clearTimeout(this.saveGifResetTimer);
          this.saveGifResetTimer = null;
        }
        this.saveGifBtn.disabled = true;
        this.saveGifBtn.textContent = canNativeShareHighlightGif() ? 'SHARING...' : 'SAVING...';
        const res = await shareOrSaveHighlightGif(activeBlob, this.replayGifLabel);
        if (!this.saveGifBtn || this.replayGifBlob !== activeBlob) return;
        if (res === 'cancelled') {
          this.saveGifBtn.textContent = defaultGifLabel;
          this.saveGifBtn.disabled = !this.replayGifBlob;
          return;
        }
        this.saveGifBtn.textContent =
          res === 'shared'
            ? 'SHARED!'
            : res === 'saved'
              ? 'SAVED!'
              : 'SAVE FAILED · RETRY';
        this.saveGifResetTimer = window.setTimeout(() => {
          this.saveGifResetTimer = null;
          if (!this.saveGifBtn) return;
          this.saveGifBtn.textContent = getDefaultGifLabel();
          this.saveGifBtn.disabled = !this.replayGifBlob;
        }, res === 'failed' ? 1800 : 1400);
      });
    }

    // Restore last entered trucker name convenience
    try {
      const savedName = localStorage.getItem('sorry_truck_name');
      if (savedName) this.nameInput.value = savedName;
    } catch {
      // Ignore storage access errors in restricted browsing modes
    }

    // Reset returnValue on close per Modern Web Guidance
    for (const dlg of [this.bustedDialog, this.lbDialog, this.infoDialog]) {
      dlg.addEventListener('close', () => {
        dlg.returnValue = '';
        dlg.removeAttribute('data-closing');
      });
    }

    // Route close requests through top-layer exit animation helper
    this.lbDialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      void closeTopLayer(this.lbDialog);
    });
    this.infoDialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      void closeTopLayer(this.infoDialog);
    });

    // Safari fallback for closedby="any" light dismiss (only runs if native closedBy missing)
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent, dialog: HTMLDialogElement) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      for (const dlg of document.querySelectorAll<HTMLDialogElement>('dialog[closedby="any"]')) {
        let pressedOutside = false;
        dlg.addEventListener('pointerdown', (e) => {
          pressedOutside = outside(e, dlg);
        });
        dlg.addEventListener('pointerup', (e) => {
          if (pressedOutside && outside(e, dlg)) void closeTopLayer(dlg);
        });
      }
    }

    // Prevent accidental Esc dismissal of BUSTED citation without restarting
    this.bustedDialog.addEventListener('cancel', (e) => {
      e.preventDefault();
    });

    document.getElementById('btn-play-again')!.addEventListener('click', () => {
      this.closeAll();
      onPlayAgain();
    });

    this.saveTicketBtn.addEventListener('click', async () => {
      if (!this.lastSnapshot || !onSaveTicket) return;
      const defaultLabel = canNativeShareTicket() ? 'SHARE TICKET' : 'SAVE TICKET';
      this.saveTicketBtn.disabled = true;
      this.saveTicketBtn.textContent = canNativeShareTicket() ? 'SHARING...' : 'SAVING...';
      const result = await onSaveTicket(
        this.lastSnapshot,
        this.nameInput.value.trim(),
        this.lastBestScore,
        this.lastIsNewPb,
        this.lastTicketAlibi || undefined,
      );
      if (result === 'cancelled') {
        this.saveTicketBtn.textContent = defaultLabel;
        this.saveTicketBtn.disabled = false;
        return;
      }
      this.saveTicketBtn.textContent =
        result === 'shared' ? 'SHARED!' : result === 'saved' ? 'SAVED!' : 'RETRY';
      window.setTimeout(() => {
        this.saveTicketBtn.textContent = defaultLabel;
        this.saveTicketBtn.disabled = false;
      }, 1400);
    });

    this.submitForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!this.lastSnapshot || this.submittedForRun) return;
      const name = this.nameInput.value.trim();
      if (!name) return;

      const gen = this.receiptGeneration;
      const runScore = this.lastSnapshot.apologiesOwed;
      this.submitBtn.disabled = true;
      this.submitStatus.textContent = 'Filing county apology report...';
      try {
        localStorage.setItem('sorry_truck_name', name);
      } catch {
        // Ignore storage access errors in restricted browsing modes
      }

      const res = await submitScore({
        gameId: 'sorry-world',
        name,
        apologiesOwed: runScore,
        apologiesYelled: this.lastSnapshot.apologiesYelled,
        maxStars: this.lastSnapshot.maxStars,
        survivalSec: Math.max(1, Math.round(this.lastSnapshot.survivalSec)),
        playerId: getOrCreatePlayerId(),
        propsSmashed: this.lastSnapshot.propsSmashed,
        copsWrecked: this.lastSnapshot.copsWrecked,
        midairSpins: this.lastSnapshot.midairSpins,
        buildId: BUILD_ID,
      });

      if (gen !== this.receiptGeneration) return;

      if (res.ok) {
        this.submittedForRun = true;
        if (res.updated === false) {
          const standing = res.entry?.apologiesOwed ?? this.lastBestScore;
          if (standing > runScore) {
            this.lastBestScore = Math.max(this.lastBestScore, standing);
            try {
              localStorage.setItem('sorry_truck_pb', String(this.lastBestScore));
            } catch {
              // Ignore storage access errors in restricted browsing modes
            }
            this.submitStatus.textContent = `Your higher warrant ($${standing.toLocaleString()}) still stands on the board!`;
          } else {
            this.submitStatus.textContent = `Matched your standing warrant ($${standing.toLocaleString()}) on the board!`;
          }
        } else {
          this.submitStatus.textContent = 'Filed on the Global Most Wanted board!';
        }
        const scores = await fetchLeaderboard({ gameId: 'sorry-world', bustCache: true });
        if (gen !== this.receiptGeneration) return;
        renderScores(this.bustedList, scores);
      } else {
        this.submitBtn.disabled = false;
        this.submitStatus.textContent = formatSubmitError(res.error);
      }
    });
  }

  setUpdateAvailable(available: boolean): void {
    this.updateNoticeEl?.classList.toggle('hidden', !available);
  }

  async openBustedReceipt(snap: GameSnapshot, subtitle?: string, ticketAlibi?: string): Promise<void> {
    this.receiptGeneration += 1;
    const gen = this.receiptGeneration;
    this.lastSnapshot = snap;
    this.lastTicketAlibi = (ticketAlibi || subtitle || '').trim();
    this.submittedForRun = false;
    this.submitBtn.disabled = false;
    this.submitStatus.textContent = '';
    this.setUpdateAvailable(this.updateHooks?.isUpdateAvailable() ?? false);

    let prevPb = 0;
    try {
      prevPb = Number(localStorage.getItem('sorry_truck_pb') || '0') || 0;
    } catch {
      prevPb = 0;
    }
    const isNewPb = snap.apologiesOwed > prevPb && snap.apologiesOwed > 0;
    const bestScore = Math.max(prevPb, snap.apologiesOwed);
    if (isNewPb) {
      try {
        localStorage.setItem('sorry_truck_pb', String(bestScore));
      } catch {
        // Ignore storage access errors in restricted browsing modes
      }
    }
    this.lastBestScore = bestScore;
    this.lastIsNewPb = isNewPb;
    this.saveTicketBtn.disabled = false;
    this.saveTicketBtn.textContent = canNativeShareTicket() ? 'SHARE TICKET' : 'SAVE TICKET';

    const subtitleEl = this.bustedDialog.querySelector('.busted-subtitle');
    if (subtitleEl) {
      subtitleEl.textContent = subtitle || '"i\'m sorry... i\'m sorry... i\'m sorry..."';
    }
    document.getElementById('rcpt-score')!.textContent = `$${snap.apologiesOwed.toLocaleString()}`;
    document.getElementById('rcpt-pb')!.textContent = `$${bestScore.toLocaleString()}`;
    document.getElementById('rcpt-new-pb')?.classList.toggle('hidden', !isNewPb);
    document.getElementById('rcpt-apologies')!.textContent = String(snap.apologiesYelled);
    document.getElementById('rcpt-cops')!.textContent = String(snap.copsWrecked);
    document.getElementById('rcpt-laps')!.textContent = (
      snap.distanceMeters / SMALL_EARTH_CIRCUMFERENCE_M
    ).toFixed(1);
    document.getElementById('rcpt-time')!.textContent = formatTime(snap.survivalSec);
    document.getElementById('rcpt-props')!.textContent = String(snap.propsSmashed);

    const badges = evaluateRunBadges({
      treesFelled: snap.treesFelled,
      apologiesYelled: snap.apologiesYelled,
      bigAirCount: snap.bigAirCount,
      buildingsSmashed: snap.buildingsSmashed,
      apologiesOwed: snap.apologiesOwed,
      maxStars: snap.maxStars,
    });
    this.badgesEl.innerHTML = badges
      .map(
        (b) => `
        <div class="rcpt-badge${b.earned ? ' earned' : ''}">
          <span class="rcpt-badge-top">${b.earned ? '✓' : '□'} ${escapeHtml(b.label)}</span>
          <span class="rcpt-badge-hint">${escapeHtml(b.hint)}</span>
        </div>`,
      )
      .join('');

    if (!this.bustedDialog.open) {
      this.bustedDialog.showModal();
    }

    const scores = await fetchLeaderboard({ gameId: 'sorry-world' });
    if (gen !== this.receiptGeneration) return;
    renderScores(this.bustedList, scores);
  }

  async openLeaderboard(): Promise<void> {
    if (this.infoDialog.open) void closeTopLayer(this.infoDialog);
    this.modalList.innerHTML = '<li class="lb-empty">Loading ledger...</li>';
    if (!this.lbDialog.open) {
      this.lbDialog.showModal();
    }
    const scores = await fetchLeaderboard({ gameId: 'sorry-world' });
    renderScores(this.modalList, scores);
  }

  openInfo(): void {
    if (this.lbDialog.open) void closeTopLayer(this.lbDialog);
    if (!this.infoDialog.open) {
      this.infoDialog.showModal();
    }
  }

  toggleInfo(): void {
    if (this.infoDialog.open) {
      void closeTopLayer(this.infoDialog);
    } else {
      this.openInfo();
    }
  }

  isInfoOpen(): boolean {
    return this.infoDialog.open;
  }

  private clearSaveGifTimer(): void {
    if (this.saveGifResetTimer !== null) {
      window.clearTimeout(this.saveGifResetTimer);
      this.saveGifResetTimer = null;
    }
  }

  private revokeReplayUrl(): void {
    this.clearSaveGifTimer();
    if (this.replayGifUrl) {
      URL.revokeObjectURL(this.replayGifUrl);
      this.replayGifUrl = null;
    }
    this.replayGifBlob = null;
  }

  getReplayState(): ReplayUiState {
    return this.replayState;
  }

  setReplayLoading(): void {
    this.revokeReplayUrl();
    this.replayState = 'loading';
    if (this.replayGifEl) {
      this.replayGifEl.removeAttribute('src');
      this.replayGifEl.classList.add('hidden');
    }
    if (this.replayLoadingEl) {
      this.replayLoadingEl.textContent = 'DEVELOPING REPLAY...';
      this.replayLoadingEl.classList.remove('hidden');
    }
    if (this.replayLabelEl) {
      this.replayLabelEl.textContent = 'PROCESSING REPLAY...';
    }
    if (this.saveGifBtn) {
      this.saveGifBtn.textContent = canNativeShareHighlightGif() ? 'SHARE GIF' : 'SAVE REPLAY GIF';
      this.saveGifBtn.disabled = true;
    }
  }

  setReplayProgress(doneFrames: number, totalFrames: number): void {
    if (this.replayState !== 'loading' || !this.replayLoadingEl || totalFrames <= 0) return;
    const pct = Math.max(0, Math.min(100, Math.round((doneFrames / totalFrames) * 100)));
    this.replayLoadingEl.textContent = `DEVELOPING REPLAY... ${pct}%`;
  }

  setReplayGif(blob: Blob, label: string): void {
    this.revokeReplayUrl();
    this.replayState = 'ready';
    this.replayGifBlob = blob;
    this.replayGifLabel = label || 'HIGHWAY MAYHEM';
    const url = URL.createObjectURL(blob);
    this.replayGifUrl = url;
    if (this.replayGifEl) {
      this.replayGifEl.src = url;
      this.replayGifEl.classList.remove('hidden');
    }
    if (this.replayLoadingEl) {
      this.replayLoadingEl.classList.add('hidden');
    }
    if (this.replayLabelEl) {
      this.replayLabelEl.textContent = this.replayGifLabel;
    }
    if (this.saveGifBtn) {
      this.saveGifBtn.disabled = false;
      this.saveGifBtn.textContent = canNativeShareHighlightGif() ? 'SHARE GIF' : 'SAVE REPLAY GIF';
    }
  }

  setReplayUnavailable(message = 'NO REPLAY CAPTURED'): void {
    this.revokeReplayUrl();
    this.replayState = 'unavailable';
    if (this.replayGifEl) {
      this.replayGifEl.removeAttribute('src');
      this.replayGifEl.classList.add('hidden');
    }
    if (this.replayLoadingEl) {
      this.replayLoadingEl.textContent = message;
      this.replayLoadingEl.classList.remove('hidden');
    }
    if (this.replayLabelEl) {
      this.replayLabelEl.textContent = 'NO SIGNAL';
    }
    if (this.saveGifBtn) {
      this.saveGifBtn.textContent = canNativeShareHighlightGif() ? 'SHARE GIF' : 'SAVE REPLAY GIF';
      this.saveGifBtn.disabled = true;
    }
  }

  clearReplay(): void {
    this.revokeReplayUrl();
    this.replayState = 'idle';
    this.replayGifLabel = 'HIGHWAY MAYHEM';
    if (this.replayGifEl) {
      this.replayGifEl.removeAttribute('src');
      this.replayGifEl.classList.add('hidden');
    }
    if (this.replayLoadingEl) {
      this.replayLoadingEl.textContent = 'DEVELOPING REPLAY...';
      this.replayLoadingEl.classList.remove('hidden');
    }
    if (this.replayLabelEl) {
      this.replayLabelEl.textContent = 'HIGHWAY MAYHEM';
    }
    if (this.saveGifBtn) {
      this.saveGifBtn.textContent = canNativeShareHighlightGif() ? 'SHARE GIF' : 'SAVE REPLAY GIF';
      this.saveGifBtn.disabled = true;
    }
  }

  closeAll(): void {
    this.receiptGeneration += 1;
    if (this.bustedDialog.open) void closeTopLayer(this.bustedDialog);
    if (this.lbDialog.open) void closeTopLayer(this.lbDialog);
    if (this.infoDialog.open) void closeTopLayer(this.infoDialog);
  }

  isAnyOpen(): boolean {
    return this.bustedDialog.open || this.lbDialog.open || this.infoDialog.open;
  }

  isLeaderboardOpen(): boolean {
    return this.lbDialog.open;
  }
}
