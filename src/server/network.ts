import { networkInterfaces } from "node:os";
import QRCode from "qrcode";

interface CandidateInterface {
  name: string;
  address: string;
  priority: number;
}

function scoreInterface(name: string, address: string): number {
  const lower = name.toLowerCase();
  if (
    lower.startsWith("utun") ||
    lower.startsWith("awdl") ||
    lower.startsWith("llw") ||
    lower.startsWith("bridge") ||
    lower.startsWith("docker") ||
    lower.startsWith("veth") ||
    lower.startsWith("tailscale")
  ) {
    return 10;
  }
  if (lower === "en0") return 100;
  if (lower === "en1") return 90;
  if (lower.startsWith("en") || lower.startsWith("wl") || lower.startsWith("eth")) return 80;
  if (address.startsWith("192.168.")) return 70;
  if (address.startsWith("10.")) return 60;
  return 40;
}

export function detectLanAddress(): string {
  const ifaces = networkInterfaces();
  const candidates: CandidateInterface[] = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal) {
        candidates.push({
          name,
          address: entry.address,
          priority: scoreInterface(name, entry.address)
        });
      }
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);
  return candidates[0]?.address ?? "127.0.0.1";
}

export function normalizePublicBaseUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

export async function renderQrSvg(url: string): Promise<string> {
  return QRCode.toString(url, {
    type: "svg",
    margin: 1,
    errorCorrectionLevel: "M",
    color: {
      dark: "#1C1917",
      light: "#FAF7F0"
    }
  });
}
