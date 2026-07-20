import type { CatalogIconKind } from "@/lib/claude-catalog";

/**
 * Cute file/folder glyphs adopted from the docs' `ClaudeExplorer` (`renderIcon`):
 * a 0.15-opacity fill under a solid 1px stroke in the node's catalog color, so
 * the palette reads on both light and dark backgrounds. `ghost` renders the
 * dashed, empty outline used for catalog entries that aren't on disk.
 */
export function CatalogIcon({
  icon,
  color,
  size = 14,
  ghost = false,
}: {
  icon: CatalogIconKind;
  color: string;
  size?: number;
  ghost?: boolean;
}) {
  const stroke = color;
  const fillOpacity = ghost ? 0 : 0.15;
  const dash = ghost ? "2 1.5" : undefined;
  const strokeOpacity = ghost ? 0.6 : 1;

  if (icon === "folder") {
    return (
      <svg width={size} height={size} viewBox="0 0 14 14" fill="none" aria-hidden>
        <path
          d="M1.5 3.5a1 1 0 0 1 1-1h2.6l1 1.2h5.4a1 1 0 0 1 1 1v5.8a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V3.5z"
          fill={stroke}
          fillOpacity={fillOpacity}
          stroke={stroke}
          strokeWidth="1"
          strokeOpacity={strokeOpacity}
          strokeDasharray={dash}
        />
      </svg>
    );
  }
  if (icon === "json") {
    return (
      <svg width={size} height={size} viewBox="0 0 14 14" fill="none" aria-hidden>
        <rect
          x="2"
          y="1.5"
          width="10"
          height="11"
          rx="1.5"
          fill={stroke}
          fillOpacity={fillOpacity}
          stroke={stroke}
          strokeWidth="1"
          strokeOpacity={strokeOpacity}
          strokeDasharray={dash}
        />
        <text
          x="7"
          y="9"
          fontSize="6"
          fontFamily="monospace"
          fill={stroke}
          fillOpacity={ghost ? 0.6 : 1}
          textAnchor="middle"
          fontWeight="700"
        >
          {"{}"}
        </text>
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" aria-hidden>
      <rect
        x="2"
        y="1.5"
        width="10"
        height="11"
        rx="1.5"
        fill={stroke}
        fillOpacity={fillOpacity}
        stroke={stroke}
        strokeWidth="1"
        strokeOpacity={strokeOpacity}
        strokeDasharray={dash}
      />
      <line x1="4.5" y1="5" x2="9.5" y2="5" stroke={stroke} strokeWidth="1" strokeOpacity={strokeOpacity} />
      <line x1="4.5" y1="7" x2="9.5" y2="7" stroke={stroke} strokeWidth="1" strokeOpacity={strokeOpacity} />
      <line x1="4.5" y1="9" x2="8" y2="9" stroke={stroke} strokeWidth="1" strokeOpacity={strokeOpacity} />
    </svg>
  );
}

/** Small colored dot for a catalog badge, themed via the badge's CSS variable. */
export function CatalogBadgeDot({ cssVar, title }: { cssVar: string; title: string }) {
  return (
    <span
      title={title}
      className="inline-block size-1.5 shrink-0 rounded-full opacity-70"
      style={{ background: `var(${cssVar})` }}
    />
  );
}
