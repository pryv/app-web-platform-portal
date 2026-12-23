/**
 * The "i" of a key or a group: opens its description (`open`), which also reads as its tooltip. A 24 px target
 * around the 20 px glyph.
 */
export function AboutButton(props: { label: string; text: string; open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="group inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
      aria-label={props.label}
      aria-expanded={props.open}
      title={props.text}
      onClick={props.onToggle}
    >
      <span aria-hidden="true" className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-divider text-xs text-muted group-hover:text-ink">
        i
      </span>
    </button>
  );
}
