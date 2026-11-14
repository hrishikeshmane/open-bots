/**
 * The app shell: the atom registry, gestures, safe areas and a native stack (T3 Code's
 * apps/mobile/src/App.tsx provider order, without Clerk, appearance settings or the keyboard
 * controller). Unpaired, it opens on pairing; a pairing deep link (`openbots://pair?link=…`) opens it too.
 */
import { RegistryContext } from "@effect/atom-react";
import { DarkTheme, DefaultTheme, NavigationContainer, createNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import * as Linking from "expo-linking";
import { useEffect } from "react";
import { ActivityIndicator, StatusBar, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { useHosts } from "./connection/hooks";
import { startQaDriver } from "./dev/qa";
import { appAtomRegistry } from "./connection/registry";
import type { RootStack } from "./navigation";
import { BotsScreen } from "./screens/BotsScreen";
import { ChatScreen } from "./screens/ChatScreen";
import { HostsScreen } from "./screens/HostsScreen";
import { PairScreen } from "./screens/PairScreen";
import { useTheme } from "./theme";

const Stack = createNativeStackNavigator<RootStack>();
const navigation = createNavigationContainerRef<RootStack>();

startQaDriver(navigation);

const pairLinkOf = (url: string | null): string | null => (url !== null && url.startsWith("openbots://pair") ? url : null);

function Screens() {
  const theme = useTheme();
  const { isReady, hosts } = useHosts();

  useEffect(() => {
    const open = (url: string | null) => {
      const link = pairLinkOf(url);
      if (link !== null && navigation.isReady()) navigation.navigate("Pair", { link });
    };
    void Linking.getInitialURL().then(open);
    const subscription = Linking.addEventListener("url", ({ url }) => open(url));
    return () => subscription.remove();
  }, []);

  if (!isReady) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: theme.canvas }}>
        <ActivityIndicator color={theme.muted} />
      </View>
    );
  }
  const base = theme.dark ? DarkTheme : DefaultTheme;
  return (
    <NavigationContainer ref={navigation} theme={{ ...base, colors: { ...base.colors, background: theme.canvas, card: theme.canvas, text: theme.strong, border: theme.border, primary: theme.strong } }}>
      <StatusBar barStyle={theme.dark ? "light-content" : "dark-content"} />
      <Stack.Navigator initialRouteName={hosts.length === 0 ? "Pair" : "Bots"} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.canvas } }}>
        <Stack.Screen name="Bots" component={BotsScreen} />
        <Stack.Screen name="Chat" component={ChatScreen} />
        <Stack.Screen name="Pair" component={PairScreen} options={{ presentation: hosts.length === 0 ? "card" : "modal" }} />
        <Stack.Screen name="Hosts" component={HostsScreen} options={{ presentation: "formSheet", sheetAllowedDetents: [0.5, 1], sheetGrabberVisible: true }} />
      </Stack.Navigator>
    </NavigationContainer>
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
