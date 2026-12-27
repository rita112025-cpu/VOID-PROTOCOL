import { useEffect, useRef } from 'react';

interface HelpButtonProps {
  /** Whether the help this button opened is showing; the focus comes back here when it closes. */
  open: boolean;
  onOpen: () => void;
  className: string;
}

/** Set on the button while Space and Enter belong to the game although the button has the focus. */
export const GAME_KEYS_ATTRIBUTE = 'data-game-keys';

/**
 * Opens the help and takes the focus back afterwards. After a mouse click the
 * button is marked until it loses the focus, so that the Space the help just
 * taught ends the turn instead of opening the help again.
 */
export function HelpButton({ open, onOpen, className }: HelpButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const byMouse = useRef(false);

  useEffect(() => {
    if (wasOpen.current && !open) {
      ref.current?.focus();
      if (byMouse.current) ref.current?.setAttribute(GAME_KEYS_ATTRIBUTE, '');
    }
    wasOpen.current = open;
  }, [open]);

  return (
    <button
      ref={ref}
      type="button"
      data-testid="help"
      className={className}
      onBlur={(event) => event.currentTarget.removeAttribute(GAME_KEYS_ATTRIBUTE)}
      onClick={(event) => {
        byMouse.current = event.detail > 0;
        onOpen();
      }}
    >
      怎麼玩
    </button>
  );
}
