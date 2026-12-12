# The weekly usage forecast

Settings › Models and usage opens with one sentence: will what the Bots have scheduled before the
weekly limit resets fit in what is left of it? The card is `apps/bot-web/src/features/account/PlanCard.tsx`
(`UsageSummary`, `PlanRings`), its data `usePlan.ts` (`useUsageForecast`), its math bot-kit
`usage/forecast.ts` (pure, tests beside it), its words `account/format.ts` (`forecastWords`).

It is an estimate from past runs. The sentence says so ("Going by recent runs… about"), never
promises, and says there isn't enough to tell when the inputs are missing.

## What each number is, and where it comes from

| Number | Source | Real or estimated |
| --- | --- | --- |
| Used this week (the bar's length, the "This week" ring) | T3's plan probe: the provider's own percentage for the weekly window, with its reset time (`t3.usage.planAtom`) | Real: the provider's number. It counts everything on the plan, here and elsewhere. |
| Session and a model's own week (the other rings) | The same probe's other windows | Real |
| Your Bots / Everything else (the bar's two parts) | Used × the Bots' share of this computer's weighted tokens since the window began: T3's transcript scan (`t3.usage.summaryAtom`), buckets under the Bots' config dir over all buckets of that provider (`botsWeighted`, `summaryWeighted`) | Estimate. The provider reports one percentage, not who used it. |
| A routine's cost | The launcher's ledger (`GET /v1/limits`, `routineCosts`): the average weighted tokens of the routine's settled runs in the last seven days that reported tokens | Real per run; the average is what we assume its next runs cost |
| Runs due before the reset | Each Bot routine on the plan's instance (T3's scheduled tasks), its next runs by T3's own rule (`routines/week.ts` `upcomingRuns`, on the launcher's routine clock), up to the reset | Real schedule; a routine paused or edited later changes it |
| Planned (the hatched part) | Σ runs due × the routine's average × (used ÷ this computer's weighted tokens since the window began) | Estimate |

Weighted tokens are input × 1, cache writes × 1.25, cache reads × 0.1, output × 5 (Anthropic's price
ratios, `TOKEN_WEIGHTS`); only the ratios matter, since the same weights are on both sides.

## What a provider does not tell us

- **Who used the plan.** The provider gives one percentage per window. Use on another computer, or
  in the provider's own apps, raises "used" but not this computer's scan, so the ratio of plan points
  to tokens runs high and the estimate leans towards "may not fit".
- **The plan in tokens.** There is no token budget to read, only percentages: the ratio is inferred
  from this week on this computer, and it needs some use this week to exist.
- **Partial days.** The scan counts whole days in the browser's zone from the window's first day, so
  the first day may include a few hours before the window began (more tokens, a lower ratio).
- **API keys and cloud accounts** report no windows at all: the card then says "No plan limits to
  show." with the Bots' last 7 days of tokens.

## When it says it can't tell

| `basis` | When | Shown |
| --- | --- | --- |
| `estimate` | some due routine has a cost average and the ratio exists | "should fit" / "may not fit", with "Not counting N routines…" for any without history |
| `nothing-due` | no routine runs before the reset | "No routines are due before the limit resets." |
| `no-history` | routines are due, none has a run with tokens yet | "Not enough to tell yet." and no planned number |
| `no-ratio` | nothing used yet, or this computer's scan has no tokens this week | "Not enough to tell yet." and no planned number |
| none | no weekly window, or the reset has passed | no forecast; rings only |

The bar draws in once when the card opens from a pointer, never on a refresh; reduced motion or a
keyboard open shows it whole. The rings never animate.
