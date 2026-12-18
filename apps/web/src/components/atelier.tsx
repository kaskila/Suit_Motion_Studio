/**
 * The artwork beside the sign-in forms: a tailor's atelier. Charcoal
 * pinstripe cloth, a pattern draft of a jacket drawn in gold chalk, and a
 * tape measure. Made only of type, CSS and line art, so there is nothing to
 * license and no store's work on a public page.
 */

/** The jacket's lines, drawn in this order. Coordinates are in a 300 × 380 box. */
const JACKET = [
  // Shoulders, from the collar out.
  'M122 34 C100 40 70 48 46 62',
  'M178 34 C200 40 230 48 254 62',
  // Sides, with a gentle waist.
  'M46 62 C40 140 50 200 44 250 C40 290 42 320 40 344',
  'M254 62 C260 140 250 200 256 250 C260 290 258 320 260 344',
  // Lapels: collar, notch, then the roll line down to the button.
  'M122 34 L104 92 L116 98 L98 108 L150 214',
  'M178 34 L196 92 L184 98 L202 108 L150 214',
  // Shirt and tie in the opening.
  'M134 34 L150 112 L166 34',
  'M145 50 L150 60 L155 50 M147 60 L150 106 L153 60',
  // Fronts down to the hem, cut away at the bottom.
  'M150 214 C149 260 148 300 140 350 C110 352 70 350 40 344',
  'M150 214 C151 260 152 300 160 350 C190 352 230 350 260 344',
  // Pockets: breast, then the two flaps.
  'M190 140 L226 136',
  'M62 262 L116 266 L116 276 L62 272 Z',
  'M184 266 L238 262 L238 272 L184 276 Z',
];

/** Dashed construction lines of the pattern draft. */
const GUIDES = ['M150 14 V366', 'M24 128 H276', 'M24 214 H276', 'M24 300 H276'];

/**
 * When each part of the headline comes in, in seconds after the page opens:
 * the letters rise one by one, "Studio" writes in, a needle sews the line
 * under it, then the tagline rises.
 */
const TIMING = {
  firstLetter: 0.15,
  letterGap: 0.055,
  studio: 0.85,
  studioFor: 0.9,
  sew: 1.55,
  sewFor: 1.1,
  tagline: 2.35,
};

const TITLE = 'Suit Motion';

/** "Suit Motion" letter by letter, then "Studio" written in. Read out whole by screen readers. */
function StitchedTitle() {
  return (
    <p
      className="mt-5 font-display text-5xl leading-[0.95] font-medium sm:text-6xl"
      aria-label="Suit Motion Studio"
    >
      <span aria-hidden="true">
        {[...TITLE].map((ch, i) => (
          <span
            key={i}
            className="atelier-letter inline-block"
            style={{ animationDelay: `${TIMING.firstLetter + i * TIMING.letterGap}s` }}
          >
            {ch === ' ' ? '\u00a0' : ch}
          </span>
        ))}
        <span
          className="atelier-write block pr-3 italic text-[#d8b878]"
          style={{ animationDelay: `${TIMING.studio}s`, animationDuration: `${TIMING.studioFor}s` }}
        >
          Studio
        </span>
      </span>
    </p>
  );
}

/** The dashed seam under the title, sewn from left to right by a small gold needle. */
function SewnLine() {
  const timing = { animationDelay: `${TIMING.sew}s`, animationDuration: `${TIMING.sewFor}s` };
  return (
    <div className="relative mt-5 h-3 w-40 text-[#c9a96a]" aria-hidden="true">
      <svg className="atelier-sew h-3 w-40" viewBox="0 0 160 12" style={timing}>
        <path d="M0 6 H160" stroke="currentColor" strokeWidth="1" strokeDasharray="6 5" />
      </svg>
      <span className="atelier-needle absolute left-0 top-1/2" style={timing}>
        <span className="atelier-needle-bob block" style={{ animationDelay: `${TIMING.sew}s` }}>
          {/* The point (top right) sits on the seam where it is being sewn; eye and thread trail behind. */}
          <svg className="-ml-[25px] -mt-[7px] h-8 w-8 overflow-visible" viewBox="0 0 24 24">
            <path d="M19 5 L4 20" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            <ellipse cx="5.6" cy="18.4" rx="1.1" ry="0.45" transform="rotate(-45 5.6 18.4)" fill="#181716" />
            <path
              d="M5.6 18.4 C3 19 -2 17 -9 19"
              stroke="#e6cf9a"
              strokeWidth="0.6"
              fill="none"
              opacity="0.8"
            />
          </svg>
        </span>
      </span>
    </div>
  );
}

