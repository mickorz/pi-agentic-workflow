/**
 * CommandExecutor —— command() 原语的宿主执行缝（v3 调研 9.1，Batch 0-A）
 *
 * core 只定义接口与语义常量，不提供任何默认实现：
 *  - pi-agentic-workflow 根聚合层注入 NodeSpawnCommandExecutor（adapters/node）
 *  - pi-code-mode 注入 Windows 沙盒实现
 *  - 其他宿主可上 Docker / 远程执行
 * 宿主忘记注入时，脚本调用 command() 即显式抛 COMMAND_EXECUTOR_MISSING（结构性错误）。
 */

import type { CommandSpec, CommandResult } from "./types.js";

/** command() 缺省超时（毫秒） */
export const DEFAULT_COMMAND_TIMEOUT_MS = 60_000;
/** command() stdout/stderr 各自捕获上限（字节） */
export const DEFAULT_COMMAND_OUTPUT_BYTES = 256 * 1024;
/** command() 超时/中止后 SIGTERM→SIGKILL 宽限期（毫秒） */
export const COMMAND_KILL_GRACE_MS = 3_000;

/** 执行上下文：run 级中止信号 + cwd 解析基准 */
export interface CommandContext {
  /** 中止信号（run 级 abort / composite 局部中止聚合后；实现负责双杀清理） */
  signal?: AbortSignal;
  /** spec.cwd 相对解析基准（run 的 cwd） */
  baseCwd: string;
}

/**
 * 宿主命令执行缝。实现契约：
 *  - spec.timeoutMs 缺省用 DEFAULT_COMMAND_TIMEOUT_MS；超时应终止进程并以
 *    COMMAND_TIMEOUT（可恢复）拒绝；
 *  - context.signal abort 后应以 WORKFLOW_ABORTED（可恢复）拒绝；
 *  - 无法启动（可执行不存在等）以 COMMAND_SPAWN_FAILED（不可恢复）拒绝；
 *  - exitCode 非零属正常 resolve（脚本自行 check），不是错误；
 *  - 输出捕获上限 spec.maxOutputBytes（缺省 DEFAULT_COMMAND_OUTPUT_BYTES），超限置 truncated。
 */
export interface CommandExecutor {
  execute(spec: CommandSpec, context: CommandContext): Promise<CommandResult>;
}
