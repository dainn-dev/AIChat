import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard, Divider } from "@/components/auth-card";
import { GoogleButton, googleEnabled } from "@/components/google-button";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next, reset } = await searchParams;
  const nextPath = typeof next === "string" ? next : undefined;
  return (
    <AuthCard
      title="Welcome back"
      subtitle={reset ? "Your password was changed. Sign in with the new one." : "Sign in to your Chippi account."}
      footer={
        <>
          New to Chippi?{" "}
          <Link href="/signup" className="link">
            Create an account
          </Link>
        </>
      }
    >
      {googleEnabled ? (
        <>
          <GoogleButton next={nextPath} text="signin_with" />
          <Divider>or</Divider>
        </>
      ) : null}
      <LoginForm next={nextPath} />
    </AuthCard>
  );
}
