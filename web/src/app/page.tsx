import Image from "next/image";
import Link from "next/link";
import { PricingTable } from "@/components/pricing-table";
import { getWalletConfig } from "@/lib/billing";

const FEATURES = [
  {
    title: "Translate any chat",
    body: "Read Google Chat and WhatsApp Web messages in your language, and send replies in theirs as you type.",
  },
  {
    title: "Replies that sound like you",
    body: "Get three suggested replies in the tone you pick, or polish, shorten and proofread your draft.",
  },
  {
    title: "Live subtitles",
    body: "Subtitles and translation for any tab: Meet, Teams, YouTube, webinars.",
  },
  {
    title: "Meeting copilot",
    body: "Talking points while others speak, suggested answers, and minutes with action items when you finish.",
  },
  {
    title: "Read the screen",
    body: "Slides, diagrams and code shared on screen, summarised and translated.",
  },
  {
    title: "Private by default",
    body: "Your browser chats are never stored. You choose what Chippi remembers, and you can delete it all.",
  },
];

export default async function Home({ searchParams }: PageProps<"/">) {
  const [{ deleted }, walletConfig] = await Promise.all([searchParams, getWalletConfig()]);
  return (
    <>
      {deleted ? (
        <p className="bg-ok/10 py-3 text-center text-sm text-ok">Your account and its data were deleted.</p>
      ) : null}
      <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 md:grid-cols-2 md:py-24">
        <div>
          <p className="mb-4 inline-flex rounded-full bg-brand-soft px-3 py-1 text-sm font-medium text-brand-strong">
            Your AI sidekick for chats and meetings
          </p>
          <h1 className="text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
            Talk to anyone, in any language.
          </h1>
          <p className="mt-5 max-w-lg text-lg text-muted">
            Chippi translates your chats, writes replies, and follows your meetings with live subtitles and a copilot,
            right in your browser.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/signup" className="btn btn-primary px-6 py-3 text-base">
              Get started free
            </Link>
            <Link href="/pricing" className="btn btn-ghost px-6 py-3 text-base">
              See pricing
            </Link>
          </div>
        </div>
        <div className="flex justify-center">
          <div className="relative">
            <div className="absolute -inset-10 rounded-full bg-chick/30 blur-3xl" aria-hidden />
            <Image src="/chippi.png" alt="Chippi, the chick" width={256} height={256} className="relative rounded-[2.5rem] shadow-xl" priority />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-16">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="card">
              <h2 className="font-semibold">{f.title}</h2>
              <p className="mt-2 text-sm text-muted">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-t border-line/70 bg-surface/60">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="mb-3 text-center text-3xl font-semibold tracking-tight">Simple pay-as-you-go pricing</h2>
          <p className="mx-auto mb-8 max-w-2xl text-center text-muted">Top up your wallet, use any feature, and see every deduction. No subscription.</p>
          <PricingTable config={walletConfig} />
        </div>
      </section>
    </>
  );
}
