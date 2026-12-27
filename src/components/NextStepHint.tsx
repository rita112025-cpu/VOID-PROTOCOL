import type { NextStep } from './nextStep';

interface NextStepHintProps {
  step: NextStep;
  onHide: () => void;
}

/** One line in the side panel; it never covers the map and never stops the game. */
export function NextStepHint({ step, onHide }: NextStepHintProps) {
  return (
    <div className="flex shrink-0 items-center gap-2 rounded border border-cyan-600 bg-cyan-950/50 px-2 py-1 text-xs" data-testid="next-step">
      <span className="shrink-0 font-bold text-cyan-300">下一步</span>
      <span role="status" className="min-w-0 flex-1 text-slate-100">
        {step.text}
      </span>
      <button
        type="button"
        title="可從「怎麼玩」重新打開"
        aria-label="關閉提示"
        onClick={(event) => {
          event.currentTarget.blur();
          onHide();
        }}
        className="shrink-0 rounded border border-slate-600 px-2 text-slate-300 hover:border-cyan-500 hover:text-cyan-200"
      >
        關閉
      </button>
    </div>
  );
}
