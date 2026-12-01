import { useEffect, useState } from "react";
import { DemoShowcaseView } from "./views/DemoShowcaseView.js";
import { PhonePlayerView } from "./views/PhonePlayerView.js";
import { TvHostView } from "./views/TvHostView.js";

type AppRoute =
  | { kind: "tv" }
  | { kind: "watch"; roomCode: string }
  | { kind: "demo" }
  | { kind: "phone"; roomCode: string };

function isLikelyPhoneViewport(): boolean {
  if (typeof window === "undefined") return false;
  const narrow = window.innerWidth < 820;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  return narrow && coarse;
}

function parseRouteFromLocation(): AppRoute {
  const path = window.location.pathname;
  if (path === "/demo" || path === "/demo/") {
    return { kind: "demo" };
  }
  const watchMatch = path.match(/^\/watch\/([a-zA-Z0-9]{1,8})\/?$/);
  if (watchMatch) {
    return { kind: "watch", roomCode: watchMatch[1]!.toUpperCase() };
  }
  const joinMatch = path.match(/^\/join\/([a-zA-Z0-9]{1,8})\/?$/);
  if (joinMatch) {
    return { kind: "phone", roomCode: joinMatch[1]!.toUpperCase() };
  }
  if (path === "/join" || path === "/play") {
    const params = new URLSearchParams(window.location.search);
    return { kind: "phone", roomCode: (params.get("code") ?? "").toUpperCase() };
  }
  if (path === "/host") {
    return { kind: "tv" };
  }
  return isLikelyPhoneViewport() ? { kind: "phone", roomCode: "" } : { kind: "tv" };
}

export function App() {
  const [route, setRoute] = useState<AppRoute>(parseRouteFromLocation);

  useEffect(() => {
    const onPopState = () => setRoute(parseRouteFromLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigateTo = (next: AppRoute) => {
    const targetPath =
      next.kind === "tv"
        ? "/host"
        : next.kind === "watch"
          ? `/watch/${next.roomCode}`
          : next.kind === "demo"
            ? "/demo"
            : next.roomCode
              ? `/join/${next.roomCode}`
              : "/play";
    window.history.pushState(null, "", targetPath);
    setRoute(next);
  };

  if (route.kind === "demo") {
    return (
      <DemoShowcaseView
        onExitDemo={() => navigateTo({ kind: "tv" })}
        onSwitchToPhone={() => navigateTo({ kind: "phone", roomCode: "" })}
      />
    );
  }

  if (route.kind === "phone") {
    return (
      <PhonePlayerView
        initialRoomCode={route.roomCode}
        onSwitchToTv={() => navigateTo({ kind: "tv" })}
      />
    );
  }

  if (route.kind === "watch") {
    return (
      <TvHostView
        watchRoomCode={route.roomCode}
        onSwitchToPhone={() => navigateTo({ kind: "phone", roomCode: route.roomCode })}
      />
    );
  }

  return <TvHostView onSwitchToPhone={() => navigateTo({ kind: "phone", roomCode: "" })} />;
}
