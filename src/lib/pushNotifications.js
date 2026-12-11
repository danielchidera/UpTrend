import { supabase } from "./supabase";

const FUNCTION_NAME = "uptrend-push-subscriptions";

export function isPushSupported() {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const rawData = window.atob(base64);

  return Uint8Array.from(
    [...rawData].map((character) => character.charCodeAt(0))
  );
}

async function callSubscriptionFunction(body) {
  const { data, error } = await supabase.functions.invoke(
    FUNCTION_NAME,
    { body }
  );

  if (error) {
    throw new Error(
      error.message || "Unable to communicate with the notification service."
    );
  }

  if (!data?.success) {
    throw new Error(
      data?.error || "The notification request could not be completed."
    );
  }

  return data;
}

export async function loadPushDevices() {
  const data = await callSubscriptionFunction({
    action: "list",
  });

  let currentDeviceId = null;

  if (isPushSupported()) {
    const registration = await navigator.serviceWorker.ready;
    const subscription =
      await registration.pushManager.getSubscription();

    if (subscription?.endpoint) {
      const current = await callSubscriptionFunction({
        action: "current",
        endpoint: subscription.endpoint,
      });

      currentDeviceId = current.device?.id || null;
    }
  }

  return {
    devices: data.devices || [],
    currentDeviceId,
  };
}

export async function enablePushOnThisDevice() {
  if (!isPushSupported()) {
    throw new Error(
      "This browser does not support phone notifications. Open UpTrend in a supported browser over HTTPS."
    );
  }

  const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;

  if (!publicKey) {
    throw new Error(
      "The phone notification public key is not configured."
    );
  }

  let permission = Notification.permission;

  if (permission !== "granted") {
    permission = await Notification.requestPermission();
  }

  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "Notifications are blocked. Allow them in your browser or device settings."
        : "Notification permission was not granted."
    );
  }

  const registration = await navigator.serviceWorker.ready;

  let subscription =
    await registration.pushManager.getSubscription();

  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey:
        urlBase64ToUint8Array(publicKey),
    });
  }

  const userAgent = navigator.userAgent || "";

  const deviceLabel = /Android/i.test(userAgent)
    ? "Android phone"
    : /iPhone|iPad|iPod/i.test(userAgent)
      ? "Apple device"
      : "This device";

  const result = await callSubscriptionFunction({
    action: "subscribe",
    subscription: subscription.toJSON(),
    deviceLabel,
  });

  return {
    subscriptionId: result.subscriptionId,
    message: result.message,
  };
}

export async function disconnectPushDevice(
  subscriptionId,
  isCurrentDevice = false
) {
  if (!subscriptionId) {
    throw new Error("The device identifier is missing.");
  }

  await callSubscriptionFunction({
    action: "unsubscribe",
    subscriptionId,
  });

  if (isCurrentDevice && isPushSupported()) {
    const registration = await navigator.serviceWorker.ready;
    const subscription =
      await registration.pushManager.getSubscription();

    if (subscription) {
      await subscription.unsubscribe();
    }
  }

  return true;
}
