import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import {
  authenticateAppLockWithBiometric,
  clearPinAttempts,
  createPinRecord,
  getPinAttemptStatus,
  loadAppLock,
  recordFailedPinAttempt,
  saveAppLock,
  verifyPin,
} from "../lib/appLock";
import "./AppLock.css";

export default function AppLock({ userId, userEmail, onUnlock }) {
  const [mode, setMode] = useState("biometric");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState(() => getPinAttemptStatus(userId));
  const [checking, setChecking] = useState(false);
  const [remaining, setRemaining] = useState(0);

  const [password, setPassword] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");

  useEffect(() => {
    const update = () => {
      const next = getPinAttemptStatus(userId);
      setStatus(next);
      setRemaining(
        Math.max(0, Math.ceil((next.lockedUntil - Date.now()) / 1000)),
      );
    };

    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [userId]);

  const addDigit = (digit) => {
    if (checking || status.blocked || pin.length >= 4) return;
    setError("");
    setPin((current) => current + digit);
  };

  const removeDigit = () => {
    if (checking || status.blocked) return;
    setError("");
    setPin((current) => current.slice(0, -1));
  };

  async function handleSubmit() {
    if (checking || status.blocked || pin.length !== 4) return;

    setChecking(true);
    setError("");

    try {
      const saved = loadAppLock(userId);

      if (!saved || !(await verifyPin(pin, saved))) {
        const next = recordFailedPinAttempt(userId);
        setStatus(next);
        setError(
          next.blocked
            ? "Too many incorrect attempts."
            : "Incorrect PIN. Please try again.",
        );
        setPin("");
        return;
      }

      clearPinAttempts(userId);
      onUnlock();
    } catch {
      setError("Unable to verify PIN. Please try again.");
    } finally {
      setChecking(false);
    }
  }

  async function handleBiometricUnlock() {
    if (checking) return;

    setChecking(true);
    setError("");

    try {
      await authenticateAppLockWithBiometric(supabase);
      clearPinAttempts(userId);
      onUnlock();
    } catch (error) {
      setMode("unlock");
      setError(
        error?.name === "NotAllowedError"
          ? "Fingerprint authentication was cancelled or unavailable. Enter your PIN or try again."
          : error?.message ||
            "Biometric verification failed. Please use your PIN.",
      );
    } finally {
      setChecking(false);
    }
  }


  const biometricAttemptStarted = useRef(false);

  useEffect(() => {
    if (mode !== "biometric" || biometricAttemptStarted.current) return;

    biometricAttemptStarted.current = true;
    handleBiometricUnlock();
  }, [mode, userId]);

  async function verifyRecoveryAccount(event) {
    event.preventDefault();

    if (!password.trim() || checking) return;

    setChecking(true);
    setError("");

    try {
      const { data, error: authError } = await supabase.auth.signInWithPassword(
        {
          email: userEmail,
          password,
        },
      );

      if (authError) {
        setError(
          "Account verification failed. Check your password and try again.",
        );
        return;
      }

      if (data?.user?.id !== userId) {
        setError("The verified account does not match this locked account.");
        return;
      }

      setMode("newPin");
      setPassword("");
      setError("");
    } catch {
      setError("Unable to verify your account. Please try again.");
    } finally {
      setChecking(false);
    }
  }

  async function saveNewPin(event) {
    event.preventDefault();

    if (checking) return;

    if (!/^\d{4}$/.test(newPin)) {
      setError("Your new PIN must contain exactly four digits.");
      return;
    }

    if (newPin !== confirmPin) {
      setError("Your PIN entries do not match.");
      return;
    }

    setChecking(true);
    setError("");

    try {
      const existing = loadAppLock(userId);

      if (!existing?.enabled) {
        setError("App Lock is not enabled. Please sign in again.");
        return;
      }

      const pinRecord = await createPinRecord(newPin);

      saveAppLock(userId, {
        ...existing,
        ...pinRecord,
        enabled: true,
      });

      clearPinAttempts(userId);

      localStorage.setItem(
        `uptrend_app_lock_last_active_${userId}`,
        String(Date.now()),
      );

      localStorage.removeItem(
        `uptrend_app_lock_background_${userId}`,
      );

      onUnlock();
    } catch {
      setError("Unable to save your new PIN. Please try again.");
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    if (mode !== "unlock") return;

    const handleKey = (event) => {
      if (/^\d$/.test(event.key)) {
        addDigit(event.key);
      } else if (event.key === "Backspace") {
        removeDigit();
      } else if (event.key === "Enter") {
        handleSubmit();
      }
    };

    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  });

  const keypad = [
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    "clear",
    "0",
    "back",
  ];

  return (
    <div className="app-lock-screen">
      <div className="app-lock-panel">
        <div className="app-lock-brand">
          <div className="app-lock-logo">U</div>
          <span>UPTREND</span>
          <small>YOUR BUSINESS. IN CONTROL.</small>
        </div>

        {mode === "biometric" && (
          <>
            <div className="app-lock-icon" style={{ color: "#22c55e" }}>
              <svg
                viewBox="0 0 24 24"
                width="58"
                height="58"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 11a2 2 0 0 0-2 2c0 2.5-.5 4.5-1.5 6" />
                <path d="M14 13c0 3.5-.5 5.5-1.5 7" />
                <path d="M8 13a4 4 0 0 1 8 0c0 2-.2 3.5-.7 5" />
                <path d="M6 13a6 6 0 0 1 12 0" />
                <path d="M12 3a10 10 0 0 0-10 10" />
                <path d="M22 13a10 10 0 0 0-10-10" />
              </svg>
            </div>

            <h1>Welcome back</h1>
            <p className="app-lock-description">
              Unlock UpTrend with your fingerprint.
            </p>

            <p className="app-lock-description">
              {checking
                ? "Waiting for biometric verification..."
                : "Verify your identity to continue."}
            </p>

            {error && <div className="app-lock-error">{error}</div>}

            <button
              type="button"
              className="app-lock-unlock"
              onClick={handleBiometricUnlock}
              disabled={checking}
            >
              {checking ? "Verifying..." : "Try fingerprint again"}
            </button>

            <button
              type="button"
              className="app-lock-recovery-link"
              onClick={() => {
                setMode("unlock");
                setError("");
              }}
            >
              Use PIN instead
            </button>
          </>
        )}

        {mode === "unlock" && (
          <>
            <div className="app-lock-icon">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="4" y="10" width="16" height="11" rx="2.5" />
                <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                <path d="M12 14v3" />
              </svg>
            </div>

            <h1>Welcome back</h1>
            <p className="app-lock-description">
              Enter your PIN to securely access your business.
            </p>

            <div
              className="app-lock-dots"
              aria-label={`${pin.length} of 4 PIN digits entered`}
            >
              {[0, 1, 2, 3].map((index) => (
                <span
                  key={index}
                  className={pin.length > index ? "filled" : ""}
                />
              ))}
            </div>

            {error && <div className="app-lock-error">{error}</div>}

            {status.blocked && (
              <div className="app-lock-error">
                Too many attempts. Try again in {remaining} seconds.
              </div>
            )}

            <div className="app-lock-keypad">
              {keypad.map((key) => (
                <button
                  key={key}
                  type="button"
                  className={`app-lock-key ${
                    key === "clear" || key === "back" ? "utility" : ""
                  }`}
                  disabled={checking || (status.blocked && key !== "clear")}
                  onClick={() => {
                    if (key === "clear") {
                      handleBiometricUnlock();
                    } else if (key === "back") {
                      removeDigit();
                    } else {
                      addDigit(key);
                    }
                  }}
                >
                  {key === "clear"
                    ? (
                      <svg
                        viewBox="0 0 24 24"
                        width="27"
                        height="27"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M12 11a2 2 0 0 0-2 2c0 2.5-.5 4.5-1.5 6" />
                        <path d="M14 13c0 3.5-.5 5.5-1.5 7" />
                        <path d="M8 13a4 4 0 0 1 8 0c0 2-.2 3.5-.7 5" />
                        <path d="M6 13a6 6 0 0 1 12 0" />
                        <path d="M12 3a10 10 0 0 0-10 10" />
                        <path d="M22 13a10 10 0 0 0-10-10" />
                      </svg>
                    )
                    : key === "back"
                    ? "⌫"
                    : key}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="app-lock-unlock"
              onClick={handleSubmit}
              disabled={pin.length !== 4 || checking || status.blocked}
            >
              {checking ? "Verifying..." : "Unlock UpTrend"}
            </button>

            <button
              type="button"
              className="app-lock-recovery-link"
              onClick={() => {
                setMode("password");
                setPin("");
                setError("");
              }}
            >
              Forgot PIN?
            </button>

            <div className="app-lock-footer">
              <span className="app-lock-footer-icon">✓</span>
              Your account remains securely signed in.
            </div>
          </>
        )}

        {mode === "password" && (
          <>
            <h1>Verify your account</h1>
            <p className="app-lock-description">
              Enter your existing UpTrend account password to reset your PIN.
            </p>

            <form onSubmit={verifyRecoveryAccount}>
              <div className="app-lock-form-group">
                <label>Account email</label>
                <input
                  type="email"
                  value={userEmail || ""}
                  readOnly
                />
              </div>

              <div className="app-lock-form-group">
                <label>Account password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter your account password"
                  autoComplete="current-password"
                  required
                />
              </div>

              {error && <div className="app-lock-error">{error}</div>}

              <button
                type="submit"
                className="app-lock-unlock"
                disabled={!password.trim() || checking}
              >
                {checking ? "Verifying..." : "Verify Account"}
              </button>
            </form>

            <button
              type="button"
              className="app-lock-recovery-link"
              onClick={() => {
                setMode("unlock");
                setPassword("");
                setError("");
              }}
            >
              Back to PIN
            </button>
          </>
        )}

        {mode === "newPin" && (
          <>
            <div className="app-lock-icon">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7" />
              </svg>
            </div>

            <h1>Create a new PIN</h1>
            <p className="app-lock-description">
              Account verified. Choose a new four-digit PIN.
            </p>

            <form onSubmit={saveNewPin}>
              <div className="app-lock-form-group">
                <label>New four-digit PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  pattern="[0-9]{4}"
                  value={newPin}
                  onChange={(event) =>
                    setNewPin(
                      event.target.value.replace(/\D/g, "").slice(0, 4),
                    )}
                  placeholder="Enter new PIN"
                  autoComplete="new-password"
                  required
                />
              </div>

              <div className="app-lock-form-group">
                <label>Confirm new PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  pattern="[0-9]{4}"
                  value={confirmPin}
                  onChange={(event) =>
                    setConfirmPin(
                      event.target.value.replace(/\D/g, "").slice(0, 4),
                    )}
                  placeholder="Confirm new PIN"
                  autoComplete="new-password"
                  required
                />
              </div>

              {error && <div className="app-lock-error">{error}</div>}

              <button
                type="submit"
                className="app-lock-unlock"
                disabled={newPin.length !== 4 ||
                  confirmPin.length !== 4 ||
                  checking}
              >
                {checking ? "Saving..." : "Save New PIN"}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
