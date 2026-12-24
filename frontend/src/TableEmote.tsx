import { memo, useId } from "react";
import { EMOTES, EMOTE_IDS, type EmoteId } from "../../shared/emotes";

const ink = "#45243a",
  paper = "#fff6da",
  blush = "#ff8072",
  orange = "#f8762d",
  red = "#e72e50";

function Star({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${size})`}
      d="M0-12 Q1-2 10 0 Q1 2 0 12 Q-2 2-10 0 Q-1-2 0-12Z"
      fill="#ffdf50"
      strokeWidth="2.5"
    />
  );
}
function Heart({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      <path
        fill={red}
        d="M0 15 C-9 8-20 0-15-9 Q-10-18 0-9 Q9-18 15-9 C21 0 9 8 0 15Z"
      />
      <path d="M-11-4q0-4 4-4" fill="none" stroke="white" strokeWidth="2.8" />
    </g>
  );
}

function Paw({
  x,
  y,
  tilt = 0,
  open = false,
  size = 1,
}: {
  x: number;
  y: number;
  tilt?: number;
  open?: boolean;
  size?: number;
}) {
  return (
    <g
      transform={`translate(${x} ${y}) rotate(${tilt}) scale(${size})`}
      strokeWidth="3"
    >
      <path
        d="M-11 0 C-12-9-8-13-4-11 Q0-16 5-11 C11-12 14-4 11 4 L10 11 Q0 16-10 11Z"
        fill={paper}
      />
      {open ? (
        <g fill="#ef806f" stroke="none">
          <circle cx="-6" cy="-5" r="2.3" />
          <circle cy="-7" r="2.3" />
          <circle cx="6" cy="-5" r="2.3" />
          <path d="M-6 6Q-8 4-3 1Q0-3 3 1Q8 5 6 7Q4 9 0 7Q-5 10-6 6Z" />
        </g>
      ) : (
        <path stroke="#cf8c66" d="M-4-10v4M5-10v4" strokeWidth="2" />
      )}
    </g>
  );
}

function Eye({ id, right }: { id: EmoteId; right: boolean }) {
  const mirror = right ? "translate(84 65) scale(-1 1)" : "translate(44 65)";
  let shape;
  if (id === "heart") shape = <Heart x={0} y={0} size={0.7} />;
  else if (id === "wow")
    shape = (
      <>
        <ellipse fill="#fff" rx="10" ry="13" />
        <ellipse fill={ink} rx="3.5" ry="6" />
        <path d="M-9-17q5-5 12-3" fill="none" />
      </>
    );
  else if (id === "cry")
    shape = (
      <>
        <path d="M-8-8Q-3-12 6-14" fill="none" />
        <path
          d="M-7 0Q-6 24-34 46Q-15 51-4 33Q3 20 4 0Z"
          fill="#61dafa"
          stroke="#297598"
          strokeWidth="1.8"
        />
        <path
          d="M-3 5Q-4 19-13 29"
          fill="none"
          stroke="white"
          strokeWidth="3"
        />
        <path d="M-8-5 6 1-9 3" fill="none" strokeWidth="5" />
      </>
    );
  else if (id === "sweat") shape = <path d="M-8 0h15" strokeWidth="5" />;
  else if (id === "sleepy" || id === "bow" || id === "tea")
    shape = <path d="M-9-2Q-3 6 6-1" strokeWidth="4.5" fill="none" />;
  else if (
    id === "laugh" ||
    id === "cheer" ||
    id === "luck" ||
    (id === "wave" && right)
  )
    shape = (
      <path
        d={id === "cheer" ? "M-8-7 5 0-8 5" : "M-9 2Q-2-10 6 1"}
        strokeWidth="5"
        fill="none"
      />
    );
  else
    shape = (
      <g
        transform={
          id === "think" ? (right ? "translate(-4 -2)" : "translate(4 -2)") : ""
        }
      >
        <ellipse rx="6.7" ry="9.5" fill={ink} />
        <ellipse cy="5" rx="4.5" ry="2.8" stroke="none" fill="#a45537" />
        <circle cx={right ? 2 : -2} cy="-4" r="3" fill="white" stroke="none" />
      </g>
    );
  return <g transform={mirror}>{shape}</g>;
}

function Mouth({ id }: { id: EmoteId }) {
  if (id === "wow" || id === "sleepy")
    return <ellipse cx="64" cy="84" rx="5" ry="6" fill="#8f3140" />;
  if (id === "sweat" || id === "cry")
    return (
      <path
        d={
          id === "cry"
            ? "M50 87Q64 65 78 87Q76 96 64 91Q51 95 50 87Z"
            : "M55 85l5-4 5 3 6-4 4 3"
        }
        fill={id === "cry" ? "#ee6170" : "none"}
      />
    );
  if (["bow", "tea", "think", "heart"].includes(id))
    return <path d="M55 79q4 6 9 0q5 6 9 0" fill="none" />;
  return (
    <>
      <path d="M51 78Q64 82 77 78Q75 94 64 94Q53 94 51 78Z" fill="#96233d" />
      <path d="M56 87Q64 82 72 87Q64 98 56 87Z" stroke="none" fill="#ff8290" />
      <path d="M53 79l3 5 3-4M75 79l-3 5-3-4" fill="white" stroke="none" />
    </>
  );
}

/** A small sticker drawn in a 128-unit grid. The pose, props and face share a palette. */
function TableEmote({ id }: { id: EmoteId }) {
  const unique = useId();
  const tilt = {
    wave: -9,
    bow: 0,
    heart: 6,
    cheer: 0,
    laugh: -8,
    wow: 0,
    sweat: 5,
    cry: 0,
    think: -10,
    tea: 0,
    sleepy: 11,
    luck: -6,
  }[id];
  const down = id === "bow" || id === "sleepy";
  const lift = id === "heart" || id === "tea" || id === "luck";
  const drop = down ? 10 : lift ? -6 : 0;
  const earAngle = id === "sleepy" ? -18 : down || id === "cry" ? -32 : 0;
  const fur = "url(#" + unique + "-fur)";
  return (
    <svg
      className="table-emote"
      viewBox="-8 -9 144 144"
      role="img"
      aria-label={EMOTES[id]}
      width="72"
      height="72"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      stroke={ink}
      strokeWidth="3.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        <linearGradient id={unique + "-fur"} x2=".18" y2="1">
          <stop stopColor="#ffdf6c" />
          <stop offset=".55" stopColor="#ff9c38" />
          <stop offset="1" stopColor="#ec5a2d" />
        </linearGradient>
      </defs>
      <path fill={orange} d="M29 114q3-29 35-29t35 29q-34 16-70 0Z" />
      <path fill="#138a91" d="M31 94q33 15 66 0l-3 13q-30 17-61 0Z" />
      <path stroke="#68ddc7" d="M39 104Q63 114 89 104" strokeWidth="3" />
      <circle cx="64" cy="114" r="8" fill="#ffd348" />
      <path d="M61 116h6m-3 0v5" strokeWidth="2.5" />
      <g transform={`translate(0 ${drop}) rotate(${tilt} 64 65)`}>
        {[false, true].map((right) => (
          <g
            key={String(right)}
            transform={
              (right ? "translate(128 0) scale(-1 1)" : "") +
              ` rotate(${earAngle} 32 48)`
            }
          >
            <path fill={fur} d="M18 61Q7 36 16 10Q18 5 24 9Q45 18 52 37Z" />
            <path
              fill={ink}
              stroke="none"
              d="M13 28Q13 14 18 8Q24 7 36 18l-7 1 3 5-11-5Z"
            />
            <path
              fill="#ff9a93"
              stroke="#b94b3a"
              strokeWidth="2"
              d="M22 49Q16 36 22 21Q35 27 39 43Z"
            />
            <path
              fill="#ffefc5"
              stroke="none"
              d="M20 51l-1-14 7 5-2-9 12 11Z"
            />
          </g>
        ))}
        <path
          fill={fur}
          d="M18 57Q22 35 50 30L46 23Q61 22 67 29L78 24L76 31Q101 33 110 58L117 55L114 69L120 72Q114 95 82 100Q64 106 46 100Q14 96 8 72L14 69L11 55Z"
        />
        <path
          fill={paper}
          stroke="none"
          d="M11 73Q21 73 26 68L23 75Q37 68 49 76Q63 59 79 76Q93 68 105 75L102 68Q107 73 117 73Q108 96 82 98Q64 104 46 98Q20 95 11 73Z"
        />
        <path
          d="M64 35Q54 47 64 53Q73 47 64 35Z"
          fill="#fff4c2"
          stroke="none"
        />
        <path d="M56 42 51 39M72 42 77 39" stroke="#fff4c2" strokeWidth="3.4" />
        {[31, 97].map((x) => (
          <ellipse
            key={x}
            cx={x}
            cy="76"
            rx="8"
            ry="4.5"
            fill={blush}
            stroke="none"
          />
        ))}
        {id === "think" && <path d="M36 51l11 1M79 51q5-6 11-5" />}
        <Eye id={id} right={false} />
        <Eye id={id} right />
        <path d="M59 71Q64 68 69 71Q64 80 59 71Z" fill={ink} strokeWidth="2" />
        <Mouth id={id} />
      </g>
      {id === "wave" && (
        <>
          <Paw x={102} y={90} tilt={17} open size={1.47} />
          <path
            d="M109 62q9 0 13 8M113 54l9 4"
            stroke="#198aa0"
            strokeWidth="4.5"
          />
          <Star x={14} y={91} size={0.72} />
        </>
      )}
      {id === "bow" && (
        <>
          {[false, true].map((right) => (
            <g
              key={String(right)}
              transform={right ? "translate(128 0) scale(-1 1)" : undefined}
            >
              <path
                d="M29 107C32 99 44 98 49 105Q54 111 54 119Q54 126 47 125Q43 131 37 126Q30 128 29 120Q26 113 29 107Z"
                fill={paper}
                strokeWidth="3"
              />
              <path
                d="M37 124l-1-5M47 123l-1-5"
                stroke="#cf8c66"
                strokeWidth="2"
              />
            </g>
          ))}
          <path
            stroke="#16868d"
            strokeWidth="4"
            d="M39 20l-4-9M64 18V6M89 20l4-9"
          />
        </>
      )}
      {id === "heart" && (
        <>
          <Heart x={64} y={99} size={1.65} />
          <Paw x={39} y={103} tilt={27} size={0.87} />
          <Paw x={89} y={103} tilt={-27} size={0.87} />
          <Heart x={103} y={23} size={0.72} />
          <Heart x={10} y={47} size={0.48} />
        </>
      )}
      {id === "cheer" && (
        <>
          <path
            d="M33 108Q6 98 15 67L30 73 37 98M95 108Q122 98 113 67L98 73 91 98"
            fill={orange}
          />
          <Paw x={18} y={68} tilt={-20} size={1.15} />
          <Paw x={110} y={68} tilt={20} size={1.15} />
          <path stroke="#e84b27" d="M50 15l-4-8m18 7V4m14 11 4-8" />
        </>
      )}
      {id === "laugh" && (
        <>
          <Paw x={39} y={98} tilt={32} />
          <Paw x={87} y={99} tilt={-26} />
          <path
            fill="#5edeff"
            stroke="#204868"
            d="M32 67Q8 59 12 73T32 67M96 57Q106 35 113 47T96 57"
          />
          <Star x={56} y={13} size={0.75} />
        </>
      )}
      {id === "wow" && (
        <>
          <Paw x={29} y={88} tilt={-21} size={1.16} />
          <Paw x={99} y={88} tilt={21} size={1.16} />
          <path fill="#ffda31" d="M46 20 36 6l18 7L62 2l7 11L86 6l-6 14" />
        </>
      )}
      {id === "sweat" && (
        <>
          <path
            d="M33 34v13m8-17v12m8-15v10"
            stroke="#6f5281"
            strokeWidth="4"
          />
          <path
            d="M106 22Q112 36 119 43C133 65 92 72 95 49Q96 40 106 22Z"
            fill="#6adeff"
            stroke="#255071"
          />
          <path d="M105 41q-9 12 0 14" stroke="white" />
          <Paw x={33} y={96} tilt={36} />
        </>
      )}
      {id === "think" && (
        <>
          <Paw x={68} y={97} size={1.2} tilt={-54} />
          <path
            d="M93 18C98 4 121 7 117 20Q116 25 108 28Q104 30 105 35"
            strokeWidth="12"
          />
          <path
            d="M93 18C98 4 121 7 117 20Q116 25 108 28Q104 30 105 35"
            stroke="#ffdb55"
            strokeWidth="6"
          />
          <circle cx="105" cy="46" r="4.6" fill="#ffdc45" strokeWidth="3" />
        </>
      )}
      {id === "tea" && (
        <>
          <path
            d="M36 89H92Q90 114 77 117L75 122H53L51 117Q38 114 36 89Z"
            fill="#43b9a6"
          />
          <ellipse cx="64" cy="89" rx="28" ry="6.5" fill="#eaffc5" />
          <ellipse
            cx="64"
            cy="90"
            rx="21"
            ry="3.5"
            fill="#64983f"
            stroke="none"
          />
          <path d="M56 108q0-9 15-9-2 12-15 9" fill="#f3ffe2" stroke="none" />
          <path d="M94 80q10-9 5-16t4-14" stroke="white" strokeWidth="4" />
          <Paw x={34} y={99} tilt={60} size={0.85} />
          <Paw x={94} y={99} tilt={-60} size={0.85} />
        </>
      )}
      {id === "sleepy" && (
        <>
          <Paw x={44} y={108} tilt={-62} />
          <Paw x={74} y={109} tilt={72} />
          <path
            d="M68 83C77 65 103 70 99 87Q94 106 68 83Z"
            fill="#afeaff"
            fillOpacity=".9"
            stroke="#2a6885"
            strokeWidth="2.4"
          />
          <path d="M83 77q7-1 10 5" stroke="white" />
          <path
            d="M80 23h11L80 35h11M98 8h17L98 26h17"
            stroke="#25789b"
            strokeWidth="4.5"
          />
        </>
      )}
      {id === "luck" && (
        <>
          <g transform="translate(65 97) rotate(9)">
            <rect
              x="-19"
              y="-23"
              width="38"
              height="49"
              rx="7"
              fill="#157e71"
            />
            <rect
              x="-19"
              y="-23"
              width="38"
              height="43"
              rx="7"
              fill="#fff9e8"
            />
            <circle
              cy="-1"
              r="13"
              fill="#e53344"
              stroke="#a11b31"
              strokeWidth="1.5"
            />
            <circle cy="-1" r="8" stroke="#ffd86b" strokeWidth="2.3" />
            <circle cy="-1" r="3" fill="#fff6df" stroke="none" />
          </g>
          <Paw x={40} y={102} tilt={48} size={0.9} />
          <Paw x={88} y={104} tilt={-48} size={0.9} />
          <Star x={119} y={30} />
          <Star x={15} y={79} size={0.83} />
          <Star x={109} y={90} size={0.75} />
        </>
      )}
    </svg>
  );
}

const FoxEmote = memo(TableEmote);
export default FoxEmote;

export function EmoteButtons({
  disabled,
  onSend,
}: {
  disabled: boolean;
  onSend: (id: EmoteId) => void;
}) {
  return EMOTE_IDS.map((id) => (
    <button
      type="button"
      key={id}
      title={EMOTES[id]}
      aria-label={"发送表情：" + EMOTES[id]}
      disabled={disabled}
      onClick={() => onSend(id)}
    >
      <FoxEmote id={id} />
    </button>
  ));
}
