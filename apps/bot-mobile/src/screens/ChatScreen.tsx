/**
 * The Chat route (a phone, or a wide window's QA path): ChatPane under the native bar, whose title is
 * the Bot's avatar, name and state. The bar is UIKit's, so the Duo keeps Back in its side bar.
 */
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useCallback, useEffect, useState } from "react";
import { SafeAreaView } from "react-native-safe-area-context";

import { ChatPane, ChatTitle } from "../components/ChatPane";
import type { BotRow } from "../lib/bots";
import type { RootStack } from "../navigation";
import { useTheme } from "../theme";
import type { EnvironmentId, ThreadId } from "@open-bots/t3-adapter";

export function ChatScreen({ navigation, route }: NativeStackScreenProps<RootStack, "Chat">) {
  const theme = useTheme();
  const headerHeight = useHeaderHeight();
  const { slug } = route.params;
  const [shown, setShown] = useState<{ readonly bot: BotRow | undefined; readonly working: boolean }>({ bot: undefined, working: false });
  const onBot = useCallback((bot: BotRow | undefined, working: boolean) => setShown({ bot, working }), []);
  useEffect(() => {
    navigation.setOptions({ headerTitle: () => <ChatTitle bot={shown.bot} slug={slug} working={shown.working} theme={theme} /> });
  }, [navigation, shown, slug, theme]);
  return (
    <SafeAreaView edges={["left", "right"]} style={{ flex: 1, backgroundColor: theme.canvas }}>
      <ChatPane environmentId={route.params.environmentId as EnvironmentId} slug={slug} threadId={route.params.threadId as ThreadId} theme={theme} topInset={headerHeight} onBot={onBot} />
    </SafeAreaView>
  );
}
