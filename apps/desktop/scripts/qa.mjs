// Drives a dev desktop app started with OPEN_BOTS_DESKTOP_QA=1 and --inspect=<port>, through its main
// process's inspector: `node scripts/qa.mjs <port> <call> [args…]`, a call of `globalThis.openbotsQa`
// (state, tray, capture <main|quick|popout> <file.png>, popUpTray, quickAsk, popOut, press <accel>,
// run <window> <js>, windowIds). Prints the call's JSON result.
const [port, call, ...args] = process.argv.slice(2);
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const socket = new WebSocket(targets[0].webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.onopen = resolve;
  socket.onerror = reject;
});
const expression = `(async () => JSON.stringify(await globalThis.openbotsQa[${JSON.stringify(call)}](...${JSON.stringify(args)}) ?? null))()`;
socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
const reply = await new Promise((resolve) => {
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id === 1) resolve(message);
  };
});
socket.close();
const { result, exceptionDetails } = reply.result ?? {};
if (exceptionDetails) {
  console.error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  process.exit(1);
}
console.log(result?.value ?? "null");
