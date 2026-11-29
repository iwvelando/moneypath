import type { ComponentChildren } from 'preact';

/**
 * Hand-rolled inline SVG icons: 16px grid, stroked with currentColor so they
 * inherit each theme's text color. All decorative — every icon is aria-hidden
 * and the adjacent text carries the meaning.
 */

interface IconProps {
  children: ComponentChildren;
}

function Icon({ children }: IconProps) {
  return (
    <svg
      class="icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      {children}
    </svg>
  );
}

/** Two slider rails with knobs — simulation settings. */
export function IconSliders() {
  return (
    <Icon>
      <line x1="2" y1="4.5" x2="14" y2="4.5" />
      <circle cx="6" cy="4.5" r="1.7" fill="var(--surface)" />
      <line x1="2" y1="11.5" x2="14" y2="11.5" />
      <circle cx="10" cy="11.5" r="1.7" fill="var(--surface)" />
    </Icon>
  );
}

/** Stacked layers — settings shared by every scenario. */
export function IconLayers() {
  return (
    <Icon>
      <path d="M8 1.8 L14 5 L8 8.2 L2 5 Z" />
      <path d="M2 8.2 L8 11.4 L14 8.2" />
      <path d="M2 11.4 L8 14.6 L14 11.4" />
    </Icon>
  );
}

/** A branching line — alternative scenarios diverging from one plan. */
export function IconBranch() {
  return (
    <Icon>
      <circle cx="4" cy="3.4" r="1.7" />
      <circle cx="4" cy="12.6" r="1.7" />
      <circle cx="12" cy="5.6" r="1.7" />
      <line x1="4" y1="5.1" x2="4" y2="10.9" />
      <path d="M4 9.5 C4 7.6 12 9.4 12 7.3" />
    </Icon>
  );
}

/** A shield with a level line — guardrails every path is held to. */
export function IconShield() {
  return (
    <Icon>
      <path d="M8 1.6 L13.6 3.6 V7.6 C13.6 11 11.2 13.4 8 14.6 C4.8 13.4 2.4 11 2.4 7.6 V3.6 Z" />
      <line x1="5.2" y1="8.4" x2="10.8" y2="8.4" />
    </Icon>
  );
}

/** Calendar with a marked day — dated cash events. */
/** A lightning bolt — a shock laid over every path. */
export function IconBolt() {
  return (
    <Icon>
      <path d="M9.2 1.6 L3.6 9 H7.6 L6.8 14.4 L12.4 7 H8.4 Z" />
    </Icon>
  );
}

/** A fork in the path: one way in, two ways on. */
export function IconChoice() {
  return (
    <Icon>
      <line x1="8" y1="14" x2="8" y2="8.5" />
      <path d="M8 8.5 C8 6 3.5 6.5 3.5 2.5" />
      <path d="M8 8.5 C8 6 12.5 6.5 12.5 2.5" />
      <path d="M1.9 4.1 L3.5 2.5 L5.1 4.1" />
      <path d="M10.9 4.1 L12.5 2.5 L14.1 4.1" />
    </Icon>
  );
}

export function IconCalendar() {
  return (
    <Icon>
      <rect x="2" y="3" width="12" height="11" rx="2" />
      <line x1="2" y1="6.5" x2="14" y2="6.5" />
      <line x1="5.5" y1="1.5" x2="5.5" y2="3.8" />
      <line x1="10.5" y1="1.5" x2="10.5" y2="3.8" />
      <circle cx="8" cy="10.3" r="1.1" fill="currentColor" stroke="none" />
    </Icon>
  );
}

/** Percent sign — loans and their interest. */
export function IconPercent() {
  return (
    <Icon>
      <line x1="3.6" y1="12.4" x2="12.4" y2="3.6" />
      <circle cx="4.9" cy="4.9" r="2" />
      <circle cx="11.1" cy="11.1" r="2" />
    </Icon>
  );
}

/** A house — assets, the things a plan owns. */
export function IconHome() {
  return (
    <Icon>
      <path d="M2.5 7.6 8 3l5.5 4.6" />
      <path d="M4 6.6V13h8V6.6" />
      <path d="M6.6 13V9.8h2.8V13" />
    </Icon>
  );
}

/** Rising bars — invested balances growing. */
export function IconGrowth() {
  return (
    <Icon>
      <line x1="2.2" y1="13.8" x2="13.8" y2="13.8" />
      <line x1="4.6" y1="13.8" x2="4.6" y2="10" stroke-width="2.1" />
      <line x1="8" y1="13.8" x2="8" y2="7.2" stroke-width="2.1" />
      <line x1="11.4" y1="13.8" x2="11.4" y2="4.4" stroke-width="2.1" />
    </Icon>
  );
}

/** Compact version of the branching-path logo, simplified for small sizes.
 * Keep its geometry in sync with public/favicon.svg and make-favicons.sh.
 */
export function BrandMark({ size = 34 }: { size?: number }) {
  return (
    <svg
      class="brandmark"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden="true"
      fill="none"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M12 19C18 24 23 17 28 17" stroke="var(--series-liquid)" stroke-width="1.7" />
      <path d="M4 25C8 25 8 18 12 19S20 10 28 6" stroke="var(--accent)" stroke-width="2" />
      <g fill="var(--bg)" stroke="var(--accent)" stroke-width="1.6">
        <circle cx="4" cy="25" r="1.8" />
        <circle cx="12" cy="19" r="1.8" />
        <circle cx="28" cy="6" r="1.8" />
      </g>
    </svg>
  );
}

/** Full logo: one shared beginning, several possible futures.
 * The standalone README asset is public/moneypath.svg.
 */
export function PathSketch() {
  return (
    <svg class="path-sketch" viewBox="0 0 260 100" fill="none" aria-hidden="true">
      <path class="path-sketch__guide" d="M8 85H250M8 50H250M8 15H250" />
      <path class="path-sketch__alternative" d="M10 78C48 78 50 52 87 58S140 70 173 49S212 48 247 35" />
      <path class="path-sketch__main" d="M10 78C48 78 50 52 87 58S130 40 163 34S211 28 247 10" />
      <circle cx="10" cy="78" r="4" />
      <circle cx="87" cy="58" r="4" />
      <circle cx="163" cy="34" r="4" />
      <circle cx="247" cy="10" r="4" />
    </svg>
  );
}

/** Muted placeholder line for chart-less moments. Decorative only. */
export function EmptyChartSketch() {
  return (
    <svg
      class="empty-sketch"
      viewBox="0 0 140 36"
      width="140"
      height="36"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M4 30 C24 30 26 14 44 16 S70 28 88 22 S120 6 132 8" stroke-dasharray="1 6" />
      <circle cx="132" cy="8" r="2.6" fill="currentColor" stroke="none" />
    </svg>
  );
}
