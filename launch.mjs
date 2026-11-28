import { spawnSync } from "node:child_process";
import { piRuntime } from "./pi-runtime.mjs";

const { args, root } = piRuntime();
const result = spawnSync(process.execPath, [...args, ...process.argv.slice(2)], { cwd: root, stdio: "inherit" });
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
