from pathlib import Path

p = Path("src/components/Settings.jsx")
s = p.read_text()

def replace_once(old, new, label):
    global s
    count = s.count(old)
    if count != 1:
        raise SystemExit(
            f"STOP: {label}: expected 1 match, found {count}. "
            "No Settings.jsx changes saved."
        )
    s = s.replace(old, new, 1)

replace_once(
    'import { supabase } from "../lib/supabase";',
    '''import { supabase } from "../lib/supabase";
import {
  isPushSupported,
  loadPushDevices,
  enablePushOnThisDevice,
  disconnectPushDevice,
} from "../lib/pushNotifications";''',
    "push imports"
)

replace_once(
    '''  const [notificationError, setNotificationError] =
    useState("");

  const [securityForm, setSecurityForm] =''',
    '''  const [notificationError, setNotificationError] =
    useState("");

  const [pushSupported, setPushSupported] = useState(false);
  const [pushPermission, setPushPermission] = useState("default");
  const [pushLoading, setPushLoading] = useState(false);
  const [pushSaving, setPushSaving] = useState(false);
  const [pushDevices, setPushDevices] = useState([]);
  const [currentPushDeviceId, setCurrentPushDeviceId] = useState(null);
  const [pushMessage, setPushMessage] = useState("");
  const [pushError, setPushError] = useState("");

  const [securityForm, setSecurityForm] =''',
    "push states"
)

replace_once(
    '''  const handleNotificationSave = async (event) => {''',
    '''  useEffect(() => {
    if (activeSection !== "notifications") return;

    let cancelled = false;

    const loadPhoneNotificationSettings = async () => {
      const supported = isPushSupported();

      if (cancelled) return;

      setPushSupported(supported);
      setPushPermission(
        typeof Notification !== "undefined"
          ? Notification.permission
          : "unsupported"
      );

      if (!supported) {
        setPushDevices([]);
        setCurrentPushDeviceId(null);
        return;
      }

      setPushLoading(true);
      setPushError("");

      try {
        const result = await loadPushDevices();

        if (cancelled) return;

        setPushDevices(result.devices || []);
        setCurrentPushDeviceId(result.currentDeviceId || null);
      } catch (error) {
        if (!cancelled) {
          setPushError(
            error.message || "Could not load registered devices."
          );
        }
      } finally {
        if (!cancelled) setPushLoading(false);
      }
    };

    loadPhoneNotificationSettings();

    return () => {
      cancelled = true;
    };
  }, [activeSection]);

  const refreshPushDevices = async () => {
    const result = await loadPushDevices();
    setPushDevices(result.devices || []);
    setCurrentPushDeviceId(result.currentDeviceId || null);
    setPushPermission(
      typeof Notification !== "undefined"
        ? Notification.permission
        : "unsupported"
    );
  };

  const handleEnablePhoneNotifications = async () => {
    setPushSaving(true);
    setPushError("");
    setPushMessage("");

    try {
      await enablePushOnThisDevice();
      await refreshPushDevices();
      setPushMessage(
        "Phone notifications are enabled on this device."
      );
    } catch (error) {
      setPushPermission(
        typeof Notification !== "undefined"
          ? Notification.permission
          : "unsupported"
      );
      setPushError(
        error.message || "Could not enable phone notifications."
      );
    } finally {
      setPushSaving(false);
    }
  };

  const handleDisconnectPushDevice = async (device) => {
    setPushSaving(true);
    setPushError("");
    setPushMessage("");

    try {
      await disconnectPushDevice(
        device.id,
        device.id === currentPushDeviceId
      );
      await refreshPushDevices();
      setPushMessage("The selected device has been disconnected.");
    } catch (error) {
      setPushError(
        error.message || "Could not disconnect this device."
      );
    } finally {
      setPushSaving(false);
    }
  };

  const handleNotificationSave = async (event) => {''',
    "push handlers"
)

replace_once(
    '''          ) : activeSection === "notifications" ? (
            <section className="settings-card notification-settings-card">''',
    '''          ) : activeSection === "notifications" ? (
            <>
            <section className="settings-card notification-settings-card">''',
    "notification fragment opening"
)

replace_once(
    '''            </section>
          ) : activeSection === "security" ? (''',
    '''            </section>

            <section className="settings-card phone-push-card">
              <div className="settings-card-header">
                <div>
                  <span className="settings-section-label">
                    DEVICE NOTIFICATIONS
                  </span>
                  <h3>Phone Notifications</h3>
                  <p>
                    Receive UpTrend alerts in your phone notification
                    tray, including when the app is not open.
                  </p>
                </div>
              </div>

              {!pushSupported ? (
                <div className="settings-note">
                  <span>i</span>
                  <p>
                    Phone notifications are not supported in this browser
                    or browsing context. Use a supported browser over HTTPS
                    and install UpTrend if required by your device.
                  </p>
                </div>
              ) : (
                <>
                  <div className="phone-push-status">
                    <strong>Browser permission:</strong>{" "}
                    {pushPermission === "granted"
                      ? "Allowed"
                      : pushPermission === "denied"
                        ? "Blocked"
                        : "Not yet requested"}
                  </div>

                  {pushPermission === "denied" && (
                    <div className="settings-note">
                      <span>i</span>
                      <p>
                        Notifications are blocked by your browser or phone
                        settings. Allow notifications in your browser's
                        site settings, then return here.
                      </p>
                    </div>
                  )}

                  <button
                    type="button"
                    className="settings-save-button phone-push-enable"
                    onClick={handleEnablePhoneNotifications}
                    disabled={
                      pushSaving ||
                      pushLoading ||
                      pushPermission === "denied"
                    }
                  >
                    {pushSaving
                      ? "Please wait..."
                      : pushPermission === "granted"
                        ? "Enable on this device"
                        : "Allow phone notifications"}
                  </button>
                </>
              )}

              {pushLoading ? (
                <div className="settings-note">
                  <span>i</span>
                  <p>Loading registered devices...</p>
                </div>
              ) : (
                <div className="phone-push-device-list">
                  <h4>Registered devices</h4>

                  {pushDevices.length === 0 ? (
                    <p className="phone-push-empty">
                      No devices are currently registered.
                    </p>
                  ) : (
                    pushDevices.map((device) => (
                      <div className="phone-push-device" key={device.id}>
                        <div>
                          <strong>
                            {device.device_label || "UpTrend device"}
                          </strong>
                          <span>
                            {device.id === currentPushDeviceId
                              ? "This device"
                              : "Other device"}
                            {" · "}
                            {device.enabled ? "Enabled" : "Disabled"}
                          </span>
                        </div>

                        <button
                          type="button"
                          className="phone-push-disconnect"
                          disabled={pushSaving}
                          onClick={() =>
                            handleDisconnectPushDevice(device)
                          }
                        >
                          Disconnect
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {pushError && (
                <div className="settings-form-error">
                  {pushError}
                </div>
              )}

              {pushMessage && (
                <div className="settings-form-success">
                  {pushMessage}
                </div>
              )}

              <p className="phone-push-privacy">
                Phone notifications use general alert wording.
                Detailed business information remains inside UpTrend.
                Smart Alerts preferences are managed separately above.
              </p>
            </section>
            </>
          ) : activeSection === "security" ? (''',
    "phone notification card"
)

p.write_text(s)
print("SUCCESS: Phone Notifications added to Settings.jsx")
