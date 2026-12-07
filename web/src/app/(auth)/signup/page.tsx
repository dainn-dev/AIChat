import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard, Divider } from "@/components/auth-card";
import { GoogleButton, googleEnabled } from "@/components/google-button";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Create your account" };

export default function SignupPage() {
  return (
    <AuthCard
      title="Create your account"
      subtitle="Free to start. No card needed."
      footer={
        <>
          Already have an account?{" "}
          <Link href="/login" className="link">
            Sign in
          </Link>
        </>
      }
    >
      {googleEnabled ? (
        <>
          <GoogleButton text="signup_with" />
          <p className="-mt-2 text-center text-xs text-muted">
            By continuing with Google you agree to the{" "}
            <Link href="/terms" className="link">
              Terms
            </Link>{" "}
            and the{" "}
            <Link href="/privacy" className="link">
              Privacy Policy
            </Link>
            .
          </p>
          <Divider>or with email</Divider>
        </>
      ) : null}
      <SignupForm />
    </AuthCard>
  );
}
