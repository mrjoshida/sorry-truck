export type NewsEventKind =
  | 'tree'
  | 'building'
  | 'cruiser'
  | 'gaspump'
  | 'canopy'
  | 'powerup'
  | 'repair'
  | 'bigair'
  | 'stunt'
  | 'horn'
  | 'star'
  | 'busted';

const DEFAULT_HEADLINE = 'POLITE SKULL SEMI ON THE LOOSE!';

const STYLE_ELEMENT_ID = 'news-ticker-styles';

const HEADLINE_BUILDERS: Record<NewsEventKind, Array<(n: number) => string>> = {
  tree: [
    (n) => `SUSPECT APOLOGIZES FOR ${n} ${n === 1 ? 'TREE' : 'TREES'}`,
    (n) => `PARKS DEPT COUNTS ${n} APOLOGETIC ${n === 1 ? 'OAK' : 'OAKS'}`,
    (n) => `TIMBER: ${n} ${n === 1 ? 'STUMP' : 'STUMPS'} LEFT, ARBORISTS WEEP`,
    () => 'SKULL SEMI APOLOGIZES TO SQUIRRELS',
  ],
  building: [
    () => 'CROISSANT EMERGENCY AT SORRY BAKERY!',
    (n) => `ASSESSOR FAINTS: ${n} ${n === 1 ? 'SHOP' : 'SHOPS'} FLATTENED`,
    () => 'SEMI OPENS SURPRISE DRIVE-THRU WALL',
    () => 'MAYOR OFFERS KEY, BEGS RIG TO LEAVE',
  ],
  cruiser: [
    (n) => `SHERIFF DOWN ${n} ${n === 1 ? 'CRUISER' : 'CRUISERS'} TODAY`,
    () => 'DEPUTY BUMPER STAMPED: SORRRY!',
    (n) => `TOW YARD LOGS ${n} ${n === 1 ? 'WRECK' : 'WRECKS'} SO FAR`,
    () => 'PATROL SUV STUCK IN ROUNDABOUT LOOP',
  ],
  gaspump: [
    () => 'GAS STATION NOW AN EXPRESS FIREWORK',
    (n) => `${n} FUEL ${n === 1 ? 'PUMP' : 'PUMPS'} LAUNCHED INTO ORBIT`,
    () => 'NO SKULL SEMIS AT FUEL ISLAND 2!',
    () => 'UNLEASHED DIESEL REPORTED AT MART',
  ],
  canopy: [
    () => 'OPE! & GO CANOPY COMPLETELY FLATTENED!',
    () => 'STATION ROOF TAKES EARLY LUNCH BREAK',
  ],
  powerup: [
    () => 'SUSPECT GRABS QUESTIONABLE ROADSIDE BUFF',
    () => 'CH.04: SEMI NOW RUNNING ON PURE CAFFEINE',
  ],
  repair: [
    () => 'SHERIFF: STOP VISITING TIRE BARN!',
    () => 'MECHANIC ACCEPTS SORRY, NOT IOU',
    () => 'CH.04: RIG RUNS ON REMORSE & SPARKS',
    () => '0.8 SEC RECORD DING REMOVAL!',
  ],
  bigair: [
    () => 'FAA LOGS SEMI AS COMMUTER FLIGHT',
    () => 'GRAVITY QUITS AFTER RAMP LAUNCH',
    () => 'RIG WAVED POLITELY FROM 30 FT UP',
    () => 'FLYING BANDANA SPOTTED ON RADAR',
  ],
  stunt: [
    () => 'SEMI PULLS POLITE 360 OVER COUNTY',
    () => 'JUDGES SCORE APOLOGY SPIN 10/10',
    () => 'AIRBORNE PIROUETTE STUNS SHERIFF',
  ],
  horn: [
    () => 'AIR HORN: 140 DECIBELS OF POLITE',
    () => 'AUDIO TECH: YES, HE IS SORRRY',
    (n) => `HOTLINE LOGS ${n} ${n === 1 ? 'APOLOGY' : 'APOLOGIES'}`,
    () => 'COWS STUNNED BY POLITE AIR HORN',
  ],
  star: [
    (n) =>
      n >= 4
        ? `HEAT ${n}: CH.04 CHOPPER IS AIRBORNE!`
        : `WANTED LEVEL HITS ${n}: DONUTS DROPPED`,
    (n) =>
      n >= 5
        ? 'FIVE-STAR ALERT: ALL UNITS RESPOND!'
        : `HEAT ${n} ${n === 1 ? 'STAR' : 'STARS'}: STILL SAYING SORRY`,
    (n) => `SCANNER: ${n} STARS OF POLITE CHAOS`,
    () => 'SHERIFF ASKS ALL TO STAY INDOORS',
  ],
  busted: [
    () => 'SEMI CITED, STILL SAYING SORRY',
    () => 'SUSPECT SIGNS TICKET IN ALL CAPS',
    () => 'CH.04 OUT: BAKERY SWEEPS UP',
    () => 'OFFICIAL: HE WAS VERY SORRRY',
  ],
};

