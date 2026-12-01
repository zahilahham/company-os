// Pixel-art robot sprite, drawn in SVG so it stays crisp at any zoom.

interface Props {
  color: string;
  variant?: "relay" | "ceo" | "head" | "staff";
  walking?: boolean;
  talking?: boolean;
  facing?: 1 | -1;
  size?: number;
  badge?: string;
  /** Accent color for the courier bot (brand primary). */
  accent?: string;
}

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v + amt * 255)));
  const r = ch((n >> 16) & 255), g = ch((n >> 8) & 255), b = ch(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

export function Bot({ color, variant = "head", walking, talking, facing = 1, size = 48, badge, accent: brandAccent = "#22d3ee" }: Props) {
  const body = variant === "relay" ? "#e8f1ff" : color;
  const dark = shade(body, -0.22);
  const light = shade(body, 0.18);
  const accent = variant === "relay" ? brandAccent : variant === "ceo" ? "#fff3b0" : shade(color, 0.35);
  const eye = variant === "ceo" ? "#ffd84a" : variant === "relay" ? brandAccent : "#9ff3ff";
  const ex = facing === 1 ? 0.6 : -0.6;

  return (
    <div
      className={`bot ${walking ? "walking" : ""} ${talking ? "talking" : ""}`}
      style={{ width: size, height: size * 1.375 }}
    >
      <svg viewBox="0 0 16 22" width={size} height={size * 1.375} shapeRendering="crispEdges">
        <ellipse cx="8" cy="21" rx="5" ry="1" fill="rgba(0,0,0,.35)" />
        <g className="bot-body">
          {/* antenna / crown */}
          {variant === "ceo" ? (
            <g fill="#ffd84a">
              <rect x="4" y="0" width="8" height="3" />
              <rect x="4" y="-1" width="1" height="1" />
              <rect x="7.5" y="-1" width="1" height="1" />
              <rect x="11" y="-1" width="1" height="1" />
              <rect x="7" y="1" width="2" height="1" fill="#ff5d7a" />
            </g>
          ) : (
            <>
              <rect x="7.5" y="1" width="1" height="2" fill={dark} />
              <rect className="antenna-light" x="7" y="0" width="2" height="1.2" fill={accent} />
            </>
          )}
          {/* head */}
          <rect x="3" y="3" width="10" height="7" fill={body} />
          <rect x="3" y="9" width="10" height="1" fill={dark} />
          <rect x="4" y="4" width="8" height="5" fill="#0b1220" />
          <g className="eyes">
            <rect x={5.2 + ex} y="5.2" width="1.6" height="1.8" fill={eye} />
            <rect x={9.2 + ex} y="5.2" width="1.6" height="1.8" fill={eye} />
          </g>
          <rect className="mouth" x={6.2 + ex} y="7.6" width="3.6" height="0.6" fill={eye} />
          {/* arms */}
          <rect className="arm-l" x="1.5" y="10.5" width="1.6" height="4.5" fill={dark} />
          <rect className="arm-r" x="12.9" y="10.5" width="1.6" height="4.5" fill={dark} />
          {/* torso */}
          <rect x="3.5" y="10" width="9" height="6" fill={body} />
          <rect x="3.5" y="15" width="9" height="1" fill={dark} />
          <rect x="5.5" y="11" width="5" height="3" fill={light} />
          {variant === "head" && <rect x="7.5" y="10" width="1" height="4" fill={dark} />}
          {variant === "relay" && (
            <g>
              <rect x="2.5" y="10" width="11" height="1" fill="#8b5a2b" transform="rotate(28 8 12)" />
              <rect x={facing === 1 ? 1 : 11} y="13" width="4" height="3.4" fill="#b7793d" />
              <rect x={facing === 1 ? 1 : 11} y="13" width="4" height="1" fill="#8b5a2b" />
            </g>
          )}
          {variant === "ceo" && <rect x="7" y="10" width="2" height="5" fill="#ff5d7a" />}
          {/* legs */}
          <rect className="leg-l" x="5" y="16" width="2" height="4" fill={dark} />
          <rect className="leg-r" x="9" y="16" width="2" height="4" fill={dark} />
        </g>
      </svg>
      {badge && <span className="bot-badge">{badge}</span>}
    </div>
  );
}
