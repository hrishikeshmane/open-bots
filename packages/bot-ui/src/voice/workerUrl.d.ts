// Vite's `?worker&url` import (bot-web gets it from vite-plus/client; bot-ui typechecks alone).
declare module "*?worker&url" {
  const url: string;
  export default url;
}
