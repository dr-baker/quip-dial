export type RoomCode = string & { readonly __brand: "RoomCode" };
export type PlayerId = string & { readonly __brand: "PlayerId" };
export type MatchupId = string & { readonly __brand: "MatchupId" };
export type PromptId = string & { readonly __brand: "PromptId" };
export type PackId = string & { readonly __brand: "PackId" };
export type ReconnectToken = string & { readonly __brand: "ReconnectToken" };

const ROOM_CODE_PATTERN = /^[A-Z]{4}$/;
const NON_EMPTY_ID_PATTERN = /^[a-zA-Z0-9_-]{2,64}$/;

export function isRoomCode(value: unknown): value is RoomCode {
  return typeof value === "string" && ROOM_CODE_PATTERN.test(value);
}

export function normalizeRoomCode(input: string): RoomCode | null {
  const cleaned = input.trim().toUpperCase().replace(/[^A-Z]/g, "");
  return isRoomCode(cleaned) ? cleaned : null;
}

export function isPlayerId(value: unknown): value is PlayerId {
  return typeof value === "string" && NON_EMPTY_ID_PATTERN.test(value);
}

export function isMatchupId(value: unknown): value is MatchupId {
  return typeof value === "string" && NON_EMPTY_ID_PATTERN.test(value);
}

export function isPromptId(value: unknown): value is PromptId {
  return typeof value === "string" && NON_EMPTY_ID_PATTERN.test(value);
}

export function isPackId(value: unknown): value is PackId {
  return typeof value === "string" && NON_EMPTY_ID_PATTERN.test(value);
}

export function isReconnectToken(value: unknown): value is ReconnectToken {
  return typeof value === "string" && value.length >= 12 && value.length <= 128;
}

export function parseRoomCode(value: string): RoomCode {
  const normalized = normalizeRoomCode(value);
  if (!normalized) {
    throw new Error(`Invalid room code: ${value}`);
  }
  return normalized;
}

export function parsePlayerId(value: string): PlayerId {
  if (!isPlayerId(value)) {
    throw new Error(`Invalid player id: ${value}`);
  }
  return value;
}

export function parseMatchupId(value: string): MatchupId {
  if (!isMatchupId(value)) {
    throw new Error(`Invalid matchup id: ${value}`);
  }
  return value;
}

export function parsePromptId(value: string): PromptId {
  if (!isPromptId(value)) {
    throw new Error(`Invalid prompt id: ${value}`);
  }
  return value;
}

export function parsePackId(value: string): PackId {
  if (!isPackId(value)) {
    throw new Error(`Invalid pack id: ${value}`);
  }
  return value;
}

export function parseReconnectToken(value: string): ReconnectToken {
  if (!isReconnectToken(value)) {
    throw new Error("Invalid reconnect token");
  }
  return value;
}
