export function normalizeQuipForJinx(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/(?:^|\s)(?:a|an|the)(?=\s|$)/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isJinxMatch(leftText: string, rightText: string): boolean {
  const left = normalizeQuipForJinx(leftText);
  const right = normalizeQuipForJinx(rightText);
  return left.length > 0 && left === right;
}

export function normalizeThreeLineParts(parts: readonly [string, string, string]): string {
  return parts.map(normalizeQuipForJinx).join(" | ");
}

export function isThreeLineJinx(
  leftParts: readonly [string, string, string],
  rightParts: readonly [string, string, string]
): boolean {
  const left = normalizeThreeLineParts(leftParts);
  const right = normalizeThreeLineParts(rightParts);
  return left.replace(/\|\s*/g, "").trim().length > 0 && left === right;
}
