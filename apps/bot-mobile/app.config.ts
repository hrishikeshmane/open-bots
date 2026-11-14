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
  ios: {
    bundleIdentifier: "dev.openbots.mobile",
    supportsTablet: true,
    infoPlist: {
      // A computer's own pairing link is plain http on loopback (the simulator) or the LAN.
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      NSLocalNetworkUsageDescription: "OpenBots connects to your OpenBots computer on your network.",
    },
  },
  android: {
    package: "dev.openbots.mobile",
  },
  plugins: [
    "expo-secure-store",
    ["expo-camera", { cameraPermission: "OpenBots uses the camera to scan your computer's pairing QR code.", barcodeScannerEnabled: true }],
  ],
};

export default config;
