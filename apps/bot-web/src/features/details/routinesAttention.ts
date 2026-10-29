/**
 * The Routines section's Needs you line, named by its cause (review G2): the limits file, the
 * limit's pause, a run waiting on you, else the first routine that needs you; null when none does.
 */
export function routinesAttention(input: {
  readonly limitsProblem: boolean;
  readonly limitPaused: boolean;
  readonly waiting: boolean;
  readonly flagged: { readonly title: string; readonly marker: string; readonly modelMissing: boolean } | null;
}): string | null {
  if (input.limitsProblem) return "The limits file is damaged";
  if (input.limitPaused) return "Automatic work is paused";
  if (input.waiting) return "A routine's run waits on you";
  if (input.flagged === null) return null;
  return input.flagged.modelMissing ? `${input.flagged.title}: its model isn't on this computer` : `${input.flagged.title} · ${input.flagged.marker}`;
}
