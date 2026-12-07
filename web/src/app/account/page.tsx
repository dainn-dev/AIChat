import type { Metadata } from "next";
import { api, type SessionView } from "@/lib/api";
import { getMe, requireToken } from "@/lib/auth";
import { formatVnd } from "@/lib/plans";
import { DeleteAccountForm, PasswordForm, PrivacyToggle, ProfileForm, SessionRow } from "./forms";

export const metadata: Metadata = { title: "Account" };

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-6 border-b border-line py-8 last:border-0 md:grid-cols-3">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
      </div>
      <div className="md:col-span-2">{children}</div>
    </section>
  );
}

export default async function AccountPage() {
  const me = await getMe();
  const sessions = await api<SessionView[]>("/me/sessions", { token: await requireToken() }).catch(() => []);
  const { user } = me;
  return (
    <div className="mx-auto max-w-4xl px-5 py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Account</h1>
      <p className="mt-1 text-sm text-muted">
        {user.email} · wallet {formatVnd(me.usage.wallet?.balance_vnd ?? 0)} · {user.email_verified ? "email verified" : "email not verified"}
        {user.google_linked ? " · Google linked" : ""}
      </p>

      <div className="mt-6">
        <Section title="Profile">
          <ProfileForm name={user.display_name ?? ""} />
        </Section>

        <Section title="Password" description="Changing it signs you out on every other device.">
          <PasswordForm hasPassword={user.has_password} />
        </Section>

        <Section title="Privacy" description="You decide what Chippi keeps. Chats you translate in the browser are never stored.">
          <div className="divide-y divide-line">
            <PrivacyToggle
              setting="memory_opt_in"
              title="Remember my keyboard conversations"
              description="Lets the mobile keyboard learn your style and contacts from saved conversations. Turning it off deletes them."
              value={me.settings.memory_opt_in}
            />
            <PrivacyToggle
              setting="training_opt_in"
              title="Help improve Chippi's models"
              description="Allows conversations stored from now on to be used, without names or contacts, to train our reply model. Models already trained are not changed when you turn it off."
              value={me.settings.training_opt_in}
            />
          </div>
        </Section>

        <Section title="Signed-in devices" description="Sign out anything you do not recognise.">
          {sessions.length ? (
            <ul className="divide-y divide-line">
              {sessions.map((s) => (
                <SessionRow key={s.id} session={s} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No other sessions.</p>
          )}
        </Section>

        <Section title="Delete account" description={`Permanently erase your account, its data and the remaining wallet balance of ${formatVnd(me.usage.wallet?.balance_vnd ?? 0)}. Contact support first if a refund is due.`}>
          <DeleteAccountForm email={user.email} hasPassword={user.has_password} />
        </Section>
      </div>
    </div>
  );
}