function sanitizeCount(count?: number): number {
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 1) return 1;
  return Math.floor(count);
}

/**
 * Pure deterministic (when seed is supplied) local-news headline generator.
 * Guarantees crisp broadcast copy with zero em dashes or en dashes.
 */
export function pickHeadline(kind: NewsEventKind, count?: number, seed?: number): string {
  const pool = HEADLINE_BUILDERS[kind];
  const n = sanitizeCount(count);
  const idx =
    typeof seed === 'number' && Number.isFinite(seed)
      ? Math.abs(Math.floor(seed)) % pool.length
      : Math.floor(Math.random() * pool.length);
  return pool[idx](n);
}

function ensureStylesInjected(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = `
    .news-ticker {
      position: absolute;
      left: 50%;
      bottom: max(18px, env(safe-area-inset-bottom));
      transform: translateX(-50%);
      z-index: 11;
      display: flex;
      align-items: stretch;
      width: min(620px, calc(100vw - 410px));
      min-width: 280px;
      border: 3px solid #111317;
      border-radius: 3px;
      background: #111317;
      box-shadow: 5px 5px 0 rgba(0, 0, 0, 0.78);
      pointer-events: none;
      overflow: hidden;
      font-family: 'Space Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
      transition: opacity 0.18s ease;
    }

    /* Hide during BUSTED so it never clips under the right-aligned citation dialog */
    .news-ticker.is-busted {
      opacity: 0;
      visibility: hidden;
    }

    .news-ticker-bug {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
      padding: 5px 9px;
      background: #d91e26;
      color: #f7f3e3;
      border-right: 3px solid #111317;
      font-family: 'Bungee', 'Arial Black', Impact, sans-serif;
      font-size: 0.7rem;
      letter-spacing: 0.05em;
      white-space: nowrap;
    }

    .news-ticker-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #facc15;
      animation: newsDotPulse 0.9s steps(2, start) infinite;
    }

    @keyframes newsDotPulse {
      to { opacity: 0.25; }
    }

    .news-ticker-track {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      padding: 5px 12px;
      background: #f7f3e3;
      color: #111317;
      overflow: hidden;
    }

    .news-ticker-text {
      display: block;
      width: 100%;
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.03em;
      white-space: nowrap;
      text-align: center;
    }

    @media (prefers-reduced-motion: no-preference) {
      .news-ticker-text.flash {
        animation: newsHeadlinePop 0.26s ease-out;
      }
    }

    @keyframes newsHeadlinePop {
      0% { transform: translateY(7px); opacity: 0.78; }
      100% { transform: translateY(0); opacity: 1; }
    }

    @media (max-width: 820px) {
      .news-ticker {
        bottom: calc(max(14px, env(safe-area-inset-bottom)) + 154px);
        width: calc(100vw - 16px);
        max-width: 440px;
        min-width: 0;
        border-width: 2px;
        box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.78);
      }

      .news-ticker-bug {
        padding: 4px 6px;
        font-size: 0.56rem;
        gap: 4px;
        border-right-width: 2px;
      }

      .news-ticker-extra {
        display: none;
      }

      .news-ticker-track {
        padding: 4px 7px;
      }

      .news-ticker-text {
        font-size: 0.58rem;
        letter-spacing: 0.01em;
        white-space: normal;
        line-height: 1.2;
      }
    }

    @media (max-height: 500px) and (max-width: 960px) {
      .news-ticker {
        bottom: max(10px, env(safe-area-inset-bottom));
        width: min(390px, calc(100vw - 380px));
        min-width: 160px;
        border-width: 2px;
        box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.78);
      }

      .news-ticker-bug {
        padding: 3px 6px;
        font-size: 0.54rem;
        gap: 4px;
        border-right-width: 2px;
      }

      .news-ticker-extra {
        display: none;
      }

      .news-ticker-track {
        padding: 3px 7px;
      }

      .news-ticker-text {
        font-size: 0.56rem;
        letter-spacing: 0.01em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        line-height: 1.2;
      }
    }
  `;
  document.head.appendChild(style);
}

