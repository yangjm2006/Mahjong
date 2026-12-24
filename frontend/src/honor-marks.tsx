import type { Honor } from "../../shared/honors";

// Small enamel seals, drawn in a common 64-unit square.
const motifs = {
  lamp: (
    <>
      <path d="M32 9v7m-7 0h14m-14 31h14m-7 0v8m-4-6v4m8-4v4" />
      <path d="M24 20h16q13 11 0 23H24q-13-12 0-23Z" fill="currentColor" />
      <path
        d="M29 21q-7 11 0 21m6-21q7 11 0 21M17 31h30"
        stroke="var(--enamel)"
      />
    </>
  ),
  wind: (
    <>
      <path
        d="M15 26h18c9 0 8-12 1-12q-5 0-5 5M11 32h33c10 0 9-14 2-13q-4 0-4 5M18 38h18c10 0 9 13 1 13q-5 0-5-6"
        strokeWidth="3"
      />
      <path
        d="m19 13 2 4 4 2-4 1-2 4-2-4-4-1 4-2Z"
        fill="currentColor"
        stroke="none"
      />
    </>
  ),
  moon: (
    <>
      <path
        d="M36 13a19 19 0 1 0 14 24A16 16 0 0 1 36 13Z"
        fill="currentColor"
      />
      <path
        d="m43 16 2 7 6 2-6 2-2 6-2-6-6-2 6-2Z"
        fill="currentColor"
        stroke="none"
      />
      <path d="M10 39h23m-13 6h23" stroke="var(--enamel)" strokeWidth="3" />
    </>
  ),
  knot: (
    <>
      {[0, 90, 180, 270].map((a) => (
        <path
          key={a}
          transform={`rotate(${a} 32 32)`}
          d="M26 28 21 23a8 8 0 1 1 11-11l9 9-14 14"
          strokeWidth="3"
        />
      ))}
      <path d="m32 27 5 5-5 5-5-5Z" fill="currentColor" />
    </>
  ),
  fan: (
    <>
      <path d="M11 25q21-21 42 0L39 40q-7-6-14 0Z" fill="currentColor" />
      <path d="m11 25 24 26m18-26L29 51M32 46V30m0 16-8-17m8 17 8-17" />
      <path d="m32 43-11-25m11 25 11-25m-11 25V15" stroke="var(--enamel)" />
      <circle cx="32" cy="46" r="2" fill="currentColor" />
    </>
  ),
  mountain: (
    <>
      <circle cx="41" cy="22" r="8" fill="currentColor" />
      <path d="m10 42 15-23 16 23m-7-11 5-5 15 16H10m11 6h22" />
      <path d="m18 30 7-11 8 12-6-2-2 3-3-4Z" fill="currentColor" />
    </>
  ),
  crown: (
    <>
      <path d="m14 23 10 8 8-14 8 14 10-8-5 19H19Z" fill="currentColor" />
      <path d="M20 47h24" strokeWidth="3" />
      <path d="m32 28 4 6-4 5-4-5Z" fill="var(--enamel)" stroke="none" />
      {[14, 32, 50].map((x) => (
        <circle
          key={x}
          cx={x}
          cy={x === 32 ? 13 : 19}
          r="1.5"
          fill="currentColor"
        />
      ))}
    </>
  ),
  star: (
    <>
      <path
        d="m32 10 5 16 16 6-16 5-5 17-5-17-16-5 16-6Z"
        fill="currentColor"
      />
      <path d="m32 23 4 9-4 8-4-8Z" fill="var(--enamel)" stroke="none" />
      <path d="m17 17 5 5m25-5-5 5m5 25-5-5m-25 5 5-5" />
    </>
  ),
  stick: (
    <g transform="rotate(-35 32 32)">
      <rect x="11" y="28" width="42" height="8" rx="2" fill="currentColor" />
      <circle cx="32" cy="32" r="3.2" fill="var(--enamel)" stroke="none" />
      <path d="M16 23h19m-11-5h11m-6 23h19m-19 5h12" />
    </g>
  ),
  bolt: (
    <>
      <path d="M34 11 18 36h12l-3 17 19-26H34l6-16Z" fill="currentColor" />
      <path d="m15 28 9-14m15 35 10-15" />
    </>
  ),
  sail: (
    <>
      <path d="M32 11v29M16 35h12V17Zm21 0h11L37 21Z" fill="currentColor" />
      <path d="M11 40h42l-9 7H19Z" fill="currentColor" />
      <path d="M19 52q4-4 8 0t8 0q4-4 8 0" />
    </>
  ),
  tile: (
    <g transform="rotate(12 32 32)">
      <rect x="17" y="13" width="30" height="42" rx="5" />
      <rect x="17" y="10" width="30" height="40" rx="5" fill="currentColor" />
      <g stroke="var(--enamel)" strokeWidth="3">
        <path d="M24 23h16v12H24Zm8-6v25" />
      </g>
    </g>
  ),
  feather: (
    <>
      <path
        d="M16 45C11 25 34 17 51 12l-4 14-10 3 8 2-7 9-9-1 2 5-15 1Z"
        fill="currentColor"
      />
      <path d="M14 51Q27 33 42 21" stroke="var(--enamel)" strokeWidth="3" />
      <path d="m12 52 7-9m9 7h14m-5-4h11" />
    </>
  ),
  cloud: (
    <>
      <path
        d="M17 39a8 8 0 1 1 3-15 12 12 0 0 1 23 1 8 8 0 1 1 3 14Z"
        fill="currentColor"
      />
      <path
        d="M23 39c14 0 15-12 7-12-5 0-5 6-1 6m5 6h9"
        stroke="var(--enamel)"
        strokeWidth="2.5"
      />
      <path d="M15 44h22m-9 5h16" />
    </>
  ),
  lotus: (
    <>
      <path
        d="M32 11Q18 26 32 41 46 26 32 11Zm-7 28Q24 24 13 22q0 12 12 17Zm14 0q1-15 12-17 0 12-12 17ZM11 36q13 3 20 11-12 0-20-11Zm42 0Q40 39 33 47q12 0 20-11Z"
        fill="currentColor"
      />
      <path d="M24 52h16" />
      <path d="m32 19 3 7-3 7-3-7Z" fill="var(--enamel)" stroke="none" />
    </>
  ),
  fox: (
    <>
      <path
        d="M14 13q11 3 13 9h10q4-7 13-9l-3 16 4 9-19 14-19-14 4-9Z"
        fill="currentColor"
      />
      <path
        d="M18 20l6 6-4 1Zm28 0-6 6 4 1ZM29 43h6l-3 3Z"
        fill="var(--enamel)"
        stroke="var(--enamel)"
      />
      <path
        d="m20 33 7 4m17-4-7 4m-5-12v6"
        stroke="var(--enamel)"
        strokeWidth="3"
      />
    </>
  ),
};

