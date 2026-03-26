#!/usr/bin/env python3
"""
PTY wrapper: spawns a command inside a pseudo-terminal so that child
processes see a real TTY on stdin/stdout/stderr, while this script's own
stdin/stdout remain normal pipes suitable for Bun.spawn().

Architecture:

    Bun.spawn()          pty-wrapper.py            child (claude)
   ┌──────────┐  pipe  ┌──────────────────┐  PTY  ┌──────────────┐
   │ stdin ──────────► │ stdin → master_fd ──────► │ slave → fd 0 │
   │ stdout ◄────────── │ stdout ← master_fd ◄───── │ slave → fd 1 │
   └──────────┘        └──────────────────┘        └──────────────┘

The child sees isTTY=true on all three fds, while the parent communicates
through ordinary pipes that Bun can read/write.

Dynamic resize:
  The parent process writes "<rows> <cols>" to /tmp/pty-resize-<pid>,
  then sends SIGUSR1.  This script reads the file and resizes the PTY,
  forwarding SIGWINCH to the child so it picks up the new dimensions.
"""
import sys, os, pty, select, signal, struct, fcntl, termios


def set_pty_size(fd, rows=50, cols=200):
    """Set the PTY window size so the child sees a reasonable terminal."""
    winsize = struct.pack("HHHH", rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)


def main():
    cmd = sys.argv[1:]
    if not cmd:
        cmd = ["bash", "-lc", "claude"]

    # Read initial size from environment (set by the TypeScript proxy)
    rows = int(os.environ.get("LINES", "50"))
    cols = int(os.environ.get("COLUMNS", "200"))

    # pty.openpty() returns (master_fd, slave_fd)
    master_fd, slave_fd = pty.openpty()

    # Set initial PTY size
    set_pty_size(master_fd, rows, cols)

    child = os.fork()

    if child == 0:
        # ── Child process: attach stdin/stdout/stderr to the slave side ──
        os.close(master_fd)
        os.setsid()

        # Make the slave fd the controlling terminal for this session
        fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)

        os.dup2(slave_fd, 0)
        os.dup2(slave_fd, 1)
        os.dup2(slave_fd, 2)
        if slave_fd > 2:
            os.close(slave_fd)

        os.execvp(cmd[0], cmd)

    else:
        # ── Parent process: bridge pipes ↔ PTY master fd ──
        os.close(slave_fd)
        signal.signal(signal.SIGINT, lambda *_: None)  # let child handle it

        # ── SIGUSR1 handler: read new size from file and resize PTY ──
        resize_file = "/tmp/pty-resize-{}".format(os.getpid())

        def handle_resize(signum, frame):
            try:
                with open(resize_file) as f:
                    parts = f.read().strip().split()
                    if len(parts) == 2:
                        r, c = int(parts[0]), int(parts[1])
                        set_pty_size(master_fd, r, c)
                        os.kill(child, signal.SIGWINCH)
            except Exception:
                pass

        signal.signal(signal.SIGUSR1, handle_resize)

        stdin_fd = sys.stdin.fileno()
        stdout_fd = sys.stdout.fileno()

        def drain_master():
            """Read any remaining output from master after child exits."""
            while True:
                rlist, _, _ = select.select([master_fd], [], [], 0.1)
                if not rlist:
                    break
                try:
                    data = os.read(master_fd, 4096)
                    if not data:
                        break
                    os.write(stdout_fd, data)
                except OSError:
                    break

        try:
            while True:
                rlist, _, _ = select.select([stdin_fd, master_fd], [], [], 0.1)

                if stdin_fd in rlist:
                    data = os.read(stdin_fd, 4096)
                    if not data:
                        break
                    os.write(master_fd, data)

                if master_fd in rlist:
                    try:
                        data = os.read(master_fd, 4096)
                    except OSError:
                        break
                    if not data:
                        break
                    os.write(stdout_fd, data)

                # Check if child is still alive
                try:
                    pid_result, _ = os.waitpid(child, os.WNOHANG)
                    if pid_result != 0:
                        drain_master()
                        break
                except ChildProcessError:
                    drain_master()
                    break

        except (IOError, OSError):
            pass
        finally:
            try:
                os.close(master_fd)
            except OSError:
                pass
            # Clean up resize file
            try:
                os.unlink(resize_file)
            except OSError:
                pass


if __name__ == "__main__":
    main()
