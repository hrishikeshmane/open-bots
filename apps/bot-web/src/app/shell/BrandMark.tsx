/** OpenBots' face: the empty Home's mark (the sidebar has none since the shell design's §1). */
export function BrandMark(props: { readonly className?: string; readonly "data-testid"?: string }) {
  return (
    <svg aria-hidden="true" className={props.className} data-testid={props["data-testid"]} viewBox="0 0 64 64">
      <rect fill="var(--bot)" height="64" rx="18" width="64" />
      <circle cx="24" cy="30" fill="#fff" r="5" />
      <circle cx="40" cy="30" fill="#fff" r="5" />
      <path d="M22 42c6 5 14 5 20 0" fill="none" stroke="#fff" strokeLinecap="round" strokeWidth="4" />
    </svg>
  );
}
