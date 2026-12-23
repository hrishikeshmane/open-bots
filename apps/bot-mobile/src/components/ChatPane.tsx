/**
 * A Bot's chat: its history and live replies (the adapter's chat read model, bot-kit's feed rows),
 * a working/idle state, approval cards, and the composer. The feed scrolls under the title capsule
 * above and the composer pill below, both glass with nothing else behind them (Messages' layout):
 * your messages on the right in the primary color, the Bot's on the left in a soft bubble, as bot-web's
 * chat by default (bot-ui chat/FeedRows.tsx, features/chat/MessageRows.tsx) and Grok Bot's. The Chat route shows it under
 * the native bar; a wide window's pane shows it under an in-tree one (ChatTitle).
 */
import { useAtomValue } from "@effect/atom-react";
import { createBotFeedDeriver, type BotFeedRow } from "@open-bots/bot-kit/chat";
import { cardTarget, type CardTarget } from "@open-bots/bot-kit/status";
import type { ApprovalDecision, EnvironmentId, ThreadId } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Alert, FlatList, Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { runCommand, t3 } from "../connection/client";
import { useBotList, useConnection } from "../connection/hooks";
import { useChatPresence } from "../connection/presence";
import type { BotRow } from "../lib/bots";
import { ON_COMPUTER, phoneRows, type PhoneRow } from "../lib/feed";
import { historyLine, wantsEarlier } from "../lib/history";
import { useScreenInsets } from "../lib/screenInsets";
import { COLUMN, RADIUS, floatShadow, type Theme } from "../theme";
import { connectionWord } from "../screens/HostsScreen";
import { ApprovalCard, type PhoneHeld } from "./ApprovalCard";
import { RosterAvatar } from "./Avatar";
import { Composer } from "./Composer";
import { GlassFill } from "./Glass";
import { Markdown } from "./Markdown";

const NO_EXPANDED: ReadonlySet<string> = new Set();

export interface ChatPaneProps {
  readonly environmentId: EnvironmentId;
  readonly slug: string;
  readonly threadId: ThreadId;
  readonly theme: Theme;
  /** How much of the top the bar above covers (the native header's height, or ChatTitle's). */
  readonly topInset: number;
  /** The Bot's row, for its name and avatar; `onBot` reports it for a bar drawn elsewhere. */
  readonly onBot?: (bot: BotRow | undefined, working: boolean) => void;
}

export function ChatPane(props: ChatPaneProps) {
  const { environmentId, slug, threadId, theme } = props;
  const insets = useScreenInsets();
  const keyboardShown = useKeyboardShown();
  const chat = useAtomValue(t3.thread.chatAtom(environmentId, threadId));
  const list = useBotList(environmentId);
  // Offline or retrying, a chat would look merely quiet: one line over the composer says why (the Bots list's words).
  const connection = useConnection(environmentId);
  const offline = connection !== null && !connection.ready ? connectionWord(connection) : null;
  const bot = list.status === "ready" || list.status === "error" ? list.rows.find((row) => row.slug === slug) : undefined;
  const botTheme = useMemo(() => ({ ...theme, bot: bot?.avatar?.color ?? theme.bot }), [theme, bot?.avatar?.color]);
  const name = bot?.name ?? slug;
  // The home chat reports as the Bot (threadId null), as bot-web's /bots/<slug> does.
  const presence = useChatPresence(environmentId, slug, null);

  const derive = useMemo(() => createBotFeedDeriver(), []);
  const rows = useMemo(() => (chat === null ? [] : phoneRows(derive(chat, { expandedRunIds: NO_EXPANDED, now: Date.now() }))), [chat, derive]);
  const inverted = useMemo(() => [...rows].reverse(), [rows]);
  const working = chat?.activity.working === true;
  const onBot = props.onBot;
  useEffect(() => {
    onBot?.(bot, working);
  }, [onBot, bot, working]);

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

  // An edit's Allow that waits for a command to end, or didn't go through (the adapter's heldEdits.ts).
  const heldVersion = useSyncExternalStore(t3.thread.heldEdits.subscribe, t3.thread.heldEdits.version);
  const heldOf = (requestId: string): PhoneHeld => {
    const note = t3.thread.heldEdits.note(environmentId, threadId, requestId);
    const chatToStop = note?.kind === "waiting" ? note.threadId : null;
    return {
      note,
      place: t3.thread.heldEdits.place(environmentId, threadId, requestId) ?? null,
      takeBack: () => void t3.thread.heldEdits.takeBack(environmentId, threadId, requestId),
      stop: chatToStop === null ? null : () => void runCommand(t3.thread.interrupt, { environmentId, threadId: chatToStop as ThreadId }).then((result) => (result.ok ? undefined : Alert.alert("Not stopped", result.error))),
    };
  };

  // Older messages: reaching the oldest row loads the page before it (lib/history.ts).
  const history = chat?.history ?? null;
  const earlier = useRef(false);
  const loadEarlier = () => {
    earlier.current = true;
    void runCommand(t3.thread.loadEarlier, { environmentId, threadId }).finally(() => {
      earlier.current = false;
    });
  };
  const line = historyLine(history);

  // The composer floats over the feed; the feed keeps its height clear (inverted: paddingTop is the visual bottom).
  const [composerHeight, setComposerHeight] = useState(64);
  const bottomInset = keyboardShown ? 0 : insets.bottom;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: theme.canvas }}>
      <View style={{ flex: 1 }}>
        {chat === null ? (
          <ActivityIndicator style={{ flex: 1 }} color={theme.muted} />
        ) : (
          <FlatList
            testID="chat-feed"
            inverted
            data={inverted}
            // The rows' own cards change with what an Allow waits for.
            extraData={heldVersion}
            keyExtractor={(row) => row.key}
            contentContainerStyle={[COLUMN, { paddingHorizontal: 16, paddingTop: composerHeight + 8, paddingBottom: props.topInset + 8 }]}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            // Inverted: the end is the top, the oldest row.
            onEndReached={() => {
              if (wantsEarlier(history, earlier.current)) loadEarlier();
            }}
            onEndReachedThreshold={0.5}
            ListFooterComponent={
              line === null ? undefined : line.kind === "loading" ? (
                <View style={styles.history} testID="chat-history-loading">
                  <ActivityIndicator size="small" color={theme.faint} />
                  <Text style={[styles.historyText, { color: theme.faint }]}>{line.text}</Text>
                </View>
              ) : (
                <Pressable accessibilityRole="button" hitSlop={8} onPress={loadEarlier} style={styles.history} testID="chat-history-retry">
                  <Text style={[styles.historyText, { color: theme.faint, textDecorationLine: "underline" }]}>{line.text}</Text>
                </Pressable>
              )
            }
            renderItem={({ item }) => <FeedRowView row={item} theme={botTheme} onAnswer={answer} targetOf={(requestId) => cardTarget(chat, requestId)} heldOf={heldOf} />}
          />
        )}
        <View style={styles.floating} onLayout={(event) => setComposerHeight(Math.round(event.nativeEvent.layout.height))}>
          {offline === null ? null : (
            <Text accessibilityLiveRegion="polite" style={[styles.offline, { color: theme.muted }]} testID="chat-connection">
              {offline}
            </Text>
          )}
          <View style={COLUMN}>
            <Composer theme={theme} placeholder={`Message ${name}`} working={working} disabled={chat === null} onSend={send} onStop={stop} />
          </View>
          <View style={{ height: bottomInset }} />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

