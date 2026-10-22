/**
 * The Start fresh confirm's sentence: what's new, what stays, nothing deleted. Pure, so it is
 * tested. A Codex Bot has no apps to keep (Codex Bots can't use them yet, CP-07, shot 31).
 */
export function freshStartCopy(input: { readonly name: string; readonly earlier: string; readonly apps: boolean }): string {
  const stays = input.apps ? "Who they are, their memory, routines and apps all stay." : "Who they are, their memory and routines all stay.";
  return `${input.name} gets a new, empty chat. ${stays} This chat moves to Chats as “${input.earlier}”. Nothing is deleted.`;
}
