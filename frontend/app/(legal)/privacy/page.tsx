import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "Privacy policy detailing data collection, processing, tenant isolation, and security practices in AHEAD ERP.",
}

export default function PrivacyPage() {
  return (
    <article className="prose prose-neutral max-w-none prose-headings:font-semibold prose-headings:tracking-tight prose-a:text-blue-600">
      <div className="border-b border-neutral-200 pb-8">
        <span className="text-xs font-semibold uppercase tracking-wider text-blue-600">Privacy & Data Governance</span>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-neutral-900 sm:text-4xl">Privacy Policy</h1>
        <p className="mt-3 text-sm text-neutral-500">
          Last updated: November 26, 2026 · Prepared in compliance with the Digital Personal Data Protection (DPDP) Act, 2023 and IT (SPDI) Rules, 2011
        </p>
      </div>

      <div className="mt-8 space-y-8 text-sm leading-relaxed text-neutral-700">
        <section>
          <h2 className="text-xl font-semibold text-neutral-900">1. Commitment to Privacy</h2>
          <p>
            <strong>AHEAD ERP</strong> (&quot;we&quot;, &quot;us&quot;, or &quot;our&quot;) is committed to safeguarding the privacy and integrity of your commercial
            and personal data. This Privacy Policy details how we collect, process, store, and protect data when you use our cloud ERP platform,
            customer portals, and mobile-responsive web applications.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">2. Categories of Information We Process</h2>
          <p>We process information strictly required to deliver enterprise ERP services:</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>
              <strong>Account & Identity Data:</strong> User full name, email address, mobile number, password hash (scrypt/argon2), and
              two-step authentication secret tokens.
            </li>
            <li>
              <strong>Business & Tenant Profile:</strong> Trade name, legal name, GSTIN, PAN, registered office address, state code, bank account
              details, and industry template settings.
            </li>
            <li>
              <strong>Commercial Operations Data:</strong> Customer and supplier contact records, item catalogs, purchase orders, sales
              invoices, credit/debit notes, inventory adjustments, and double-entry journals.
            </li>
            <li>
              <strong>Human Resources & Payroll:</strong> Employee rosters, attendance registers, shift logs, leave balances, salary slips,
              and statutory deduction parameters (PF, ESI, Professional Tax).
            </li>
            <li>
              <strong>Technical Telemetry:</strong> IP addresses, browser user-agent headers, audit log timestamps, and API authentication tokens.
            </li>
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">3. Purpose of Processing & Legal Basis</h2>
          <p>We process your data exclusively for lawful purposes:</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>Provisioning and maintaining your dedicated tenant workspace.</li>
            <li>Computing correct tax liabilities (CGST, SGST, UTGST, IGST) and rendering compliant tax documents.</li>
            <li>Sending critical transactional alerts (login OTPs, payslip notifications, invitation links, payment receipts).</li>
            <li>Enforcing tamper-evident audit logs (`audit_logs`) required for accounting transparency and fraud prevention.</li>
            <li>Verifying inter-service cryptographic API signatures between AHEAD ERP and the AHEAD Management Console.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">4. Architectural Data Isolation (Row-Level Security)</h2>
          <p>
            AHEAD is built with multi-layered tenant segregation. Every tenant workspace is partitioned using PostgreSQL Row-Level Security
            (RLS). Database transactions are bound to the specific `tenant_id` session context through our secure kernel client (`withTenant`),
            preventing accidental or malicious cross-tenant data access at the database engine layer.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">5. Sub-processors & Third-Party Service Providers</h2>
          <p>We work with trusted infrastructure and messaging partners under strict confidentiality agreements:</p>
          <ul className="list-disc pl-5 space-y-1">
            <li><strong>Cloud Hosting & Database:</strong> Enterprise cloud infrastructure located in ISO 27001-certified Indian data centers.</li>
            <li><strong>SMS & Email Gateways:</strong> DLT-registered telecom aggregators for transactional OTP and invitation dispatch.</li>
            <li><strong>Payment Gateways:</strong> PCI-DSS Level 1 certified gateways for subscription processing (we never store card numbers).</li>
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">6. Data Retention, Portability & Deletion</h2>
          <p>
            <strong>Retention:</strong> Operational and commercial data is retained for the duration of your active subscription and as required
            by Section 36 of the CGST Act (mandatory statutory retention period of 72 months for accounting documents).
          </p>
          <p className="mt-2">
            <strong>Portability & Deletion:</strong> You may request a complete database export or workspace purge upon closing your account.
            Following account termination and expiration of statutory requirements, customer records are securely purged from primary storage.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">7. Your Rights Under the DPDP Act, 2023</h2>
          <p>As a Data Principal under Indian law, you have the right to:</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>Access a summary of personal data processed by the platform.</li>
            <li>Request correction or updating of inaccurate or outdated personal records.</li>
            <li>Nominate an authorized representative in the event of incapacity.</li>
            <li>Seek redressal of privacy grievances through our designated Grievance Officer.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">8. Cookies & Session Storage</h2>
          <p>
            AHEAD uses essential HTTP-only cookies and secure local storage strictly for maintaining user authentication state, CSRF tokens,
            and interface preferences (theme, branch context). We do not deploy third-party advertising trackers.
          </p>
        </section>

        <section className="border-t border-neutral-200 pt-6">
          <h2 className="text-xl font-semibold text-neutral-900">9. Grievance Redressal Officer</h2>
          <p>
            In accordance with the Information Technology Act, 2000 and the Digital Personal Data Protection Act, 2023, the details of our
            designated Grievance Officer are:
          </p>
          <div className="mt-3 rounded-lg border border-neutral-200 bg-white p-4 text-xs leading-relaxed text-neutral-800">
            <p><strong>Designation:</strong> Data Protection & Grievance Redressal Officer</p>
            <p><strong>Entity:</strong> AHEAD ERP Solutions</p>
            <p><strong>Email:</strong> <span className="font-mono">grievance@ahead.in</span></p>
            <p><strong>Response Turnaround:</strong> Within 48 business hours of receipt</p>
            <p><strong>Jurisdiction:</strong> New Delhi, Republic of India</p>
          </div>
          <p className="mt-4 text-xs text-neutral-500">
            Read our <Link href="/terms" className="font-medium text-blue-600 underline">Terms of Service</Link> for commercial terms.
          </p>
        </section>
      </div>
    </article>
  )
}
