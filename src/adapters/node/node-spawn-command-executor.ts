/**
 * NodeSpawnCommandExecutor —— CommandExecutor 的 Node spawn 实现（v3 9.1，Batch 0-A）
 *
 * 根聚合层组件：原 workflow-runtime.ts 的 runCommandProcess 原样下沉（行为不变）——
 * spawn(shell:false) + 输出捕获上限 + 超时/中止双 kill（SIGTERM→3s→SIGKILL）。
 *
 * 依赖方向：adapters/node -> runtime 契约（CommandExecutor）；runtime 反向零依赖（core 不 import 本文件）。
 * pi-code-mode 等宿主不注入本实现时，不存在绕过其沙盒的默认路径（core 缺注入即报错）。
 */

import { spawn } from "node:child_process";
import path from "node:path";
import {
  COMMAND_KILL_GRACE_MS,
  DEFAULT_COMMAND_OUTPUT_BYTES,
  DEFAULT_COMMAND_TIMEOUT_MS,
  type CommandContext,
  type CommandExecutor,
} from "../../runtime/command-executor.js";
import { WorkflowError, WorkflowErrorCode } from "../../runtime/errors.js";
import type { CommandResult, CommandSpec } from "../../runtime/types.js";

export class NodeSpawnCommandExecutor implements CommandExecutor {
  async execute(spec: CommandSpec, context: CommandContext): Promise<CommandResult> {
    const timeoutMs = spec.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    const label =
      spec.label?.trim() || `${spec.executable} ${(spec.args ?? []).join(" ")}`.trim().slice(0, 60);
    return new Promise<CommandResult>((resolve, reject) => {
      const cwd = spec.cwd ? path.resolve(context.baseCwd, spec.cwd) : context.baseCwd;
      const cap = spec.maxOutputBytes ?? DEFAULT_COMMAND_OUTPUT_BYTES;
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(spec.executable, spec.args ?? [], {
          cwd,
          env: spec.env ? { ...process.env, ...spec.env } : process.env,
          windowsHide: true,
          shell: false,
        });
      } catch (error) {
        reject(
          new WorkflowError(
            `command "${label}" 无法启动: ${error instanceof Error ? error.message : String(error)}`,
            WorkflowErrorCode.COMMAND_SPAWN_FAILED,
            { recoverable: false },
          ),
        );
        return;
      }
      let stdout = "";
      let stderr = "";
      let truncated = false;
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        if (stdout.length >= cap) {
          truncated = true;
          return;
        }
        stdout += chunk;
        if (stdout.length > cap) {
          stdout = stdout.slice(0, cap);
          truncated = true;
        }
      });
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        if (stderr.length >= cap) {
          truncated = true;
          return;
        }
        stderr += chunk;
        if (stderr.length > cap) {
          stderr = stderr.slice(0, cap);
          truncated = true;
        }
      });

      let timedOut = false;
      let abortedByRun = false;
      let killTimer: NodeJS.Timeout | undefined;
      const started = Date.now();
      const kill = (signal: NodeJS.Signals) => {
        try {
          child.kill(signal);
        } catch {
          // 已退出
        }
      };
      const timeoutTimer = setTimeout(() => {
        timedOut = true;
        kill("SIGTERM");
        killTimer = setTimeout(() => kill("SIGKILL"), COMMAND_KILL_GRACE_MS);
      }, timeoutMs);
      const onAbort = () => {
        abortedByRun = true;
        kill("SIGTERM");
        killTimer = setTimeout(() => kill("SIGKILL"), COMMAND_KILL_GRACE_MS);
      };
      context.signal?.addEventListener("abort", onAbort);
      const cleanup = () => {
        clearTimeout(timeoutTimer);
        if (killTimer) clearTimeout(killTimer);
        context.signal?.removeEventListener("abort", onAbort);
      };
      child.on("error", (error) => {
        cleanup();
        reject(
          new WorkflowError(
            `command "${label}" 无法启动: ${error.message}`,
            WorkflowErrorCode.COMMAND_SPAWN_FAILED,
            { recoverable: false },
          ),
        );
      });
      child.on("close", (code, signal) => {
        cleanup();
        if (abortedByRun) {
          reject(new WorkflowError("workflow aborted", WorkflowErrorCode.WORKFLOW_ABORTED, { recoverable: true }));
          return;
        }
        if (timedOut) {
          const partial = (stderr.slice(0, 200) || stdout.slice(0, 200)).replace(/\s+/g, " ").trim();
          reject(
            new WorkflowError(
              `command "${label}" 超时 (${timeoutMs}ms)，已 SIGTERM/SIGKILL 终止${partial ? `；partial: ${partial}` : ""}`,
              WorkflowErrorCode.COMMAND_TIMEOUT,
              { recoverable: true },
            ),
          );
          return;
        }
        resolve({
          exitCode: code ?? -1,
          stdout,
          stderr,
          truncated,
          durationMs: Date.now() - started,
          ...(signal ? { signal } : {}),
        });
      });
    });
  }
}

/** 无状态单例：根聚合层各入口共享（pi-engine / CLI / run-service 注入用） */
export const nodeSpawnCommandExecutor = new NodeSpawnCommandExecutor();
