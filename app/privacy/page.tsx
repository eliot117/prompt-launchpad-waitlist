import MarketingPage from "@/components/MarketingPage";
import { publicPageMetadata } from "@/lib/public-page-metadata";

export const metadata = publicPageMetadata(
  "/privacy",
  "Waitlist privacy and email preferences | Prompt Launchpad",
  "Learn how Prompt Launchpad collects, stores, and handles waitlist email addresses, analytics, referral attribution, and opt-out requests.",
);

export default function Page() {
  return (
    <MarketingPage title="Waitlist privacy and email preferences">
      <p style={{ margin: "0 0 18px" }}>
        {"Prompt Launchpad collects your email address to manage its waitlist and send waitlist and launch updates. Joining this list does not create a paid account."}
      </p>
      <p style={{ margin: "0 0 18px" }}>
        {"We store your email, signup time, email confirmation status, personal invite code, referral attribution, email delivery records and email preference in Supabase. We also process request information to prevent abuse. The website runs on Vercel."}
      </p>
      <p style={{ margin: "0 0 18px" }}>
        {"Every signup is sent a confirmation email. Your email counts as confirmed once you click its one-time link, which expires after 24 hours, and we then send a welcome email with your personal invite link. These emails are sent through Gmail (Google), or through Resend if Gmail sending is not set up, and each includes an opt-out link. Referral attribution is recorded, and a referral counts only when the friend confirms their own email. Referral rewards are free months that are not cash and are honored at launch."}
      </p>
      <p style={{ margin: "0 0 18px" }}>
        {"To opt out of waitlist and launch updates, email "}
        <a href="mailto:eliot.rbn18@gmail.com" style={{ color: "#1877f2", textDecoration: "underline" }}>
          {"eliot.rbn18@gmail.com"}
        </a>
        {" from the address you used to sign up. Requests are handled manually. You can also use a working unsubscribe link from an earlier email. Opting out suppresses future waitlist messages; it does not promise immediate deletion of all signup or security records. Contact the same address for privacy or data-removal requests."}
      </p>
      <p style={{ margin: "0 0 18px" }}>
        {"The landing page loads Google Analytics to measure visits and website usage. Google receives analytics information from your browser and may use cookies or similar identifiers. Opting out of waitlist emails does not disable website analytics. The legacy verification, unsubscribe and privacy pages do not load analytics scripts."}
      </p>
      <p style={{ margin: "0 0 18px" }}>
        {"If you arrive through an invite link, your browser may store its referral code for up to 30 days so a later signup can record its source. Clearing your browser's local storage removes this saved attribution."}
      </p>
      <p style={{ margin: "0 0 18px" }}>
        {"If you use the dictation demo, your browser turns your speech into text. Some browsers, such as Chrome, send the audio to their own speech service to do this. We do not record or store your audio or the text."}
      </p>
    </MarketingPage>
  );
}