/**
 * Reactive CH.04 Breaking News broadcast chyron controller.
 * Hidden on title screen, mobile-safe above touch controls during play, lifts above cinema bar on BUSTED.
 */
export class NewsTicker {
  private readonly root: HTMLElement | null;
  private readonly textEl: HTMLElement | null;
  private seedCounter = 0;
  private lastPushMs = 0;
  private lastKind: NewsEventKind | null = null;
  private isBusted = false;

  constructor(mountRoot: HTMLElement) {
    if (typeof document === 'undefined') {
      this.root = null;
      this.textEl = null;
      return;
    }

    ensureStylesInjected();

    const root = document.createElement('aside');
    root.className = 'news-ticker hidden';
    root.setAttribute('aria-live', 'polite');
    root.setAttribute('aria-atomic', 'true');

    const bug = document.createElement('div');
    bug.className = 'news-ticker-bug';
    const dot = document.createElement('span');
    dot.className = 'news-ticker-dot';
    dot.setAttribute('aria-hidden', 'true');
    const bugLabel = document.createElement('span');
    bugLabel.textContent = 'CH.04';
    const bugExtra = document.createElement('span');
    bugExtra.className = 'news-ticker-extra';
    bugExtra.textContent = ' BREAKING';
    bugLabel.append(bugExtra);
    bug.append(dot, bugLabel);

    const track = document.createElement('div');
    track.className = 'news-ticker-track';
    const textEl = document.createElement('span');
    textEl.className = 'news-ticker-text';
    textEl.textContent = DEFAULT_HEADLINE;
    track.append(textEl);

    root.append(bug, track);
    mountRoot.appendChild(root);

    this.root = root;
    this.textEl = textEl;
  }

  setVisible(visible: boolean): void {
    if (!this.root) return;
    this.root.classList.toggle('hidden', !visible);
  }

  pushEvent(
    kind: NewsEventKind,
    count?: number,
    customHeadline?: string,
    forcePriority?: boolean,
  ): void {
    if (!this.root || !this.textEl) return;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const isPriority =
      kind === 'busted' ||
      kind === 'star' ||
      kind === 'repair' ||
      kind === 'canopy' ||
      kind === 'powerup' ||
      (forcePriority ?? Boolean(customHeadline));

    if (kind === 'busted') {
      this.isBusted = true;
      this.root.classList.add('is-busted');
    } else if (this.isBusted) {
      // Keep the busted headline sticky until reset()
      return;
    }

    // Throttle repetitive non-priority spam so headlines stay readable
    if (!isPriority && kind !== this.lastKind && now - this.lastPushMs < 1100) {
      return;
    }
    if (!isPriority && kind === this.lastKind && now - this.lastPushMs < 450) {
      return;
    }

    this.lastPushMs = now;
    this.lastKind = kind;
    this.seedCounter += 1;

    this.textEl.textContent = customHeadline ?? pickHeadline(kind, count, this.seedCounter);
    this.textEl.classList.remove('flash');
    // Restart animation without querying layout via getBoundingClientRect
    void this.textEl.offsetWidth;
    this.textEl.classList.add('flash');
  }

  reset(): void {
    this.isBusted = false;
    this.lastKind = null;
    this.lastPushMs = 0;
    if (!this.root || !this.textEl) return;
    this.root.classList.remove('is-busted');
    this.textEl.textContent = DEFAULT_HEADLINE;
    this.textEl.classList.remove('flash');
  }
}
