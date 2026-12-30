import './styles.css';
import { fetchLeaderboard } from '@sorry-truck/shared/api/leaderboardClient';
import { HOG_RASH_BIKES, HOG_RASH_WEAPONS } from './meta';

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

function bootstrap(): void {
  const bikesEl = document.getElementById('hr-bikes');
  if (bikesEl) {
    bikesEl.innerHTML = HOG_RASH_BIKES.map(
      (b) => `
      <article class="hr-bike-card">
        <span class="hr-bike-accent" style="background:${escapeHtml(b.accent)}" aria-hidden="true"></span>
        <h3>${escapeHtml(b.name)}</h3>
        <span class="hr-bike-style">${escapeHtml(b.style)}</span>
        <p>${escapeHtml(b.note)}</p>
      </article>`,
    ).join('');
  }

  const weaponsEl = document.getElementById('hr-weapons');
  if (weaponsEl) {
    weaponsEl.innerHTML = HOG_RASH_WEAPONS.map(
      (w) => `
      <li>
        <strong>${escapeHtml(w.name)}</strong>
        <span>${escapeHtml(w.role)}</span>
      </li>`,
    ).join('');
  }

  const lbList = document.getElementById('hr-lb-list');
  if (lbList) {
    void fetchLeaderboard({ gameId: 'hog-rash' }).then((scores) => {
      if (scores.length === 0) {
        lbList.innerHTML = '<li class="hr-lb-empty">No scores yet.</li>';
        return;
      }
      lbList.innerHTML = scores
        .slice(0, 10)
        .map(
          (s, idx) => `
          <li>
            <span>${idx + 1}.</span>
            <span>${escapeHtml(s.name)}</span>
            <span class="hr-lb-cash">$${s.apologiesOwed.toLocaleString()}</span>
          </li>`,
        )
        .join('');
    });
  }
}

bootstrap();
