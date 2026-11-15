import type { ExpoConfig } from "expo/config";

// The shape of T3 Code's apps/mobile/app.config.ts (SYNC.md), cut to what this app uses: no Clerk,
// no widgets, no push, no custom native modules. OpenBots' own names and ids.
const config: ExpoConfig = {
  name: "OpenBots",
  slug: "openbots",
  version: "0.6.0",
  scheme: "openbots",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  // The Bot face bot-web's icons use, rendered by scripts/make-icons.mjs (which lists every file).
  icon: "./assets/icon-ios-1024.png",
  ios: {
    bundleIdentifier: "dev.openbots.mobile",
    icon: "./assets/icon-ios-1024.png",
    supportsTablet: true,
    infoPlist: {
      // A computer's own pairing link is plain http on loopback (the simulator) or the LAN.
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      NSLocalNetworkUsageDescription: "OpenBots connects to your OpenBots computer on your network.",
    },
  },
  android: {
    package: "dev.openbots.mobile",
    adaptiveIcon: {
      foregroundImage: "./assets/android-icon-foreground.png",
      backgroundImage: "./assets/android-icon-background.png",
      monochromeImage: "./assets/android-icon-monochrome.png",
    },
  },
  plugins: [
    "expo-secure-store",
    [
      "expo-splash-screen",
      {
        // The face alone, so it reads on both canvases: bot-web's light canvas and plain black.
        image: "./assets/splash-icon-light.png",
        resizeMode: "contain",
        backgroundColor: "#fcfcfc",
        imageWidth: 160,
        dark: { image: "./assets/splash-icon.png", backgroundColor: "#000000" },
      },
    ],
    ["expo-camera", { cameraPermission: "OpenBots uses the camera to scan your computer's pairing QR code.", barcodeScannerEnabled: true }],
  ],
};

export default config;
