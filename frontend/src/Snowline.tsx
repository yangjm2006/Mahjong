import { memo } from "react";

// The opening scene sits behind the title and table. Static layers keep it still
// during text entry and let the same ink and paper colours work at every size.
export const Snowline = memo(function Snowline() {
  return (
    <svg
      aria-hidden="true"
      className="snowline"
      viewBox="0 0 1440 390"
      preserveAspectRatio="xMidYMax slice"
    >
      <defs>
        <linearGradient id="ridge" x2="0" y2="1">
          <stop stopColor="var(--color-sky)" stopOpacity=".36" />
          <stop offset="1" stopColor="var(--color-sky)" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="window-light">
          <stop stopColor="var(--table-trim)" stopOpacity=".9" />
          <stop offset=".34" stopColor="var(--table-trim)" stopOpacity=".25" />
          <stop offset="1" stopColor="var(--table-trim)" stopOpacity="0" />
        </radialGradient>
        <pattern
          id="flurries"
          width="347"
          height="179"
          patternUnits="userSpaceOnUse"
          fill="var(--color-paper)"
        >
          <circle cx="34" cy="62" r="1.1" opacity=".44" />
          <circle cx="20" cy="147" r="1.8" opacity=".6" />
          <circle cx="57" cy="168" r=".8" opacity=".76" />
          <circle cx="86" cy="93" r=".7" opacity=".5" />
          <circle cx="170" cy="31" r="2.2" opacity=".7" />
          <circle cx="157" cy="108" r="1.2" opacity=".42" />
          <circle cx="120" cy="14" r=".9" opacity=".7" />
          <circle cx="198" cy="161" r="1.1" opacity=".45" />
          <circle cx="238" cy="77" r="1.2" opacity=".51" />
          <circle cx="271" cy="103" r="2" opacity=".58" />
          <circle cx="229" cy="17" r=".8" opacity=".8" />
          <circle cx="317" cy="41" r="1.1" opacity=".58" />
          <circle cx="312" cy="150" r=".8" opacity=".42" />
        </pattern>
        <g id="pine">
          <path d="M0 0L-6 22L-3 20L-11 40L-5 37L-15 59L-8 56L-20 78L-2 74V88H2V74L19 78L9 55L15 59L6 36L11 40L4 20L6 22Z" />
          <path
            d="M0 0L-6 22L0 16L5 21ZM-3 26L-11 40L-1 32L5 35ZM-6 41L-15 59L-7 54L-1 49L6 51ZM-9 60L-20 78L-5 69L2 69Z"
            fill="var(--color-sky)"
            opacity=".42"
          />
        </g>
        <g id="pines">
          <use href="#pine" transform="translate(0 36) scale(.6)" />
          <use href="#pine" x="15" />
          <use href="#pine" transform="translate(34 23) scale(.77)" />
          <use href="#pine" transform="translate(49 47) scale(.5)" />
        </g>
      </defs>
      <path
        fill="url(#ridge)"
        d="M0 235L114 174L241 227L344 183L406 191L518 121L556 140L627 75L650 86L671 78L750 127L787 110L938 205L1046 143L1138 211L1303 124L1440 207V390H0Z"
      />
      <path
        fill="var(--color-felt-ink-2)"
        opacity=".24"
        d="M443 168L518 121L556 140L627 75L650 86L671 78L750 127L695 107L665 97L673 119L643 93L624 102L600 145L604 113L550 161L519 134L497 145L511 131ZM1168 195L1303 124L1379 170L1311 146L1295 161L1294 144Z"
      />
      <path
        fill="var(--color-felt)"
        opacity=".74"
        d="M0 177L177 274L300 223L339 254L458 210L555 157L671 209L737 172L792 188L843 149L1014 262L1191 204L1285 246L1440 170V390H0Z"
      />
      <path
        fill="url(#ridge)"
        d="M274 291L451 237L539 222L596 190L628 211L650 201L722 246L857 200L1076 267L1440 262V390H274Z"
      />
      <g fill="var(--color-felt-deep)" opacity=".54">
        <path d="M0 272Q204 248 322 305T594 303Q728 299 812 236T991 253Q1125 339 1252 269L1440 226V390H0Z" />
        <use href="#pines" transform="translate(486 246) scale(.68)" />
        <use href="#pines" transform="translate(527 266) scale(.43)" />
        <use href="#pines" transform="translate(701 242) scale(.49)" />
        <use href="#pines" transform="translate(731 217) scale(.6)" />
        <use href="#pines" transform="translate(778 166) scale(.9)" />
      </g>
      <g transform="translate(630 240)">
        <path fill="var(--color-felt-deep)" d="M-28 25L0 2L55 24V64H-28Z" />
        <path fill="var(--color-ink-2)" d="M5 23H55V61H5Z" />
        <path
          fill="var(--color-felt-deep)"
          d="M-43 28Q-23 23 0 0L36 -1Q58 20 75 24Q63 31 4 32L-5 20L-22 27Z"
        />
        <path
          fill="var(--color-felt-ink-2)"
          d="M-43 27Q-23 18 0 -3H36Q52 15 75 24L63 25Q33 21 12 25L-1 6Q-13 19 -30 25Z"
        />
        <path
          d="M-21 34H-12V49H-21ZM-10 34H-3V49H-10ZM13 35H21V49H13ZM23 35H31V49H23ZM35 35H43V49H35Z"
          fill="var(--color-signal)"
        />
        <ellipse
          cx="9"
          cy="43"
          rx="84"
          ry="55"
          fill="url(#window-light)"
          opacity=".65"
        />
        <path
          d="M-39 60Q-4 55 66 59L92 65L-44 65Z"
          fill="var(--color-felt-ink-2)"
          opacity=".56"
        />
      </g>
      <g fill="var(--color-felt-deep)">
        <path d="M0 284Q170 334 350 337Q452 342 552 311Q636 285 752 320Q828 337 955 280L1440 236V390H0Z" />
        <path
          d="M380 340Q465 335 562 306Q613 291 683 298L722 311Q650 299 564 314Z"
          fill="var(--color-sky)"
          opacity=".68"
        />
        <use href="#pines" transform="translate(520 207) scale(1.26)" />
        <use href="#pines" transform="translate(465 253) scale(.94)" />
        <use href="#pines" transform="translate(718 239) scale(.91)" />
        <use href="#pines" transform="translate(755 207) scale(1.4)" />
        <use href="#pines" transform="translate(54 187) scale(1.38)" />
        <use href="#pines" transform="translate(1322 190) scale(1.14)" />
      </g>
      <path fill="url(#flurries)" d="M0 0H1440V390H0Z" />
    </svg>
  );
});
