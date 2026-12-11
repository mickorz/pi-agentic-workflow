/**
 * NodeSpawnCommandExecutor —— POC 内联的 CommandExecutor 实现（等价根层 adapters/node 的最小子集）
 *
 * POC 不依赖根 dist，只实现 B/D 场景需要的部分：
 *  - spawn 子命令、捕获输出、exitCode 非零正常 resolve
 *  - context.signal abort 后以 WORKFLOW_ABORTED 拒绝
 *  - timeoutMs 超时以 COMMAND_TIMEOUT 拒绝
 */

import { spawn } from "node:child_process";
import {
  DEFAULT_COMMAND_TIMEOUT_MS,
  type CommandContext,
  type CommandExecutor,
  type CommandResult,
} from "@pi-agentic-workflow/core";
import type { CommandSpec } from "@pi-agentic-workflow/core";
import { WorkflowError, WorkflowErrorCode } from "@pi-agentic-workflow/core";

export class NodeSpawnCommandExecutor implements CommandExecutor {
  async execute(spec: CommandSpec, context: CommandContext): Promise<CommandResult> {
    const timeoutMs = spec.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    const started = Date.now();
    return new Promise<CommandResult>((resolve, reject) => {
      const child = spawn(spec.executable, spec.args, {
        cwd: spec.cwd ?? context.baseCwd,
        env: { ...process.env, ...(spec.env ?? {}) },
        stdio: ["ignore", "pipe", "pipe"],
        // Windows 下 python/node 都不是 .cmd，不需要 shell
      });

      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let truncated = false;
      const cap = 256 * 1024;
      child.stdout.on("data", (chunk: Buffer) => {
        if (stdout.reduce((n, b) => n + b.length, 0) < cap) stdout.push(chunk);
        else truncated = true;
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.reduce((n, b) => n + b.length, 0) < cap) stderr.push(chunk);
        else truncated = true;
      });

      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        child.kill("SIGKILL");
        reject(
          new WorkflowError(`命令被中止：${spec.label ?? spec.executable}`, WorkflowErrorCode.WORKFLOW_ABORTED, {
            recoverable: true,
          }),
        );
      };
      context.signal?.addEventListener("abort", onAbort, { once: true });

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill("SIGKILL");
        reject(
          new WorkflowError(`命令超时（${timeoutMs}ms）：${spec.label ?? spec.executable}`, WorkflowErrorCode.COMMAND_TIMEOUT, {
            recoverable: true,
          }),
        );
      }, timeoutMs);

      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(
          new WorkflowError(`命令启动失败：${spec.executable} ${err.message}`, WorkflowErrorCode.COMMAND_SPAWN_FAILED, {
            recoverable: false,
          }),
        );
      });

      child.on("close", (code, signalName) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        context.signal?.removeEventListener("abort", onAbort);
        resolve({
          exitCode: code ?? (signalName ? -1 : 0),
          stdout: Buffer.concat(stdout).toString("utf-8"),
          stderr: Buffer.concat(stderr).toString("utf-8"),
          truncated,
          durationMs: Date.now() - started,
          ...(signalName ? { signal: signalName } : {}),
        });
      });
    });
  }
}
