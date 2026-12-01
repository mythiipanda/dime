"use client";

import { Button } from "@/components/ds/Button";

export function OpenInDimeButton() {
  return (
    <Button asChild variant="accent" size="sm">
      <a href="/">Open in Dime</a>
    </Button>
  );
}
