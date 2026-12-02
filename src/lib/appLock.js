const ITERATIONS = 310000;
const HASH_ALGORITHM = "SHA-256";

const getStorageKey = (userId) => `uptrend_app_lock_${userId}`;

const toBase64 = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)));

const fromBase64 = (value) =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

async function hashPin(pin, salt) {
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  return crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: ITERATIONS,
      hash: HASH_ALGORITHM,
    },
    key,
    256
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
    JSON.stringify(settings)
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
      localStorage.getItem(`${getStorageKey(userId)}_attempts`)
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
    lockedUntil:
      attempts >= MAX_PIN_ATTEMPTS
        ? Date.now() + LOCKOUT_DURATION
        : 0,
  };

  localStorage.setItem(
    `${getStorageKey(userId)}_attempts`,
    JSON.stringify(next)
  );

  return getPinAttemptStatus(userId);
}

export function clearPinAttempts(userId) {
  if (!userId) return;

  localStorage.removeItem(`${getStorageKey(userId)}_attempts`);
}