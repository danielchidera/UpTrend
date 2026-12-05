const ITERATIONS = 310000;
const HASH_ALGORITHM = "SHA-256";

const getStorageKey = (userId) => `uptrend_app_lock_${userId}`;

const toBase64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));

const fromBase64 = (value) =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

async function hashPin(pin, salt) {
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  return crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: ITERATIONS,
      hash: HASH_ALGORITHM,
    },
    key,
    256,
  );
}

export async function createPinRecord(pin) {
  if (!/^\d{4}$/.test(pin)) {
    throw new Error("PIN must contain exactly four digits.");
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await hashPin(pin, salt);

  return {
    salt: toBase64(salt),
    hash: toBase64(hash),
    iterations: ITERATIONS,
    createdAt: Date.now(),
  };
}

export async function verifyPin(pin, record) {
  if (!/^\d{4}$/.test(pin) || !record?.salt || !record?.hash) {
    return false;
  }

  try {
    const salt = fromBase64(record.salt);
    const expected = fromBase64(record.hash);
    const actual = new Uint8Array(await hashPin(pin, salt));

    if (actual.length !== expected.length) return false;

    let difference = 0;

    for (let i = 0; i < actual.length; i++) {
      difference |= actual[i] ^ expected[i];
    }

    return difference === 0;
  } catch {
    return false;
  }
}

export function loadAppLock(userId) {
  if (!userId) return null;

  try {
    return JSON.parse(localStorage.getItem(getStorageKey(userId)));
  } catch {
    return null;
  }
}

export function saveAppLock(userId, settings) {
  if (!userId) throw new Error("User is not signed in.");

  localStorage.setItem(
    getStorageKey(userId),
    JSON.stringify(settings),
  );
}

export function removeAppLock(userId) {
  if (!userId) return;

  localStorage.removeItem(getStorageKey(userId));
}

const MAX_PIN_ATTEMPTS = 5;
const LOCKOUT_DURATION = 60 * 1000;

export function getPinAttemptStatus(userId) {
  if (!userId) {
    return { attempts: 0, lockedUntil: 0, blocked: false };
  }

  try {
    const attempts = JSON.parse(
      localStorage.getItem(`${getStorageKey(userId)}_attempts`),
    ) || { attempts: 0, lockedUntil: 0 };

    return {
      ...attempts,
      blocked: Date.now() < attempts.lockedUntil,
    };
  } catch {
    return { attempts: 0, lockedUntil: 0, blocked: false };
  }
}

export function recordFailedPinAttempt(userId) {
  if (!userId) return getPinAttemptStatus(userId);

  const current = getPinAttemptStatus(userId);
  const attempts = current.attempts + 1;

  const next = {
    attempts,
    lockedUntil: attempts >= MAX_PIN_ATTEMPTS
      ? Date.now() + LOCKOUT_DURATION
      : 0,
  };

  localStorage.setItem(
    `${getStorageKey(userId)}_attempts`,
    JSON.stringify(next),
  );

  return getPinAttemptStatus(userId);
}

export function clearPinAttempts(userId) {
  if (!userId) return;

  localStorage.removeItem(`${getStorageKey(userId)}_attempts`);
}
// Convert Base64URL values returned by the WebAuthn server.
function base64UrlToBuffer(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(
    base64.length + ((4 - (base64.length % 4)) % 4),
    "=",
  );

  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes.buffer;
}

function bufferToBase64Url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";

  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

// Authenticate a registered device without creating a Supabase login session.
export async function authenticateAppLockWithBiometric(supabase) {
  if (!window.PublicKeyCredential || !navigator.credentials) {
    throw new Error(
      "Biometric authentication is not supported on this device.",
    );
  }

  const { data: beginData, error: beginError } = await supabase.functions
    .invoke("app-lock-authenticate", {
      body: { action: "begin" },
    });

  if (beginError) throw beginError;

  if (!beginData?.options || !beginData?.challengeId) {
    throw new Error(
      beginData?.error || "Unable to start device authentication.",
    );
  }

  const challengeId = beginData.challengeId;
  const options = beginData.options;

  const credential = await navigator.credentials.get({
    publicKey: {
      ...options,
      challenge: base64UrlToBuffer(options.challenge),
      allowCredentials: (options.allowCredentials || []).map((item) => ({
        ...item,
        id: base64UrlToBuffer(item.id),
      })),
    },
  });

  if (!credential) {
    throw new Error("Device authentication was cancelled.");
  }

  const response = {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: bufferToBase64Url(
        credential.response.clientDataJSON,
      ),
      authenticatorData: bufferToBase64Url(
        credential.response.authenticatorData,
      ),
      signature: bufferToBase64Url(
        credential.response.signature,
      ),
      userHandle: credential.response.userHandle
        ? bufferToBase64Url(credential.response.userHandle)
        : null,
    },
    clientExtensionResults: credential.getClientExtensionResults(),
  };

  const { data: result, error: completeError } = await supabase.functions
    .invoke("app-lock-authenticate", {
      body: {
        action: "complete",
        response,
        challengeId,
      },
    });

  if (completeError) throw completeError;

  if (!result?.success) {
    throw new Error(
      result?.error || "Device verification failed.",
    );
  }

  return true;
}

// Register a device credential specifically for App Lock.
// This does not create or modify the Supabase login session.
export async function registerAppLockDevice(
  supabase,
  deviceName = "My device",
) {
  if (
    !window.isSecureContext ||
    !window.PublicKeyCredential ||
    !navigator.credentials
  ) {
    throw new Error(
      "Device authentication requires a supported browser and secure connection.",
    );
  }

  const { data: beginData, error: beginError } = await supabase.functions
    .invoke("app-lock-register", {
      body: { action: "begin" },
    });

  if (beginError) throw beginError;

  if (!beginData?.options || !beginData?.challengeId) {
    throw new Error(
      beginData?.error || "Unable to start device registration.",
    );
  }

  const challengeId = beginData.challengeId;
  const options = beginData.options;

  const credential = await navigator.credentials.create({
    publicKey: {
      ...options,
      challenge: base64UrlToBuffer(options.challenge),
      user: {
        ...options.user,
        id: base64UrlToBuffer(options.user.id),
      },
      excludeCredentials: (options.excludeCredentials || []).map(
        (item) => ({
          ...item,
          id: base64UrlToBuffer(item.id),
        }),
      ),
    },
  });

  if (!credential) {
    throw new Error("Device registration was cancelled.");
  }

  const response = {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: bufferToBase64Url(
        credential.response.clientDataJSON,
      ),
      attestationObject: bufferToBase64Url(
        credential.response.attestationObject,
      ),
      transports: typeof credential.response.getTransports === "function"
        ? credential.response.getTransports()
        : [],
    },
    clientExtensionResults: credential.getClientExtensionResults(),
    authenticatorAttachment: credential.authenticatorAttachment,
  };

  const { data: result, error: completeError } = await supabase.functions
    .invoke("app-lock-register", {
      body: {
        action: "complete",
        response,
        challengeId,
        deviceName: deviceName.trim().slice(0, 120) || "My device",
      },
    });

  if (completeError) throw completeError;

  if (!result?.success) {
    throw new Error(
      result?.error || "Device registration could not be completed.",
    );
  }

  return true;
}
