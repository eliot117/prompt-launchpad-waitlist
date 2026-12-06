"use client";

import { useRef, useState } from "react";
import { emailValidationError, messageForError, normaliseEmail, requestInviteLink } from "@/lib/supabase";
import { DRAFT_COPY } from "@/lib/referral-rewards-copy";

/**
 * Confirm-gated invite link request. Rendered only when referralRewardsEnabled()
 * (see app/page.tsx), which is off by default, so nothing here is live yet.
 *
 * It never shows a link. It asks for an email and says a confirmation link is on
 * its way; the personal invite link appears only on /confirm, after the owner of
 * the inbox opens it. The acknowledgement is deliberately identical for known and
 * unknown addresses.
 */
export default function InviteLinkRequest() {
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const busy = useRef(false);

  const submit = async () => {
    if (busy.current) return;
    const canonical = normaliseEmail(email);
    const invalid = emailValidationError(canonical);
    if (invalid) {
      setIsError(true);
      setMessage(invalid);
      return;
    }
    busy.current = true;
    setPending(true);
    setIsError(false);
    setMessage("");
    try {
      await requestInviteLink(canonical, website);
      setMessage(DRAFT_COPY.inviteSent);
      setEmail("");
    } catch (error) {
      setIsError(true);
      setMessage(messageForError(error));
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  return (
    <div style={{ marginTop: 28 }}>
      <div style={{ fontSize: 13.5, fontWeight: 600, color: "#141416" }}>{DRAFT_COPY.inviteTitle}</div>
      <p style={{ margin: "6px 0 10px", fontSize: 12, fontWeight: 300, color: "#5b5f66" }}>{DRAFT_COPY.inviteHelp}</p>
      <div aria-hidden="true" style={{ position: "absolute", left: -10000, width: 1, height: 1, overflow: "hidden" }}>
        <label htmlFor="invite-website">Website</label>
        <input id="invite-website" name="website" type="text" tabIndex={-1} autoComplete="off" maxLength={256} value={website} onChange={(event) => setWebsite(event.target.value)} />
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <input
          type="email"
          name="invite-email"
          autoComplete="email"
          maxLength={320}
          disabled={pending}
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            setMessage("");
            setIsError(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void submit();
            }
          }}
          placeholder="Enter your email"
          aria-label="Email address for your invite link"
          aria-describedby="invite-status"
          aria-invalid={isError || undefined}
          style={{ flex: 1, minWidth: 0, height: 36, boxSizing: "border-box", padding: "0 14px", borderRadius: 999, border: `1px solid ${isError ? "#d64545" : "#141416"}`, background: "#f0f1f4", fontSize: 13, fontFamily: "inherit", outline: "none" }}
        />
        <button
          type="button"
          onClick={() => void submit()}
          disabled={pending}
          style={{ flexShrink: 0, height: 36, padding: "0 18px", borderRadius: 999, border: "1px solid #1877f2", background: "#eaf2fe", color: "#1877f2", fontFamily: "inherit", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
        >
          {pending ? DRAFT_COPY.invitePending : DRAFT_COPY.inviteButton}
        </button>
      </div>
      <p id="invite-status" role="status" aria-live="polite" style={{ margin: "8px 0 0", minHeight: 16, fontSize: 12, color: isError ? "#b42318" : "#003a42" }}>
        {message}
      </p>
    </div>
  );
}
