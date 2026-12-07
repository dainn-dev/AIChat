import type { Metadata } from "next";
import { AuthCard } from "@/components/auth-card";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Verify your email" };

export default async function VerifyEmailPage({ searchParams }: PageProps<"/verify-email">) {
  const { token } = await searchParams;
  return (
    <AuthCard title="Verify your email" subtitle="One click and your account is confirmed.">
      {typeof token === "string" && token ? (
        <VerifyForm token={token} />
      ) : (
        <p className="text-sm text-muted">This link is incomplete. Open the link from the email again.</p>
      )}
    </AuthCard>
  );
}
