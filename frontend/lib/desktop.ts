export const desktopApp = process.env.NEXT_PUBLIC_BACKEND_URL === "/_dime";

type NativeWindow = Window & {
  webkit?: { messageHandlers?: { dime?: { postMessage: (command: "settings") => void } } };
};

export function openDesktopSettings() {
  (window as NativeWindow).webkit?.messageHandlers?.dime?.postMessage("settings");
}
