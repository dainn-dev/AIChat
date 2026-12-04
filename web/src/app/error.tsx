"use client";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <section className="mx-auto flex max-w-xl flex-col items-center px-5 py-24 text-center">
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-danger">Something went wrong</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight">Chippi could not load this page</h1>
      <p className="mt-3 text-muted">The problem may be temporary. Try the request again.</p>
      <button type="button" className="btn btn-primary mt-7" onClick={() => retry()}>
        Try again
      </button>
    </section>
  );
}
