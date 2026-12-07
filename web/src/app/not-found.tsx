import Link from "next/link";

export default function NotFound() {
  return (
    <section className="mx-auto flex max-w-xl flex-col items-center px-5 py-24 text-center">
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-brand-strong">404</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight">Page not found</h1>
      <p className="mt-3 text-muted">The page may have moved, or the link may be incomplete.</p>
      <Link href="/" className="btn btn-primary mt-7">
        Back to Chippi
      </Link>
    </section>
  );
}
