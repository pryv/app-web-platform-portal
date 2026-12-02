/** The "i" of a key or a group: opens its description (`open`), which also reads as its tooltip. */
export function AboutButton(props: { label: string; text: string; open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-divider text-xs text-muted hover:text-ink"
      aria-label={props.label}
      aria-expanded={props.open}
      title={props.text}
      onClick={props.onToggle}
    >
      i
    </button>
  );
}
