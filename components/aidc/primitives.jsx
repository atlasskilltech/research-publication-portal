import { Fragment } from "react";

/** One design pixel (the Figma frame is 1728px wide), as a CSS length. */
export const u = (n) => `calc(var(--u) * ${n})`;

// Roboto vertical metrics, as fractions of the font size.
const CONTENT = 1.172; // ascender + descender
const CAP_GAP = 0.216; // ascender minus cap height

/**
 * Absolutely positioned at 1280px and up, in design pixels; ordinary flow below.
 * For text, `t` is the top of the capitals as measured on the design and the
 * box is placed so the glyphs land there; otherwise `t` is the box's top.
 * `r` anchors the right edge instead of the left.
 */
export function X({ as: Tag = "div", t, l, r, w, h, fs, lh, className = "", style, children, ...rest }) {
  const vars = {};
  if (t != null) {
    const top = fs ? t - (lh - CONTENT * fs) / 2 - CAP_GAP * fs : t;
    vars["--xt"] = u(top.toFixed(2));
  }
  if (l != null) vars["--xl"] = u(l);
  if (r != null) vars["--xr"] = u(1728 - r);
  if (w != null) vars["--xw"] = u(w);
  if (h != null) vars["--xh"] = u(h);
  if (fs) {
    vars["--xfs"] = u(fs);
    vars["--xlh"] = u(lh);
  }
  return (
    <Tag className={`aidc-x ${fs ? "aidc-f" : ""} ${className}`} style={{ ...vars, ...style }} {...rest}>
      {children}
    </Tag>
  );
}

/** Lines that break exactly as in the design on large screens and wrap freely below. */
export function Lines({ lines }) {
  return lines.map((line, i) => (
    <Fragment key={i}>
      {line}
      {i < lines.length - 1 && (
        <>
          {/* A line ending in a hyphen ("ever-") joins the next word directly. */}
          {line.endsWith("-") ? "" : " "}
          <br className="aidc-br" />
        </>
      )}
    </Fragment>
  ));
}

/** The ↗ arrow used on the design's buttons. */
export function ArrowUpRight({ className = "" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true" className={className}>
      <path d="M5 19L19 5" />
      <path d="M8 5h11v11" />
    </svg>
  );
}

/** The → arrow of the header's Submit Abstract button. */
export function ArrowRight({ className = "" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M4 12h16" />
      <path d="M14 6l6 6-6 6" />
    </svg>
  );
}

/**
 * The traced background shapes of one stage (page coordinates of the design).
 * `children` are drawn before layer `childrenBefore` (default: on top).
 * `ext` bands carry a shape that meets the frame's edge on to the screen edge.
 */
export function Art({ y0, h, art, children, childrenBefore }) {
  const at = childrenBefore ?? art.layers.length;
  return (
    <svg className="aidc-art" viewBox={`0 ${y0} 1728 ${h}`} preserveAspectRatio="none" style={{ "--h": h }} aria-hidden="true" focusable="false">
      <defs>
        {art.gradients.map((g) => (
          <linearGradient key={g.id} id={g.id} gradientUnits="userSpaceOnUse" x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2}>
            {g.stops.map(([o, c]) => (
              <stop key={o} offset={o} stopColor={c} />
            ))}
          </linearGradient>
        ))}
      </defs>
      {art.layers.map((layer, i) => (
        <Fragment key={i}>
          {i === at && children}
          <g fill={layer.fill}>
            <path d={layer.d} />
            {layer.ext.map(([side, a, b]) => (
              <rect key={side} x={side === "L" ? -3000 : 1726} y={a} width={3002} height={b - a} />
            ))}
          </g>
        </Fragment>
      ))}
      {at >= art.layers.length && children}
    </svg>
  );
}
