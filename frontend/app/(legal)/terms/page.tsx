import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "Terms and conditions governing the use of AHEAD ERP software, subscription plans, and enterprise services.",
}

export default function TermsPage() {
  return (
    <article className="prose prose-neutral max-w-none prose-headings:font-semibold prose-headings:tracking-tight prose-a:text-blue-600">
      <div className="border-b border-neutral-200 pb-8">
        <span className="text-xs font-semibold uppercase tracking-wider text-blue-600">Legal Agreement</span>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-neutral-900 sm:text-4xl">Terms of Service</h1>
        <p className="mt-3 text-sm text-neutral-500">Last updated: November 26, 2026 · Effective immediately for all tenants and users</p>
      </div>

      <div className="mt-8 space-y-8 text-sm leading-relaxed text-neutral-700">
        <section>
          <h2 className="text-xl font-semibold text-neutral-900">1. Acceptance of Terms</h2>
          <p>
            By registering for an account, creating or joining a tenant business workspace, or utilizing any services provided by{" "}
            <strong>AHEAD ERP</strong> (&quot;AHEAD&quot;, &quot;we&quot;, &quot;us&quot;, or &quot;our&quot;), you (&quot;Subscriber&quot;, &quot;Tenant&quot;, or &quot;User&quot;) agree to be legally bound
            by these Terms of Service. If you are entering into this agreement on behalf of a company, partnership, proprietorship, or
            other legal entity, you represent and warrant that you possess full corporate authority to bind that entity to these Terms.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">2. Description of Services & Licences</h2>
          <p>
            AHEAD provides cloud-based Enterprise Resource Planning (ERP) software tailored for Indian commerce, encompassing GST billing,
            catalog management, inventory and stock control, customer relationship management (CRM), point-of-sale (POS), payroll & HR,
            double-entry bookkeeping, appointments, and reporting modules.
          </p>
          <p className="mt-2">
            Access to modules and system limits (including user seats, contact quotas, storage limits, and branch locations) is governed
            by your active subscription tier and cryptographic licence tokens verified in accordance with our licensing contracts.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">3. Multi-Tenancy & Account Security</h2>
          <p>
            AHEAD enforces multi-tenant data isolation using database-level Row-Level Security (RLS). Each tenant workspace is strictly
            segregated. You are responsible for:
          </p>
          <ul className="list-disc pl-5 space-y-1">
            <li>Maintaining the confidentiality of account credentials and two-factor authentication (2FA) tokens.</li>
            <li>Assigning appropriate Role-Based Access Control (RBAC) permissions to your employees and accountants.</li>
            <li>All activities, document issuances, and financial entries occurring under your workspace credentials.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">4. Free Trial, Subscriptions & Payment Terms</h2>
          <p>
            <strong>Free Trial:</strong> New tenants receive a 15-day complimentary trial with access to core modules. No credit card is
            required to activate the trial. Upon trial expiration, the account may transition to our free plan or require an active
            subscription to maintain access to advanced features.
          </p>
          <p className="mt-2">
            <strong>Billing & Renewal:</strong> Paid subscriptions are billed in advance on a monthly or annual cycle through the AHEAD
            Console via authorized payment methods (UPI, cards, net banking, or approved bank transfers). Subscription fees are in Indian
            Rupees (INR) and subject to applicable Goods and Services Tax (GST).
          </p>
          <p className="mt-2">
            <strong>Cancellation:</strong> You may cancel or downgrade your subscription at any time through the workspace settings.
            Cancellations take effect at the conclusion of the current prepaid billing period.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">5. GST Compliance & Statutory Responsibility</h2>
          <p>
            AHEAD calculates CGST, SGST, UTGST, and IGST according to statutory rules, place-of-supply principles, and GSTIN formats
            prescribed by the Goods and Services Tax Network (GSTN). However, tax legislation evolves and applies differently based on
            industry exemptions, turnover thresholds, and special compositions.
          </p>
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            <strong>Statutory Notice:</strong> While AHEAD automates tax rates, HSN summaries, and numbering sequences, the business owner
            and their qualified Chartered Accountant (CA) or tax consultant remain legally responsible for verifying all filed returns
            (GSTR-1, GSTR-3B) and statutory books of accounts.
          </div>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">6. Tenant Data Ownership & Portability</h2>
          <p>
            You retain 100% ownership of all business records, customer ledgers, inventory counts, employee information, and invoices entered
            into AHEAD ERP. We do not sell, license, or monetize your business data. You may export master data, sales registers, and reports
            in standard formats (CSV, Excel, PDF) at any time through the application interface.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">7. Acceptable Use & Fair Use Restrictions</h2>
          <p>You agree not to:</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>Generate fraudulent invoices, circular trading records, or misleading tax documents.</li>
            <li>Attempt to bypass Row-Level Security, multi-tenant boundaries, or licence verification mechanisms.</li>
            <li>Reverse engineer, decompile, or tamper with the ERP codebase or inter-service API signatures.</li>
            <li>Impersonate other businesses or transmit unsolicited marketing communications in violation of TRAI regulations.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">8. Service Availability & Maintenance</h2>
          <p>
            We strive to maintain a 99.9% uptime for core operational services. Scheduled maintenance is performed during off-peak hours
            (typically 02:00 to 05:00 IST) with advance notice provided via dashboard notifications. We maintain automated daily backups with
            point-in-time recovery capabilities.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">9. Limitation of Liability</h2>
          <p>
            To the maximum extent permitted by applicable Indian law, AHEAD shall not be liable for indirect, incidental, punitive, or
            consequential damages, including loss of profits, business interruption, or tax penalties resulting from user data entry errors or
            third-party network failures.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-neutral-900">10. Governing Law & Dispute Resolution</h2>
          <p>
            These Terms shall be governed by and construed in accordance with the laws of the Republic of India. Any legal disputes arising
            out of or in connection with these Terms shall be subject to the exclusive jurisdiction of the competent courts in New Delhi, India.
          </p>
        </section>

        <section className="border-t border-neutral-200 pt-6">
          <h2 className="text-xl font-semibold text-neutral-900">11. Contact & Grievance Redressal</h2>
          <p>
            For legal inquiries or grievance redressal, please consult our{" "}
            <Link href="/privacy" className="font-medium text-blue-600 underline">Privacy Policy</Link> or contact our legal desk at{" "}
            <span className="font-mono text-neutral-900">legal@ahead.in</span>.
          </p>
        </section>
      </div>
    </article>
  )
}
