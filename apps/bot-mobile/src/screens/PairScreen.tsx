/**
 * Pair with an OpenBots host: scan its QR code, or paste the link. The camera flow is T3 Code's
 * (apps/mobile/src/features/connection/ConnectionsNewRouteScreen.tsx: expo-camera's CameraView with
 * QR-only barcode settings and its permission hook; SYNC.md: adapted); the pairing is ours
 * (connection/pair.ts): a computer's own link or Add a phone's.
 */
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { pairWithLink } from "../connection/pair";
import { parsePairingLink } from "../lib/pairingLink";
import { useScreenInsets } from "../lib/screenInsets";
import type { RootStack } from "../navigation";
import { COLUMN, RADIUS, useTheme } from "../theme";

export function PairScreen({ navigation, route }: NativeStackScreenProps<RootStack, "Pair">) {
  const theme = useTheme();
  const insets = useScreenInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [text, setText] = useState(route.params?.link ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scanned = useRef(false);

  const pair = async (raw: string) => {
    const link = parsePairingLink(raw);
    if (link.kind === "invalid") {
      setError(link.reason);
      scanned.current = false;
      return;
    }
    setBusy(true);
    setError(null);
    const result = await pairWithLink(link);
    setBusy(false);
    scanned.current = false;
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.replace("Bots");
  };

  // A link handed in by a deep link pairs at once.
  useEffect(() => {
    if (route.params?.link) void pair(route.params.link);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.link]);

  const paste = async () => {
    const value = await Clipboard.getStringAsync();
    setText(value);
    if (value.trim()) void pair(value);
  };

  return (
    <SafeAreaView edges={["left", "right"]} style={{ flex: 1, backgroundColor: theme.canvas }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={[styles.body, COLUMN, { maxWidth: 560, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
          <Text style={[styles.title, { color: theme.strong }]}>Pair with your computer</Text>
          <Text style={[styles.lead, { color: theme.muted }]}>
            On the computer that runs OpenBots, run <Text style={styles.code}>openbots pair --phone</Text> (or Settings › Devices › Add a phone) and scan its code.
          </Text>

          <View style={[styles.camera, { backgroundColor: theme.control, borderColor: theme.border }]}>
            {permission?.granted ? (
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                onBarcodeScanned={({ data }) => {
                  if (scanned.current || busy) return;
                  scanned.current = true;
                  void pair(data);
                }}
              />
            ) : (
              <Pressable testID="pair-camera" accessibilityRole="button" onPress={() => void requestPermission()} style={styles.cameraPrompt}>
                <Text style={[styles.cameraText, { color: theme.strong }]}>Scan a QR code</Text>
                <Text style={[styles.cameraHint, { color: theme.muted }]}>{permission?.canAskAgain === false ? "Allow the camera in Settings to scan." : "Tap to allow the camera."}</Text>
              </Pressable>
            )}
          </View>

          <Text style={[styles.or, { color: theme.faint }]}>or paste the link</Text>
          <TextInput
            testID="pair-link"
            value={text}
            onChangeText={setText}
            placeholder="https://…/pair/phone#code=…"
            placeholderTextColor={theme.faint}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            multiline
            style={[styles.input, { color: theme.text, backgroundColor: theme.surface, borderColor: theme.border }]}
          />
          {error ? (
            <Text testID="pair-error" style={[styles.error, { color: theme.error }]}>
              {error}
            </Text>
          ) : null}
          <View style={styles.buttons}>
            <Pressable testID="pair-paste" accessibilityRole="button" onPress={paste} disabled={busy} style={[styles.button, { backgroundColor: theme.control }]}>
              <Text style={[styles.buttonText, { color: theme.strong }]}>Paste</Text>
            </Pressable>
            <Pressable testID="pair-submit" accessibilityRole="button" onPress={() => void pair(text)} disabled={busy || text.trim() === ""} style={[styles.button, { backgroundColor: theme.primary, opacity: text.trim() === "" ? 0.5 : 1 }]}>
              {busy ? <ActivityIndicator color={theme.primaryFg} /> : <Text style={[styles.buttonText, { color: theme.primaryFg }]}>Pair</Text>}
            </Pressable>
          </View>
          {navigation.canGoBack() ? (
            <Pressable accessibilityRole="button" onPress={() => navigation.goBack()} style={styles.cancel}>
              <Text style={{ color: theme.muted, fontSize: 15 }}>Cancel</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, gap: 12 },
  title: { fontSize: 28, fontWeight: "700", letterSpacing: -0.5 },
  lead: { fontSize: 15, lineHeight: 21 },
  code: { fontFamily: "Menlo", fontSize: 14 },
  camera: { height: 260, borderRadius: RADIUS["3xl"], overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, marginTop: 8 },
  cameraPrompt: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4 },
  cameraText: { fontSize: 17, fontWeight: "600" },
  cameraHint: { fontSize: 14 },
  or: { textAlign: "center", fontSize: 13, marginTop: 4 },
  input: { minHeight: 52, borderRadius: RADIUS.xl, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 12, fontSize: 14 },
  error: { fontSize: 14, lineHeight: 20 },
  buttons: { flexDirection: "row", gap: 10 },
  button: { flex: 1, height: 46, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: 16, fontWeight: "600" },
  cancel: { alignSelf: "center", padding: 12 },
});
