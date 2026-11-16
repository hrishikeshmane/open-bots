/**
 * A Bot's reply as native markdown: T3 Code's renderer (react-native-enriched-markdown, T3's own
 * patched build) with the style map from T3's apps/mobile/src/native/EnrichedMarkdownText.tsx
 * `enrichedStyle` (SYNC.md: adapted), in bot-web's tokens. No file embeds, skill links or math in v1.
 * In Expo Go, which has no custom native modules, the text shows as it is (a quick look at the app
 * on a phone; the dev build renders markdown).
 */
import Constants, { ExecutionEnvironment } from "expo-constants";
import { useMemo } from "react";
import { Linking, Platform, StyleSheet, Text, useWindowDimensions } from "react-native";
import type { EnrichedMarkdownText as EnrichedMarkdownTextType, MarkdownStyle } from "react-native-enriched-markdown";

// Required only outside Expo Go: the module's TurboModule lookup throws where the native side is missing.
const EnrichedMarkdownText: typeof EnrichedMarkdownTextType | null =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient ? null : (require("react-native-enriched-markdown") as { EnrichedMarkdownText: typeof EnrichedMarkdownTextType }).EnrichedMarkdownText;

import type { Theme } from "../theme";

const FONT_SIZE = 16;
const LINE_HEIGHT = 23;

function enrichedStyle(theme: Theme, fontScale: number): MarkdownStyle {
  const monospace = Platform.OS === "ios" ? "Menlo" : "monospace";
  const block = { marginTop: 4, marginBottom: 12, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border };
  const body = { color: theme.text, fontSize: FONT_SIZE, lineHeight: LINE_HEIGHT, marginTop: 0, marginBottom: 8 };
  const heading = (level: number) => {
    const fontSize = FONT_SIZE * (1.5 - level * 0.08);
    return { ...body, color: theme.strong, fontWeight: "bold", fontSize, lineHeight: fontSize * 1.35, marginTop: 8 };
  };
  return {
    paragraph: body,
    h1: heading(1),
    h2: heading(2),
    h3: heading(3),
    h4: heading(4),
    h5: heading(5),
    h6: heading(6),
    strong: { color: theme.strong, fontWeight: "bold" },
    link: { color: theme.bot, underline: false },
    code: { fontFamily: monospace, color: theme.strong, backgroundColor: "transparent", borderColor: "transparent", fontSize: FONT_SIZE * 0.9 },
    codeBlock: { ...body, color: theme.text, backgroundColor: theme.control, fontFamily: monospace, fontSize: FONT_SIZE * 0.85, ...block, padding: 12 },
    blockquote: { ...body, color: theme.muted, backgroundColor: "transparent", borderColor: theme.border, borderWidth: 2, gapWidth: 12 },
    list: { ...body, bulletColor: theme.muted, markerColor: theme.muted, gapWidth: 12 * fontScale },
    thematicBreak: { color: theme.border, height: 1, marginTop: 8, marginBottom: 8 },
    table: {
      ...body,
      ...block,
      headerTextColor: theme.strong,
      headerBackgroundColor: theme.control,
      rowEvenBackgroundColor: "transparent",
      rowOddBackgroundColor: "transparent",
      cellPaddingHorizontal: 10,
      cellPaddingVertical: 7,
    },
    taskList: { checkedColor: theme.bot, checkedTextColor: theme.text, borderColor: theme.muted, checkedStrikethrough: false },
  };
}

/** Links open outside the app, http(s) and mailto only. */
const openLink = ({ url }: { readonly url: string }) => {
  if (/^(https?:|mailto:)/i.test(url)) void Linking.openURL(url);
};

export function Markdown(props: { readonly markdown: string; readonly theme: Theme }) {
  const { fontScale } = useWindowDimensions();
  const style = useMemo(() => enrichedStyle(props.theme, fontScale), [props.theme, fontScale]);
  if (EnrichedMarkdownText === null) {
    return (
      <Text selectable style={{ color: props.theme.text, fontSize: FONT_SIZE, lineHeight: LINE_HEIGHT, marginBottom: 8 }}>
        {props.markdown}
      </Text>
    );
  }
  return (
    <EnrichedMarkdownText
      markdown={props.markdown}
      markdownStyle={style}
      containerStyle={{ flexShrink: 1, minWidth: 0 }}
      flavor="github"
      selectable
      onLinkPress={openLink}
      md4cFlags={{ latexMath: false, admonitions: true }}
      enableTaskListItemToggle={false}
    />
  );
}
