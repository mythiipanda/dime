import { useCallback, useEffect, useRef } from "react";

export function useMobileNavigation({ narrowShell, mobileNav, setMobileNav, mainRef }: {
  narrowShell: boolean;
  mobileNav: boolean;
  setMobileNav: (next: boolean) => void;
  mainRef: React.RefObject<HTMLElement | null>;
}) {
  const destinationFocusRef = useRef(false);
  const narrowRef = useRef(narrowShell);
  narrowRef.current = narrowShell;
  const openRef = useRef(mobileNav);
  openRef.current = mobileNav;

  const leaveForDestination = useCallback((run: () => void) => {
    destinationFocusRef.current = narrowRef.current && openRef.current;
    setMobileNav(false);
    run();
  }, [setMobileNav]);

  const wasNarrowRef = useRef<boolean | null>(null);
  useEffect(() => {
    const wasNarrow = wasNarrowRef.current;
    wasNarrowRef.current = narrowShell;
    if (wasNarrow !== true || narrowShell || !mobileNav) return;
    setMobileNav(false);
    destinationFocusRef.current = false;
    requestAnimationFrame(() => mainRef.current?.focus({ preventScroll: true }));
  }, [narrowShell, mobileNav, setMobileNav, mainRef]);

  const drawerCloseAutoFocus = useCallback((event: Event) => {
    if (!destinationFocusRef.current) return;
    event.preventDefault();
    destinationFocusRef.current = false;
    mainRef.current?.focus({ preventScroll: true });
  }, [mainRef]);

  return { leaveForDestination, drawerCloseAutoFocus };
}
