// Stands in for gateway.mjs in test/channels-service.test.mjs: reports the environment it got.
process.send?.({ type: "env", names: Object.keys(process.env).sort() });
setTimeout(() => process.exit(0), 50);
