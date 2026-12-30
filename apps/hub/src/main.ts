import './styles.css';
import {
  fetchLeaderboard,
  type GameId,
  type LeaderboardScore,
} from '@sorry-truck/shared/api/leaderboardClient';
import { HUB_GAMES, type HubGameEntry } from './games';

const MUTE_KEY = 'sorry_truck_muted';

const SPEAKER_ON_SVG =
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">' +
  '<path d="M4 9.5h4.2L13 5.5v13l-4.8-4H4z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
  '<path d="M16.2 8.7a4.6 4.6 0 0 1 0 6.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' +
  '<path d="M19.1 5.9a8.6 8.6 0 0 1 0 12.2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' +
  '</svg>';

const SPEAKER_OFF_SVG =
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">' +
  '<path d="M4 9.5h4.2L13 5.5v13l-4.8-4H4z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
  '<path d="M16.5 9.2l5 5.6M21.5 9.2l-5 5.6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>' +
  '</svg>';

function renderHogRashPosterSvg(label: string): string {
  return `
  <div class="media" role="img" aria-label="${escapeHtml(label)}">
    <svg viewBox="0 0 640 360" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="hrSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#141c36" />
          <stop offset="52%" stop-color="#3b264e" />
          <stop offset="82%" stop-color="#d94e28" />
          <stop offset="100%" stop-color="#f5b874" />
        </linearGradient>
        <linearGradient id="hrRoad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#222a36" />
          <stop offset="100%" stop-color="#0d1117" />
        </linearGradient>
      </defs>
      <rect width="640" height="360" fill="url(#hrSky)" />
      <circle cx="320" cy="214" r="64" fill="#facc15" opacity="0.24" />
      <circle cx="320" cy="214" r="38" fill="#ffe484" opacity="0.72" />
      <polygon points="0,224 85,152 145,204 210,162 290,224" fill="#182032" />
      <polygon points="350,224 430,158 495,198 565,142 640,224" fill="#182032" />
      <rect x="0" y="218" width="640" height="142" fill="url(#hrRoad)" />
      <polygon points="292,218 348,218 560,360 80,360" fill="#19202b" stroke="#39ff14" stroke-opacity="0.25" stroke-width="2" />
      <line x1="320" y1="224" x2="320" y2="254" stroke="#facc15" stroke-width="5" />
      <line x1="320" y1="274" x2="320" y2="318" stroke="#facc15" stroke-width="8" />
      <line x1="320" y1="336" x2="320" y2="360" stroke="#facc15" stroke-width="11" />
      <g transform="translate(320,276)">
        <ellipse cx="0" cy="40" rx="88" ry="12" fill="#ff5a00" opacity="0.3" />
        <polygon points="-42,10 -12,-14 14,-14 44,10 18,32 -18,32" fill="#111317" stroke="#f6f1e1" stroke-width="3" />
        <circle cx="-26" cy="28" r="14" fill="#111317" stroke="#f6f1e1" stroke-width="3" />
        <circle cx="26" cy="28" r="14" fill="#111317" stroke="#f6f1e1" stroke-width="3" />
        <circle cx="0" cy="-2" r="10" fill="#facc15" />
        <path d="M-24 -8 L-52 -24 M24 -8 L52 -24" stroke="#ff5a00" stroke-width="5" stroke-linecap="round" />
      </g>
      <g transform="translate(46,42) rotate(-3)">
        <rect x="0" y="0" width="236" height="62" fill="#f6f1e1" stroke="#111317" stroke-width="5" />
        <rect x="6" y="6" width="224" height="50" fill="none" stroke="#d91e26" stroke-width="3" />
        <text x="118" y="42" text-anchor="middle" fill="#d91e26" font-family="Bungee, Impact, sans-serif" font-size="31" font-weight="700">HOG RASH</text>
      </g>
    </svg>
  </div>`;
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

function formatTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function loadMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

function renderCard(game: HubGameEntry): string {
  const media = game.previewImg
    ? `<img src="${escapeHtml(game.previewImg)}" alt="${escapeHtml(game.previewAlt)}" width="1200" height="630" />`
    : renderHogRashPosterSvg(game.previewAlt);

  return `
  <article class="game-card" data-game-id="${escapeHtml(game.id)}">
    ${media}
    <footer>
      <h2><a class="card-link" href="${escapeHtml(game.href)}">${escapeHtml(game.title)}</a></h2>
      <div class="card-actions">
        <span class="cta-label" aria-hidden="true">PLAY</span>
        <button type="button" class="btn-records" data-records-game="${escapeHtml(game.id)}">MOST WANTED</button>
      </div>
    </footer>
  </article>`;
}

function renderScoreRows(listEl: HTMLElement, scores: LeaderboardScore[]): void {
  if (scores.length === 0) {
    listEl.innerHTML = '<li class="lb-empty">No scores yet.</li>';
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

function initMuteControl(): void {
  const btn = document.getElementById('hub-mute-btn') as HTMLButtonElement | null;
  if (!btn) return;

  let muted = loadMuted();
  const apply = () => {
    btn.classList.toggle('is-muted', muted);
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    btn.setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
    btn.innerHTML = muted ? SPEAKER_OFF_SVG : SPEAKER_ON_SVG;
  };
  apply();
  btn.addEventListener('click', () => {
    muted = !muted;
    saveMuted(muted);
    apply();
  });
}

function initLeaderboardDialog(cache: Map<GameId, LeaderboardScore[]>): void {
  const dialog = document.getElementById('hub-lb-dialog') as HTMLDialogElement | null;
  const titleEl = document.getElementById('hub-lb-title');
  const listEl = document.getElementById('hub-lb-list');
  if (!dialog || !titleEl || !listEl) return;

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutside(e);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    });
  }

  document.querySelectorAll<HTMLButtonElement>('[data-records-game]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const gameId = btn.dataset.recordsGame as GameId | undefined;
      const game = HUB_GAMES.find((g) => g.id === gameId);
      if (!game) return;
      titleEl.textContent = game.title.toUpperCase();
      const existing = cache.get(game.id);
      if (existing) {
        renderScoreRows(listEl, existing);
      } else {
        listEl.innerHTML = '<li class="lb-empty">Loading...</li>';
      }
      if (!dialog.open) dialog.showModal();
      const fresh = await fetchLeaderboard({ gameId: game.id });
      cache.set(game.id, fresh);
      renderScoreRows(listEl, fresh);
    });
  });
}

function bootstrap(): void {
  initMuteControl();
  const grid = document.getElementById('arcade-grid');
  if (grid) {
    grid.innerHTML = HUB_GAMES.map(renderCard).join('');
  }

  const scoreCache = new Map<GameId, LeaderboardScore[]>();
  initLeaderboardDialog(scoreCache);
}

bootstrap();
