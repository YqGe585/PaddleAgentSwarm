import { parseLine } from "./output-parser";
import { IDLE_TIMEOUT_MS } from "../shared/constants";
import { writeFileSync } from "fs";

type StatusCallback = (status: "idle" | "working") => void;
type OutputCallback = (chunk: string) => void;
type RouteCallback = (target: string, content: string) => void;
type TaskDoneCallback = (summary: string) => void;

export class ClaudeProcess {
  private proc: ReturnType<typeof Bun.spawn> | null = null;
  private status: "idle" | "working" = "idle";
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private commandQueue: string[] = [];
  private restartCount = 0;
  private maxRestarts = 3;

  private onStatus?: StatusCallback;
  private onOutput?: OutputCallback;
  private onRoute?: RouteCallback;
  private onTaskDone?: TaskDoneCallback;

  constructor(
    private options: {
      workDir?: string;
      mockClaude?: boolean;
    } = {}
  ) {}

  setStatusHandler(handler: StatusCallback) { this.onStatus = handler; }
  setOutputHandler(handler: OutputCallback) { this.onOutput = handler; }
  setRouteHandler(handler: RouteCallback) { this.onRoute = handler; }
  setTaskDoneHandler(handler: TaskDoneCallback) { this.onTaskDone = handler; }

  async start(): Promise<void> {
    if (this.proc) return;

    // Use Python PTY wrapper to give Claude Code a real TTY while keeping
    // stdin/stdout as pipes for Bun.spawn()
    const cmd = this.options.mockClaude
      ? ["bash", "-lc", "node /opt/agent-swarm/test/mock-claude.js"]
      : ["python3", "/opt/agent-swarm/packages/server/src/agent-wrapper/pty-wrapper.py",
         "bash", "-lc", "claude"];

    console.log(`[ClaudeProcess] Starting: ${cmd.join(" ")}`);

    this.proc = Bun.spawn(cmd, {
      cwd: this.options.workDir || "/workspace",
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        TERM: "xterm-256color",
      },
    });

    this.status = "idle";
    this.onStatus?.("idle");

    // Read stdout
    this.readStream(this.proc.stdout);
    // Read stderr (also forward as output)
    this.readStream(this.proc.stderr);

    // Handle exit
    this.proc.exited.then((code) => {
      console.log(`[ClaudeProcess] Exited with code ${code}`);
      this.proc = null;
      if (this.restartCount < this.maxRestarts) {
        this.restartCount++;
        console.log(`[ClaudeProcess] Restarting (attempt ${this.restartCount}/${this.maxRestarts})`);
        setTimeout(() => this.start(), 1000);
      }
    });
  }

  private async readStream(stream: ReadableStream<Uint8Array> | null): Promise<void> {
    if (!stream) return;
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const text = decoder.decode(value, { stream: true });
        buffer += text;

        // Forward raw output to dashboard
        this.onOutput?.(text);

        // Reset idle timer (new output = working)
        this.resetIdleTimer();
        if (this.status === "idle") {
          this.status = "working";
          this.onStatus?.("working");
        }

        // Parse complete lines for @mentions
        const lines = buffer.split("\n");
        buffer = lines.pop() || ""; // Keep incomplete last line

        for (const line of lines) {
          this.processLine(line);
        }
      }
    } catch (err) {
      console.error("[ClaudeProcess] Stream read error:", err);
    }
  }

  private processLine(line: string): void {
    // Strip ANSI escape codes for parsing
    const clean = stripAnsi(line);
    const parsed = parseLine(clean);

    switch (parsed.type) {
      case "mention":
        if (parsed.target) {
          this.onRoute?.(parsed.target, parsed.content);
        }
        break;
      case "broadcast":
        // Broadcast treated as route to "all"
        this.onRoute?.("all", parsed.content);
        break;
      case "task_done":
        this.onTaskDone?.(parsed.content);
        break;
      // "output" type: already forwarded via onOutput
    }
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.status === "working") {
        this.status = "idle";
        this.onStatus?.("idle");
        this.processQueue();
      }
    }, IDLE_TIMEOUT_MS);
  }

  sendCommand(command: string): void {
    if (this.status === "working") {
      this.commandQueue.push(command);
      return;
    }
    this.writeToStdin(command);
  }

  /** Write raw bytes directly to PTY stdin (no newline, no queuing, no status change). */
  writeRaw(base64Data: string): void {
    if (!this.proc?.stdin) {
      console.error("[ClaudeProcess] No stdin available for raw write");
      return;
    }
    const buf = Buffer.from(base64Data, "base64");
    this.proc.stdin.write(buf);
    this.proc.stdin.flush();
  }

  /** Resize the PTY via the pty-wrapper's SIGUSR1 mechanism. */
  resize(rows: number, cols: number): void {
    if (!this.proc?.pid) {
      console.error("[ClaudeProcess] No process to resize");
      return;
    }
    const resizeFile = `/tmp/pty-resize-${this.proc.pid}`;
    try {
      writeFileSync(resizeFile, `${rows} ${cols}`);
      process.kill(this.proc.pid, "SIGUSR1");
    } catch (err) {
      console.error("[ClaudeProcess] Resize failed:", err);
    }
  }

  private writeToStdin(command: string): void {
    if (!this.proc?.stdin) {
      console.error("[ClaudeProcess] No stdin available");
      return;
    }
    this.status = "working";
    this.onStatus?.("working");
    this.proc.stdin.write(command + "\n");
    this.proc.stdin.flush();
    this.resetIdleTimer();
  }

  private processQueue(): void {
    if (this.commandQueue.length === 0) return;
    const next = this.commandQueue.shift()!;
    this.writeToStdin(next);
  }

  async stop(): Promise<void> {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
    this.maxRestarts = 0; // prevent restart
  }

  getStatus(): "idle" | "working" {
    return this.status;
  }
}

function stripAnsi(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "").replace(/\x1b\][^\x07]*\x07/g, "");
}
