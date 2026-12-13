/**
 * Home = the Bots of the host on screen, as bot-web's phone home (features/roster/RosterSection.tsx
 * `PhoneHome`, `PinTile` and `PhoneRow`; SYNC.md: adapted): the pinned Bots as a grid of big faces
 * when there are two or more (Grok's home), then bot-kit roster's sections and rows, each a 46 px
 * avatar carrying its status as a badge, the name with its time on the right, and one line; no tag
 * or word, and unread shows in the time and the line. The native bar carries the large title and the
 * "+" that pairs another computer (`botsScreenOptions`); the host's name under the title opens the
 * host switcher. A row opens its chat where the window puts chats (lib/chatTarget.ts).
 */
import { IconChevronDown } from "@tabler/icons-react-native";
import type { NativeStackNavigationOptions, NativeStackNavigationProp } from "@react-navigation/native-stack";
import { rowTime, type RosterRow, type RosterSectionView } from "@open-bots/bot-kit/roster";
import { useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, SectionList, StyleSheet, Text, View, type ListViewToken } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AvatarViewport } from "../avatar/runtime";
import { viewportStore } from "../avatar/viewport";
import { RosterAvatar } from "../components/Avatar";
import { useBotList, useConnection, useHosts } from "../connection/hooks";
import { botSections } from "../lib/bots";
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

const NO_SECTIONS: ReadonlyArray<RosterSectionView> = [];