export function AtelierPanel() {
  return (
    <aside className="atelier-cloth relative isolate flex flex-col justify-between overflow-hidden px-8 py-10 text-[#efe7d8] sm:px-12 lg:min-h-screen lg:py-14">
      <div className="relative z-10">
        <p className="atelier-rise text-[11px] font-medium uppercase tracking-[0.42em] text-[#c9a96a]">
          Atelier
        </p>
        <StitchedTitle />
        <SewnLine />
        <p
          className="atelier-rise mt-6 max-w-sm font-display text-2xl leading-snug text-[#e6dccb] xl:max-w-[16rem]"
          style={{ animationDelay: `${TIMING.tagline}s` }}
        >
          From one suit photo to a model, a film, and the words to sell it.
        </p>
      </div>

      <svg
        viewBox="0 0 300 380"
        className="atelier-draft pointer-events-none absolute -right-10 bottom-16 hidden h-[66%] text-[#c9a96a] xl:block"
        aria-hidden="true"
      >
        <g
          className="atelier-guides"
          stroke="currentColor"
          strokeWidth="0.6"
          strokeDasharray="3 5"
          fill="none"
        >
          {GUIDES.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
        <g className="atelier-labels" fill="currentColor" fontSize="8" fontStyle="italic" letterSpacing="1">
          <text x="250" y="124" textAnchor="end">
            chest
          </text>
          <text x="250" y="210" textAnchor="end">
            waist
          </text>
          <text x="250" y="296" textAnchor="end">
            hip
          </text>
          <text x="156" y="22">
            CF
          </text>
        </g>
        <g fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          {JACKET.map((d, i) => (
            <path
              key={d}
              d={d}
              pathLength={1}
              className="atelier-line"
              style={{ animationDelay: `${0.25 + i * 0.18}s` }}
            />
          ))}
        </g>
        {[232, 268].map((y, i) => (
          <circle
            key={y}
            cx="150"
            cy={y}
            r="4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            className="atelier-button"
            style={{ animationDelay: `${2.8 + i * 0.2}s` }}
          />
        ))}
      </svg>

      <ul className="atelier-rise relative z-10 mt-10 hidden space-y-3 text-sm text-[#d9cfbf] lg:block">
        {[
          ['I', 'A model photo, checked against your suit'],
          ['II', 'A 16-second vertical film'],
          ['III', 'Captions for five platforms'],
        ].map(([n, text]) => (
          <li key={n} className="flex items-baseline gap-4">
            <span className="w-7 font-display text-lg italic text-[#c9a96a]">{n}</span>
            {text}
          </li>
        ))}
      </ul>

      <TapeMeasure />
    </aside>
  );
}

/** A strip of tailor's tape across the bottom corner, in centimetres. */
function TapeMeasure() {
  return (
    <div
      className="atelier-tape pointer-events-none absolute -bottom-3 -left-8 hidden h-9 w-[130%] -rotate-[4deg] lg:block"
      aria-hidden="true"
    >
      <div className="flex h-full items-end">
        {Array.from({ length: 30 }, (_, i) => (
          <span
            key={i}
            className="w-10 shrink-0 pb-1 pl-0.5 text-[9px] leading-none font-semibold text-[#3a2f1d]"
          >
            {i + 1}
          </span>
        ))}
      </div>
    </div>
  );
}
