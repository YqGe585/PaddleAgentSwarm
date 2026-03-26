import { describe, test, expect } from "bun:test";
import { resolve } from "path";

const PTY_WRAPPER = resolve(
  import.meta.dir,
  "../packages/server/src/agent-wrapper/pty-wrapper.py",
);

function stripAnsi(s: string): string {
  return s
    .replace(/\x1b\[\d*C/g, " ")           // cursor-forward → space
    .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "") // CSI sequences
    .replace(/\x1b\][^\x07]*\x07/g, "")    // OSC sequences
    .replace(/\x1b[=>][^\x1b]*/g, "");      // other escapes
}

async function readWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs: number,
): Promise<{ done: boolean; value?: Uint8Array }> {
  return Promise.race([
    reader.read(),
    new Promise<{ done: true; value: undefined }>((resolve) =>
      setTimeout(() => resolve({ done: true, value: undefined }), timeoutMs),
    ),
  ]);
}

describe("pty-wrapper auto-accept", () => {
  test(
    "auto-accepts bypass-permissions prompt, reaches main UI, and accepts input",
    async () => {
      const proc = Bun.spawn(
        [
          "python3",
          PTY_WRAPPER,
          "bash",
          "-lc",
          "ducc --dangerously-skip-permissions",
        ],
        {
          cwd: "/workspace",
          stdin: "pipe",
          stdout: "pipe",
          stderr: "pipe",
          env: {
            ...process.env,
            IS_SANDBOX: "1",
            TERM: "xterm-256color",
            COLUMNS: "200",
            LINES: "50",
          },
        },
      );

      let output = "";
      const decoder = new TextDecoder();
      const startTime = Date.now();
      const TIMEOUT_MS = 30_000;
      let reachedMainUI = false;

      const reader = proc.stdout.getReader();
      try {
        while (Date.now() - startTime < TIMEOUT_MS) {
          const remaining = TIMEOUT_MS - (Date.now() - startTime);
          const { done, value } = await readWithTimeout(reader, Math.max(500, remaining));
          if (done) break;
          if (value) output += decoder.decode(value, { stream: true });

          const clean = stripAnsi(output);
          if (clean.includes("Welcome") || clean.includes("bypass permissions on")) {
            reachedMainUI = true;
            break;
          }
        }
      } finally {
        reader.releaseLock();
      }

      const clean = stripAnsi(output);
      console.log("=== Clean output (last 600 chars) ===");
      console.log(clean.slice(-600));

      expect(reachedMainUI).toBe(true);
      expect(clean).toContain("Claude");
      expect(clean).toContain("/workspace");

      // ── Part 2: verify we can send input and get a response ──
      // Bun.spawn stdin is a FileSink, use .write() directly
      proc.stdin.write("/version\r");
      proc.stdin.flush();

      let interactOutput = "";
      const reader2 = proc.stdout.getReader();
      const interactStart = Date.now();
      try {
        while (Date.now() - interactStart < 10_000) {
          const { done, value } = await readWithTimeout(reader2, 2000);
          if (done) break;
          if (value) interactOutput += decoder.decode(value, { stream: true });
          const interactClean = stripAnsi(interactOutput);
          if (interactClean.includes("/version") || interactClean.match(/\d+\.\d+\.\d+/)) {
            break;
          }
        }
      } finally {
        reader2.releaseLock();
        proc.kill();
      }

      console.log("=== Interaction output (last 300 chars) ===");
      console.log(stripAnsi(interactOutput).slice(-300));

      // We sent /version and should see it echoed back or a version response
      expect(interactOutput.length).toBeGreaterThan(0);
    },
    60_000,
  );
});