export function BotsScreen({ navigation }: { readonly navigation: Nav }) {
  const theme = useTheme();
  const { active } = useHosts();
  const environmentId = active?.environmentId ?? null;
  const connection = useConnection(environmentId);
  const list = useBotList(environmentId);
  const target = useChatTarget();
  // The pin grid's faces size to a third of the list (bot-web's `fluid` tile): 96 on a phone, smaller in a column.
  const [width, setWidth] = useState(390);
  const pinSize = Math.min(PIN_SIZE, Math.floor(width / 3) - 28);
  const now = Date.now();
  const view = list.status === "ready" || list.status === "error" ? list.view : null;
  const { sections, headings } = useMemo(() => (view === null ? { sections: NO_SECTIONS, headings: false } : botSections(view)), [view]);
  const notice = connection !== null && !connection.ready ? connectionWord(connection) : list.status === "error" ? list.error : null;
  const views = useAvatarViews(sections);

  const empty = useMemo(() => {
    if (list.status === "loading") return <ActivityIndicator style={{ marginTop: 48 }} color={theme.muted} />;
    if (list.status === "no-launcher")
      return <Text style={[styles.empty, { color: theme.muted }]}>This computer was paired without its launcher. Pair again with a fresh link to see its Bots.</Text>;
    if (list.status === "ready") return <Text style={[styles.empty, { color: theme.muted }]}>No Bots on this computer yet. Make one in OpenBots on your computer.</Text>;
    return undefined;
  }, [list.status, theme]);

  return (
    <SafeAreaView edges={["left", "right"]} style={{ flex: 1, backgroundColor: theme.canvas }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <AvatarViewport value={views.rows}>
        <SectionList
          testID="bots-list"
          sections={sections.map((section) => ({ key: section.id, title: section.title, data: section.rows }))}
          keyExtractor={(row) => row.slug}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={[COLUMN, styles.list]}
          stickySectionHeadersEnabled={false}
          viewabilityConfig={VIEWABILITY}
          onViewableItemsChanged={views.onViewable}
          ListHeaderComponent={
            <View style={styles.header}>
              <Pressable testID="host-switcher" accessibilityRole="button" accessibilityLabel="Switch computer" hitSlop={HOST_PILL_SLOP} onPress={() => navigation.navigate("Hosts")} style={({ pressed }) => [styles.hostPill, { backgroundColor: pressed ? theme.rowHover : theme.control }]}>
                <View style={[styles.dot, { backgroundColor: connection?.ready ? theme.success : theme.faint }]} />
                <Text numberOfLines={1} style={[styles.hostName, { color: theme.strong }]}>
                  {active?.label ?? "OpenBots"}
                </Text>
                <IconChevronDown size={15} color={theme.muted} />
              </Pressable>
              {notice ? <Text style={[styles.notice, { color: theme.muted }]}>{notice}</Text> : null}
              {view !== null && view.pinnedShown.length > 1 ? (
                <AvatarViewport value={views.pins}>
                  <View testID="bots-pins" style={styles.pins}>
                    {view.pinnedShown.map((row) => (
                      <PinTile key={row.slug} row={row} theme={theme} size={pinSize} selected={target.selected?.slug === row.slug} onPress={() => (environmentId !== null && row.threadId !== null ? target.open({ environmentId, slug: row.slug, threadId: row.threadId }) : undefined)} />
                    ))}
                    {view.pinnedMore ? (
                      <View style={styles.pin}>
                        <View style={[styles.pinMore, { width: pinSize, height: pinSize, borderRadius: pinSize / 2, backgroundColor: theme.control }]}>
                          <Text style={[styles.pinMoreText, { color: theme.muted }]}>+{view.pinnedMore.count}</Text>
                        </View>
                        <Text style={[styles.pinName, { color: theme.muted }]}>More</Text>
                      </View>
                    ) : null}
                  </View>
                </AvatarViewport>
              ) : null}
            </View>
          }
          ListEmptyComponent={empty}
          renderSectionHeader={headings ? ({ section }) => <Text style={[styles.sectionTitle, { color: theme.muted }]}>{section.title}</Text> : undefined}
          renderItem={({ item }) => (
            <BotRowView
              row={item}
              theme={theme}
              now={now}
              selected={target.selected?.slug === item.slug}
              onPress={() => {
                if (environmentId !== null && item.threadId !== null) target.open({ environmentId, slug: item.slug, threadId: item.threadId });
              }}
            />
          )}
        />
      </AvatarViewport>
    </SafeAreaView>
  );
}

const VIEWABILITY = { itemVisiblePercentThreshold: 1 };

/**
 * Which avatars the list has in view (avatar/viewport.ts), so the rest hold still: the rows the list
 * reports viewable, and the pinned faces while the list's first row is in view (they sit just above it).
 */
function useAvatarViews(sections: ReadonlyArray<RosterSectionView>) {
  const [views] = useState(() => ({ rows: viewportStore(), pins: viewportStore() }));
  const first = useRef<string | null>(null);
  first.current = sections[0]?.rows[0]?.slug ?? null;
  // Fixed for the list's life: a FlatList refuses a new callback.
  const [onViewable] = useState(() => ({ viewableItems }: { readonly viewableItems: ReadonlyArray<ListViewToken> }) => {
    const seen = new Set(viewableItems.flatMap((token) => (token.isViewable && typeof token.key === "string" ? [token.key] : [])));
    views.rows.set(seen);
    views.pins.set(first.current === null || seen.has(first.current) ? "all" : new Set());
  });
  return { ...views, onViewable };
}

/** bot-web's PinTile: the face, big, with its badge, and the name only (the badge carries the state). */
function PinTile(props: { readonly row: RosterRow; readonly theme: Theme; readonly size: number; readonly selected: boolean; readonly onPress: () => void }) {
  const { row, theme } = props;
  return (
    <Pressable testID={`bot-pin-${row.slug}`} accessibilityRole="button" accessibilityLabel={row.name} accessibilityState={{ selected: props.selected }} onPress={props.onPress} disabled={row.threadId === null} style={({ pressed }) => [styles.pin, pressed ? { transform: [{ scale: 0.96 }] } : null]}>
      <RosterAvatar shape={row.avatar?.shape} color={row.avatar?.color} seed={row.slug} status={row.status} size={props.size} theme={theme} badgeSize={18} />
      <Text numberOfLines={1} style={[styles.pinName, { color: theme.strong, fontWeight: row.unread ? "600" : "500" }]}>
        {row.name}
      </Text>
    </Pressable>
  );
}

const PIN_SIZE = 96;

/** bot-web's PhoneRow: a 48 px cell for the avatar, then the name with its time, and the line under them. */
function BotRowView(props: { readonly row: RosterRow; readonly theme: Theme; readonly now: number; readonly selected: boolean; readonly onPress: () => void }) {
  const { row, theme } = props;
  const time = rowTime(row.activityAt, props.now);
  const label = time ? `${row.name}, ${row.statusLine}, ${time}` : `${row.name}, ${row.statusLine}`;
  return (
    <Pressable
      testID={`bot-row-${row.slug}`}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      disabled={row.threadId === null}
      style={({ pressed }) => [styles.row, props.selected ? { backgroundColor: theme.control } : pressed ? { backgroundColor: theme.rowHover } : null]}
    >
      <View style={styles.avatarCell}>
        <RosterAvatar shape={row.avatar?.shape} color={row.avatar?.color} seed={row.slug} status={row.status} size={46} theme={theme} ring={props.selected ? theme.control : theme.canvas} />
      </View>
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text numberOfLines={1} style={[styles.name, { color: theme.strong }]}>
            {row.name}
          </Text>
          {time ? <Text style={[styles.time, { color: row.unread ? theme.strong : theme.faint }]}>{time}</Text> : null}
        </View>
        <Text numberOfLines={1} style={[styles.line, { color: row.unread ? theme.text : theme.muted }]}>
          {row.statusLine}
        </Text>
      </View>
    </Pressable>
  );
}

/** The computer switcher is a 32 pt pill: a finger gets 44 pt (6 above and below, as iOS asks). */
const HOST_PILL_SLOP = { top: 6, bottom: 6, left: 4, right: 4 } as const;

const styles = StyleSheet.create({
  list: { paddingHorizontal: 8, paddingBottom: 24 },
  header: { paddingHorizontal: 12, paddingBottom: 6, gap: 8 },
  hostPill: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6, height: 32, paddingHorizontal: 12, borderRadius: RADIUS.pill, maxWidth: "100%" },
  dot: { width: 7, height: 7, borderRadius: 4 },
  hostName: { fontSize: 14, fontWeight: "600", flexShrink: 1 },
  notice: { fontSize: 14 },
  pins: { flexDirection: "row", flexWrap: "wrap", paddingTop: 12, paddingBottom: 6 },
  pin: { width: "33.333%", alignItems: "center", gap: 8, paddingVertical: 6, paddingHorizontal: 4 },
  pinName: { fontSize: 15, maxWidth: "100%" },
  pinMore: { alignItems: "center", justifyContent: "center" },
  pinMoreText: { fontSize: 22, fontWeight: "600" },
  sectionTitle: { fontSize: 13, paddingHorizontal: 12, paddingTop: 14, paddingBottom: 4 },
  empty: { fontSize: 15, lineHeight: 21, paddingHorizontal: 12, marginTop: 24 },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 12, paddingVertical: 12, borderRadius: RADIUS["2xl"] },
  avatarCell: { width: 48, alignItems: "center" },
  rowBody: { flex: 1, minWidth: 0 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 4 },
  name: { flex: 1, fontSize: 16.5, lineHeight: 24, fontWeight: "500" },
  time: { fontSize: 13.5, paddingLeft: 8, fontVariant: ["tabular-nums"] },
  line: { fontSize: 15, lineHeight: 21, marginTop: 1 },
});
