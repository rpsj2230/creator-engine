"use client";

import { useEffect, useState, useTransition } from "react";
import { pushPublicKey, removePushSubscription, savePushSubscription, sendTestPush } from "@/app/push-actions";
import { showActionToast } from "./action-toast";

type State = "checking" | "unsupported" | "denied" | "off" | "on";

const keyBytes = (base64url: string) => {
  const raw = atob(base64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (base64url.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

// "Alerts on this device": a message from the system (and the number on the
// app's icon) when an alert arrives, even with the app closed.
export function PushToggle() {
  const [state, setState] = useState<State>("checking");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setState("unsupported");
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  const turnOn = () =>
    startTransition(async () => {
      try {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setState(permission === "denied" ? "denied" : "off");
          showActionToast(false, "Chrome did not allow notifications for this app.");
          return;
        }
        const key = await pushPublicKey();
        if (!key) return showActionToast(false, "Alerts cannot be sent yet: the server has no push key.");
        const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
        await navigator.serviceWorker.ready;
        const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
        const result = await savePushSubscription(sub.toJSON());
        showActionToast(result.ok, result.message);
        if (result.ok) setState("on");
      } catch {
        showActionToast(false, "Alerts could not be turned on in this browser. Use the installed app in Chrome, then try again.");
      }
    });

  const turnOff = () =>
    startTransition(async () => {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager.getSubscription();
        if (sub) {
          await removePushSubscription(sub.endpoint);
          await sub.unsubscribe();
        }
        setState("off");
        showActionToast(true, "Alerts are off for this device.");
      } catch {
        showActionToast(false, "That did not go through. Try again.");
      }
    });

  const test = () =>
    startTransition(async () => {
      const result = await sendTestPush();
      showActionToast(result.ok, result.message);
    });

  if (state === "checking") return null;
  return (
    <div className="card mb-4 flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Alerts on this device {state === "on" && <span className="badge ml-1 border-ok text-ok">On</span>}</p>
        <p className="hint">
          {state === "unsupported"
            ? "This browser cannot receive alerts. Open the app in Chrome (Android, Windows or Mac) to turn them on."
            : state === "denied"
              ? "Notifications are blocked for this app. Allow them in Chrome (the lock icon beside the address → Notifications), then come back."
              : "A notification on this phone or computer when an alert arrives, even when the app is closed. Only alerts, never routine activity. Turn it on once on each device."}
        </p>
        <details className="mt-1 text-xs">
          <summary className="cursor-pointer text-accent">No dot or number on the app&apos;s icon?</summary>
          <ul className="hint mt-1 list-disc space-y-0.5 pl-4">
            <li>The icon only shows something while there is an unread alert. When nothing needs you, it stays plain.</li>
            <li>
              Android: the app must be <span className="font-medium">installed</span>. In Chrome, open the site, then ⋮ → <span className="font-medium">Install app</span>.
              A home-screen <span className="font-medium">shortcut</span> sends notifications as Chrome, so its icon never shows a dot. Remove the shortcut first.
            </li>
            <li>Android shows a dot while the notification is in the notification shade. Some phones, such as Samsung, show a number. Phone settings → Notifications → App icon badges must be on.</li>
            <li>Brave and some other browsers turn web notifications off by default. Install the app with Chrome.</li>
            <li>Windows and Mac (installed from Chrome): the icon shows the number of unread alerts.</li>
          </ul>
        </details>
      </div>
      {state === "off" && (
        <button type="button" className="btn min-h-9 px-3" disabled={pending} onClick={turnOn}>
          {pending ? "Turning on…" : "Turn on alerts"}
        </button>
      )}
      {state === "on" && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn min-h-9 px-3" disabled={pending} onClick={test}>
            {pending ? "Sending…" : "Send a test alert"}
          </button>
          <button type="button" className="btn-secondary min-h-9 px-3" disabled={pending} onClick={turnOff}>
            {pending ? "Turning off…" : "Turn off"}
          </button>
        </div>
      )}
    </div>
  );
}
