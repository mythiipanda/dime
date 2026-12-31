export const desktopApp = process.env.NEXT_PUBLIC_BACKEND_URL === "/_dime";

type NativeWindow = Window & {
  webkit?: { messageHandlers?: { dime?: { postMessage: (command: "settings" | "connections:google" | "connections:slack" | "connections:notion") => void } } };
};

export function openDesktopConnections(kind: "drive" | "sheets" | "slack" | "notion") {
  const provider = kind === "drive" || kind === "sheets" ? "google" : kind;
  (window as NativeWindow).webkit?.messageHandlers?.dime?.postMessage(`connections:${provider}`);
}

export function openDesktopSettings() {
  (window as NativeWindow).webkit?.messageHandlers?.dime?.postMessage("settings");
}
