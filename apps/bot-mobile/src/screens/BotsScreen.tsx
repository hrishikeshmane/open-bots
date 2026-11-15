/**
 * Home = the Bots of the host on screen (research 12 §2: a flat list by recency, avatar, name, time,
 * one status line): bot-kit roster's words per row. The native bar carries the large title and the
 * "+" that pairs another computer (`botsScreenOptions`); the host's name under the title opens the
 * host switcher. A row opens its chat where the window puts chats (lib/chatTarget.ts).
 */
import { IconChevronDown } from "@tabler/icons-react-native";
import type { NativeStackNavigationOptions, NativeStackNavigationProp } from "@react-navigation/native-stack";
import { rowTime } from "@open-bots/bot-kit/roster";
import { useMemo } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { BotAvatar } from "../components/Avatar";
import { useBotList, useConnection, useHosts } from "../connection/hooks";
import type { BotRow } from "../lib/bots";
import { useChatTarget } from "../lib/chatTarget";
import { glassHeader } from "../lib/glass";
import type { RootStack } from "../navigation";
import { COLUMN, RADIUS, useTheme, type Theme } from "../theme";
import { connectionWord } from "./HostsScreen";

type Nav = Pick<NativeStackNavigationProp<RootStack>, "navigate">;

/** The Bots list's bar: a large title that collapses as the list scrolls, and "+" to pair a computer. */
export function botsScreenOptions(theme: Theme, navigation: Nav): NativeStackNavigationOptions {
  return {
    ...glassHeader(theme),
    title: "Bots",
    headerLargeTitleEnabled: true,
    headerBackVisible: false,
    unstable_headerRightItems: () => [{ type: "button", label: "Pair a computer", icon: { type: "sfSymbol", name: "plus" }, onPress: () => navigation.navigate("Pair") }],
  };
}

export function BotsScreen({ navigation }: { readonly navigation: Nav }) {
  const theme = useTheme();
  const { active } = useHosts();
  const environmentId = active?.environmentId ?? null;
  const connection = useConnection(environmentId);
  const list = useBotList(environmentId);
  const target = useChatTarget();
  const now = Date.now();
  const rows = list.status === "ready" || list.status === "error" ? list.rows : [];
  const notice = connection !== null && !connection.ready ? connectionWord(connection) : list.status === "error" ? list.error : null;

  const empty = useMemo(() => {
    if (list.status === "loading") return <ActivityIndicator style={{ marginTop: 48 }} color={theme.muted} />;
    if (list.status === "no-launcher")
      return <Text style={[styles.empty, { color: theme.muted }]}>This computer was paired without its launcher. Pair again with a fresh link to see its Bots.</Text>;
    if (list.status === "ready") return <Text style={[styles.empty, { color: theme.muted }]}>No Bots on this computer yet. Make one in OpenBots on your computer.</Text>;
    return undefined;
  }, [list.status, theme]);

  return (
    <SafeAreaView edges={["left", "right"]} style={{ flex: 1, backgroundColor: theme.canvas }}>
      <FlatList
        testID="bots-list"
        data={rows}
        keyExtractor={(row) => row.slug}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[COLUMN, styles.list]}
        ListHeaderComponent={
          <View style={styles.header}>
            <Pressable testID="host-switcher" accessibilityRole="button" accessibilityLabel="Switch computer" onPress={() => navigation.navigate("Hosts")} style={({ pressed }) => [styles.hostPill, { backgroundColor: pressed ? theme.rowHover : theme.control }]}>
              <View style={[styles.dot, { backgroundColor: connection?.ready ? theme.success : theme.faint }]} />
              <Text numberOfLines={1} style={[styles.hostName, { color: theme.strong }]}>
                {active?.label ?? "OpenBots"}
              </Text>
              <IconChevronDown size={15} color={theme.muted} />
            </Pressable>
            {notice ? <Text style={[styles.notice, { color: theme.muted }]}>{notice}</Text> : null}
          </View>
        }
        ListEmptyComponent={empty}
        renderItem={({ item }) => (
          <BotRowView
            row={item}
            theme={theme}
            now={now}
            selected={target.selected?.slug === item.slug}
            onPress={() => {
              if (environmentId !== null && item.homeThreadId !== null) target.open({ environmentId, slug: item.slug, threadId: item.homeThreadId });
            }}
          />
        )}
      />
    </SafeAreaView>
  );
}

function BotRowView(props: { readonly row: BotRow; readonly theme: Theme; readonly now: number; readonly selected: boolean; readonly onPress: () => void }) {
  const { row, theme } = props;
  const time = rowTime(row.at, props.now);
  const accent = row.status === "needs-you" ? theme.warning : row.status === "error" ? theme.error : row.status === "working" ? (row.avatar?.color ?? theme.bot) : null;
  return (
    <Pressable
      testID={`bot-row-${row.slug}`}
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      disabled={row.homeThreadId === null}
      style={({ pressed }) => [styles.row, props.selected ? { backgroundColor: theme.control } : pressed ? { backgroundColor: theme.rowHover } : null]}
    >
      <BotAvatar shape={row.avatar?.shape} color={row.avatar?.color} fallbackColor={theme.bot} size={52} />
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text numberOfLines={1} style={[styles.name, { color: theme.strong }]}>
            {row.name}
          </Text>
          {row.word ? <Text style={[styles.word, { color: accent ?? theme.muted }]}>{row.word}</Text> : time ? <Text style={[styles.time, { color: theme.faint }]}>{time}</Text> : null}
        </View>
        <Text numberOfLines={1} style={[styles.line, { color: row.status === "unread" ? theme.text : theme.muted, fontWeight: row.status === "unread" ? "500" : "400" }]}>
          {row.line}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 8, paddingBottom: 24 },
  header: { paddingHorizontal: 12, paddingBottom: 6, gap: 8 },
  hostPill: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6, height: 32, paddingHorizontal: 12, borderRadius: RADIUS.pill, maxWidth: "100%" },
  dot: { width: 7, height: 7, borderRadius: 4 },
  hostName: { fontSize: 14, fontWeight: "600", flexShrink: 1 },
  notice: { fontSize: 14 },
  empty: { fontSize: 15, lineHeight: 21, paddingHorizontal: 12, marginTop: 24 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, paddingVertical: 10, borderRadius: RADIUS["2xl"] },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowTop: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  name: { flex: 1, fontSize: 16, fontWeight: "600" },
  word: { fontSize: 13, fontWeight: "600" },
  time: { fontSize: 13 },
  line: { fontSize: 14 },
});
