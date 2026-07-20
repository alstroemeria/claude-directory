/**
 * The alstroemeria flower mark — six stroked petals, clockwise from the top.
 * Geometry lifted from FlowerMark.astro (alstroemeria.github.io). Strokes with
 * currentColor so callers pick the tone. Used as the "generic"/monochrome
 * logomark; the Claude spark is its counterpart in the Claude palette.
 */
const PETALS = [
  "M50.0,50.0 C40.3,32.4 40.3,18.3 50.0,6.0 C50.0,6.0 50.0,6.0 50.0,6.0 C59.7,18.3 59.7,32.4 50.0,50.0 Z",
  "M50.0,50.0 C60.4,32.8 72.6,25.8 88.1,28.0 C88.1,28.0 88.1,28.0 88.1,28.0 C82.3,42.5 70.1,49.6 50.0,50.0 Z",
  "M50.0,50.0 C70.1,50.4 82.3,57.5 88.1,72.0 C88.1,72.0 88.1,72.0 88.1,72.0 C72.6,74.2 60.4,67.2 50.0,50.0 Z",
  "M50.0,50.0 C59.7,67.6 59.7,81.7 50.0,94.0 C50.0,94.0 50.0,94.0 50.0,94.0 C40.3,81.7 40.3,67.6 50.0,50.0 Z",
  "M50.0,50.0 C39.6,67.2 27.4,74.2 11.9,72.0 C11.9,72.0 11.9,72.0 11.9,72.0 C17.7,57.5 29.9,50.4 50.0,50.0 Z",
  "M50.0,50.0 C29.9,49.6 17.7,42.5 11.9,28.0 C11.9,28.0 11.9,28.0 11.9,28.0 C27.4,25.8 39.6,32.8 50.0,50.0 Z",
];

export function FlowerMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      stroke="currentColor"
      strokeWidth={6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      {PETALS.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
