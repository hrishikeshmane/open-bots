// WebCrypto for the adapter (command ids, digests) before anything imports it.
import "./src/polyfills";
import "react-native-gesture-handler";
import { registerRootComponent } from "expo";

import App from "./src/App";

registerRootComponent(App);
