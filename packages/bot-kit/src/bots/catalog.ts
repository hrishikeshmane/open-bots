/**
 * The New Bot catalog's search and category chips (research 23 recommendation 1): the first-party
 * templates filtered by one search field and one category. Every word of a query must match
 * somewhere in a template (its name, role, what it does, its keywords, its category or its apps),
 * as a word prefix, so "meet" finds Meeting Prep and "gmail receipts" finds Expense Manager.
 */
import { appName } from "./apps.ts";
import { BOT_TEMPLATES, TEMPLATE_CATEGORIES, type BotTemplate, type TemplateCategory } from "./templates.ts";

/** The chips: "All", then each category that has a template, in TEMPLATE_CATEGORIES order. */
export function catalogCategories(templates: ReadonlyArray<BotTemplate> = BOT_TEMPLATES): ReadonlyArray<TemplateCategory> {
  return TEMPLATE_CATEGORIES.filter((category) => templates.some((template) => template.category === category));
}

const fold = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const words = (value: string) => fold(value).split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "");

/** The words a template is found by. */
function searchWords(template: BotTemplate): ReadonlyArray<string> {
  return words(
    [
      template.name,
      template.tagline,
      template.description,
      template.category,
      ...template.keywords,
      ...template.requiredConnectors.map((connector) => `${appName(connector.app)} ${connector.app}`),
    ].join(" "),
  );
}

/**
 * The templates for a query and a category (null: all), in catalog order. A blank query matches
 * every template of the category.
 */
export function searchTemplates(
  query: string,
  category: TemplateCategory | null = null,
  templates: ReadonlyArray<BotTemplate> = BOT_TEMPLATES,
): ReadonlyArray<BotTemplate> {
  const needles = words(query);
  return templates.filter((template) => {
    if (category !== null && template.category !== category) return false;
    if (needles.length === 0) return true;
    const haystack = searchWords(template);
    return needles.every((needle) => haystack.some((word) => word.startsWith(needle)));
  });
}
