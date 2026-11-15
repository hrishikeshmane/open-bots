/**
 * The chat's composer: a pill input that grows to a few lines, with send (or Stop while the Bot
 * works). The pill floats over the feed with nothing behind it (ChatPane): white with a soft shadow in
 * light, as bot-web's and Grok Bot's; glass with a ring in dark. The text field is T3 Code's plain composer editor (apps/mobile/src/native/T3ComposerEditor.tsx,
 * the multiline TextInput it falls back to; SYNC.md: adapted), without paste-images or skills in v1.
 */
import { IconArrowUp, IconPlayerStopFilled } from "@tabler/icons-react-native";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { onQa } from "../dev/qa";
import { GlassFill } from "./Glass";
import { RADIUS, floatShadow, type Theme } from "../theme";

export function Composer(props: {
  readonly theme: Theme;
  readonly placeholder: string;
  readonly working: boolean;
  readonly disabled: boolean;
  readonly onSend: (text: string) => Promise<boolean>;
  readonly onStop: () => void;
}) {
  const { theme } = props;
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const canSend = text.trim().length > 0 && !sending && !props.disabled;

  const send = async (value: string = text) => {
    if (value.trim().length === 0 || sending || props.disabled) return;
    setSending(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const sent = await props.onSend(value.trim());
    setSending(false);
    if (sent) setText("");
  };
  // The dev QA driver types and sends through the same path (dev/qa.ts; a no-op otherwise).
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(
    () =>
      onQa("send", (value) => {
        setText(value);
        void sendRef.current(value);
      }),
    [],
  );

  const showStop = props.working && text.trim().length === 0;
  return (
    <View style={styles.row}>
      <View style={[styles.pill, floatShadow(theme), { backgroundColor: theme.dark ? "transparent" : theme.surface }]}>
        {theme.dark ? <GlassFill theme={theme} /> : null}
        <TextInput
          testID="composer-input"
          accessibilityLabel={props.placeholder}
          value={text}
          onChangeText={setText}
          placeholder={props.placeholder}
          placeholderTextColor={theme.faint}
          multiline
          editable={!props.disabled}
          style={[styles.input, { color: theme.text }]}
        />
        {showStop ? (
          <Pressable testID="composer-stop" accessibilityRole="button" accessibilityLabel="Stop" onPress={props.onStop} style={[styles.button, { backgroundColor: theme.control }]} hitSlop={8}>
            <IconPlayerStopFilled size={16} color={theme.strong} />
          </Pressable>
        ) : (
          <Pressable
            testID="composer-send"
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: !canSend }}
            disabled={!canSend}
            onPress={() => void send()}
            style={[styles.button, { backgroundColor: canSend ? theme.primary : theme.control }]}
            hitSlop={8}
          >
            <IconArrowUp size={18} color={canSend ? theme.primaryFg : theme.faint} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 12, paddingTop: 6, paddingBottom: 8 },
  pill: { flexDirection: "row", alignItems: "flex-end", borderRadius: RADIUS["3xl"], paddingLeft: 16, paddingRight: 6, paddingVertical: 6, minHeight: 48 },
  input: { flex: 1, fontSize: 16, lineHeight: 21, maxHeight: 120, paddingTop: 7, paddingBottom: 7 },
  button: { width: 34, height: 34, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center", marginLeft: 8 },
});
