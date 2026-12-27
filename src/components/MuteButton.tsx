export interface SoundSwitch {
  muted: boolean;
  onToggle: () => void;
}

export function MuteButton({ muted, onToggle }: SoundSwitch) {
  return (
    <button
      type="button"
      onClick={(event) => {
        // After a mouse click, Space must end the turn again; a keyboard user keeps their place.
        if (event.detail > 0) event.currentTarget.blur();
        onToggle();
      }}
      data-testid="mute"
      className="rounded border border-slate-700 px-3 py-1 text-sm text-slate-300 hover:border-cyan-500 hover:text-cyan-200"
    >
      {muted ? '音效：關' : '音效：開'}
    </button>
  );
}
