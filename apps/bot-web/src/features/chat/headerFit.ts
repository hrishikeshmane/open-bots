/**
 * What the phone chat header's pill has room for (QA v0.2: at 390 it read "Research An…" and
 * "No a…"): the Bot's name first, whole when it can be; then a side chat's title on its second
 * line (cut to the room left, or dropped when the name itself has to be cut); the access chip's
 * words last (else only its icon, the words in its label). The back button and the status button
 * sit outside the pill and always show.
 *
 * Widths in CSS px, measured in the page (`usePhoneHeaderFit`): `room` the pill may take, `fixed`
 * everything in it but the name column and the access words (avatar, paddings, divider, icon),
 * and each text's own width (`access` with the gap before it).
 */
export interface PhoneHeaderFit {
  /** The access chip shows its words ("No apps", "Gmail +2"), else only its icon. */
  readonly accessText: boolean;
  /** A side chat's title shows on the second line. */
  readonly title: boolean;
}

/** Sub-pixel text widths: a text that is this close fits. */
const SLACK = 0.5;

export function phoneHeaderFit(input: { readonly room: number; readonly fixed: number; readonly name: number; readonly title: number | null; readonly access: number | null }): PhoneHeaderFit {
  const column = Math.max(input.name, input.title ?? 0);
  // The words only when the name and the whole title fit beside them: the title outranks them.
  const accessText = input.access !== null && input.fixed + column + input.access <= input.room + SLACK;
  const nameRoom = input.room - input.fixed - (accessText ? input.access! : 0);
  return { accessText, title: input.title !== null && input.name <= nameRoom + SLACK };
}
