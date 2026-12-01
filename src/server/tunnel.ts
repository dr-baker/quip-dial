import { spawn, type ChildProcess } from "node:child_process";
import { logEvent } from "./logger.js";

export type TunnelStatus = "off" | "starting" | "active" | "error";

export interface TunnelSnapshot {
  status: TunnelStatus;
  publicUrl: string | null;
  error: string | null;
}

const URL_PATTERN = /https:\/\/[a-zA-Z0-9.-]+\.(?:lhr\.life|localhost\.run)/;

export class PublicTunnel {
  private child: ChildProcess | null = null;
  private status: TunnelStatus = "off";
  private publicUrl: string | null = null;
  private error: string | null = null;
  private readonly onChange: (snapshot: TunnelSnapshot) => void;

  constructor(onChange: (snapshot: TunnelSnapshot) => void) {
    this.onChange = onChange;
  }

  getSnapshot(): TunnelSnapshot {
    return {
      status: this.status,
      publicUrl: this.publicUrl,
      error: this.error
    };
  }

  private emit(): void {
    this.onChange(this.getSnapshot());
  }

  start(localPort: number): void {
    if (this.child) return;

    this.status = "starting";
    this.publicUrl = null;
    this.error = null;
    this.emit();

    const child = spawn(
      "ssh",
      [
        "-o",
        "StrictHostKeyChecking=no",
        "-o",
        "UserKnownHostsFile=/dev/null",
        "-o",
        "ServerAliveInterval=30",
        "-o",
        "ExitOnForwardFailure=yes",
        "-R",
        `80:127.0.0.1:${localPort}`,
        "nokey@localhost.run"
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    this.child = child;
    let settledUrl = false;

    const handleChunk = (chunk: Buffer): void => {
      const text = chunk.toString("utf8");
      const match = text.match(URL_PATTERN);
      if (match && !settledUrl) {
        settledUrl = true;
        this.publicUrl = match[0];
        this.status = "active";
        this.error = null;
        logEvent("info", "tunnel.active", { publicUrl: this.publicUrl });
        this.emit();
      }
    };

    child.stdout?.on("data", handleChunk);
    child.stderr?.on("data", handleChunk);

    child.on("error", (err) => {
      this.child = null;
      this.status = "error";
      this.publicUrl = null;
      this.error = `Could not start public link (${err.message}). Local Wi-Fi QR still works.`;
      logEvent("warn", "tunnel.error", { message: err.message });
      this.emit();
    });

    child.on("exit", (code) => {
      if (this.child === child) {
        this.child = null;
        if (this.status !== "off") {
          this.status = settledUrl ? "off" : "error";
          this.publicUrl = null;
          this.error = settledUrl
            ? null
            : `Public link closed (exit ${code ?? "unknown"}). Use local Wi-Fi QR instead.`;
          this.emit();
        }
      }
    });
  }

  close(): void {
    const active = this.child;
    this.child = null;
    this.status = "off";
    this.publicUrl = null;
    this.error = null;
    if (active) {
      active.kill("SIGTERM");
    }
    this.emit();
  }
}
