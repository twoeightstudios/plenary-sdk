import { run } from "./cli.js";

run(process.argv.slice(2), {
  stdout: process.stdout,
  stderr: process.stderr,
  stdin: process.stdin,
  env: process.env,
  cwd: process.cwd(),
  fetch: globalThis.fetch,
  isTTY: Boolean(process.stdin.isTTY),
}).then((code) => {
  process.exitCode = code;
});
