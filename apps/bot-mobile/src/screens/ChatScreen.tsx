/**
 * A Bot's chat: its history and live replies (the adapter's chat read model, bot-kit's feed rows),
 * a working/idle state, approval cards, and the composer. A floating header (back · the Bot's pill),
 * your messages on the right, the Bot's on the left (research 12 §3).
 */
import { useAtomValue } from "@effect/atom-react";
import { createBotFeedDeriver, type BotFeedRow } from "@open-bots/bot-kit/chat";
import { cardTarget, type CardTarget } from "@open-bots/bot-kit/status";
import type { ApprovalDecision, EnvironmentId, ThreadId } from "@open-bots/t3-adapter";
import { IconChevronLeft } from "@tabler/icons-react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ApprovalCard } from "../components/ApprovalCard";
import { BotAvatar } from "../components/Avatar";
import { Composer } from "../components/Composer";
import { Markdown } from "../components/Markdown";
import { runCommand, t3 } from "../connection/client";
import { useBotList } from "../connection/hooks";
import { useChatPresence } from "../connection/presence";
import { ON_COMPUTER, phoneRows, type PhoneRow } from "../lib/feed";
import { useScreenInsets } from "../lib/screenInsets";
import type { RootStack } from "../navigation";
import { COLUMN, RADIUS, useTheme, type Theme } from "../theme";

const NO_EXPANDED: ReadonlySet<string> = new Set();

