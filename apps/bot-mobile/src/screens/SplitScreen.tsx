/**
 * A wide window (the open iPhone Duo, an iPad): the Bots list in a column on the left with its own
 * native bar, and the chosen Bot's chat beside it under its title capsule, as Messages lays out a
 * conversation. The chat a phone had pushed (the Duo unfolding) or else the newest Bot is open until
 * one is picked; Pair and Hosts still present over the whole window from the root stack.
 */
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import type { EnvironmentId, ThreadId } from "@open-bots/t3-adapter";
import { useCallback, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ChatPane, ChatTitle } from "../components/ChatPane";
import { useBotList, useHosts } from "../connection/hooks";
import type { BotRow } from "../lib/bots";
import { ChatTargetContext, takeHandedOverChat, type ChatTarget } from "../lib/chatTarget";
import { LIST_COLUMN_WIDTH } from "../lib/layout";
import { useScreenInsets } from "../lib/screenInsets";
import type { RootStack } from "../navigation";
import { useTheme, type Theme } from "../theme";
import { BotsScreen, botsScreenOptions } from "./BotsScreen";

type ListStack = { BotsList: undefined };
const List = createNativeStackNavigator<ListStack>();

const TITLE_BAR_HEIGHT = 52;

export function SplitScreen({ navigation }: { readonly navigation: NativeStackNavigationProp<RootStack> }) {
  const theme = useTheme();
  const { active } = useHosts();
  const environmentId = active?.environmentId ?? null;
  const list = useBotList(environmentId);
  const [picked, setPicked] = useState<ChatTarget | null>(takeHandedOverChat);
  // The pick stays while it exists on this host; otherwise the newest Bot.
  const rows = list.status === "ready" || list.status === "error" ? list.rows : [];
  const selected = useMemo<ChatTarget | null>(() => {
    if (picked !== null && picked.environmentId === environmentId && rows.some((row) => row.slug === picked.slug)) return picked;
    const first = rows.find((row) => row.homeThreadId !== null);
    return environmentId !== null && first !== undefined && first.homeThreadId !== null ? { environmentId, slug: first.slug, threadId: first.homeThreadId } : null;
  }, [picked, rows, environmentId]);
  const context = useMemo(() => ({ selected, open: setPicked }), [selected]);

  return (
    <ChatTargetContext value={context}>
      <View style={[styles.row, { backgroundColor: theme.canvas }]}>
        <View style={[styles.list, { borderColor: theme.border }]}>
          <List.Navigator screenOptions={botsScreenOptions(theme, navigation)}>
            <List.Screen name="BotsList">{() => <BotsScreen navigation={navigation} />}</List.Screen>
          </List.Navigator>
        </View>
        <SafeAreaView edges={["right"]} style={{ flex: 1 }}>
          {selected === null ? <EmptyPane theme={theme} loading={list.status === "loading"} /> : <ChatColumn key={`${selected.environmentId}/${selected.threadId}`} target={selected} theme={theme} />}
        </SafeAreaView>
      </View>
    </ChatTargetContext>
  );
}

function ChatColumn(props: { readonly target: ChatTarget; readonly theme: Theme }) {
  const { target, theme } = props;
  const insets = useScreenInsets();
  const [shown, setShown] = useState<{ readonly bot: BotRow | undefined; readonly working: boolean }>({ bot: undefined, working: false });
  const onBot = useCallback((bot: BotRow | undefined, working: boolean) => setShown({ bot, working }), []);
  const barHeight = insets.top + TITLE_BAR_HEIGHT;
  return (
    <View style={{ flex: 1 }}>
      <ChatPane environmentId={target.environmentId as EnvironmentId} slug={target.slug} threadId={target.threadId as ThreadId} theme={theme} topInset={barHeight} onBot={onBot} />
      <View pointerEvents="none" style={[styles.bar, { height: barHeight, paddingTop: insets.top }]}>
        <ChatTitle bot={shown.bot} slug={target.slug} working={shown.working} theme={theme} />
      </View>
    </View>
  );
}

function EmptyPane(props: { readonly theme: Theme; readonly loading: boolean }) {
  return (
    <View style={styles.empty}>
      <Text style={{ color: props.theme.faint, fontSize: 15 }}>{props.loading ? "" : "Pick a Bot"}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: "row" },
  list: { width: LIST_COLUMN_WIDTH, borderRightWidth: StyleSheet.hairlineWidth },
  bar: { position: "absolute", top: 0, left: 0, right: 0, alignItems: "center", justifyContent: "center" },
  empty: { flex: 1, alignItems: "center", justifyContent: "center" },
});
