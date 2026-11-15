/**
 * Home = the Bots of the host on screen (research 12 §2: a flat list by recency, avatar, name, time,
 * one status line): bot-kit roster's words per row. The host's name at the top opens the host
 * switcher; + pairs another computer.
 */
import { IconChevronDown, IconPlus } from "@tabler/icons-react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { rowTime } from "@open-bots/bot-kit/roster";
import { useMemo } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { BotAvatar } from "../components/Avatar";
import { useBotList, useConnection, useHosts } from "../connection/hooks";
import type { BotRow } from "../lib/bots";
import { useScreenInsets } from "../lib/screenInsets";
import type { RootStack } from "../navigation";
import { COLUMN, RADIUS, useTheme, type Theme } from "../theme";
import { connectionWord } from "./HostsScreen";

export function BotsScreen({ navigation }: NativeStackScreenProps<RootStack, "Bots">) {
  const theme = useTheme();
  const insets = useScreenInsets();
  const { active } = useHosts();
  const environmentId = active?.environmentId ?? null;
  const connection = useConnection(environmentId);
  const list = useBotList(environmentId);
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
      <View style={COLUMN}>
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Pressable testID="host-switcher" accessibilityRole="button" accessibilityLabel="Switch computer" onPress={() => navigation.navigate("Hosts")} style={[styles.hostPill, { backgroundColor: theme.control }]}>
            <View style={[styles.dot, { backgroundColor: connection?.ready ? theme.success : theme.faint }]} />
            <Text numberOfLines={1} style={[styles.hostName, { color: theme.strong }]}>
              {active?.label ?? "OpenBots"}
            </Text>
            <IconChevronDown size={16} color={theme.muted} />
          </Pressable>
          <Pressable testID="pair-another" accessibilityRole="button" accessibilityLabel="Pair a computer" onPress={() => navigation.navigate("Pair")} style={[styles.round, { backgroundColor: theme.control }]}>
            <IconPlus size={20} color={theme.strong} />
          </Pressable>
        </View>
        <Text style={[styles.title, { color: theme.strong }]}>Bots</Text>
        {notice ? <Text style={[styles.notice, { color: theme.muted }]}>{notice}</Text> : null}
      </View>
      <FlatList
        testID="bots-list"
        data={rows}
        keyExtractor={(row) => row.slug}
        contentContainerStyle={[COLUMN, { paddingBottom: insets.bottom + 24 }]}
        ListEmptyComponent={empty}
        renderItem={({ item }) => (
          <BotRowView
            row={item}
            theme={theme}
            now={now}
            onPress={() => {
              if (environmentId !== null && item.homeThreadId !== null) navigation.navigate("Chat", { environmentId, slug: item.slug, threadId: item.homeThreadId });
            }}
          />
        )}
      />
    </SafeAreaView>
  );
}

function BotRowView(props: { readonly row: BotRow; readonly theme: Theme; readonly now: number; readonly onPress: () => void }) {
  const { row, theme } = props;
  const time = rowTime(row.at, props.now);
  const accent = row.status === "needs-you" ? theme.warning : row.status === "error" ? theme.error : row.status === "working" ? (row.avatar?.color ?? theme.bot) : null;
  return (
    <Pressable testID={`bot-row-${row.slug}`} accessibilityRole="button" onPress={props.onPress} disabled={row.homeThreadId === null} style={({ pressed }) => [styles.row, pressed ? { backgroundColor: theme.rowHover } : null]}>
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
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, gap: 12 },
  hostPill: { flexDirection: "row", alignItems: "center", gap: 6, height: 36, paddingHorizontal: 12, borderRadius: RADIUS.pill, flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  hostName: { fontSize: 15, fontWeight: "600", flexShrink: 1 },
  round: { width: 36, height: 36, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 32, fontWeight: "700", letterSpacing: -0.6, paddingHorizontal: 20, marginTop: 14, marginBottom: 6 },
  notice: { fontSize: 14, paddingHorizontal: 20, marginBottom: 6 },
  empty: { fontSize: 15, lineHeight: 21, paddingHorizontal: 20, marginTop: 24 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowTop: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  name: { flex: 1, fontSize: 16, fontWeight: "600" },
  word: { fontSize: 13, fontWeight: "600" },
  time: { fontSize: 13 },
  line: { fontSize: 14 },
});
