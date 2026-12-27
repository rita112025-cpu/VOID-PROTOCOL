/** What the screens need to know about the tutorial, and what they report back. */
export interface TutorialSwitch {
  /** False until the help was closed once: the first new game opens it. */
  helpSeen: boolean;
  hintsOn: boolean;
  onHelpSeen: () => void;
  onHintsChange: (on: boolean) => void;
  onRunEnded: () => void;
}

/** Whether pressing "new game" shows the help before the setup. */
export function opensHelpFirst(tutorial: TutorialSwitch | undefined): boolean {
  return tutorial !== undefined && !tutorial.helpSeen;
}