/**
 * The bar's title in a floating pill (white with a soft shadow, as bot-web's and Grok's; glass in dark): the Bot's face carrying the chat's state as a badge (green at
 * work, amber when a card waits on you) and its name, as bot-web's phone chat header (features/chat/
 * ChatHeader.tsx, ChatPill.tsx `PillFace`). The word stays for screen readers.
 */
export function ChatTitle(props: { readonly bot: BotRow | undefined; readonly slug: string; readonly working: boolean; readonly theme: Theme }) {
  const { bot, theme } = props;
  const status = props.working ? "working" : bot?.status === "needs-you" ? "needs-you" : "idle";
  return (
    <View style={[styles.title, floatShadow(theme), { backgroundColor: theme.dark ? "transparent" : theme.surface }]} accessibilityLabel={`${bot?.name ?? props.slug}, ${props.working ? "Working" : "Idle"}`}>
      {theme.dark ? <GlassFill theme={theme} /> : null}
      <RosterAvatar shape={bot?.avatar?.shape} color={bot?.avatar?.color} seed={props.slug} status={status} size={28} theme={theme} ring={theme.surface} />
      <Text numberOfLines={1} testID="chat-state" accessibilityLabel={props.working ? "Working" : "Idle"} style={[styles.titleName, { color: theme.strong }]}>
        {bot?.name ?? props.slug}
      </Text>
    </View>
  );
}

export function useKeyboardShown(): boolean {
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

function FeedRowView(props: { readonly row: PhoneRow; readonly theme: Theme; readonly targetOf: (requestId: string) => CardTarget | null; readonly heldOf: (requestId: string) => PhoneHeld; readonly onAnswer: (row: Extract<BotFeedRow, { kind: "approval" }>, decision: ApprovalDecision) => Promise<string | null> }) {
  const { row, theme } = props;
  switch (row.kind) {
    case "caption":
      return <Text style={[styles.caption, { color: theme.faint }]}>{row.text}</Text>;
    case "user":
      return (
        <View style={[styles.userBubble, { backgroundColor: theme.primary }]}>
          <Text selectable style={[styles.bubbleText, { color: theme.primaryFg }]}>
            {row.text}
          </Text>
        </View>
      );
    case "assistant":
      return (
        <View testID="bot-reply" style={[styles.botBubble, { backgroundColor: theme.botBubble }]}>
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
      return <ApprovalCard row={row} target={props.targetOf(row.approval.requestId)} held={props.heldOf(row.approval.requestId)} theme={theme} onAnswer={(decision) => props.onAnswer(row, decision)} />;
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
  floating: { position: "absolute", left: 0, right: 0, bottom: 0 },
  history: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 44, marginBottom: 8 },
  historyText: { fontSize: 12 },
  offline: { textAlign: "center", fontSize: 13, paddingHorizontal: 16, paddingBottom: 6 },
  title: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 260, minHeight: 44, paddingLeft: 7, paddingRight: 14, borderRadius: RADIUS.pill },
  titleName: { fontSize: 15, fontWeight: "600", flexShrink: 1 },
  caption: { textAlign: "center", fontSize: 12, marginVertical: 10 },
  userBubble: { alignSelf: "flex-end", maxWidth: "82%", borderRadius: 18, paddingHorizontal: 14, paddingVertical: 7, marginVertical: 4 },
  bubbleText: { fontSize: 16, lineHeight: 23 },
  botBubble: { alignSelf: "flex-start", maxWidth: "88%", borderRadius: 18, paddingHorizontal: 14, paddingTop: 7, paddingBottom: 1, marginVertical: 4 },
  quiet: { fontSize: 13, lineHeight: 18 },
  mono: { fontFamily: "Menlo", fontSize: 12 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS["2xl"], padding: 14, gap: 6, marginVertical: 6 },
  cardTitle: { fontSize: 15, fontWeight: "600" },
  pending: { flexDirection: "row", alignItems: "center", gap: 8, marginVertical: 8 },
  pendingDot: { width: 8, height: 8, borderRadius: 4 },
});
