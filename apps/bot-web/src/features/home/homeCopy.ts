/**
 * The desktop Home is a quiet empty state (one Bot: Home opens it, HomePage) (docs/design/simplify-v04.md change 4, T3's P11 and its
 * NoActiveThreadState: one sentence and one action). The words, by how many Bots there are
 * (null while unknown).
 */
export function homeEmptyCopy(botCount: number | null): { readonly title: string; readonly description: string } {
  if (botCount === 0) return { title: "No Bots yet", description: "Start with OpenBot, your assistant. Make more from templates any time." };
  return { title: "Pick a Bot to chat with", description: "Or make one. It asks before it acts." };
}
