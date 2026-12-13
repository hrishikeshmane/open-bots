/**
 * A Bot's approval card on the phone: bot-kit's approval row (title, what it would do, its actions)
 * with the phone's rule (lib/feed.ts `phoneApproval`): answer here only what is shown as it is.
 */
import type { ApprovalDecision } from "@open-bots/t3-adapter";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import type { CardTarget } from "@open-bots/bot-kit/status";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { onQa } from "../dev/qa";
import { phoneApproval } from "../lib/feed";
import { RADIUS, floatShadow, type Theme } from "../theme";

export function ApprovalCard(props: {
  readonly row: Extract<BotFeedRow, { readonly kind: "approval" }>;
  /** bot-kit `cardTarget` for its request: Allow is offered only for an exact one (lib/feed.ts). */
  readonly target: CardTarget | null;
  readonly theme: Theme;
  readonly onAnswer: (decision: ApprovalDecision) => Promise<string | null>;
}) {
  const { row, theme } = props;
  const { actions, note } = phoneApproval(row, props.target);
  const [busy, setBusy] = useState<ApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);

  const answer = async (decision: ApprovalDecision) => {
    setBusy(decision);
    setError(null);
    const problem = await props.onAnswer(decision);
    setBusy(null);
    if (problem !== null) setError(problem);
  };

  // The dev QA driver presses one of this card's own buttons (dev/qa.ts; a no-op otherwise).
  const pressRef = useRef((_decision: string) => {});
  pressRef.current = (decision) => {
    const action = actions.find((candidate) => candidate.decision === decision);
    if (action !== undefined && busy === null) void answer(action.decision);
  };
  useEffect(() => onQa("answer", (decision) => pressRef.current(decision)), []);

  return (
    <View testID="approval-card" style={[styles.card, { backgroundColor: theme.botBubble }]}>
      <Text style={[styles.title, { color: theme.strong }]}>{row.title}</Text>
      {row.subtitle ? <Text style={[styles.subtitle, { color: theme.muted }]}>{row.subtitle}</Text> : null}
      {row.detail ? (
        <View style={[styles.detail, { backgroundColor: theme.dark ? theme.control : theme.surface }]}>
          <Text selectable style={[row.detailIsCommand ? styles.mono : styles.plain, { color: theme.text }]}>
            {row.detail}
          </Text>
        </View>
      ) : null}
      {row.reason ? <Text style={[styles.note, { color: theme.muted }]}>{row.reason}</Text> : null}
      {note ? <Text style={[styles.note, { color: theme.muted }]}>{note}</Text> : null}
      {error ? <Text style={[styles.note, { color: theme.error }]}>{error}</Text> : null}
      {actions.length > 0 ? (
        <View style={styles.actions}>
          {actions.map((action) => {
            const primary = action.tone === "primary";
            return (
              <Pressable
                key={action.decision}
                testID={`approval-${action.decision}`}
                accessibilityRole="button"
                // The spinner replaces the words while it is sent: VoiceOver keeps the label and hears "busy".
                accessibilityLabel={action.label}
                accessibilityState={{ disabled: busy !== null, busy: busy === action.decision }}
                disabled={busy !== null}
                onPress={() => answer(action.decision)}
                style={[styles.button, primary ? { backgroundColor: theme.primary } : [{ backgroundColor: theme.dark ? theme.control : theme.surface }, floatShadow(theme)], { opacity: busy !== null && busy !== action.decision ? 0.5 : 1 }]}
              >
                {busy === action.decision ? (
                  <ActivityIndicator color={primary ? theme.primaryFg : theme.strong} />
                ) : (
                  <Text style={[styles.buttonText, { color: primary ? theme.primaryFg : theme.strong }]}>{action.label}</Text>
                )}
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, padding: 14, gap: 8, marginVertical: 6 },
  title: { fontSize: 15, fontWeight: "600" },
  subtitle: { fontSize: 13 },
  detail: { borderRadius: RADIUS.lg, padding: 10 },
  mono: { fontFamily: "Menlo", fontSize: 13, lineHeight: 18 },
  plain: { fontSize: 14, lineHeight: 20 },
  note: { fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: "row", gap: 8, marginTop: 4 },
  button: { flex: 1, minHeight: 44, paddingVertical: 8, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: 15, fontWeight: "600" },
});
