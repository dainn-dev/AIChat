import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";
import { legal } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "Terms governing the use of Chippi Assistant and its paid plans.",
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated="December 4, 2026" draft={!legal.configured}>
      <p>
        These Terms are an agreement between you and <strong>{legal.operatorName}</strong>, at {legal.operatorAddress}
        (&ldquo;Chippi&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;). They govern Chippi Assistant, including the browser extension,
        mobile keyboard, website and related services. By creating an account or using the service, you agree to them.
      </p>

      <h2>Eligibility and your account</h2>
      <ul>
        <li>You must be legally able to agree to these Terms where you live and be at least 13 years old.</li>
        <li>Provide accurate account information, keep your credentials secure and tell us promptly about unauthorized use.</li>
        <li>Your account is for you. Do not share or resell access, or use it to provide a competing service.</li>
      </ul>

      <h2>The service and AI output</h2>
      <p>
        Chippi generates translations, drafts, suggestions, summaries and transcripts using automated systems. Output
        can be incomplete, inaccurate or inappropriate. Review anything important before relying on it or sending it.
        Chippi does not provide legal, medical, financial or other professional advice.
      </p>
      <p>
        Features may change as the service improves. We may suspend a feature temporarily for maintenance, security or
        legal reasons. We will give reasonable notice of material changes where practical.
      </p>

      <h2>Your content and consent</h2>
      <ul>
        <li>You keep ownership of content you submit. You give us the limited permission needed to process it and return the feature you requested.</li>
        <li>You must have the right to submit that content and obtain any consent required to record, transcribe or process another person&apos;s communications.</li>
        <li>Optional memory and model-improvement features are governed by the choices in Account settings and our Privacy Policy.</li>
      </ul>

      <h2>Plans, limits and fair use</h2>
      <ul>
        <li>Each plan includes the features and limits displayed on the Pricing page when you purchase it.</li>
        <li>&ldquo;Unlimited&rdquo; usage remains subject to the published daily fair-use and spending caps, and to safeguards against abuse or service disruption.</li>
        <li>We may change future prices or limits with notice. A prepaid plan already purchased keeps its paid term and price.</li>
      </ul>

      <h2>Payments, plan changes and refunds</h2>
      <ul>
        <li>Paid plans are prepaid for 30 or 365 days by bank transfer through PayOS. They do not renew automatically, and we do not charge you without a new payment you authorize.</li>
        <li>Your plan starts when payment is confirmed. Buying the same plan adds time. Switching plans converts the remaining value into days of the new plan using the two plans&apos; monthly prices.</li>
        <li>When a paid term ends, the account returns to Free. Your account data is not deleted merely because a plan ends.</li>
        <li>
          Except where applicable law requires otherwise, a payment is final once the plan is activated. We refund a
          duplicate or incorrectly charged payment. If a material outage caused by us prevents use of the paid service
          for more than 24 consecutive hours, you may request a proportional refund or equivalent service credit.
          Contact us within 14 days of the charge or the end of the outage and include the PayOS order code. Bank
          processing time may apply.
        </li>
      </ul>

      <h2>Acceptable use</h2>
      <p>You must not:</p>
      <ul>
        <li>break the law, violate another person&apos;s rights, harass, deceive or cause harm;</li>
        <li>submit malware or content you are not allowed to process;</li>
        <li>bypass plan limits, probe for credentials, interfere with security, overload the service or automate abusive traffic;</li>
        <li>reverse engineer the service except where applicable law expressly permits it; or</li>
        <li>use Chippi output as if it were human-generated when disclosure is legally required.</li>
      </ul>

      <h2>Suspension, cancellation and deletion</h2>
      <p>
        You may stop using Chippi or permanently delete your account from Account settings. We may restrict or suspend
        access when reasonably necessary to address abuse, a security risk, non-payment or a material breach of these
        Terms. We may terminate the service with reasonable notice; if we end an active paid plan for reasons unrelated
        to your breach, we will refund its unused proportional value.
      </p>

      <h2>Intellectual property</h2>
      <p>
        Chippi&apos;s software, branding and service design belong to us or our licensors. These Terms give you a limited,
        personal, non-transferable right to use the service; they do not transfer our intellectual property to you.
      </p>

      <h2>Disclaimers and liability</h2>
      <p>
        The service is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;. To the extent permitted by law, we disclaim implied
        warranties and are not liable for indirect, incidental, special or consequential losses. Our total liability
        arising from the service is limited to the amount you paid us during the 12 months before the event giving rise
        to the claim. Nothing in these Terms limits rights or liability that applicable law does not allow us to limit.
      </p>

      <h2>Changes to these Terms</h2>
      <p>
        We may update these Terms. We will post the new date here and give reasonable notice of material changes. If you
        continue using the service after the change takes effect, the updated Terms apply; otherwise, stop using the
        service and delete your account.
      </p>

      <h2>Governing law and disputes</h2>
      <p>
        These Terms are governed by the laws of Vietnam. Please contact us first so we can try to resolve a dispute.
        Any dispute not resolved informally will be handled by the competent courts of Vietnam, without limiting any
        mandatory consumer right to bring a claim elsewhere.
      </p>

      <h2>Contact</h2>
      <p>
        Questions, refund requests and legal notices: {legal.configured ? (
          <a href={`mailto:${legal.contactEmail}`}>{legal.contactEmail}</a>
        ) : (
          legal.contactEmail
        )}. Operator: {legal.operatorName}, {legal.operatorAddress}.
      </p>
    </LegalPage>
  );
}