export function ChatScreen({ navigation, route }: NativeStackScreenProps<RootStack, "Chat">) {
  const { slug } = route.params;
  const environmentId = route.params.environmentId as EnvironmentId;
  const threadId = route.params.threadId as ThreadId;
  const theme = useTheme();
  const insets = useScreenInsets();
  const keyboardShown = useKeyboardShown();
  const chat = useAtomValue(t3.thread.chatAtom(environmentId, threadId));
  const list = useBotList(environmentId);
  const bot = list.status === "ready" || list.status === "error" ? list.rows.find((row) => row.slug === slug) : undefined;
  const botTheme = useMemo(() => ({ ...theme, bot: bot?.avatar?.color ?? theme.bot }), [theme, bot?.avatar?.color]);
  const name = bot?.name ?? slug;
  // The home chat reports as the Bot (threadId null), as bot-web's /bots/<slug> does.
  const presence = useChatPresence(environmentId, slug, null);

  const derive = useMemo(() => createBotFeedDeriver(), []);
  const rows = useMemo(() => (chat === null ? [] : phoneRows(derive(chat, { expandedRunIds: NO_EXPANDED, now: Date.now() }))), [chat, derive]);
  const inverted = useMemo(() => [...rows].reverse(), [rows]);
  const working = chat?.activity.working === true;

  // Seen up to the newest finished run, for the Bots list's unread state (bot-web marks it the same way).
  const visited = useRef<string | null>(null);
  const lastDone = chat?.runs.reduce<string | null>((latest, run) => (run.completedAt !== null && (latest === null || run.completedAt > latest) ? run.completedAt : latest), null) ?? null;
  useEffect(() => {
    if (lastDone === null || visited.current === lastDone) return;
    visited.current = lastDone;
    void runCommand(t3.thread.markVisited, { environmentId, threadId, visitedAt: lastDone });
  }, [lastDone, environmentId, threadId]);

  const send = async (text: string) => {
    presence.touch();
    const result = await runCommand(t3.thread.send, { environmentId, threadId, text });
    if (!result.ok) Alert.alert("Not sent", result.error);
    return result.ok;
  };
  const stop = () => void runCommand(t3.thread.interrupt, { environmentId, threadId, runId: chat?.activity.interruptibleRunId ?? null });
  const answer = async (row: Extract<BotFeedRow, { kind: "approval" }>, decision: ApprovalDecision) => {
    presence.touch();
    const result = await runCommand(t3.thread.respondToApproval, { environmentId, threadId, requestId: row.approval.requestId, decision, connector: row.connector, attended: false });
    return result.ok ? null : result.error;
  };

  return (
    <SafeAreaView edges={["left", "right"]} style={{ flex: 1, backgroundColor: theme.canvas }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <View style={[styles.header, COLUMN, { paddingTop: insets.top + 6 }]}>
          <Pressable testID="chat-back" accessibilityRole="button" accessibilityLabel="Back" onPress={() => navigation.goBack()} style={[styles.round, { backgroundColor: theme.control }]}>
            <IconChevronLeft size={22} color={theme.strong} />
          </Pressable>
          <View style={[styles.pill, { backgroundColor: theme.control }]}>
            <BotAvatar shape={bot?.avatar?.shape} color={bot?.avatar?.color} fallbackColor={theme.bot} size={26} />
            <View style={{ flexShrink: 1 }}>
              <Text numberOfLines={1} style={[styles.pillName, { color: theme.strong }]}>
                {name}
              </Text>
              <Text testID="chat-state" style={[styles.pillState, { color: working ? botTheme.bot : theme.faint }]}>
                {working ? "Working" : "Idle"}
              </Text>
            </View>
          </View>
          <View style={styles.round} />
        </View>
        {chat === null ? (
          <ActivityIndicator style={{ flex: 1 }} color={theme.muted} />
        ) : (
          <FlatList
            testID="chat-feed"
            inverted
            data={inverted}
            keyExtractor={(row) => row.key}
            contentContainerStyle={[COLUMN, { paddingHorizontal: 16, paddingVertical: 12 }]}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => <FeedRowView row={item} theme={botTheme} onAnswer={answer} targetOf={(requestId) => cardTarget(chat, requestId)} />}
          />
        )}
        {/* The keyboard covers the home indicator, so the composer sits right on it. */}
        <View style={[COLUMN, { paddingBottom: keyboardShown ? 0 : insets.bottom }]}>
          <Composer theme={theme} placeholder={`Ask ${name}`} working={working} disabled={chat === null} onSend={send} onStop={stop} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function useKeyboardShown(): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => setShown(true));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setShown(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return shown;
}

function FeedRowView(props: { readonly row: PhoneRow; readonly theme: Theme; readonly targetOf: (requestId: string) => CardTarget | null; readonly onAnswer: (row: Extract<BotFeedRow, { kind: "approval" }>, decision: ApprovalDecision) => Promise<string | null> }) {
  const { row, theme } = props;
  switch (row.kind) {
    case "caption":
      return <Text style={[styles.caption, { color: theme.faint }]}>{row.text}</Text>;
    case "user":
      return (
        <View style={[styles.userBubble, { backgroundColor: theme.userBubble }]}>
          <Text selectable style={[styles.userText, { color: theme.text }]}>
            {row.text}
          </Text>
        </View>
      );
    case "assistant":
      return (
        <View testID="bot-reply" style={styles.botMessage}>
          <Markdown markdown={row.text} theme={theme} />
        </View>
      );
    case "worked":
      return <Text style={[styles.quiet, { color: row.failed ? theme.error : theme.faint }]}>{row.label}</Text>;
    case "steps":
      return (
        <View style={{ gap: 2, marginVertical: 2 }}>
          {row.steps.map((step) => (
            <Text key={step.key} numberOfLines={1} style={[styles.quiet, { color: step.status === "fail" ? theme.error : theme.faint }]}>
              {step.label}
              {step.mono ? <Text style={styles.mono}> {step.mono}</Text> : null}
            </Text>
          ))}
        </View>
      );
    case "chip":
    case "outcome":
      return <Text style={[styles.caption, { color: theme.faint }]}>{row.text}</Text>;
    case "approval":
      return <ApprovalCard row={row} target={props.targetOf(row.approval.requestId)} theme={theme} onAnswer={(decision) => props.onAnswer(row, decision)} />;
    case "question":
    case "draft":
    case "secret":
      return (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.cardTitle, { color: theme.strong }]}>{row.kind === "question" ? "A question for you" : row.kind === "draft" ? "A draft for you to check" : "Wants a secret"}</Text>
          <Text style={[styles.quiet, { color: theme.muted }]}>{ON_COMPUTER}</Text>
        </View>
      );
    case "error":
      return (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.cardTitle, { color: theme.error }]}>{row.title}</Text>
          <Text selectable style={[styles.quiet, { color: theme.muted }]}>
            {row.message}
          </Text>
        </View>
      );
    case "pending":
      return (
        <View testID="chat-working" style={styles.pending}>
          <View style={[styles.pendingDot, { backgroundColor: theme.bot }]} />
          <Text style={[styles.quiet, { color: theme.muted }]}>{row.progress ?? row.label}</Text>
        </View>
      );
  }
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingBottom: 6, gap: 8 },
  round: { width: 38, height: 38, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
  pill: { flexDirection: "row", alignItems: "center", gap: 8, height: 44, paddingLeft: 9, paddingRight: 16, borderRadius: RADIUS.pill, flexShrink: 1 },
  pillName: { fontSize: 15, fontWeight: "600" },
  pillState: { fontSize: 12 },
  caption: { textAlign: "center", fontSize: 12, marginVertical: 10 },
  userBubble: { alignSelf: "flex-end", maxWidth: "82%", borderRadius: RADIUS["3xl"], paddingHorizontal: 14, paddingVertical: 9, marginVertical: 6 },
  userText: { fontSize: 16, lineHeight: 22 },
  botMessage: { alignSelf: "stretch", marginVertical: 4 },
  quiet: { fontSize: 13, lineHeight: 18 },
  mono: { fontFamily: "Menlo", fontSize: 12 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS["2xl"], padding: 14, gap: 6, marginVertical: 6 },
  cardTitle: { fontSize: 15, fontWeight: "600" },
  pending: { flexDirection: "row", alignItems: "center", gap: 8, marginVertical: 8 },
  pendingDot: { width: 8, height: 8, borderRadius: 4 },
});
