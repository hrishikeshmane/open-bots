/**
 * The host switcher (a sheet): every computer this phone is paired with, its connection, which one
 * is on screen; pair another; forget one.
 */
import type { ServerConnectionView, ServerView } from "@open-bots/t3-adapter";
import { IconCheck } from "@tabler/icons-react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { setActiveHost } from "../connection/control";
import { useConnection, useHosts } from "../connection/hooks";
import { forgetHost } from "../connection/pair";
import { useScreenInsets } from "../lib/screenInsets";
import type { RootStack } from "../navigation";
import { RADIUS, useTheme, type Theme } from "../theme";

/** One word for a connection, or why it is down (the adapter's error, never a stack). */
export function connectionWord(connection: ServerConnectionView | null): string {
  if (connection === null) return "Not connected";
  if (connection.ready) return "Connected";
  switch (connection.phase) {
    case "connecting":
      return "Connecting…";
    case "retrying":
      return "Can't reach it, trying again…";
    case "offline":
      return "This phone is offline";
    case "blocked":
      return connection.error ?? "Pair again to reconnect";
    default:
      return connection.error ?? "Not connected";
  }
}

export function HostsScreen({ navigation }: NativeStackScreenProps<RootStack, "Hosts">) {
  const theme = useTheme();
  const insets = useScreenInsets();
  const { hosts, active } = useHosts();
  return (
    <SafeAreaView edges={["left", "right"]} style={{ flex: 1, backgroundColor: theme.canvas }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 8 }}>
        <Text style={[styles.title, { color: theme.strong }]}>Computers</Text>
        {hosts.map((host) => (
          <HostRow
            key={host.environmentId}
            host={host}
            theme={theme}
            active={host.environmentId === active?.environmentId}
            onPick={() => {
              setActiveHost(host.environmentId);
              navigation.goBack();
            }}
            onForget={() =>
              Alert.alert(`Forget ${host.label}?`, "This phone signs out of it. Pair again to use it.", [
                { text: "Cancel", style: "cancel" },
                { text: "Forget", style: "destructive", onPress: () => void forgetHost(host.environmentId) },
              ])
            }
          />
        ))}
        <Pressable testID="hosts-pair" accessibilityRole="button" onPress={() => navigation.navigate("Pair")} style={[styles.add, { backgroundColor: theme.control }]}>
          <Text style={[styles.addText, { color: theme.strong }]}>Pair another computer</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

function HostRow(props: { readonly host: ServerView; readonly theme: Theme; readonly active: boolean; readonly onPick: () => void; readonly onForget: () => void }) {
  const { host, theme } = props;
  const connection = useConnection(host.environmentId);
  return (
    <Pressable testID={`host-${host.environmentId}`} accessibilityRole="button" onPress={props.onPick} onLongPress={props.onForget} style={[styles.row, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={[styles.dot, { backgroundColor: connection?.ready ? theme.success : theme.faint }]} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={[styles.name, { color: theme.strong }]}>
          {host.label}
        </Text>
        <Text numberOfLines={2} style={[styles.sub, { color: theme.muted }]}>
          {connectionWord(connection)} · {host.httpBaseUrl ?? ""}
        </Text>
      </View>
      {props.active ? <IconCheck size={20} color={theme.strong} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 22, fontWeight: "700", marginBottom: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: RADIUS["2xl"], borderWidth: StyleSheet.hairlineWidth },
  dot: { width: 8, height: 8, borderRadius: 4 },
  name: { fontSize: 16, fontWeight: "600" },
  sub: { fontSize: 13, marginTop: 2 },
  add: { height: 48, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center", marginTop: 8 },
  addText: { fontSize: 16, fontWeight: "600" },
});
