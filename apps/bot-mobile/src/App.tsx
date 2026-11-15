/**
 * The app shell: the atom registry, gestures, safe areas and a native stack (T3 Code's
 * apps/mobile/src/App.tsx provider order, without Clerk, appearance settings or the keyboard
 * controller). Every bar is UIKit's (lib/glass.ts), so the iPhone Duo puts Back and the bar's
 * buttons in its side bar. A phone pushes chats; a wide window shows the list beside the chat
 * (SplitScreen). Unpaired, it opens on pairing; a pairing deep link (`openbots://pair?link=…`) opens it too.
 */
import { RegistryContext } from "@effect/atom-react";
import { DarkTheme, DefaultTheme, NavigationContainer, createNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import * as Linking from "expo-linking";
import { useCallback, useEffect, useMemo } from "react";
import { ActivityIndicator, StatusBar, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { useHosts } from "./connection/hooks";
import { startQaDriver } from "./dev/qa";
import { appAtomRegistry } from "./connection/registry";
import { ChatTargetContext, handOverChat, type ChatTarget } from "./lib/chatTarget";
import { glassHeader } from "./lib/glass";
import { useIsWide } from "./lib/layout";
import type { RootStack } from "./navigation";
import { BotsScreen, botsScreenOptions } from "./screens/BotsScreen";
import { ChatScreen } from "./screens/ChatScreen";
import { HostsScreen } from "./screens/HostsScreen";
import { PairScreen } from "./screens/PairScreen";
import { SplitScreen } from "./screens/SplitScreen";
import { useTheme } from "./theme";

const Stack = createNativeStackNavigator<RootStack>();
const navigation = createNavigationContainerRef<RootStack>();

startQaDriver(navigation);

const pairLinkOf = (url: string | null): string | null => (url !== null && url.startsWith("openbots://pair") ? url : null);

function Screens() {
  const theme = useTheme();
  const wide = useIsWide();
  const { isReady, hosts } = useHosts();
  const paired = hosts.length > 0;

  useEffect(() => {
    const open = (url: string | null) => {
      const link = pairLinkOf(url);
      if (link !== null && navigation.isReady()) navigation.navigate("Pair", { link });
    };
    void Linking.getInitialURL().then(open);
    const subscription = Linking.addEventListener("url", ({ url }) => open(url));
    return () => subscription.remove();
  }, []);

  // A phone opens a Bot's chat by pushing it; SplitScreen replaces this with its own pane.
  const push = useCallback((target: ChatTarget) => {
    if (navigation.isReady()) navigation.navigate("Chat", target);
  }, []);
  const phoneTarget = useMemo(() => ({ selected: null, open: push }), [push]);
  // The window turned wide (the Duo unfolded) with a chat pushed: the split takes it over.
  useEffect(() => {
    if (!wide || !navigation.isReady()) return;
    const route = navigation.getCurrentRoute();
    if (route?.name !== "Chat" || route.params === undefined) return;
    handOverChat(route.params as ChatTarget);
    navigation.navigate("Bots");
  }, [wide]);

  if (!isReady) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: theme.canvas }}>
        <ActivityIndicator color={theme.muted} />
      </View>
    );
  }
  const base = theme.dark ? DarkTheme : DefaultTheme;
  const glass = glassHeader(theme);
  return (
    <ChatTargetContext value={phoneTarget}>
      <NavigationContainer ref={navigation} theme={{ ...base, colors: { ...base.colors, background: theme.canvas, card: theme.canvas, text: theme.strong, border: theme.border, primary: theme.strong } }}>
        <StatusBar barStyle={theme.dark ? "light-content" : "dark-content"} />
        <Stack.Navigator initialRouteName={paired ? "Bots" : "Pair"} screenOptions={{ ...glass, contentStyle: { backgroundColor: theme.canvas } }}>
          {wide ? (
            <Stack.Screen name="Bots" options={{ headerShown: false }}>
              {({ navigation: nav }) => <SplitScreen navigation={nav} />}
            </Stack.Screen>
          ) : (
            <Stack.Screen name="Bots" options={({ navigation: nav }) => botsScreenOptions(theme, nav)}>
              {({ navigation: nav }) => <BotsScreen navigation={nav} />}
            </Stack.Screen>
          )}
          <Stack.Screen name="Chat" component={ChatScreen} options={{ title: "" }} />
          <Stack.Screen
            name="Pair"
            component={PairScreen}
            options={({ navigation: nav }) =>
              paired
                ? { title: "Pair with your computer", presentation: "modal", headerBackVisible: false, unstable_headerRightItems: () => [{ type: "button", label: "Close", icon: { type: "sfSymbol", name: "xmark" }, onPress: () => nav.goBack() }] }
                : { title: "Pair with your computer", headerBackVisible: false }
            }
          />
          <Stack.Screen name="Hosts" component={HostsScreen} options={{ title: "Computers", presentation: "formSheet", sheetAllowedDetents: [0.5, 1], sheetGrabberVisible: true, headerBackVisible: false }} />
        </Stack.Navigator>
      </NavigationContainer>
    </ChatTargetContext>
  );
}

export default function App() {
  return (
    <RegistryContext.Provider value={appAtomRegistry}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <Screens />
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </RegistryContext.Provider>
  );
}
