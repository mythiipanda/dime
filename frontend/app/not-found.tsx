import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-6 text-center">
      <p className="text-meta tracking-wide text-ink-3">404</p>
      <h1 className="mt-2 font-head text-[22px] font-semibold tracking-[-0.015em] text-ink">This page does not exist</h1>
      <p className="mt-2 max-w-[320px] text-ui leading-relaxed text-ink-2">The link may be incomplete, or the page moved.</p>
      <Link href="/" className="mt-6 rounded-[8px] bg-ink px-4 py-2 text-ui font-bold text-canvas transition-opacity hover:opacity-85">Back to Dime</Link>
    </main>
  );
}
