import { createFileRoute, Link } from "@tanstack/react-router";
import { seo } from "@/lib/seo";
import { COMPANY_NAME } from "@/lib/contact";
import { LegalPage, LegalSection as Section, SupportMail } from "@/components/legal";

export const Route = createFileRoute("/privacy")({
  head: () =>
    seo({
      title: "Privacy Policy | Scheduling Pilot",
      description:
        "What Scheduling Pilot collects, including face data and location, why, who it is shared with, how long it is kept, and your rights in California, the United States, Mexico and other countries.",
      path: "/privacy",
    }),
  component: PrivacyPage,
});

/**
 * The privacy policy the website, the apps and both app stores link to.
 *
 * Written from what the code actually does. When a feature starts collecting
 * something new, or keeps it for a different time, this page, the Spanish
 * aviso (/aviso-de-privacidad), docs/mobile/store-compliance.md and the store
 * data forms change together. Never promise a deletion here that no code does.
 */
const UPDATED = "December 7, 2026";

function PrivacyPage() {
  const mail = <SupportMail />;

  return (
    <LegalPage
      title="Privacy Policy"
      updated={UPDATED}
      intro={
        <p>
          This policy explains what information Scheduling Pilot collects, how it is used, and the
          choices and rights you have. Para México, consulte también nuestro{" "}
          <Link to="/aviso-de-privacidad" className="text-primary underline">
            Aviso de Privacidad en español
          </Link>
          . Using Scheduling Pilot as a business is also covered by our{" "}
          <Link to="/terms" className="text-primary underline">
            Terms of Service
          </Link>
          .
        </p>
      }
    >
      <Section title="Who we are">
        <p>
          Scheduling Pilot is employee scheduling and time-clock software made by {COMPANY_NAME},
          based in California, USA (&quot;we&quot;, &quot;us&quot;). This policy covers the website
          schedulingpilot.com, the Scheduling Pilot apps for Android and iPhone, the shared clock-in
          screen, and the Scheduling Pilot time clock device. Questions or requests: {mail}.
        </p>
      </Section>

      <Section title="Your employer and us">
        <p>
          Businesses (our customers) use Scheduling Pilot to manage their staff. If your employer
          invited you, <strong>your employer decides</strong> what work information is kept about
          you, which features are turned on (such as GPS or face clock-in), and who in the company
          can see it. For that information your employer is in charge of it (the
          &quot;controller&quot;, &quot;business&quot; or &quot;responsable&quot;), and we process
          it on your employer&apos;s behalf and following their instructions (as their
          &quot;processor&quot;, &quot;service provider&quot; or &quot;encargado&quot;).
        </p>
        <p>
          For information we decide about ourselves, such as the account of the person who signs a
          business up, billing records, support emails and our website, we are in charge of it.
        </p>
        <p>
          If you are an employee and want to use a privacy right, you can ask your employer, or
          write to us and we will pass it on to them or help them answer it.
        </p>
      </Section>

      <Section title="What we collect">
        <ul>
          <li>
            <strong>Account details:</strong> your name, email address, password (stored only as a
            secure hash), and, if your employer enters them, phone number and employee number. Also
            your role, department, position and which companies you belong to.
          </li>
          <li>
            <strong>Work records:</strong> schedules and shifts, clock-in and clock-out times,
            breaks, timecards and the notes, pay codes and comments on them, time-off requests and
            absences (for example vacation, sick or family leave), availability, shift trades,
            punch corrections and the reason given, and messages you post in the app.
          </li>
          <li>
            <strong>Precise location:</strong> only while the Time clock screen is open, and only if
            your employer uses it. It checks that you are at your worksite and records where each
            clock-in and clock-out happened. If you clock in with location turned off, your
            company&apos;s admins are told. Location is never collected in the background. Admins
            also use location to place a worksite on the map.
          </li>
          <li>
            <strong>Face data (biometric information):</strong> only if your employer turns on face
            clock-in and you agree. See &quot;Face and fingerprint clock-in&quot; below.
          </li>
          <li>
            <strong>Clock-in PIN:</strong> a 4-digit code for the shared clock-in screen and the
            time clock device. Your company&apos;s admins can see and change it.
          </li>
          <li>
            <strong>Notification details:</strong> if you turn on notifications, a technical address
            for your device or browser so we can deliver them, and the notifications themselves.
          </li>
          <li>
            <strong>Business and billing details:</strong> for customer companies, the company name,
            plan, billing dates, invoices and the email address invoices are sent to. We do not
            collect or store card numbers.
          </li>
          <li>
            <strong>Activity records:</strong> an audit log of important actions in a company, such
            as who changed a shift, approved a request or changed someone&apos;s role, with the
            before and after values.
          </li>
          <li>
            <strong>Technical logs:</strong> our servers record basic information about requests,
            such as IP address, time and the action taken, to keep the service secure and working.
          </li>
          <li>
            <strong>Pictures your company uploads</strong> for the shared clock-in slideshow.
          </li>
        </ul>
        <p>
          Your hourly rate and tax settings for the earnings estimate stay on your device and are
          never sent to us. We do not use advertising, analytics or tracking tools. We do not
          collect contacts, your photos, microphone, health records, Social Security numbers or
          government ID numbers.
        </p>
      </Section>

      <Section id="biometrics" title="Face and fingerprint clock-in">
        <h3>Face clock-in</h3>
        <p>
          If your employer turns it on, you can clock in on the shared clock-in screen or the
          Scheduling Pilot time clock device by looking at the camera.
        </p>
        <ul>
          <li>
            <strong>Consent first.</strong> A face is only added after you agree, by ticking a
            consent box. The time you agreed is recorded. An admin adding your face confirms that
            you agreed.
          </li>
          <li>
            <strong>No photos are kept.</strong> The camera image is turned into a set of numbers (a
            face template) on the device. The image itself is never uploaded or saved, and no photo
            is taken when you clock in.
          </li>
          <li>
            <strong>Only for clocking in.</strong> The face template is used only to recognize you
            when you clock in or out at your company. It is never sold, leased, traded, used for
            advertising, or shared with anyone outside the service providers that host it.
          </li>
          <li>
            <strong>Locked away.</strong> Face templates are sent over an encrypted connection and
            kept in a part of the database that no user, admin included, can read. Admins only see whether a
            face is set up.
          </li>
          <li>
            <strong>Your choice.</strong> You can always use your PIN instead. You can remove your
            face at any time in Settings → My account → Remove my face, and an admin can remove it
            too. It is deleted at once.
          </li>
          <li>
            <strong>How long it is kept.</strong> Your face template is deleted automatically at
            the first of these: you stop working for the company (an admin removes you from it, or
            you leave it), you or an admin remove the face, 3 years pass since it was last used to
            clock in, or your account or the company account is deleted. Leaving the company or
            removing the face deletes it at once; the 3-year limit is checked every hour. A face
            scan still waiting for an admin to approve it is deleted after 30 days.
          </li>
        </ul>
        <h3>Fingerprint clock-in</h3>
        <p>
          Some companies use a fingerprint reader attached to a clock-in tablet. Fingerprints are
          read by a separate companion app on that tablet and stored, encrypted, only on that
          tablet. They are never sent to our servers. Removing a person&apos;s clock-in PIN also
          removes their fingerprint from the tablet.
        </p>
        <h3>Laws about biometric information</h3>
        <p>
          Some laws give extra rights over biometric information, such as the Illinois Biometric
          Information Privacy Act, the Texas and Washington biometric laws, the California Consumer
          Privacy Act, Mexico&apos;s federal data protection law and the GDPR. Employers that use
          face or fingerprint clock-in are responsible for giving any notice and getting any
          written consent those laws require from their workers, and our consent screen helps them
          do that.
        </p>
      </Section>

      <Section title="How we use it">
        <p>
          Only to provide Scheduling Pilot: signing you in, showing schedules and timecards,
          running the time clock, delivering notifications and messages, sending invoices,
          answering support requests, and keeping the service secure and working. We do not sell
          your personal information, share it for advertising, or use it to build profiles about
          you. We do not make automated decisions about you that have legal or similar effects:
          your employer&apos;s people make decisions such as approving time off.
        </p>
      </Section>

      <Section title="Who can see it and who we share it with">
        <ul>
          <li>
            <strong>Your company:</strong> admins and supervisors of the company you belong to can
            see your account details, work records and the location recorded with your punches,
            limited by the departments and roles your company sets. Coworkers can see the schedule
            and messages shared with them.
          </li>
          <li>
            <strong>Our support staff:</strong> to fix a problem or answer a support request, a small
            number of our staff can open a company or a user account as it appears to them. Every
            time this happens it is written to that company&apos;s audit log.
          </li>
          <li>
            <strong>Service providers</strong> that process data for us under contract: the servers
            that host the service and its database; Resend, which delivers sign-up and
            password-reset emails; and, if you turn on notifications, Google (Firebase Cloud
            Messaging), Apple (Push Notification service) or your web browser&apos;s push service.
          </li>
          <li>
            <strong>Maps:</strong> map images come from OpenStreetMap and map pins from the unpkg.com
            file service. When a map is shown, your device requests these files from their servers,
            which see your IP address.
          </li>
          <li>
            <strong>Legal reasons and business changes:</strong> if the law requires it, to protect
            the rights and safety of our users and the service, or to a company that takes over our
            business, which will have to keep following this policy.
          </li>
        </ul>
      </Section>

      <Section title="Where it is stored">
        <p>
          Scheduling Pilot is run from the United States, and information is stored on servers in
          the United States. If you use it from Mexico or another country, your information is
          transferred to the United States, where privacy laws may differ from those where you
          live. We protect it as this policy describes wherever it is.
        </p>
      </Section>

      <Section title="How long we keep it">
        <ul>
          <li>Account details and work records: for as long as the account exists.</li>
          <li>
            Time punches and shifts: as long as the company keeps them. A company can ask us to
            delete records older than a set number of months.
          </li>
          <li>Face templates: as described under &quot;Face and fingerprint clock-in&quot;.</li>
          <li>Read notifications: deleted about a day after they are read.</li>
          <li>
            Audit log entries, punch-correction records and invoices: kept after an account is
            deleted, with the person&apos;s link to them removed where possible, because companies
            need them for payroll, wage-and-hour and tax records and to resolve disputes.
          </li>
          <li>Copies in server backups are removed when those backups are replaced.</li>
        </ul>
        <p>
          Employers often have to keep time records for several years under labor laws. If you are
          an employee, your employer may keep your work records after you leave.
        </p>
      </Section>

      <Section title="Deleting your account">
        <p>
          You can delete your account at any time, in the app or on the website: sign in, open
          Settings and choose <strong>Delete account</strong>. This permanently deletes your login
          and profile together with your shifts, time punches, time-off requests, availability,
          shift trades, messages you wrote, notifications, clock-in PIN and face data. Instructions
          are also at{" "}
          <Link to="/delete-account" className="text-primary underline">
            schedulingpilot.com/delete-account
          </Link>
          . If you cannot sign in, email {mail} from the address on your account.
        </p>
      </Section>

      <Section title="Security">
        <p>
          All connections to Scheduling Pilot are encrypted (HTTPS). Passwords are stored only as
          secure hashes. Access to data is limited by account, company, department and role, so
          people only see what their role allows. Face templates can only be read by the
          database&apos;s own clock-in functions. In the apps, your sign-in is stored in the
          app&apos;s private storage on your device; on Android it is left out of device backups.
          No system is perfectly secure, but if a breach affects your information we will tell
          you, your employer and the authorities as the law requires.
        </p>
      </Section>

      <Section title="Cookies and local storage">
        <p>
          We do not use advertising or tracking cookies. Your browser and the apps store only what
          the service needs to work: your sign-in, your language, light or dark mode and your
          earnings-estimate settings. Because we do not sell or share personal information, there
          is nothing to opt out of, and we also honor Global Privacy Control signals.
        </p>
      </Section>

      <Section id="california" title="Your California privacy rights">
        <p>
          If you live in California, the California Consumer Privacy Act, as amended by the CPRA,
          gives you the right to:
        </p>
        <ul>
          <li>know what personal information we have collected about you, where it came from, why, and who it is shared with;</li>
          <li>get a copy of it in a portable format;</li>
          <li>have it corrected or deleted;</li>
          <li>limit the use of sensitive personal information;</li>
          <li>opt out of its sale or sharing;</li>
          <li>not be treated differently, or retaliated against as an employee, for using these rights.</li>
        </ul>
        <p>
          <strong>Notice at collection.</strong> In the categories the law uses, we collect
          identifiers (name, email, account ID, IP address), professional or employment-related
          information (position, department, schedules, time records, absences), internet activity
          on the service (technical logs), and sensitive personal information: account login
          details, precise geolocation and, if you agree, biometric information (face templates).
          We collect it from you, from your employer and from your devices, for the purposes
          described in &quot;How we use it&quot;, and keep it for the periods in &quot;How long we
          keep it&quot;. We use sensitive personal information only to provide the service you
          asked for, as the law allows, so we do not use it to infer things about you.
        </p>
        <p>
          We do not sell or share personal information, as those terms are defined by the law,
          and we have not done so in the past 12 months. We do not knowingly sell or share the
          information of anyone under 16.
        </p>
        <p>
          <strong>How to make a request:</strong> email {mail}. We confirm your identity using the
          email address on your account. An authorized agent may make a request for you with your
          written permission. We respond within 45 days. If your information belongs to your
          employer&apos;s records, we will work with your employer to answer it.
        </p>
      </Section>

      <Section id="us-states" title="Privacy rights in other U.S. states">
        <p>
          Residents of states with their own privacy laws, such as Colorado, Connecticut, Virginia,
          Texas, Oregon, Utah and others, may have the right to know, access, correct, delete and
          get a copy of their personal information, to opt out of its sale, targeted advertising
          and profiling, and to appeal if we deny a request. We do not sell personal information,
          do targeted advertising or profile people. To make a request, email {mail}. If we decline
          it, you can appeal by replying to our answer, and we will reply to the appeal within the
          time the law sets. If the appeal is denied, you can contact your state attorney general.
        </p>
      </Section>

      <Section id="mexico" title="Mexico">
        <p>
          If you are in Mexico, the Ley Federal de Protección de Datos Personales en Posesión de los
          Particulares gives you the ARCO rights: <strong>A</strong>ccess, <strong>R</strong>
          ectification, <strong>C</strong>ancellation and <strong>O</strong>pposition, and the right
          to withdraw your consent and to limit the use of your data. Face data is sensitive
          personal data and is only collected with your express consent. The full notice required
          by Mexican law, in Spanish, is our{" "}
          <Link to="/aviso-de-privacidad" className="text-primary underline">
            Aviso de Privacidad
          </Link>
          . We answer ARCO requests within 20 business days.
        </p>
      </Section>

      <Section id="international" title="European Economic Area, United Kingdom and other countries">
        <p>
          If laws such as the GDPR or UK GDPR apply to you, we use your information on these legal
          bases: to perform a contract (providing the service to you and your employer), legitimate
          interests (keeping the service secure and answering support requests), legal obligations,
          and your consent (face clock-in, notifications). You have the right to access, correct,
          delete, restrict or object to the use of your information, to get a copy of it, and to
          withdraw consent at any time. Transfers to the United States are protected by contract
          terms such as the European Commission&apos;s Standard Contractual Clauses where they are
          required. You can complain to your local data protection authority. We answer requests
          within one month. Similar rights in other countries, such as Canada, are handled the same
          way: email {mail}.
        </p>
      </Section>

      <Section title="Children">
        <p>
          Scheduling Pilot is a workplace tool and is not directed to children. We do not knowingly
          collect information from children under 13. Workers under 18 use it only through their
          employer.
        </p>
      </Section>

      <Section title="Changes to this policy">
        <p>
          If we change this policy, we will update the date at the top of this page. If a change is
          significant, we will also tell you in the app or by email before it takes effect, and ask
          for your consent again where the law requires it.
        </p>
      </Section>

      <Section title="Contact">
        <p>
          {COMPANY_NAME}, California, USA. Email: {mail}.
        </p>
      </Section>
    </LegalPage>
  );
}
