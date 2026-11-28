import { existsSync } from "node:fs";
import { resolve } from "node:path";

export function piRuntime(web = false) {
  const root = import.meta.dirname;
  const entry = "@earendil-works/pi-coding-agent/dist/bundle/cli.js";
  const cli = [resolve(root, "node_modules", entry), resolve(root, "../.pi-local/node_modules", entry)]
    .find((path) => existsSync(path));
  if (!cli) throw new Error("请在 repair-agent 目录运行 npm install --ignore-scripts。");
  const tools = ["inspect_repair", "submit_repair", "get_work_order", "answer_responsibility"];
  if (web) tools.push("start_self_check", "finish_self_check", "read_repair_guide", "read_repair_context");
  const args = [
    cli, "--no-session", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files",
    "--tools", tools.join(","), "--extension", resolve(root, web ? "web-agent.ts" : "extension.ts"),
  ];
  return { args, root };
}
