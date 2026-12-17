import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { BrowserRequests } from "./BrowserRequests";
import { SignedOutScreen } from "./ConnectionNotice";
import { ConnectPage } from "./ConnectPage";
import { DiskFullNotice } from "./DiskFullNotice";
import { DeviceRenewal } from "./DeviceRenewal";
import { PairPhoneRoute } from "./PairPhoneRoute";
import { PairRoute } from "./PairRoute";
import { PhoneConnectionHome } from "./PhoneConnectionHome";
import { ReconnectWhenBack } from "./ReconnectWhenBack";

export default defineFeature({
  id: "connection",
  routes: ({ root, shell }) => [
    createRoute({ getParentRoute: () => shell, path: "/connect", component: ConnectPage }),
    createRoute({ getParentRoute: () => root, path: "/pair", component: PairRoute }),
    // A phone over remote access: the code from Add a phone (docs/hld/phone-loop.md §7.7).
    createRoute({ getParentRoute: () => root, path: "/pair/phone", component: PairPhoneRoute }),
  ],
  // A phone renews its server session before it ends (lib/devices.ts).
  // The computer: a browser here asking to connect, approved by the code it shows (BrowserRequests.tsx).
  overlays: [
    { id: "connection.device-renewal", component: DeviceRenewal },
    { id: "connection.browser-requests", component: BrowserRequests },
    // Signed out while open: the whole window says so at once (ConnectionNotice.tsx).
    { id: "connection.signed-out", component: SignedOutScreen },
    // The server back after a stop: the connection tries again at once, not at its backoff's next try.
    { id: "connection.reconnect-when-back", component: ReconnectWhenBack },
    // The computer's disk full or nearly: one toast while it holds (DiskFullNotice.tsx).
    { id: "connection.disk-full", component: DiskFullNotice },
  ],
  // Phones only: the home's first-run / connection state, before the roster (same order, id first).
  // The server's address and version are Settings' (Servers, About), not a right column on every page.
  sidebar: [{ id: "connection.phone-home", order: 100, slot: "main", component: PhoneConnectionHome }],
  commands: [
    // The sidebar's and Settings' words for /connect. Not "Connect…": "connect" means Connect apps.
    {
      id: "connection.connect",
      title: "Add a computer…",
      group: "Connection",
      keywords: ["pair", "server", "token", "code", "link", "connect"],
      run: ({ navigate }) => navigate("/connect"),
    },
  ],
});
