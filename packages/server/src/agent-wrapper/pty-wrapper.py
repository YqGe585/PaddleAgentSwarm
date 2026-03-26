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

        # ── Auto-accept startup prompts (runs in a background thread) ──
        # The thread monitors a shared buffer for known TUI prompts and
        # writes the appropriate keystrokes to a pipe.  The main loop
        # picks up data from that pipe and forwards it to master_fd,
        # keeping the data flow clean and non-intrusive.
        import threading, time, re
        _cursor_fwd = re.compile(rb"\x1b\[\d*C")
        _ansi_other = re.compile(
            rb"\x1b\[[0-9;]*[a-zA-Z]|\x1b\][^\x07]*\x07|\x1b[=>][^\x1b]*"
        )
        shared_buf = bytearray()
        buf_lock = threading.Lock()
        auto_r_fd, auto_w_fd = os.pipe()

        def _auto_accept_worker():
            """Background thread: watch shared_buf for prompts, write responses to pipe."""
            # Each prompt maps to a list of (keystroke, pause_after) steps.
            # Splitting keystrokes ensures the TUI processes each one before the next.
            prompts = [
                (b"Yes, I trust this folder", [(b"\r", 0)]),                       # already on opt 1 → Enter
                (b"Yes, I accept",            [(b"\x1b[B", 0.5), (b"\r", 0)]),     # Down arrow, pause, Enter
            ]
            done = [False, False]
            deadline = time.monotonic() + 30
            try:
                while time.monotonic() < deadline and not all(done):
                    time.sleep(0.2)
                    with buf_lock:
                        snapshot = bytes(shared_buf)
                    # Strip ANSI: cursor-forward → space, rest → remove
                    clean = _cursor_fwd.sub(b" ", snapshot)
                    clean = _ansi_other.sub(b"", clean)
                    for i, (trigger, steps) in enumerate(prompts):
                        if not done[i] and trigger in clean:
                            done[i] = True
                            # Wait for TUI to be ready for input
                            time.sleep(1.0)
                            for keystroke, pause in steps:
                                os.write(auto_w_fd, keystroke)
                                if pause > 0:
                                    time.sleep(pause)
            except OSError:
                pass
            finally:
                try:
                    os.close(auto_w_fd)
                except OSError:
                    pass

        t = threading.Thread(target=_auto_accept_worker, daemon=True)
        t.start()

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
                watch_fds = [stdin_fd, master_fd]
                if auto_r_fd >= 0:
                    watch_fds.append(auto_r_fd)
                rlist, _, _ = select.select(watch_fds, [], [], 0.1)

                if stdin_fd in rlist:
                    data = os.read(stdin_fd, 4096)
                    if not data:
                        break
                    os.write(master_fd, data)

                if auto_r_fd >= 0 and auto_r_fd in rlist:
                    data = os.read(auto_r_fd, 256)
                    if data:
                        os.write(master_fd, data)
                    else:
                        # Pipe closed — thread is done
                        os.close(auto_r_fd)
                        auto_r_fd = -1

                if master_fd in rlist:
                    try:
                        data = os.read(master_fd, 4096)
                    except OSError:
                        break
                    if not data:
                        break
                    os.write(stdout_fd, data)

                    # Feed the auto-accept thread (only while it's alive)
                    if t.is_alive():
                        with buf_lock:
                            shared_buf.extend(data)
                            if len(shared_buf) > 8192:
                                del shared_buf[:len(shared_buf) - 8192]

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
            if auto_r_fd >= 0:
                try:
                    os.close(auto_r_fd)
                except OSError:
                    pass
            # Clean up resize file
            try:
                os.unlink(resize_file)
            except OSError:
                pass


if __name__ == "__main__":
    main()
