import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";
import { legal } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How Chippi Assistant collects, uses, retains and protects personal data.",
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="December 4, 2026" draft={!legal.configured}>
      <p>
        This Policy explains how <strong>{legal.operatorName}</strong>, at {legal.operatorAddress} (&ldquo;Chippi&rdquo;,
        &ldquo;we&rdquo;, &ldquo;us&rdquo;), handles personal data when you use Chippi Assistant. We are responsible for the
        processing described here.
      </p>

      <h2>Data we collect</h2>
      <ul>
        <li><strong>Account data:</strong> email address, display name, password hash, email-verification state, linked Google account identifier, wallet balance and account settings.</li>
        <li><strong>Session data:</strong> hashed refresh tokens, device/client label, creation and expiry times. The portal keeps session tokens in secure HTTP-only cookies.</li>
        <li><strong>Content you choose to store:</strong> main-app conversations, screenshots or shared conversations and their extracted messages, plus memories you create or approve.</li>
        <li><strong>Optional keyboard memory:</strong> keyboard conversations and contact labels only when you turn on &ldquo;Remember my keyboard conversations&rdquo;. This option is off by default.</li>
        <li><strong>Usage and payment data:</strong> feature counters, internal AI cost totals, wallet charges and refunds, PayOS top-up order code, amount, status, date and bank transaction reference. We do not receive your bank credentials.</li>
        <li><strong>AI content reports:</strong> if you report an AI response, we store the reported output, feature surface, action and reason so an authorized operator can review it. Report content is not sent to product analytics.</li>
        <li><strong>Technical data:</strong> request type, timestamps, latency, errors and security events. Short-lived abuse counters store keyed hashes of subjects such as an IP address or email—not the raw value.</li>
      </ul>

      <h2>Data processed without being stored as content</h2>
      <ul>
        <li>Chat text sent to translate, draft, change tone or suggest a reply in the browser extension.</li>
        <li>Live subtitle audio, provisional transcripts, copilot context, meeting summaries and screen-reading frames.</li>
      </ul>
      <p>
        We process these on our servers and through the providers needed to return the feature you requested. Chippi
        does not save that content to your account or AI request logs. Providers may retain limited data under their
        own security and abuse-prevention terms; we select business services and configure reduced retention where
        available.
      </p>

      <h2>How and why we use data</h2>
      <ul>
        <li>provide, personalize and secure the features you request;</li>
        <li>authenticate sessions, recover accounts and send service emails;</li>
        <li>deduct and refund wallet charges, fulfill top-ups and maintain accounting records;</li>
        <li>diagnose failures, prevent abuse and protect users and the service; and</li>
        <li>comply with law and enforce our Terms.</li>
      </ul>
      <p>
        Depending on applicable law, these activities rely on performing our agreement with you, our legitimate
        interests in operating a secure service, legal obligations, or your consent for optional features.
      </p>

      <h2>Memory and model-improvement choices</h2>
      <p>
        Keyboard memory and model improvement are separate choices and both are off by default. Turning keyboard
        memory off deletes stored keyboard conversations and memories that came only from them. It does not delete
        screenshots, shared conversations or memories you created manually.
      </p>
      <p>
        If you turn on &ldquo;Help improve Chippi&apos;s models&rdquo;, eligible messages stored after you opted in may be exported
        for model training after sensitive-data filtering and removal of account and contact identifiers. Turning the
        option off stops future export. Data already used to train a model cannot be removed from that model, although
        the source data in your account remains subject to the deletion rules below.
      </p>

      <h2>Providers and international processing</h2>
      <p>
        We use service providers for cloud hosting, AI and embedding processing, speech recognition, email delivery,
        error monitoring, product analytics and payments. They receive only the data needed for their function and act
        under their terms or data-processing commitments. Some may process data outside Vietnam; where required, we
        use appropriate contractual and security safeguards. We do not sell personal data or use your content for
        third-party advertising.
      </p>

      <h2>Retention and deletion</h2>
      <ul>
        <li>Account data and saved content remain until you delete the item or your account, subject to limited backups and legal obligations.</li>
        <li>Expired sessions and one-time authentication tokens are kept only as long as needed for authentication and security.</li>
        <li>Rate-limit counters expire automatically; stale keyed hashes are removed after their short security window.</li>
        <li>Usage and diagnostic records are retained only as long as needed to operate, secure and understand the service.</li>
        <li>AI content reports remain available to authorized reviewers until reviewed or until you delete your account.</li>
        <li>Wallet balance and wallet activity remain while your account exists. Account deletion removes them from the live service; minimal top-up payment records may be retained without a link to the deleted account where accounting law requires it.</li>
        <li>Payment records are retained for the period required by Vietnamese accounting and tax law. If you delete your account, retained orders are kept without a link to your user account.</li>
      </ul>
      <p>
        Account deletion is immediate for the live service and permanent. Residual encrypted backups, if any, are
        isolated from normal use and expire on their backup schedule unless law requires longer retention.
      </p>

      <h2>Security</h2>
      <p>
        We use access controls, password hashing, encrypted transport, short-lived access tokens, restricted storage
        for extension credentials, provider-key isolation and monitoring. No system is completely secure, so keep your
        account credentials private and contact us if you suspect unauthorized access.
      </p>

      <h2>Your choices and rights</h2>
      <ul>
        <li>Review and change profile, consent and memory settings in Account settings.</li>
        <li>Revoke signed-in sessions or permanently delete your account.</li>
        <li>Ask to access, correct, restrict or delete personal data, withdraw consent, or object to processing where Vietnamese law gives you that right.</li>
        <li>Complain to the competent Vietnamese authority if you believe your data-protection rights were violated.</li>
      </ul>
      <p>We may need to verify your identity before completing a privacy request.</p>

      <h2>Children</h2>
      <p>
        Chippi is not directed to children under 13. A user under 16 must have a parent or guardian&apos;s consent where
        Vietnamese law requires it. If you believe a child provided personal data without the required consent,
        contact us so we can investigate and delete it.
      </p>

      <h2>Changes and contact</h2>
      <p>
        We may update this Policy as the service or law changes. We will update the date above and give reasonable
        notice of material changes. For privacy questions or requests, contact {legal.configured ? (
          <a href={`mailto:${legal.contactEmail}`}>{legal.contactEmail}</a>
        ) : (
          legal.contactEmail
        )}. Operator: {legal.operatorName}, {legal.operatorAddress}.
      </p>
    </LegalPage>
  );
}
