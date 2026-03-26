#!/usr/bin/env bun
/**
 * Send commands to a running claude PTY proxy via its Unix socket.
 *
 * Usage:
 *   # Send a single command (appends Enter automatically):
 *   bun run test/pty-send.ts "say hello"
 *
 *   # Interactive mode — bidirectional I/O, like attaching to the PTY:
 *   bun run test/pty-send.ts
 *
 *   # Pipe output and watch the response:
 *   bun run test/pty-send.ts --watch "explain this code"
 *
 * Environment:
 *   claude_SOCKET  Path to the Unix socket (default: /tmp/claude-pty.sock)
 */

import { createConnection } from "net";

const SOCKET_PATH = process.env.claude_SOCKET || "/tmp/claude-pty.sock";

function main() {
  const args = process.argv.slice(2);
  const watch = args.includes("--watch");
  const message = args.filter((a) => a !== "--watch").join(" ");

  const socket = createConnection(SOCKET_PATH);

  socket.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "ECONNREFUSED" || err.code === "ENOENT") {
      console.error(
        `Cannot connect to ${SOCKET_PATH}\n` +
          `Is the PTY proxy running?  →  bun run test/pty-claude.test.ts`,
      );
    } else {
      console.error(`Socket error: ${err.message}`);
    }
    process.exit(1);
  });

  socket.on("connect", () => {
    if (message) {
      // ── One-shot mode: send the command + Enter ──
      socket.write(message + "\r");

      if (watch) {
        // Stream output until idle (5s of silence), then exit
        let idleTimer: ReturnType<typeof setTimeout>;
        socket.on("data", (data: Buffer) => {
          process.stdout.write(data);
          clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            socket.destroy();
            process.exit(0);
          }, 5_000);
        });
      } else {
        // Fire-and-forget: brief pause to let the write flush, then exit
        setTimeout(() => {
          socket.destroy();
          process.exit(0);
        }, 200);
      }
    } else {
      // ── Interactive mode: bidirectional forwarding ──
      // Set raw mode so keystrokes are forwarded immediately
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(true);
      }

      process.stdin.on("data", (data: Buffer) => {
        socket.write(data);
      });

      socket.on("data", (data: Buffer) => {
        process.stdout.write(data);
      });

      socket.on("close", () => {
        if (process.stdin.isTTY) {
          process.stdin.setRawMode(false);
        }
        process.exit(0);
      });

      // Ctrl+] (0x1d) = detach from socket (like telnet/screen)
      process.stdin.on("data", (data: Buffer) => {
        if (data.length === 1 && data[0] === 0x1d) {
          console.error("\n[pty-send] Detached (Ctrl+])");
          if (process.stdin.isTTY) {
            process.stdin.setRawMode(false);
          }
          socket.destroy();
          process.exit(0);
        }
      });
    }
  });
}

main();
