export function LegalPage({
  title,
  updated,
  draft = false,
  children,
}: {
  title: string;
  updated: string;
  draft?: boolean;
  children: React.ReactNode;
}) {
  return (
    <article className="mx-auto max-w-3xl px-5 py-14">
      <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm text-muted">Last updated {updated}</p>
      {draft ? (
        <p role="status" className="mt-6 rounded-xl border border-chick/60 bg-chick/15 px-4 py-3 text-sm">
          Launch blocker: set the legal operator name, contact email and address in the portal environment.
        </p>
      ) : null}
      <div className="mt-8 space-y-6 leading-relaxed [&_a]:text-brand-strong [&_a]:underline [&_a]:underline-offset-4 [&_h2]:mt-10 [&_h2]:text-xl [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-2">
        {children}
      </div>
    </article>
  );
}
