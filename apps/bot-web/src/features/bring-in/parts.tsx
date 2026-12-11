/** The preview and the result, shared by the page and the first-run offer: a few rows, counts first, details one tap away. */
import { byRisk, type LintFinding } from "@open-bots/bot-kit/bots";
import { needsLook, SKIP_WORDS, summaryLines, UNREAD_WORDS, type BringInOutcome, type ImportPlan, type PlanRow } from "@open-bots/bot-kit/importer";
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { cn } from "@open-bots/bot-ui/lib/utils";

import { useShell } from "../../app/shell/ShellContext";
import { BotAvatar } from "../bots/Avatar";
import { PHONE_HIT } from "../connection/ui";
import { Fold, Row, Section } from "../settings/rows";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function names(rows: ReadonlyArray<PlanRow>, limit = 6): string {
  const all = rows.map((row) => (row.kind === "bot" ? row.plan.spec.name : row.kind === "note" ? row.path : row.item.name));
  return all.length > limit ? `${all.slice(0, limit).join(", ")} and ${all.length - limit} more` : all.join(", ");
}

const of = <K extends PlanRow["kind"]>(plan: ImportPlan, kind: K) => plan.rows.filter((row): row is Extract<PlanRow, { kind: K }> => row.kind === kind);

/** What will be made, and what is only listed or left out. */
export function PlanPreview(props: { readonly plan: ImportPlan; readonly keeperName: string | null; readonly looked: boolean; readonly onLooked: (looked: boolean) => void }) {
  const { plan } = props;
  const bots = of(plan, "bot");
  const notes = of(plan, "note");
  const listed = of(plan, "listed");
  const skills = listed.filter((row) => row.item.kind === "skill" || row.item.kind === "prompt");
  const prompts = skills.filter((row) => row.item.kind === "prompt").length;
  // As the result says it: skills, then saved prompts (not "16 skills" before and "14 skills, 2 saved prompts" after).
  const skillsTitle = [skills.length - prompts > 0 ? plural(skills.length - prompts, "skill") : "", prompts > 0 ? plural(prompts, "saved prompt") : ""].filter(Boolean).join(" and ");
  const servers = listed.filter((row) => row.item.kind === "mcp");
  const already = of(plan, "already");
  const skipped = of(plan, "skipped");
  const unread = plan.unread;
  const keeper = props.keeperName ?? "your first Bot";
  const phone = useShell().mode === "phone";
  const flagged: ReadonlyArray<{ readonly what: string; readonly findings: ReadonlyArray<LintFinding> }> = [...bots, ...notes].flatMap((row) => {
    const findings = needsLook(row.lint);
    return findings.length === 0 ? [] : [{ what: row.kind === "bot" ? row.plan.spec.name : row.path, findings }];
  });
  return (
    <div className="grid gap-5" data-testid="bring-in-preview">
      <Section id="bring-in-made" title="What it makes">
        <Row
          description={bots.length === 0 ? "No new agents to bring in." : names(bots)}
          testId="bring-in-bots"
          title={bots.length === 0 ? "No new Bots" : plural(bots.length, "new Bot")}
          control={
            // On a phone the row's control drops under its text: the faces would only add a gap there.
            bots.length === 0 || phone ? null : (
              <span className="flex -space-x-1.5" aria-hidden>
                {bots.slice(0, 5).map((row) => (
                  <BotAvatar color={row.plan.spec.avatar.color} key={row.plan.slug} shape={row.plan.spec.avatar.shape} size={24} />
                ))}
              </span>
            )
          }
        />
        {notes.map((row) => (
          <Row
            description={`${row.topic === "memory" ? plural(row.items.length, "memory", "memories") : plural(row.items.length, "file")} from ${row.tool === "codex" ? "Codex" : "Claude Code"}, kept in ${keeper}'s memory`}
            key={row.path}
            testId="bring-in-note"
            title={row.topic === "memory" ? "What it remembered about you" : "Your instructions"}
          />
        ))}
      </Section>
      {skills.length + servers.length > 0 ? (
        <Section id="bring-in-listed" title="Found, not used yet">
          {skills.length > 0 ? <Row description="No Bot runs skills yet: a skill can let a Bot use tools without asking you." testId="bring-in-skills" title={skillsTitle} /> : null}
          {servers.length > 0 ? <Row description="Left off: nothing is connected or granted. Add the ones you want in Connect apps." testId="bring-in-tools" title={plural(servers.length, "tool server")} /> : null}
        </Section>
      ) : null}
      {already.length + skipped.length + unread.length > 0 ? (
        <Fold
          id="bring-in-left-out"
          summary={[already.length > 0 ? `${already.length} brought in before` : "", skipped.length > 0 ? `${skipped.length} left out` : "", unread.length > 0 ? `${unread.length} not read` : ""].filter(Boolean).join(" · ")}
          title="Not brought in"
        >
          <ul className="grid gap-2 px-4 py-2 text-[13px]" data-testid="bring-in-left-out-list">
            {already.map((row) => (
              <li className="text-muted-foreground" key={row.item.key}>
                <span className="text-foreground">{row.item.name}</span>: brought in before.
              </li>
            ))}
            {skipped.map((row) => (
              <li className="text-muted-foreground" data-reason={row.reason} key={row.item.key}>
                <span className="text-foreground">{row.item.name}</span>: {SKIP_WORDS[row.reason]}
              </li>
            ))}
            {unread.map((file) => (
              <li className="text-muted-foreground" data-reason={file.reason} data-unread="" key={`${file.tool}:${file.path}`}>
                <span className="break-all text-foreground">{file.path}</span>: {UNREAD_WORDS[file.reason]}
              </li>
            ))}
          </ul>
        </Fold>
      ) : null}
      {flagged.length > 0 ? (
        <Section id="bring-in-look" title="Take a look first">
          <div className="grid gap-3 px-4 py-3 text-[13px]">
            {flagged.map((entry) => (
              <div key={entry.what}>
                <p className="text-foreground">{entry.what}</p>
                <ul className="mt-1 grid gap-1 text-muted-foreground">
                  {byRisk(entry.findings).slice(0, 3).map((finding, index) => (
                    <li key={index}>{finding.message}</li>
                  ))}
                </ul>
              </div>
            ))}
            <label className="flex items-start gap-2.5 max-md:min-h-11 max-md:text-[15px]">
              <Checkbox checked={props.looked} className={cn("mt-0.5", PHONE_HIT)} data-testid="bring-in-looked" onCheckedChange={(checked) => props.onLooked(checked === true)} />
              <span>I wrote these. Bring them in anyway; the Bots still ask before anything important.</span>
            </label>
          </div>
        </Section>
      ) : null}
    </div>
  );
}

/** What came over: the same lines the keeper's chat message has. */
export function OutcomeLines(props: { readonly outcome: BringInOutcome; readonly keeperName?: string | null }) {
  const lines = summaryLines(props.outcome, props.keeperName ?? undefined);
  return (
    <div className="grid gap-3" data-testid="bring-in-outcome">
      {lines.length === 0 ? <p className="text-[14px] text-muted-foreground">Nothing new to bring in.</p> : null}
      <ul className="grid gap-1.5 text-[14px] text-foreground">
        {lines.map((line) => (
          <li className="flex gap-2" key={line}>
            <span aria-hidden className="text-faint">
              •
            </span>
            {line}
          </li>
        ))}
      </ul>
      {props.outcome.failed.length > 0 ? (
        <p className="text-[13px] text-destructive-foreground" data-testid="bring-in-failed" role="alert">
          {props.outcome.failed.join(" ")}
        </p>
      ) : null}
    </div>
  );
}
