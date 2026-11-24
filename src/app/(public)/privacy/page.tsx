import { redirect } from "next/navigation";

// The policy lives at /policy; this address is the one people guess.
export default function PrivacyRedirect() {
  redirect("/policy");
}
