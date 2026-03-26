#!/usr/bin/env bun
/**
 * Interactive PTY proxy for Claude Code (claude).
 *
 * Launches claude inside a real PTY and gives you two ways to interact:
 *
 *   1. Direct terminal — just type, exactly like running claude natively
 *   2. External control — connect via Unix socket from another process
 *
 * Usage:
 *   bun run test/pty-claude.test.ts
 *
 * External control (from another terminal):
 *   bun run test/pty-send.ts "say hello"
 *   echo "say hello" | socat - UNIX-CONNECT:/tmp/claude-pty.sock
 *
 * Architecture:
 *
 *   ┌─────────────┐
 *   │ Your terminal│──stdin──┐
 *   │ (raw mode)   │◄─stdout─┤
 *   └─────────────┘         │
 *                           ▼
 *   ┌─────────────┐    ┌────────────┐    ┌──────────────┐
 *   │ Unix socket  │──► │ pty-proxy  │──► │ pty-wrapper  │──PTY──► claude
 *   │ (external)   │◄── │ (this file)│◄── │ (Python)     │◄─PTY── (isTTY=true)
 *   └─────────────┘    └────────────┘    └──────────────┘
 */

import { unlinkSync, writeFileSync } from "fs";
import { createServer, type Socket } from "net";

const PTY_WRAPPER =
  import.meta.dir +
  "/../packages/server/src/agent-wrapper/pty-wrapper.py";

const SOCKET_PATH = process.env.claude_SOCKET || "/tmp/claude-pty.sock";

async function main() {
  const isTTY = process.stdin.isTTY;
  const rows = (isTTY && process.stdout.rows) || 50;
  const cols = (isTTY && process.stdout.columns) || 200;

  // ── Spawn claude through PTY wrapper ─────────────────────────────────
  const proc = Bun.spawn(
    ["python3", PTY_WRAPPER, "bash", "-lc", "claude --model Kimi-K2.5"],
    {
      cwd: "/workspace",
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        TERM: process.env.TERM || "xterm-256color",
        COLUMNS: String(cols),
        LINES: String(rows),
      },
    },
  );

  const resizeFile = `/tmp/pty-resize-${proc.pid}`;

  // ── Restore terminal on exit ───────────────────────────────────────
  function restoreTerminal() {
    if (isTTY) {
      try {
        process.stdin.setRawMode(false);
      } catch {}
    }
  }
  process.on("exit", restoreTerminal);

  // ── Set terminal to raw mode ───────────────────────────────────────
  // Raw mode passes every keystroke through immediately, including
  // Ctrl+C (0x03), arrow keys, etc — exactly like a real terminal.
  if (isTTY) {
    process.stdin.setRawMode(true);
  }

  // ── Connected external clients ─────────────────────────────────────
  const clients = new Set<Socket>();

  // ── Forward local stdin → claude ─────────────────────────────────────
  process.stdin.on("data", (data: Buffer) => {
    proc.stdin.write(data);
    proc.stdin.flush();
  });

  process.stdin.on("end", () => {
    // stdin closed (e.g. piped input EOF) — keep proxy alive for
    // external clients; c'la'y'de will keep running.
  });

  // ── Forward claud'e stdout → local stdout + external clients ──────────
  const readOutput = async () => {
    if (!proc.stdout) return;
    const reader = proc.stdout.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        process.stdout.write(value);
        for (const client of clients) {
          try {
            client.write(value);
          } catch {
            clients.delete(client);
          }
        }
      }
    } catch {}
  };

  // ── Forward claude stderr → local stderr ─────────────────────────────
  const readStderr = async () => {
    if (!proc.stderr) return;
    const reader = proc.stderr.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        process.stderr.write(value);
      }
    } catch {}
  };

  // ── Handle terminal resize (SIGWINCH) ──────────────────────────────
  // When the user resizes their terminal, we write the new dimensions
  // to a file and signal the pty-wrapper (SIGUSR1) to resize the PTY.
  if (isTTY) {
    process.on("SIGWINCH", () => {
      const r = process.stdout.rows || 50;
      const c = process.stdout.columns || 200;
      try {
        writeFileSync(resizeFile, `${r} ${c}`);
        process.kill(proc.pid!, "SIGUSR1");
      } catch {}
    });
  }

  // ── Ignore SIGINT — in raw mode Ctrl+C is byte 0x03, forwarded ────
  // directly to claude through stdin, so SIGINT should never reach us.
  // This is a safety net.
  process.on("SIGINT", () => {});

  // ── Unix socket for external control ───────────────────────────────
  try {
    unlinkSync(SOCKET_PATH);
  } catch {}

  const server = createServer((socket) => {
    clients.add(socket);
    // Data from external client → claude stdin
    socket.on("data", (data: Buffer) => {
      proc.stdin.write(data);
      proc.stdin.flush();
    });
    socket.on("close", () => clients.delete(socket));
    socket.on("error", () => clients.delete(socket));
  });
  server.listen(SOCKET_PATH);

  // Brief info on stderr (won't interfere with PTY output)
  process.stderr.write(
    `\x1b[2m[pty-proxy] PID ${proc.pid} | socket ${SOCKET_PATH}\x1b[0m\n`,
  );

  // ── Start I/O forwarding ──────────────────────────────────────────
  readOutput();
  readStderr();

  // ── Wait for claude to exit ─────────────────────────────────────────
  await proc.exited;

  // ── Cleanup ───────────────────────────────────────────────────────
  restoreTerminal();
  server.close();
  try {
    unlinkSync(SOCKET_PATH);
  } catch {}
  try {
    unlinkSync(resizeFile);
  } catch {}
  process.exit(proc.exitCode || 0);
}

main().catch((err) => {
  if (process.stdin.isTTY) {
    try {
      process.stdin.setRawMode(false);
    } catch {}
  }
  console.error("[pty-proxy] Fatal:", err);
  process.exit(1);
});
