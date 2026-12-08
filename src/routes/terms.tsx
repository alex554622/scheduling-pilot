import { createFileRoute, Link } from "@tanstack/react-router";
import { seo } from "@/lib/seo";
import { COMPANY_NAME } from "@/lib/contact";
import { LegalPage, LegalSection as Section, SupportMail } from "@/components/legal";

export const Route = createFileRoute("/terms")({
  head: () =>
    seo({
      title: "Terms of Service | Scheduling Pilot",
      description:
        "The terms for businesses that use Scheduling Pilot employee scheduling, time clock and the Scheduling Pilot time clock device.",
      path: "/terms",
    }),
  component: TermsPage,
});

/**
 * The agreement a business accepts when it signs up. Plain language on
 * purpose. Billing here follows what the app does today (invoice, cash or bank
 * transfer, no card processing): change it when Stripe is connected.
 */
const UPDATED = "December 7, 2026";

function TermsPage() {
  const mail = <SupportMail />;

  return (
    <LegalPage
      title="Terms of Service"
      updated={UPDATED}
      intro={
        <p>
          These terms are an agreement between {COMPANY_NAME} (&quot;we&quot;, &quot;us&quot;) and
          the business that signs up for Scheduling Pilot (&quot;you&quot;, the
          &quot;customer&quot;). By creating a company account or using the service, you agree to
          them on behalf of your business. How we handle personal information is explained in our{" "}
          <Link to="/privacy" className="text-primary underline">
            Privacy Policy
          </Link>
          .
        </p>
      }
    >
      <Section title="1. The service">
        <p>
          Scheduling Pilot is software for scheduling employees, clocking in and out, timecards,
          time off, shift trades and team messages, offered on the website, in the Android and
          iPhone apps, on the shared clock-in screen and on the Scheduling Pilot time clock device
          (together, the &quot;service&quot;). It is meant for business use. Employees you invite
          use it under your account and these terms.
        </p>
      </Section>

      <Section title="2. Accounts">
        <ul>
          <li>The person who signs up must be at least 18 and allowed to act for the business.</li>
          <li>
            You choose who your admins and supervisors are, and you are responsible for what is done
            under your company account. Keep passwords and clock-in PINs private, and tell us at
            once at {mail} if you think an account has been misused.
          </li>
          <li>Give us correct information and keep it up to date.</li>
        </ul>
      </Section>

      <Section title="3. Free trial, plans and payment">
        <ul>
          <li>
            New companies may start with a free trial. At the end of the trial you pick a plan to
            keep using the service.
          </li>
          <li>
            Plans, prices, employee limits and included storage are shown on our{" "}
            <a href="/#pricing" className="text-primary underline">
              pricing section
            </a>{" "}
            or in your quote. Each plan covers up to a set number of employees and an amount of
            file storage. Custom Enterprise plans are set by quote.
          </li>
          <li>
            Companies billed in Mexico pay in Mexican pesos (MXN); everyone else pays in U.S.
            dollars (USD). Prices do not include taxes such as sales tax or Mexican IVA, which are
            added where they apply.
          </li>
          <li>
            You can pay monthly or yearly. A yearly plan costs ten times the monthly price and is
            paid in advance for the year.
          </li>
          <li>
            Extra storage is sold as add-ons, billed monthly on top of your plan. You can combine
            them. An add-on starts once we approve it and appears on your next invoice.
          </li>
          <li>
            We bill by invoice, and accept payment by bank transfer, cash or other methods we
            agree on. Payment is due by the date on the invoice.
          </li>
          <li>
            If a payment is more than 15 days late, we may suspend the account after telling you.
            Your data is not deleted while an account is suspended.
          </li>
          <li>
            We may change prices with at least 30 days&apos; notice. The new price applies from your
            next billing period.
          </li>
          <li>
            You can cancel at any time. The cancellation takes effect at the end of the period you
            have paid for. Fees already paid are not refunded, except where the law requires.
          </li>
        </ul>
      </Section>

      <Section title="4. Your responsibilities as an employer">
        <p>You are responsible for how you use the service with your workers. In particular:</p>
        <ul>
          <li>
            <strong>Biometrics.</strong> If you turn on face or fingerprint clock-in, you must give
            your workers any notice, written policy and written consent that the laws where they
            work require (for example the Illinois Biometric Information Privacy Act, the Texas and
            Washington biometric laws, the California Consumer Privacy Act and Mexico&apos;s data
            protection law), always offer the PIN as an alternative, and remove a worker&apos;s face
            when they leave or ask you to.
          </li>
          <li>
            <strong>Location.</strong> If you use GPS clock-in, tell your workers that their
            location is recorded when they clock in and out, as the law requires.
          </li>
          <li>
            <strong>Labor and payroll law.</strong> The service helps you keep records, but you are
            responsible for following wage-and-hour, overtime, meal and rest break, scheduling,
            record-keeping and tax laws, including the U.S. Fair Labor Standards Act, California
            labor law and Mexico&apos;s Ley Federal del Trabajo. Check timecards before you pay. The
            service is not legal, payroll or tax advice.
          </li>
          <li>
            <strong>Your data.</strong> You must have the right to put your workers&apos; information
            into the service, and you are responsible for answering their privacy requests about
            your records. We will help when you ask.
          </li>
          <li>
            <strong>Records you must keep.</strong> Labor laws require you to keep time records for
            several years. Export what you need before you delete records, delete the company
            account or let your subscription end.
          </li>
        </ul>
      </Section>

      <Section title="5. Your data">
        <ul>
          <li>
            Your company&apos;s data, including your workers&apos; schedules and time records,
            belongs to you. You give us permission to store and process it only to provide,
            secure and support the service.
          </li>
          <li>
            We process your workers&apos; personal information on your behalf and following your
            instructions. We keep it confidential, protect it with reasonable security, make sure
            our service providers do the same, and do not sell it.
          </li>
          <li>
            If we learn of a security breach affecting your data, we will tell you without undue
            delay and help you meet any duty you have to notify others.
          </li>
          <li>
            To fix problems or answer support requests, our staff may open your company account as
            it appears to you. Each time is recorded in your company&apos;s audit log.
          </li>
          <li>
            We may use information that does not identify any person or company, such as how many
            shifts are created, to run and improve the service.
          </li>
        </ul>
      </Section>

      <Section title="6. Time clock device">
        <p>
          If we provide a Scheduling Pilot time clock device, the price, whether it is sold or
          rented, delivery and any warranty are set out in your quote or invoice. The device works
          only with Scheduling Pilot. We may update its software to keep it working and secure. You
          are responsible for keeping it in a safe place, connected to power and the internet, and
          for any damage beyond normal wear. Face data captured by the device is handled as
          described in our Privacy Policy.
        </p>
      </Section>

      <Section title="7. Acceptable use">
        <p>You agree not to:</p>
        <ul>
          <li>break the law, or use the service to discriminate against or harass anyone;</li>
          <li>track workers outside work, or collect biometrics without consent;</li>
          <li>try to get into accounts or data that are not yours, or test the service&apos;s security without our permission;</li>
          <li>copy, resell or reverse engineer the service, or overload it on purpose;</li>
          <li>upload viruses or content you do not have the right to use.</li>
        </ul>
        <p>We may suspend an account that breaks these rules, and will tell you why.</p>
      </Section>

      <Section title="8. Availability and changes">
        <p>
          We work to keep the service running and your data safe, but it may sometimes be
          unavailable, for example for maintenance or because of problems outside our control. We
          may improve or change features. If we remove a major feature you pay for, we will tell you
          in advance.
        </p>
      </Section>

      <Section title="9. Our software">
        <p>
          Scheduling Pilot, its apps, the device software and its name and logo belong to{" "}
          {COMPANY_NAME}. While your account is active, you may use them for your business under
          these terms. If you send us ideas or feedback, we may use them without owing you
          anything.
        </p>
      </Section>

      <Section title="10. Ending the agreement">
        <ul>
          <li>You can cancel at any time from your account or by writing to {mail}.</li>
          <li>
            We may end the agreement with 30 days&apos; notice, or right away if you seriously break
            these terms or do not pay.
          </li>
          <li>
            After the account ends, you have 30 days to ask us for a copy of your data. After that we
            may delete it, except what the law requires us to keep.
          </li>
        </ul>
      </Section>

      <Section title="11. Warranty disclaimer">
        <p>
          Except as stated in these terms, the service is provided &quot;as is&quot; and &quot;as
          available&quot;. To the extent the law allows, we make no other promises, including that
          the service will be error-free or fit for a particular purpose.
        </p>
      </Section>

      <Section title="12. Limit of liability">
        <p>
          To the extent the law allows, neither side is liable for indirect or consequential
          losses, such as lost profits or lost data, and our total liability for any claim is
          limited to the amount you paid us for the service in the 12 months before the claim.
          These limits do not apply to fraud, to your payment obligations, or where the law does not
          allow them.
        </p>
      </Section>

      <Section title="13. Claims from your workers">
        <p>
          You will defend and cover us against claims by your workers or others that come from your
          use of the service in breach of these terms or the law, such as not getting required
          consent for biometrics or location, or wage-and-hour claims about your pay practices.
        </p>
      </Section>

      <Section title="14. Law and disputes">
        <p>
          These terms are governed by the laws of the State of California, USA, without regard to
          conflict-of-law rules. Disputes will be handled in the state or federal courts located in
          California, and both sides accept those courts. Before going to court, please write to us
          so we can try to solve the problem together. Nothing in these terms takes away rights you
          have under laws that cannot be waived, including Mexico&apos;s consumer and data
          protection laws where they apply.
        </p>
      </Section>

      <Section title="15. Other terms">
        <ul>
          <li>
            We may update these terms. We will tell you about significant changes at least 30 days
            before they take effect. If you keep using the service after that, the new terms apply.
          </li>
          <li>
            These terms, your quote or invoice and our Privacy Policy are the whole agreement. If a
            part of these terms cannot be enforced, the rest still applies.
          </li>
          <li>
            If these terms are translated, the English version controls, except where the law
            requires otherwise.
          </li>
        </ul>
      </Section>

      <Section title="Contact">
        <p>
          {COMPANY_NAME}, California, USA. Email: {mail}.
        </p>
      </Section>
    </LegalPage>
  );
}
