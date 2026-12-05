import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";
import { legal } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "Terms governing the use of Chippi Assistant and its prepaid wallet.",
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      updated="December 5, 2026"
      draft={!legal.configured}
    >
      <p>
        These Terms are an agreement between you and{" "}
        <strong>{legal.operatorName}</strong>, at {legal.operatorAddress}
        (&ldquo;Chippi&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;). They govern
        Chippi Assistant, including the browser extension, mobile keyboard,
        website and related services. By creating an account or using the
        service, you agree to them.
      </p>

      <h2>Eligibility and your account</h2>
      <ul>
        <li>
          You must be legally able to agree to these Terms where you live and be
          at least 13 years old.
        </li>
        <li>
          Provide accurate account information, keep your credentials secure and
          tell us promptly about unauthorized use.
        </li>
        <li>
          Your account is for you. Do not share or resell access, or use it to
          provide a competing service.
        </li>
      </ul>

      <h2>The service and AI output</h2>
      <p>
        Chippi generates translations, drafts, suggestions, summaries and
        transcripts using automated systems. Output can be incomplete,
        inaccurate or inappropriate. Review anything important before relying on
        it or sending it. Chippi does not provide legal, medical, financial or
        other professional advice.
      </p>
      <p>
        Features may change as the service improves. We may suspend a feature
        temporarily for maintenance, security or legal reasons. We will give
        reasonable notice of material changes where practical.
      </p>

      <h2>Your content and consent</h2>
      <ul>
        <li>
          You keep ownership of content you submit. You give us the limited
          permission needed to process it and return the feature you requested.
        </li>
        <li>
          You must have the right to submit that content and obtain any consent
          required to record, transcribe or process another person&apos;s
          communications.
        </li>
        <li>
          Optional memory and model-improvement features are governed by the
          choices in Account settings and our Privacy Policy.
        </li>
      </ul>

      <h2>Wallet pricing and usage</h2>
      <ul>
        <li>
          Chippi uses a prepaid VND wallet. It is not a subscription and has no
          automatic renewal.
        </li>
        <li>
          Before a request runs, we temporarily hold an estimated maximum based
          on the input size and the endpoint&apos;s output limit. After success
          we settle using measured tokens, images or audio duration and release
          any remainder; the final charge will not exceed the displayed hold. If
          the provider request fails, the hold is released without a usage
          charge. An interrupted speech session is settled from its last saved
          audio-duration checkpoint.
        </li>
        <li>
          Usage counters are informational and do not create a daily or monthly
          allowance. You need enough wallet balance for the requested units.
        </li>
        <li>
          We may change prices for future usage with reasonable notice. The
          current prices shown before use apply; a price change does not reduce
          funds already in your wallet.
        </li>
      </ul>

      <h2>Top-ups and refunds</h2>
      <ul>
        <li>
          You choose a supported VND top-up amount and authorize a one-time bank
          transfer through PayOS. We do not receive your bank credentials and do
          not charge you automatically.
        </li>
        <li>
          The expected top-up amount is credited once PayOS confirms payment. A
          pending or expired payment link does not add funds.
        </li>
        <li>
          Wallet funds can be used only for Chippi services. They are not bank
          deposits, do not earn interest and cannot be transferred between users
          or redeemed for cash unless applicable law requires it.
        </li>
        <li>
          Except where applicable law requires otherwise, completed top-ups and
          usage charges are final. We refund a duplicate or incorrect charge. If
          a material outage caused by us prevents use of the service for more
          than 24 consecutive hours, you may request a proportional refund or
          equivalent wallet credit. Contact us within 14 days of the charge or
          the end of the outage and include the PayOS order code or wallet
          transaction details. Bank processing time may apply.
        </li>
      </ul>

      <h2>Acceptable use</h2>
      <p>You must not:</p>
      <ul>
        <li>
          break the law, violate another person&apos;s rights, harass, deceive
          or cause harm;
        </li>
        <li>submit malware or content you are not allowed to process;</li>
        <li>
          bypass wallet charges or other usage controls, probe for credentials,
          interfere with security, overload the service or automate abusive
          traffic;
        </li>
        <li>
          reverse engineer the service except where applicable law expressly
          permits it; or
        </li>
        <li>
          use Chippi output as if it were human-generated when disclosure is
          legally required.
        </li>
      </ul>

      <h2>Suspension, cancellation and deletion</h2>
      <p>
        You may stop using Chippi or permanently delete your account from
        Account settings. Deleting the account also deletes its wallet and any
        unused balance, except where applicable law requires a refund; contact
        us before deletion if you believe a refund is due. We may restrict or
        suspend access when reasonably necessary to address abuse, a security
        risk, non-payment or a material breach of these Terms. If we terminate
        the service for reasons unrelated to your breach, we will refund or
        otherwise honor unused wallet funds as required by law.
      </p>

      <h2>Intellectual property</h2>
      <p>
        Chippi&apos;s software, branding and service design belong to us or our
        licensors. These Terms give you a limited, personal, non-transferable
        right to use the service; they do not transfer our intellectual property
        to you.
      </p>

      <h2>Disclaimers and liability</h2>
      <p>
        The service is provided &ldquo;as is&rdquo; and &ldquo;as
        available&rdquo;. To the extent permitted by law, we disclaim implied
        warranties and are not liable for indirect, incidental, special or
        consequential losses. Our total liability arising from the service is
        limited to the amount you paid us during the 12 months before the event
        giving rise to the claim. Nothing in these Terms limits rights or
        liability that applicable law does not allow us to limit.
      </p>

      <h2>Changes to these Terms</h2>
      <p>
        We may update these Terms. We will post the new date here and give
        reasonable notice of material changes. If you continue using the service
        after the change takes effect, the updated Terms apply; otherwise, stop
        using the service and delete your account.
      </p>

      <h2>Governing law and disputes</h2>
      <p>
        These Terms are governed by the laws of Vietnam. Please contact us first
        so we can try to resolve a dispute. Any dispute not resolved informally
        will be handled by the competent courts of Vietnam, without limiting any
        mandatory consumer right to bring a claim elsewhere.
      </p>

      <h2>Contact</h2>
      <p>
        Questions, refund requests and legal notices:{" "}
        {legal.configured ? (
          <a href={`mailto:${legal.contactEmail}`}>{legal.contactEmail}</a>
        ) : (
          legal.contactEmail
        )}
        . Operator: {legal.operatorName}, {legal.operatorAddress}.
      </p>
    </LegalPage>
  );
}