export function HonorMark({ honor }: { honor: Honor }) {
  return (
    <svg
      viewBox="0 0 80 80"
      className="honor-mark"
      data-group={honor.group}
      aria-hidden="true"
    >
      <path
        d="m21 53-5 24 11-6 6 7 7-20 7 20 6-7 11 6-5-24Z"
        fill="var(--enamel)"
      />
      <path d="m25 60-2 10m32-10 2 10" stroke="currentColor" strokeWidth="2" />
      <circle cx="40" cy="36" r="35" fill="var(--enamel)" />
      <circle
        cx="40"
        cy="36"
        r="31"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <circle
        cx="40"
        cy="36"
        r="28"
        fill="none"
        stroke="currentColor"
        strokeDasharray="1 3"
      />
      <g
        transform="translate(8 4)"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {motifs[honor.icon]}
      </g>
    </svg>
  );
}

/** The profile banner echoes the mountain silhouette on the lobby cover. */
export function HonorScene() {
  return (
    <svg className="honor-scene" viewBox="0 0 440 160" aria-hidden="true">
      <circle cx="310" cy="67" r="46" fill="#ffe2a1" />
      <path
        d="M0 160 111 89l41 13 82-54 63 52 39-29 104 35v54"
        fill="#4f8c9e"
      />
      <path d="m191 76 43-28 42 35-36-14-8 4-6-7Z" fill="#ebf5f1" />
      <path
        d="m13 160 93-35 51 5 45-32 32-6 45 20 101-65 60 39v74"
        fill="#23576d"
      />
      <path d="m283 111 97-64 33 21-34-7-8 7-7-3-33 26Z" fill="#d2e2df" />
      <path d="M0 160 156 139l52-18 89 10 102-45 41-19v93" fill="#11374f" />
      <path
        d="M65 160q149-16 175-10t145-24m-197 34q122-6 193-23"
        fill="none"
        stroke="#ecbf73"
        opacity=".7"
      />
      <path
        d="M257 30q9-3 14 2 3-6 14-7m-47 11q6-2 11 2 4-5 10-4"
        fill="none"
        stroke="#f8efcd"
        strokeWidth="1.6"
      />
      {[402, 421, 137, 119, 351, 364].map((x, i) => (
        <path
          key={x}
          transform={`translate(${x} ${i < 2 ? 57 : i < 4 ? 112 : 94}) scale(${i % 2 ? 0.85 : 1.2})`}
          d="m0 0-7 17h4l-8 13h5l-10 13h32L6 30h5L3 17h4Z"
          fill="#11374f"
        />
      ))}
    </svg>
  );
}
