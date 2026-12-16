const VERSION_WORD = /^v?\d+(?:\.\d+)*[a-z]?$/i;

/**
 * A model's name on the picker's pill, as T3's own trigger shows it (web `getTriggerDisplayModelName`,
 * provider-core `modelShortName`): without its provider's word when the rest still names a model
 * ("Claude Sonnet 5.5" is "Sonnet 5.5"; "GPT-5.5", "Claude 4" and "Fake (no model)" stay). The
 * default model's whole name beside its effort didn't fit the Bot panel's pill at 1440 (qa-5 F1).
 * The pill keeps the provider in its accessible name and the whole name in its title.
 */
export function pillModelName(name: string, provider: string): string {
  const prefix = `${provider} `;
  if (!name.startsWith(prefix)) return name;
  const rest = name.slice(prefix.length).trim();
  const words = rest.replace(/\(.*?\)/g, " ").split(/[\s-]+/).filter((word) => word.length > 0 && !VERSION_WORD.test(word));
  return words.length > 0 ? rest : name;
}
