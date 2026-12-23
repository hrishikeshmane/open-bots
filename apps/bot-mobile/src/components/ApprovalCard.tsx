/**
 * A Bot's approval card on the phone: bot-kit's approval row (title, what it would do, its actions)
 * with the phone's rule (lib/feed.ts `phoneApproval`): answer here only what is shown as it is.
 */
import { heldEditText, type ApprovalDecision, type HeldEdit } from "@open-bots/t3-adapter";
import { shownApprovalTarget, type BotFeedRow } from "@open-bots/bot-kit/chat";
import type { CardTarget } from "@open-bots/bot-kit/status";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { onQa } from "../dev/qa";
import { phoneApproval } from "../lib/feed";
import { RADIUS, floatShadow, type Theme } from "../theme";

/** An edit's Allow that waits for a command to end, or didn't go through; and where a link on its path leads, once known. */
export interface PhoneHeld {
  readonly note: HeldEdit | null;
  readonly place: string | null;
  readonly takeBack: () => void;
  /** Stops the chat the command runs in, when that is known. */
  readonly stop: (() => void) | null;
}

export function ApprovalCard(props: {
  readonly row: Extract<BotFeedRow, { readonly kind: "approval" }>;
  /** bot-kit `cardTarget` for its request: Allow is offered only for an exact one (lib/feed.ts). */
  readonly target: CardTarget | null;
  readonly held: PhoneHeld;
  readonly theme: Theme;
  readonly onAnswer: (decision: ApprovalDecision) => Promise<string | null>;
}) {
  const { row, theme } = props;
  const { held } = props;
  const waits = held.note?.kind === "waiting";
  const { actions, note } = phoneApproval(row, props.target, waits);
  const [sending, setBusy] = useState<ApprovalDecision | null>(null);
  const busy = waits && sending !== "decline" ? null : sending;
  const [error, setError] = useState<string | null>(null);

  const answer = async (decision: ApprovalDecision) => {
    setBusy(decision);
    setError(null);
    const problem = await props.onAnswer(decision);
    // A Deny that took this Allow's place is still being sent.
    setBusy((now) => (now === decision ? null : now));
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
      {held.place !== null ? <Text style={[styles.note, { color: theme.text }]}>A link in this path leads to {shownApprovalTarget(held.place).text}</Text> : null}
      {held.note !== null ? (
        <Text accessibilityLiveRegion="polite" testID="held-edit" style={[styles.note, { color: waits ? theme.muted : theme.error }]}>
          {heldEditText(held.note)}
        </Text>
      ) : null}
      {held.note?.kind === "waiting" && held.note.command !== null ? (
        <Text selectable numberOfLines={4} testID="held-edit-command" style={[styles.mono, { color: theme.text }]}>
          {shownApprovalTarget(held.note.command).text}
        </Text>
      ) : null}
      {waits ? (
        <View style={styles.ways}>
          <Pressable accessibilityRole="button" hitSlop={12} onPress={held.takeBack} testID="held-edit-take-back">
            <Text style={[styles.way, { color: theme.strong }]}>Take it back</Text>
          </Pressable>
          {held.stop !== null ? (
            <Pressable accessibilityRole="button" hitSlop={12} onPress={held.stop} testID="held-edit-stop">
              <Text style={[styles.way, { color: theme.strong }]}>Stop the Bot's work</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {error !== null && held.note === null ? <Text style={[styles.note, { color: theme.error }]}>{error}</Text> : null}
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
  ways: { flexDirection: "row", flexWrap: "wrap", gap: 20, paddingVertical: 4 },
  way: { fontSize: 14, fontWeight: "600" },
  actions: { flexDirection: "row", gap: 8, marginTop: 4 },
  button: { flex: 1, minHeight: 44, paddingVertical: 8, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: 15, fontWeight: "600" },
});
