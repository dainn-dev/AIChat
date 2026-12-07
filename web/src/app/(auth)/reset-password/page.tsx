import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/auth-card";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const { token } = await searchParams;
  return (
    <AuthCard
      title="Choose a new password"
      subtitle="You will be signed out everywhere, then you can sign in with it."
      footer={
        <Link href="/forgot-password" className="link">
          Need a new link?
        </Link>
      }
    >
      {typeof token === "string" && token ? (
        <ResetForm token={token} />
      ) : (
        <p className="text-sm text-muted">This link is incomplete. Open the link from the email again.</p>
      )}
    </AuthCard>
  );
}
