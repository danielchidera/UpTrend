import "./Settings.css";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "../context/ThemeContext";
import BackupCenter from "./BackupCenter";
import { supabase } from "../lib/supabase";
import {
  isPushSupported,
  loadPushDevices,
  enablePushOnThisDevice,
  disconnectPushDevice,
} from "../lib/pushNotifications";
import {
  createPinRecord,
  saveAppLock,
  loadAppLock,
  verifyPin,
  removeAppLock,
  registerAppLockDevice,
} from "../lib/appLock";

function Settings({
  subscription,
  onLogout,
  userId,
  onBranchesChanged,
}) {
  const {
    themeMode,
    effectiveTheme,
    setThemeMode,
  } = useTheme();

  const [activeSection, setActiveSection] =
    useState("appearance");

  const [profileForm, setProfileForm] = useState({
    name: "",
    username: "",
    email: "",
  });

  const [profileLoading, setProfileLoading] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState("");
  const [profileError, setProfileError] = useState("");

  // Branch management
  const [branches, setBranches] = useState([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchSaving, setBranchSaving] = useState(false);
  const [editingBranchId, setEditingBranchId] = useState(null);
  const [branchError, setBranchError] = useState("");
  const [branchMessage, setBranchMessage] = useState("");
  const [branchForm, setBranchForm] = useState({
    name: "", code: "", address: "", phone: "",
  });

  const loadBranches = async () => {
    if (!userId) {
      setBranches([]);
      return;
    }

    setBranchesLoading(true);
    setBranchError("");

    const { data, error } = await supabase
      .from("uptrend_branches")
      .select("id,name,code,address,phone,is_default,is_active,created_at")
      .eq("user_id", userId)
      .order("is_default", { ascending: false })
      .order("name", { ascending: true });

    if (error) {
      setBranchError(error.message || "Unable to load branches.");
      setBranches([]);
    } else {
      setBranches(data || []);
    }

    setBranchesLoading(false);
  };

  useEffect(() => {
    loadBranches();
  }, [userId]);

  const refreshBranchesAndApp = async () => {
    await loadBranches();
    if (onBranchesChanged) await onBranchesChanged();
  };

  const handleEditBranch = (branch) => {
    setEditingBranchId(branch.id);
    setBranchForm({
      name: branch.name || "",
      code: branch.code || "",
      address: branch.address || "",
      phone: branch.phone || "",
    });
    setBranchError("");
    setBranchMessage("");
  };

  const handleSaveBranch = async (event) => {
    event.preventDefault();
    const name = branchForm.name.trim();
    if (!userId || !editingBranchId || !name) {
      setBranchError("Enter a branch name before saving.");
      return;
    }
    setBranchSaving(true);
    setBranchError("");
    setBranchMessage("");
    const { error } = await supabase
      .from("uptrend_branches")
      .update({
        name,
        code: branchForm.code.trim() || null,
        address: branchForm.address.trim() || null,
        phone: branchForm.phone.trim() || null,
      })
      .eq("id", editingBranchId)
      .eq("user_id", userId);
    if (error) {
      setBranchError(error.message || "Unable to update branch.");
    } else {
      setEditingBranchId(null);
      setBranchForm({ name: "", code: "", address: "", phone: "" });
      setBranchMessage("Branch details updated.");
      await refreshBranchesAndApp();
    }
    setBranchSaving(false);
  };

  const handleSetDefaultBranch = async (branch) => {
    if (!userId || !branch?.id || !branch.is_active || branch.is_default) return;
    if (!window.confirm(`Set ${branch.name} as your default branch?`)) return;
    setBranchSaving(true);
    setBranchError("");
    setBranchMessage("");
    // Clear the existing default first, then set the chosen active branch.
    const clearResult = await supabase
      .from("uptrend_branches")
      .update({ is_default: false })
      .eq("user_id", userId)
      .eq("is_default", true);
    if (clearResult.error) {
      setBranchError(clearResult.error.message || "Could not change the default branch.");
      setBranchSaving(false);
      return;
    }
    const setResult = await supabase
      .from("uptrend_branches")
      .update({ is_default: true })
      .eq("id", branch.id)
      .eq("user_id", userId)
      .eq("is_active", true);
    if (setResult.error) {
      setBranchError(setResult.error.message || "Could not set the selected default branch. Please refresh and try again.");
    } else {
      setBranchMessage(`${branch.name} is now your default branch.`);
      await refreshBranchesAndApp();
    }
    setBranchSaving(false);
  };

  const handleToggleBranch = async (branch) => {
    if (!userId || !branch?.id) return;
    if (branch.is_default && branch.is_active) {
      setBranchError("Choose another default branch before deactivating this one.");
      return;
    }
    const nextActive = !branch.is_active;
    if (!window.confirm(`${nextActive ? "Reactivate" : "Deactivate"} ${branch.name}?`)) return;
    setBranchSaving(true);
    setBranchError("");
    setBranchMessage("");
    const { error } = await supabase
      .from("uptrend_branches")
      .update({ is_active: nextActive })
      .eq("id", branch.id)
      .eq("user_id", userId);
    if (error) {
      setBranchError(error.message || "Unable to update branch status.");
    } else {
      setBranchMessage(`${branch.name} ${nextActive ? "reactivated" : "deactivated"}.`);
      await refreshBranchesAndApp();
    }
    setBranchSaving(false);
  };

  const handleDeleteBranch = async (branch) => {
    if (!userId || !branch?.id) return;
    if (branch.is_default) {
      setBranchError("Set another branch as default before deleting this branch.");
      return;
    }
    if (!window.confirm(`Permanently delete ${branch.name}? This is only possible if no business records depend on it.`)) return;
    setBranchSaving(true);
    setBranchError("");
    setBranchMessage("");
    const { error } = await supabase
      .from("uptrend_branches")
      .delete()
      .eq("id", branch.id)
      .eq("user_id", userId)
      .eq("is_default", false);
    if (error) {
      const message = /foreign key|referenced|violates/i.test(error.message || "")
        ? "This branch still has business records linked to it. Deactivate it instead; its history will be preserved."
        : (error.message || "Unable to delete branch.");
      setBranchError(message);
    } else {
      setBranchMessage(`${branch.name} deleted.`);
      await refreshBranchesAndApp();
    }
    setBranchSaving(false);
  };

  const handleCreateBranch = async (event) => {
    event.preventDefault();

    const name = branchForm.name.trim();
    const code = branchForm.code.trim();

    if (!userId || !name) {
      setBranchError("Please enter a branch name.");
      return;
    }

    setBranchSaving(true);
    setBranchError("");
    setBranchMessage("");

    const { error } = await supabase
      .from("uptrend_branches")
      .insert({
        user_id: userId,
        name,
        code: code || null,
        address: branchForm.address.trim() || null,
        phone: branchForm.phone.trim() || null,
        is_default: branches.length === 0,
        is_active: true,
      });

    if (error) {
      setBranchError(error.message || "Unable to create branch.");
    } else {
      setBranchForm({ name: "", code: "", address: "", phone: "" });
      setBranchMessage(
        branches.length === 0
          ? "Branch created and set as your default branch."
          : "Branch created successfully."
      );
      await loadBranches();
      if (onBranchesChanged) {
        await onBranchesChanged();
      }
    }

    setBranchSaving(false);
  };

const [appLockSettings, setAppLockSettings] = useState(null);
const [appLockPin, setAppLockPin] = useState("");
const [confirmAppLockPin, setConfirmAppLockPin] = useState("");
const [appLockMessage, setAppLockMessage] = useState("");
const [appLockError, setAppLockError] = useState("");
const [appLockSaving, setAppLockSaving] = useState(false);
const [appLockDelay, setAppLockDelay] = useState("30000");
const [passkeyLoading, setPasskeyLoading] = useState(false);
const [passkeyMessage, setPasskeyMessage] = useState("");
const [passkeyError, setPasskeyError] = useState("");
const [registeredPasskeys, setRegisteredPasskeys] = useState([]);
const [appBiometricLoading, setAppBiometricLoading] = useState(false);
const [appBiometricMessage, setAppBiometricMessage] = useState("");
const [appBiometricError, setAppBiometricError] = useState("");
const [appLockDevices, setAppLockDevices] = useState([]);


useEffect(() => {
  if (!userId) return;
  const settings = loadAppLock(userId);
  setAppLockSettings(settings);
  setAppLockDelay(String(settings?.backgroundLockDelayMs ?? 30000));
}, [userId]);

useEffect(() => {
  let cancelled = false;

  const loadAppLockDevices = async () => {
    if (!userId) {
      setAppLockDevices([]);
      return;
    }

    try {
      const { data, error } = await supabase.functions.invoke(
        "app-lock-register",
        { body: { action: "list" } }
      );

      if (error) throw error;
      if (!data?.success) {
        throw new Error(data?.error || "Could not load App Lock devices.");
      }

      if (!cancelled) setAppLockDevices(data.devices || []);
    } catch (error) {
      if (!cancelled) {
        setAppBiometricError(error.message || "Could not load registered devices.");
      }
    }
  };

  loadAppLockDevices();
  window.addEventListener("uptrend:app-lock-biometric-changed", loadAppLockDevices);

  return () => {
    cancelled = true;
    window.removeEventListener("uptrend:app-lock-biometric-changed", loadAppLockDevices);
  };
}, [userId]);

useEffect(() => {
  let cancelled = false;

  const loadRegisteredPasskeys = async () => {
    if (!userId) {
      setRegisteredPasskeys([]);
      return;
    }

    try {
      const { data, error } = await supabase.auth.passkey.list();

      if (error) throw error;

      if (!cancelled) {
        setRegisteredPasskeys(data || []);
      }
    } catch (error) {
      if (!cancelled) {
        setPasskeyError(
          error.message || "Could not load registered passkeys."
        );
      }
    }
  };

  loadRegisteredPasskeys();

  return () => {
    cancelled = true;
  };
}, [userId]);


  const [accountEmail, setAccountEmail] = useState("");
  const [accountLoading, setAccountLoading] = useState(false);
const handleEnableAppLock = async () => {
  setAppLockError("");
  setAppLockMessage("");

  if (!userId) {
    setAppLockError("Please sign in again.");
    return;
  }

  if (!/^\d{4}$/.test(appLockPin)) {
    setAppLockError("Enter a four-digit PIN.");
    return;
  }

  if (appLockPin !== confirmAppLockPin) {
    setAppLockError("Your PINs do not match.");
    return;
  }

  try {
    setAppLockSaving(true);

    const pinRecord = await createPinRecord(appLockPin);

    const settings = {
      ...pinRecord,
      enabled: true,
    };

    saveAppLock(userId, settings);
    localStorage.setItem(
      `uptrend_app_lock_last_active_${userId}`,
      String(Date.now())
    );

    setAppLockSettings(settings);
    setAppLockPin("");
    setConfirmAppLockPin("");
    setAppLockMessage("App Lock has been enabled successfully.");
    window.dispatchEvent(
      new CustomEvent("uptrend:app-lock-settings-changed")
    );
  } catch (error) {
    setAppLockError(error.message || "Could not enable App Lock.");
  } finally {
    setAppLockSaving(false);
  }
};

const handleAppLockDelayChange = (value) => {
  setAppLockDelay(value);

  if (!userId || !appLockSettings?.enabled) return;

  const updated = {
    ...appLockSettings,
    backgroundLockDelayMs: Number(value),
  };

  saveAppLock(userId, updated);
  setAppLockSettings(updated);

  window.dispatchEvent(
    new CustomEvent("uptrend:app-lock-settings-changed")
  );
};

const handleDisableAppLock = async () => {
  setAppLockError("");
  setAppLockMessage("");

  if (!appLockSettings || !userId) return;

  try {
    setAppLockSaving(true);

    const isValid = await verifyPin(appLockPin, appLockSettings);

    if (!isValid) {
      setAppLockError("Incorrect PIN. App Lock remains enabled.");
      return;
    }

    removeAppLock(userId);
    localStorage.removeItem(
      `uptrend_app_lock_last_active_${userId}`
    );

    setAppLockSettings(null);
    window.dispatchEvent(
      new CustomEvent("uptrend:app-lock-settings-changed")
    );
    setAppLockPin("");
    setAppLockMessage("App Lock has been disabled.");
  } catch {
    setAppLockError("Could not update App Lock settings.");
  } finally {
    setAppLockSaving(false);
  }
};


  const handleRegisterAppBiometric = async () => {
  setAppBiometricError("");
  setAppBiometricMessage("");

  if (!userId) {
    setAppBiometricError("Please sign in again.");
    return;
  }

  try {
    setAppBiometricLoading(true);

    await registerAppLockDevice(supabase, "UpTrend App Lock Device");

    setAppBiometricMessage(
      "App Lock biometric device registered successfully."
    );
    const { data: deviceData, error: deviceError } =
      await supabase.functions.invoke(
        "app-lock-register",
        { body: { action: "list" } }
      );

    if (deviceError) throw deviceError;
    setAppLockDevices(deviceData?.devices || []);
    window.dispatchEvent(
      new CustomEvent("uptrend:app-lock-biometric-changed")
    );
  } catch (error) {
    setAppBiometricError(
      error.message || "Could not register this device."
    );
  } finally {
    setAppBiometricLoading(false);
  }
};

  const handleRegisterPasskey = async () => {
  setPasskeyError("");
  setPasskeyMessage("");

  try {
    setPasskeyLoading(true);

    const { data, error } =
      await supabase.auth.registerPasskey();

    if (error) throw error;

    setPasskeyMessage(
      `Passkey registered successfully${data?.friendly_name ? `: ${data.friendly_name}` : "."}`
    );

    const { data: passkeys, error: listError } =
      await supabase.auth.passkey.list();

    if (listError) throw listError;

    setRegisteredPasskeys(passkeys || []);
  } catch (error) {
    setPasskeyError(
      error.message || "Could not register your passkey."
    );
  } finally {
    setPasskeyLoading(false);
  }
};



  const handleRenamePasskey = async (passkey) => {
    const friendlyName = window.prompt(
      "Enter a new name for this device:",
      passkey.friendly_name || "My device"
    );

    if (friendlyName === null) return;

    const name = friendlyName.trim();

    if (!name || name.length > 120) {
      setPasskeyError("Enter a device name between 1 and 120 characters.");
      return;
    }

    try {
      setPasskeyLoading(true);
      setPasskeyError("");
      setPasskeyMessage("");

      const { error } = await supabase.auth.passkey.update({
        passkeyId: passkey.id,
        friendlyName: name,
      });

      if (error) throw error;

      const { data, error: listError } =
        await supabase.auth.passkey.list();

      if (listError) throw listError;

      setRegisteredPasskeys(data || []);
      setPasskeyMessage("Device name updated successfully.");
    } catch (error) {
      setPasskeyError(error.message || "Could not rename this device.");
    } finally {
      setPasskeyLoading(false);
    }
  };

  const handleDeletePasskey = async (passkey) => {
    const confirmed = window.confirm(
      `Remove the passkey "${passkey.friendly_name || "This device"}"?`
    );

    if (!confirmed) return;

    try {
      setPasskeyLoading(true);
      setPasskeyError("");
      setPasskeyMessage("");

      const { error } = await supabase.auth.passkey.delete({
        passkeyId: passkey.id,
      });

      if (error) throw error;

      const { data, error: listError } =
        await supabase.auth.passkey.list();

      if (listError) throw listError;

      setRegisteredPasskeys(data || []);
      setPasskeyMessage("Passkey removed successfully.");
    } catch (error) {
      setPasskeyError(error.message || "Could not remove this passkey.");
    } finally {
      setPasskeyLoading(false);
    }
  };

  const [notificationPreferences, setNotificationPreferences] =
    useState({
      enabled: true,
      inventory: true,
      payments: true,
      salesExpenses: true,
      targets: true,
      highExpense: true,
      highExpenseThreshold: 50000,
      dailySpendingWarning: true,
      dailySpendingLimit: true,
      dailyExpenseLimit: 100000,
      recurringDue: true,
      recurringOverdue: true,
      unusualSpending: true,
      expenseChanges: true,
    });

  const [notificationLoading, setNotificationLoading] =
    useState(false);

  const [notificationSaving, setNotificationSaving] =
    useState(false);

  const [notificationMessage, setNotificationMessage] =
    useState("");

  const [notificationError, setNotificationError] =
    useState("");

  const [pushSupported, setPushSupported] = useState(false);
  const [pushPermission, setPushPermission] = useState("default");
  const [pushLoading, setPushLoading] = useState(false);
  const [pushSaving, setPushSaving] = useState(false);
  const [pushDevices, setPushDevices] = useState([]);
  const [currentPushDeviceId, setCurrentPushDeviceId] = useState(null);
  const [pushMessage, setPushMessage] = useState("");
  const [pushError, setPushError] = useState("");

  const [securityForm, setSecurityForm] =
    useState({
      newPassword: "",
      confirmPassword: "",
    });

  const [securitySaving, setSecuritySaving] =
    useState(false);

  const [securityMessage, setSecurityMessage] =
    useState("");

  const [securityError, setSecurityError] =
    useState("");

  const [showNewPassword, setShowNewPassword] =
    useState(false);

  const [showConfirmPassword, setShowConfirmPassword] =
    useState(false);

  const previousSettingsSection = useRef(activeSection);

  useEffect(() => {
    if (previousSettingsSection.current === activeSection) return;
    previousSettingsSection.current = activeSection;

    const guides = {
      appearance: [
        { target: ".theme-options", title: "Choose Your Theme", text: "Select Dark, Light or Scheduled mode. Your selection is applied automatically across UpTrend." },
        { target: ".theme-option:nth-child(1)", title: "Dark Mode", text: "Choose Dark to keep the UpTrend interface in dark mode at all times." },
        { target: ".theme-option:nth-child(2)", title: "Light Mode", text: "Choose Light to use a bright interface at all times." },
        { target: ".theme-option:nth-child(3)", title: "Scheduled Mode", text: "Scheduled mode automatically uses Light from 6:00 AM to 6:00 PM and Dark from 6:00 PM to 6:00 AM." },
        { target: ".current-theme", title: "Current Appearance", text: "This indicator shows the theme currently being applied." },
        { target: ".schedule-preview", title: "Automatic Theme Schedule", text: "Review the scheduled switch times. The schedule is fixed at 6:00 AM and 6:00 PM." },
        { target: ".settings-note", title: "Saved Automatically", text: "Your appearance preference is saved automatically and remains after refreshing UpTrend." }
      ],
      profile: [
        { target: ".settings-card-header", title: "Personal Information", text: "Manage the name and username connected to your UpTrend account." },
        { target: ".settings-profile-fields label:nth-child(1)", title: "Your Name", text: "Enter the name you want associated with your UpTrend profile." },
        { target: ".settings-profile-fields label:nth-child(2)", title: "Username", text: "Enter or update your account username." },
        { target: ".settings-profile-fields label:nth-child(3)", title: "Email Address", text: "Your account email is displayed here but cannot be edited from this form." },
        { target: ".settings-save-button", title: "Save Profile Changes", text: "Click Save Changes to update your name and username. Both fields are required." },
        { target: ".settings-form-error", title: "Profile Errors", text: "Validation or account errors appear here. Correct the issue before trying to save again." },
        { target: ".settings-form-success", title: "Profile Updated", text: "A success message appears here when your profile update is completed." }
      ],
      account: [
        { target: ".account-details-card", title: "Signed-in Account", text: "This card displays the email address currently signed in to UpTrend." },
        { target: ".account-detail-copy", title: "Account Email", text: "Check this email to confirm which account is currently active on this device." },
        { target: ".account-access-row", title: "Account Access", text: "This section contains the logout action for your current UpTrend session." },
        { target: ".settings-logout-button", title: "Log Out", text: "Use this button to sign out of UpTrend on this device. Make sure your work is saved before logging out." }
      ],
      notifications: [
        { target: ".notification-preference-list", title: "Smart Alerts", text: "Choose which business events UpTrend should bring to your attention. Change the switches and save your preferences." },
        { target: ".notification-preference.master", title: "Master Smart Alerts Switch", text: "Turn this off to disable the business alert preferences below. Turn it on to enable the individual alert controls." },
        { target: ".notification-preference:nth-child(2)", title: "Inventory Alerts", text: "Control alerts about stock, low stock and stock received." },
        { target: ".notification-preference:nth-child(3)", title: "Payment Alerts", text: "Control supplier and customer credit payment alerts." },
        { target: ".notification-preference:nth-child(4)", title: "Sales and Expenses Alerts", text: "Control alerts about revenue, profit, margin and expenses." },
        { target: ".notification-preference:nth-child(5)", title: "Business Target Alerts", text: "Control alerts relating to revenue, profit, units and expense limits." },
        { target: ".settings-save-button", title: "Save Notification Preferences", text: "Save your selected alert preferences. UpTrend confirms when they have been saved successfully." }
      ],
      security: [
        { target: ".security-status-card", title: "Password Protection", text: "This card confirms that your UpTrend account is protected by its authentication password." },
        { target: ".security-app-lock-card", title: "App Lock", text: "Create a four-digit PIN to protect UpTrend when you step away. App Lock automatically locks after 30 minutes of inactivity." },
        { target: ".security-password-card", title: "Change Your Password", text: "Use this section to replace your current account password. Choose a strong password with at least eight characters." },
        { target: ".security-password-fields", title: "Password Fields", text: "Enter your new password, then enter it again to confirm. Both entries must match." },
        { target: ".security-password-input:nth-of-type(1)", title: "New Password", text: "Enter the new password you want to use. It must contain at least eight characters." },
        { target: ".security-password-input:nth-of-type(2)", title: "Confirm Password", text: "Re-enter the new password exactly as entered above." },
        { target: ".security-password-toggle", title: "Show or Hide Password", text: "Use Show to reveal the password while checking it, or Hide to conceal it again." },
        { target: ".settings-save-button", title: "Update Password", text: "Click Update Password to submit the change. UpTrend checks that both fields are filled, contain at least eight characters and match." }
      ],
      backups: [
        { target: ".backup-center-hero", title: "UpTrend Backup Center", text: "Welcome to Backup Center. This area helps protect your business data by creating downloadable backup files and restoring data from a previously saved UpTrend backup." },
        { target: ".backup-center-status", title: "Last Backup", text: "This shows the date and time of the latest backup recorded in the backup history on this device. If no backup has been created, it displays No backup yet." },
        { target: ".backup-center-actions", title: "Backup and Restore Actions", text: "There are two main actions here: create a backup of your current business data or restore data from a previously downloaded backup file." },
        { target: ".backup-action-card:nth-child(1)", title: "Create a Backup", text: "This creates a full UpTrend JSON backup containing your current products, sales, expenses and finance data." },
        { target: ".backup-primary-button", title: "Backup Now", text: "Click Backup Now to create and download your backup file. Keep the downloaded JSON file somewhere safe so you can use it later if needed." },
        { target: ".backup-action-card:nth-child(2)", title: "Restore a Backup", text: "Use this option to select a previously downloaded UpTrend JSON backup file. UpTrend asks for confirmation before replacing the current data." },
        { target: ".backup-secondary-button", title: "Select Restore File", text: "Click Restore and choose a valid UpTrend JSON backup file. Confirm only when you are certain you want to replace the current business data on this device. A successful restore reloads UpTrend." },
        { target: ".backup-included", title: "What Is Protected", text: "The current backup file includes four data groups: Products and inventory, Sales records, Expenses and Finance data. Other account information and business records are not included in this backup implementation." },
        { target: ".backup-data-grid", title: "Included Data Categories", text: "These four items identify the data groups saved in the backup file: products and inventory, sales, expenses and finance." },
        { target: ".backup-warning", title: "Important Restore Warning", text: "Restoring a backup replaces the current business data on this device. Keep backup files somewhere safe and make sure you select the correct file before confirming restoration." },
        { target: ".backup-history", title: "Recent Backup History", text: "This section appears after backups have been created. It lists recent backup dates and times. UpTrend keeps up to ten backup history entries on this device." },
        { target: ".backup-history-item", title: "Individual Backup Record", text: "Each entry identifies a full UpTrend backup and shows when it was created. The history records the backup event; the downloaded JSON file itself should be kept separately." }
      ]
    };

    const steps = guides[activeSection];
    if (!steps) return;

    window.dispatchEvent(new CustomEvent("uptrend:open-context-tour", {
      detail: {
        page: "settings",
        context: "settings-" + activeSection,
        steps
      }
    }));
  }, [activeSection]);

  const themes = [
    {
      id: "dark",
      icon: "☾",
      title: "Dark",
      description:
        "Keep UpTrend in dark mode at all times.",
    },
    {
      id: "light",
      icon: "☀",
      title: "Light",
      description:
        "Use a bright light interface at all times.",
    },
    {
      id: "scheduled",
      icon: "◐",
      title: "Scheduled",
      description:
        "Light from 6:00 AM to 6:00 PM, then dark.",
    },
  ];

  const handleLogout = () => {
    if (typeof onLogout === "function") {
      onLogout();
    }
  };

  const handleSecurityPasswordChange = async () => {
    setSecurityError("");
    setSecurityMessage("");

    const newPassword =
      securityForm.newPassword.trim();

    const confirmPassword =
      securityForm.confirmPassword.trim();

    if (!newPassword || !confirmPassword) {
      setSecurityError(
        "Please enter and confirm your new password."
      );
      return;
    }

    if (newPassword.length < 8) {
      setSecurityError(
        "Your password must be at least 8 characters."
      );
      return;
    }

    if (newPassword !== confirmPassword) {
      setSecurityError(
        "Your passwords do not match."
      );
      return;
    }

    setSecuritySaving(true);

    const { error } =
      await supabase.auth.updateUser({
        password: newPassword,
      });

    if (error) {
      setSecurityError(
        error.message ||
          "Unable to update your password."
      );
      setSecuritySaving(false);
      return;
    }

    setSecurityForm({
      newPassword: "",
      confirmPassword: "",
    });

    setSecurityMessage(
      "Your password has been updated successfully."
    );

    setSecuritySaving(false);
  };

  useEffect(() => {
    if (activeSection !== "profile") {
      return;
    }

    let cancelled = false;

    const loadProfile = async () => {
      setProfileLoading(true);
      setProfileError("");
      setProfileMessage("");

      const { data, error } = await supabase.auth.getUser();

      if (cancelled) {
        return;
      }

      if (error) {
        setProfileError(error.message);
        setProfileLoading(false);
        return;
      }

      const user = data?.user;

      setProfileForm({
        name: user?.user_metadata?.name || "",
        username: user?.user_metadata?.username || "",
        email: user?.email || "",
      });

      setProfileLoading(false);
    };

    loadProfile();

    return () => {
      cancelled = true;
    };
  }, [activeSection]);

  useEffect(() => {
    if (activeSection !== "account") {
      return;
    }

    let cancelled = false;

    const loadAccount = async () => {
      setAccountLoading(true);

      const { data, error } = await supabase.auth.getUser();

      if (cancelled) {
        return;
      }

      if (!error) {
        setAccountEmail(data?.user?.email || "");
      }

      setAccountLoading(false);
    };

    loadAccount();

    return () => {
      cancelled = true;
    };
  }, [activeSection]);

  useEffect(() => {
    if (activeSection !== "notifications") {
      return;
    }

    let cancelled = false;

    const loadNotificationPreferences = async () => {
      setNotificationLoading(true);
      setNotificationError("");
      setNotificationMessage("");

      const { data, error } =
        await supabase.auth.getUser();

      if (cancelled) {
        return;
      }

      if (error) {
        setNotificationError(error.message);
        setNotificationLoading(false);
        return;
      }

      const preferences =
        data?.user?.user_metadata?.notification_preferences || {};

      setNotificationPreferences({
        enabled:
          preferences.enabled !== false,
        inventory:
          preferences.inventory !== false,
        payments:
          preferences.payments !== false,
        salesExpenses:
          preferences.salesExpenses !== false,
        targets:
          preferences.targets !== false,
        highExpense:
          preferences.highExpense !== false,
        highExpenseThreshold:
          Number(preferences.highExpenseThreshold) > 0
            ? Number(preferences.highExpenseThreshold)
            : 50000,
        dailySpendingWarning:
          preferences.dailySpendingWarning !== false,
        dailySpendingLimit:
          preferences.dailySpendingLimit !== false,
        dailyExpenseLimit:
          Number(preferences.dailyExpenseLimit) > 0
            ? Number(preferences.dailyExpenseLimit)
            : 100000,
        recurringDue:
          preferences.recurringDue !== false,
        recurringOverdue:
          preferences.recurringOverdue !== false,
        unusualSpending:
          preferences.unusualSpending !== false,
        expenseChanges:
          preferences.expenseChanges !== false,
      });

      setNotificationLoading(false);
    };

    loadNotificationPreferences();

    return () => {
      cancelled = true;
    };
  }, [activeSection]);

  useEffect(() => {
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

  const handleNotificationSave = async (event) => {
    event.preventDefault();

    setNotificationSaving(true);
    setNotificationError("");
    setNotificationMessage("");

    const highExpenseThreshold = Number(notificationPreferences.highExpenseThreshold);
    const dailyExpenseLimit = Number(notificationPreferences.dailyExpenseLimit);

    if (
      notificationPreferences.highExpense &&
      (!Number.isFinite(highExpenseThreshold) || highExpenseThreshold <= 0)
    ) {
      setNotificationError("Enter a valid high-value expense threshold greater than zero.");
      setNotificationSaving(false);
      return;
    }

    if (
      (notificationPreferences.dailySpendingWarning || notificationPreferences.dailySpendingLimit) &&
      (!Number.isFinite(dailyExpenseLimit) || dailyExpenseLimit <= 0)
    ) {
      setNotificationError("Enter a valid daily spending limit greater than zero.");
      setNotificationSaving(false);
      return;
    }

    const preferencesToSave = {
      ...notificationPreferences,
      highExpenseThreshold,
      dailyExpenseLimit,
    };

    try {
      const { data, error } = await supabase.auth.updateUser({
        data: {
          notification_preferences: preferencesToSave,
        },
      });

      if (error) throw error;

      // Keep the visible form in sync with the values confirmed by Supabase.
      setNotificationPreferences(preferencesToSave);
      setNotificationMessage("Notification preferences saved successfully.");
      window.dispatchEvent(
        new CustomEvent("uptrend:notification-settings-changed")
      );
    } catch (error) {
      setNotificationError(
        error?.message || "Could not save notification preferences. Please try again."
      );
    } finally {
      setNotificationSaving(false);
    }
  };

  const handleProfileSave = async (event) => {
    event.preventDefault();

    setProfileMessage("");
    setProfileError("");

    const name = profileForm.name.trim();
    const username = profileForm.username.trim();

    if (!name || !username) {
      setProfileError("Name and username are required.");
      return;
    }

    setProfileSaving(true);

    const { error } = await supabase.auth.updateUser({
      data: {
        name,
        username,
      },
    });

    if (error) {
      setProfileError(error.message);
    } else {
      setProfileMessage("Profile updated successfully.");
    }

    setProfileSaving(false);
  };

  return (
    <div className="settings-page">

      {/* =====================================================
          INTRO
      ===================================================== */}

      <div className="settings-intro">
        <div>
          <span className="settings-eyebrow">
            SETTINGS
          </span>

          <h2>Make UpTrend yours.</h2>

          <p>
            Manage how UpTrend looks and behaves.
            More account and business settings will
            be added here as the platform grows.
          </p>
        </div>
      </div>

      {/* =====================================================
          SETTINGS LAYOUT
      ===================================================== */}

      <div className="settings-layout">

        {/* ===================================================
            SETTINGS NAVIGATION
        =================================================== */}

        <aside className="settings-navigation">

          <button
            className={`settings-nav-item ${
              activeSection === "appearance"
                ? "active"
                : ""
            }`}
            type="button"
            onClick={() =>
              setActiveSection("appearance")
            }
          >
            <span>◐</span>

            <div>
              <strong>Appearance</strong>

              <small>
                Theme and display
              </small>
            </div>
          </button>

          <button
            className={`settings-nav-item ${
              activeSection === "profile"
                ? "active"
                : ""
            }`}
            type="button"
            onClick={() =>
              setActiveSection("profile")
            }
          >
            <span>◎</span>

            <div>
              <strong>Profile</strong>

              <small>
                Personal information
              </small>
            </div>
          </button>

          <button
            className={`settings-nav-item ${
              activeSection === "account"
                ? "active"
                : ""
            }`}
            type="button"
            onClick={() =>
              setActiveSection("account")
            }
          >
            <span>⚙</span>

            <div>
              <strong>Account</strong>

              <small>
                Account settings
              </small>
            </div>
          </button>

          <button
            className={`settings-nav-item ${
              activeSection === "notifications"
                ? "active"
                : ""
            }`}
            type="button"
            onClick={() =>
              setActiveSection("notifications")
            }
          >
            <span>♢</span>

            <div>
              <strong>Notifications</strong>

              <small>
                Alerts and preferences
              </small>
            </div>
          </button>

          <button
            className={`settings-nav-item ${
              activeSection === "security"
                ? "active"
                : ""
            }`}
            type="button"
            onClick={() =>
              setActiveSection("security")
            }
          >
            <span>◇</span>

            <div>
              <strong>Security</strong>

              <small>
                Password and account security
              </small>
            </div>
          </button>

          <button
            className={`settings-nav-item ${
              activeSection === "branches" ? "active" : ""
            }`}
            type="button"
            onClick={() => setActiveSection("branches")}
          >
            <span>⌂</span>
            <div>
              <strong>Branches</strong>
              <small>Manage business locations</small>
            </div>
          </button>

          <button
            className={`settings-nav-item settings-backup-nav ${
              activeSection === "backups"
                ? "active"
                : ""
            }`}
            type="button"
            onClick={() =>
              setActiveSection("backups")
            }
          >
            <span>💾</span>

            <div>
              <strong>Backups</strong>

              <small>
                Business data protection
              </small>
            </div>
          </button>

        </aside>

        {/* ===================================================
            SETTINGS CONTENT
        =================================================== */}

        <main className="settings-content">

          {activeSection === "backups" ? (
            <BackupCenter
              subscription={subscription}
            />
          ) : activeSection === "branches" ? (
            <section className="settings-card branch-management">
              <div className="settings-card-header">
                <div>
                  <span className="settings-section-label">BUSINESS</span>
                  <h3>Branch management</h3>
                  <p>
                    Create and manage the different locations
                    belonging to your business.
                  </p>
                </div>
              </div>

              <form className="branch-create-form" onSubmit={editingBranchId ? handleSaveBranch : handleCreateBranch}>
                <h4>{editingBranchId ? "Edit branch details" : "Add a new branch"}</h4>

                <div className="branch-form-grid">
                  <label>
                    <span>Branch name *</span>
                    <input
                      type="text"
                      value={branchForm.name}
                      onChange={(event) => setBranchForm((current) => ({
                        ...current, name: event.target.value,
                      }))}
                      placeholder="e.g. Ikeja Branch"
                      required
                    />
                  </label>

                  <label>
                    <span>Branch code</span>
                    <input
                      type="text"
                      value={branchForm.code}
                      onChange={(event) => setBranchForm((current) => ({
                        ...current, code: event.target.value,
                      }))}
                      placeholder="e.g. IKJ001"
                    />
                  </label>

                  <label>
                    <span>Address</span>
                    <input
                      type="text"
                      value={branchForm.address}
                      onChange={(event) => setBranchForm((current) => ({
                        ...current, address: event.target.value,
                      }))}
                      placeholder="Branch address"
                    />
                  </label>

                  <label>
                    <span>Phone number</span>
                    <input
                      type="tel"
                      value={branchForm.phone}
                      onChange={(event) => setBranchForm((current) => ({
                        ...current, phone: event.target.value,
                      }))}
                      placeholder="Branch phone number"
                    />
                  </label>
                </div>

                {branchError && (
                  <div className="settings-form-error">{branchError}</div>
                )}

                {branchMessage && (
                  <div className="settings-note branch-success">
                    <span>✓</span><p>{branchMessage}</p>
                  </div>
                )}

                <button
                  className="branch-submit-button"
                  type="submit"
                  disabled={branchSaving || !userId}
                >
                  {branchSaving ? "Saving..." : editingBranchId ? "Save branch" : "Create branch"}
                </button>
                {editingBranchId && (
                  <button type="button" className="branch-submit-button" disabled={branchSaving}
                    onClick={() => {
                      setEditingBranchId(null);
                      setBranchForm({ name: "", code: "", address: "", phone: "" });
                      setBranchError("");
                    }}>
                    Cancel edit
                  </button>
                )}
              </form>

              <div className="branch-list-section">
                <div className="branch-list-heading">
                  <div>
                    <h4>Your branches</h4>
                    <p>Locations registered under your account.</p>
                  </div>
                  <button
                    type="button"
                    onClick={loadBranches}
                    disabled={branchesLoading}
                  >
                    {branchesLoading ? "Refreshing..." : "Refresh"}
                  </button>
                </div>

                {branchesLoading ? (
                  <div className="settings-note">
                    <span>i</span><p>Loading your branches...</p>
                  </div>
                ) : branches.length === 0 ? (
                  <div className="settings-note">
                    <span>i</span><p>No branches have been created yet.</p>
                  </div>
                ) : (
                  <div className="branch-list">
                    {branches.map((branch) => (
                      <div className="branch-list-item" key={branch.id}>
                        <div className="branch-list-icon">⌂</div>
                        <div className="branch-list-details">
                          <strong>{branch.name}</strong>
                          <small>
                            {branch.code || "No branch code"}
                            {branch.address ? ` · ${branch.address}` : ""}
                          </small>
                          {branch.phone && <small>{branch.phone}</small>}
                        </div>
                        <div className="branch-list-status">
                          {branch.is_default && (
                            <span className="branch-default-label">Default</span>
                          )}
                          <span className={
                            branch.is_active
                              ? "branch-active-label"
                              : "branch-inactive-label"
                          }>
                            {branch.is_active ? "Active" : "Inactive"}
                          </span>
                          <div className="branch-actions" style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "8px" }}>
                            <button type="button" disabled={branchSaving} onClick={() => handleEditBranch(branch)}>Edit</button>
                            {!branch.is_default && branch.is_active && (
                              <button type="button" disabled={branchSaving} onClick={() => handleSetDefaultBranch(branch)}>Set default</button>
                            )}
                            <button type="button" disabled={branchSaving} onClick={() => handleToggleBranch(branch)}>
                              {branch.is_active ? "Deactivate" : "Reactivate"}
                            </button>
                            {!branch.is_default && (
                              <button type="button" disabled={branchSaving} onClick={() => handleDeleteBranch(branch)}>Delete</button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          ) : activeSection === "profile" ? (
            <section className="settings-card">

              <div className="settings-card-header">

                <div>

                  <span className="settings-section-label">
                    PROFILE
                  </span>

                  <h3>
                    Personal information
                  </h3>

                  <p>
                    Update the name and username
                    connected to your UpTrend account.
                  </p>

                </div>

              </div>

              {profileLoading ? (
                <div className="settings-note">

                  <span>i</span>

                  <p>
                    Loading your profile...
                  </p>

                </div>
              ) : (
                <form onSubmit={handleProfileSave}>

                  <div className="settings-profile-fields">

                    <label>
                      <span>Name</span>

                      <input
                        type="text"
                        value={profileForm.name}
                        onChange={(event) =>
                          setProfileForm((current) => ({
                            ...current,
                            name: event.target.value,
                          }))
                        }
                        placeholder="Your name"
                        autoComplete="name"
                      />
                    </label>

                    <label>
                      <span>Username</span>

                      <input
                        type="text"
                        value={profileForm.username}
                        onChange={(event) =>
                          setProfileForm((current) => ({
                            ...current,
                            username: event.target.value,
                          }))
                        }
                        placeholder="Your username"
                        autoComplete="username"
                      />
                    </label>

                    <label>
                      <span>Email</span>

                      <input
                        type="email"
                        value={profileForm.email}
                        readOnly
                        disabled
                      />
                    </label>

                  </div>

                  {profileError && (
                    <div className="settings-form-error">
                      {profileError}
                    </div>
                  )}

                  {profileMessage && (
                    <div className="settings-form-success">
                      {profileMessage}
                    </div>
                  )}

                  <button
                    type="submit"
                    className="settings-save-button"
                    disabled={profileSaving}
                  >
                    {profileSaving
                      ? "Saving..."
                      : "Save changes"}
                  </button>

                </form>
              )}

            </section>
          ) : activeSection === "notifications" ? (
            <>
            <section className="settings-card notification-settings-card">

              <div className="settings-card-header">

                <div>

                  <span className="settings-section-label">
                    NOTIFICATIONS
                  </span>

                  <h3>
                    Smart Alerts
                  </h3>

                  <p>
                    Choose which business events UpTrend
                    should bring to your attention.
                  </p>

                </div>

              </div>

              {notificationLoading ? (
                <div className="settings-note">

                  <span>i</span>

                  <p>
                    Loading notification preferences...
                  </p>

                </div>
              ) : (
                <form onSubmit={handleNotificationSave}>

                  <div className="notification-preference-list">

                    <label className="notification-preference master">

                      <div className="notification-preference-copy">

                        <strong>
                          Smart Alerts
                        </strong>

                        <span>
                          Turn UpTrend business alerts on or off.
                        </span>

                      </div>

                      <input
                        type="checkbox"
                        checked={notificationPreferences.enabled}
                        onChange={(event) =>
                          setNotificationPreferences((current) => ({
                            ...current,
                            enabled: event.target.checked,
                          }))
                        }
                      />

                      <span className="notification-toggle" />

                    </label>

                    <label
                      className={`notification-preference ${
                        !notificationPreferences.enabled
                          ? "disabled"
                          : ""
                      }`}
                    >

                      <div className="notification-preference-copy">

                        <strong>
                          Inventory
                        </strong>

                        <span>
                          Stock, low-stock and stock-received alerts.
                        </span>

                      </div>

                      <input
                        type="checkbox"
                        checked={notificationPreferences.inventory}
                        disabled={!notificationPreferences.enabled}
                        onChange={(event) =>
                          setNotificationPreferences((current) => ({
                            ...current,
                            inventory: event.target.checked,
                          }))
                        }
                      />

                      <span className="notification-toggle" />

                    </label>

                    <label
                      className={`notification-preference ${
                        !notificationPreferences.enabled
                          ? "disabled"
                          : ""
                      }`}
                    >

                      <div className="notification-preference-copy">

                        <strong>
                          Payments
                        </strong>

                        <span>
                          Supplier and customer credit payment alerts.
                        </span>

                      </div>

                      <input
                        type="checkbox"
                        checked={notificationPreferences.payments}
                        disabled={!notificationPreferences.enabled}
                        onChange={(event) =>
                          setNotificationPreferences((current) => ({
                            ...current,
                            payments: event.target.checked,
                          }))
                        }
                      />

                      <span className="notification-toggle" />

                    </label>

                    <label
                      className={`notification-preference ${
                        !notificationPreferences.enabled
                          ? "disabled"
                          : ""
                      }`}
                    >

                      <div className="notification-preference-copy">

                        <strong>
                          Sales & expenses
                        </strong>

                        <span>
                          Revenue, profit, margin and expense alerts.
                        </span>

                      </div>

                      <input
                        type="checkbox"
                        checked={notificationPreferences.salesExpenses}
                        disabled={!notificationPreferences.enabled}
                        onChange={(event) =>
                          setNotificationPreferences((current) => ({
                            ...current,
                            salesExpenses: event.target.checked,
                          }))
                        }
                      />

                      <span className="notification-toggle" />

                    </label>

                    <label
                      className={`notification-preference ${
                        !notificationPreferences.enabled
                          ? "disabled"
                          : ""
                      }`}
                    >

                      <div className="notification-preference-copy">

                        <strong>
                          Business targets
                        </strong>

                        <span>
                          Revenue, profit, units and expense-limit alerts.
                        </span>

                      </div>

                      <input
                        type="checkbox"
                        checked={notificationPreferences.targets}
                        disabled={!notificationPreferences.enabled}
                        onChange={(event) =>
                          setNotificationPreferences((current) => ({
                            ...current,
                            targets: event.target.checked,
                          }))
                        }
                      />

                      <span className="notification-toggle" />

                    </label>

                    <div className="notification-expense-settings">
                      <h4>Expense alerts</h4>
                      <p>Set the spending limits and choose which expense events should notify you.</p>

                      {[
                        ["highExpense", "High-value expense", "Alert when a single expense reaches your chosen amount."],
                        ["dailySpendingWarning", "Daily spending warning", "Warn when today's expenses reach 80% of the daily limit."],
                        ["dailySpendingLimit", "Daily spending limit", "Alert when today's expenses reach or exceed the daily limit."],
                        ["recurringDue", "Recurring expense due", "Remind you when a recurring expense is due within three days."],
                        ["recurringOverdue", "Recurring expense overdue", "Alert when a recurring expense passes its due date."],
                        ["unusualSpending", "Unusual spending", "Compare this branch's daily spending with its recent average."],
                        ["expenseChanges", "Expense edited or deleted", "Notify when another authorised staff member changes or deletes an expense."]
                      ].map(([key, title, description]) => (
                        <label
                          className={`notification-preference ${!notificationPreferences.enabled ? "disabled" : ""}`}
                          key={key}
                        >
                          <div className="notification-preference-copy">
                            <strong>{title}</strong>
                            <span>{description}</span>
                          </div>
                          <input
                            type="checkbox"
                            checked={notificationPreferences[key]}
                            disabled={!notificationPreferences.enabled}
                            onChange={(event) => setNotificationPreferences((current) => ({
                              ...current,
                              [key]: event.target.checked,
                            }))}
                          />
                          <span className="notification-toggle" />
                        </label>
                      ))}

                      <div className="notification-threshold-grid">
                        <label>
                          <span>High-value expense threshold (₦)</span>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={notificationPreferences.highExpenseThreshold}
                            disabled={!notificationPreferences.enabled || !notificationPreferences.highExpense}
                            onChange={(event) => setNotificationPreferences((current) => ({
                              ...current,
                              highExpenseThreshold: event.target.value,
                            }))}
                          />
                        </label>
                        <label>
                          <span>Daily spending limit (₦)</span>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={notificationPreferences.dailyExpenseLimit}
                            disabled={!notificationPreferences.enabled || (!notificationPreferences.dailySpendingWarning && !notificationPreferences.dailySpendingLimit)}
                            onChange={(event) => setNotificationPreferences((current) => ({
                              ...current,
                              dailyExpenseLimit: event.target.value,
                            }))}
                          />
                        </label>
                      </div>
                    </div>

                  </div>

                  {notificationError && (
                    <div className="settings-form-error">
                      {notificationError}
                    </div>
                  )}

                  {notificationMessage && (
                    <div className="settings-form-success">
                      {notificationMessage}
                    </div>
                  )}

                  <button
                    type="submit"
                    className="settings-save-button"
                    disabled={notificationSaving}
                  >
                    {notificationSaving
                      ? "Saving..."
                      : "Save preferences"}
                  </button>

                </form>
              )}

            </section>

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
          ) : activeSection === "security" ? (
            <section className="settings-card security-settings-card">

              <div className="settings-card-header">

                <div>

                  <span className="settings-section-label">
                    SECURITY
                  </span>

                  <h3>
                    Security
                  </h3>

                  <p>
                    Keep your UpTrend account protected
                    with a strong password.
                  </p>

                </div>

              </div>

              <div className="security-status-card">

                <div className="security-status-icon">
                  ✓
                </div>

                <div className="security-status-copy">

                  <strong>
                    Password protection
                  </strong>

                  <span>
                    Your account is protected by your
                    authentication password.
                  </span>

                </div>

                <span className="security-status-badge">
                  Active
                </span>

              </div>


              <div className="security-app-lock-card">
                <div className="app-lock-panel-heading">
                  <div className="app-lock-heading-icon" aria-hidden="true">
                    <span>⌑</span>
                  </div>

                  <div className="app-lock-heading-copy">
                    <span className="app-lock-eyebrow">UPTREND SECURITY</span>
                    <h3>App Lock Protection</h3>
                    <p>Add an extra layer of privacy to your business.</p>
                  </div>

                  <span className={`app-lock-status ${appLockSettings?.enabled ? "is-enabled" : "is-disabled"}`}>
                    <span className="app-lock-status-dot" />
                    {appLockSettings?.enabled ? "ACTIVE" : "OFF"}
                  </span>
                </div>

                <div className="app-lock-panel-divider" />

                <div className="app-lock-control-group">
                  <strong className="app-lock-field-label">
                    Biometric unlock
                  </strong>

                  <p className="app-lock-field-hint">
                    Register your device passkey to use fingerprint,
                    face recognition or your device PIN where supported.
                  </p>

                  <button
  type="button"
  className="app-lock-primary-button"
  onClick={handleRegisterAppBiometric}
  disabled={appBiometricLoading || !appLockSettings?.enabled}
>
  {appBiometricLoading
    ? "Registering..."
    : "Register App Lock Biometrics"}
</button>

                  {appBiometricError && (
  <p className="app-lock-feedback app-lock-feedback-error">
    {appBiometricError}
  </p>
)}

{appBiometricMessage && (
  <p className="app-lock-feedback app-lock-feedback-success">
    {appBiometricMessage}
  </p>
)}

                  <div className="registered-passkeys">
                    <strong className="app-lock-field-label">
                      Registered devices ({appLockDevices.length})
                    </strong>

                    {appLockDevices.length > 0 ? (
                      appLockDevices.map((device) => (
                        <div className="registered-passkey-item" key={device.id}>
                          <span aria-hidden="true">🔐</span>
                          <div>
                            <strong>{device.device_name || "This device"}</strong>
                            <small>
                              Registered: {device.created_at
                                ? new Date(device.created_at).toLocaleDateString()
                                : "Date unavailable"}
                            </small>
                            <small>
                              {device.device_type === "multiDevice"
                                ? "Synced passkey"
                                : "Device-bound credential"}
                              {device.backed_up ? " · Backed up" : ""}
                            </small>
                            {device.last_used_at && (
                              <small>
                                Last used: {new Date(device.last_used_at).toLocaleDateString()}
                              </small>
                            )}
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="app-lock-field-hint">
                        No App Lock biometrics registered on this account yet.
                      </p>
                    )}
                  </div>
                </div>

                <div className="app-lock-panel-divider" />

                {appLockSettings?.enabled ? (
                  <>
                    <div className="app-lock-enabled-notice">
                      <span className="app-lock-notice-icon">✓</span>
                      <div>
                        <strong>Your app is protected</strong>
                        <span>Your four-digit PIN is required when the selected lock condition is met.</span>
                      </div>
                    </div>

                    <div className="app-lock-control-group">
                      <label className="app-lock-field-label" htmlFor="app-lock-delay">
                        Lock when leaving UpTrend
                      </label>
                      <p className="app-lock-field-hint">
                        Choose how quickly the app locks when you leave the browser.
                      </p>

                      <div className="app-lock-select-wrap">
                        <select
                          id="app-lock-delay"
                          value={appLockDelay}
                          onChange={(event) =>
                            handleAppLockDelayChange(event.target.value)
                          }
                        >
                          <option value="0">Immediately</option>
                          <option value="30000">After 30 seconds</option>
                          <option value="60000">After 1 minute</option>
                        </select>
                        <span aria-hidden="true">⌄</span>
                      </div>
                    </div>

                    <div className="app-lock-panel-divider" />

                    <div className="app-lock-control-group">
                      <label className="app-lock-field-label" htmlFor="app-lock-disable-pin">
                        Confirm your PIN to disable
                      </label>
                      <input
                        id="app-lock-disable-pin"
                        className="app-lock-pin-input"
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={4}
                        placeholder="Enter your 4-digit PIN"
                        value={appLockPin}
                        onChange={(event) =>
                          setAppLockPin(event.target.value.replace(/\\D/g, ""))
                        }
                      />
                    </div>

                    <button
                      type="button"
                      className="app-lock-primary-button app-lock-disable-button"
                      onClick={handleDisableAppLock}
                      disabled={appLockSaving}
                    >
                      {appLockSaving ? "Please wait..." : "Disable App Lock"}
                    </button>
                  </>
                ) : (
                  <>
                    <div className="app-lock-intro">
                      <strong>Secure your UpTrend workspace</strong>
                      <p>Create a private four-digit PIN. You will need it to unlock the app after it locks.</p>
                    </div>

                    <div className="app-lock-control-group">
                      <label className="app-lock-field-label" htmlFor="app-lock-create-pin">
                        Create PIN
                      </label>
                      <input
                        id="app-lock-create-pin"
                        className="app-lock-pin-input"
                        type="password"
                        inputMode="numeric"
                        autoComplete="new-password"
                        maxLength={4}
                        placeholder="Enter four digits"
                        value={appLockPin}
                        onChange={(event) =>
                          setAppLockPin(event.target.value.replace(/\\D/g, ""))
                        }
                      />
                    </div>

                    <div className="app-lock-control-group">
                      <label className="app-lock-field-label" htmlFor="app-lock-confirm-pin">
                        Confirm PIN
                      </label>
                      <input
                        id="app-lock-confirm-pin"
                        className="app-lock-pin-input"
                        type="password"
                        inputMode="numeric"
                        autoComplete="new-password"
                        maxLength={4}
                        placeholder="Re-enter your four digits"
                        value={confirmAppLockPin}
                        onChange={(event) =>
                          setConfirmAppLockPin(event.target.value.replace(/\\D/g, ""))
                        }
                      />
                    </div>

                    <button
                      type="button"
                      className="app-lock-primary-button"
                      onClick={handleEnableAppLock}
                      disabled={appLockSaving}
                    >
                      {appLockSaving ? "Activating..." : "Enable App Lock"}
                    </button>
                  </>
                )}

                {appLockError && (
                  <p className="app-lock-feedback app-lock-feedback-error" role="alert">
                    {appLockError}
                  </p>
                )}

                {appLockMessage && (
                  <p className="app-lock-feedback app-lock-feedback-success" role="status">
                    {appLockMessage}
                  </p>
                )}
              </div>


              <div className="security-password-card">

                <div className="settings-card-header">

                  <div>

                    <h3>
                      Change password
                    </h3>

                    <p>
                      Choose a new password with at least
                      8 characters.
                    </p>

                  </div>

                </div>

                <div className="security-password-fields">

                  <label htmlFor="security-new-password">
                    New password
                  </label>

                  <div className="security-password-input">

                    <input
                      id="security-new-password"
                      type={
                        showNewPassword
                          ? "text"
                          : "password"
                      }
                      value={securityForm.newPassword}
                      onChange={(event) =>
                        setSecurityForm((current) => ({
                          ...current,
                          newPassword:
                            event.target.value,
                        }))
                      }
                      placeholder="Enter your new password"
                      autoComplete="new-password"
                    />

                    <button
                      type="button"
                      className="security-password-toggle"
                      onClick={() =>
                        setShowNewPassword(
                          (value) => !value
                        )
                      }
                    >
                      {showNewPassword
                        ? "Hide"
                        : "Show"}
                    </button>

                  </div>

                  <label htmlFor="security-confirm-password">
                    Confirm new password
                  </label>

                  <div className="security-password-input">

                    <input
                      id="security-confirm-password"
                      type={
                        showConfirmPassword
                          ? "text"
                          : "password"
                      }
                      value={
                        securityForm.confirmPassword
                      }
                      onChange={(event) =>
                        setSecurityForm((current) => ({
                          ...current,
                          confirmPassword:
                            event.target.value,
                        }))
                      }
                      placeholder="Enter your new password again"
                      autoComplete="new-password"
                    />

                    <button
                      type="button"
                      className="security-password-toggle"
                      onClick={() =>
                        setShowConfirmPassword(
                          (value) => !value
                        )
                      }
                    >
                      {showConfirmPassword
                        ? "Hide"
                        : "Show"}
                    </button>

                  </div>

                </div>

                {securityError && (
                  <div className="settings-form-error">
                    {securityError}
                  </div>
                )}

                {securityMessage && (
                  <div className="settings-form-success">
                    {securityMessage}
                  </div>
                )}

                <button
                  type="button"
                  className="settings-save-button"
                  onClick={
                    handleSecurityPasswordChange
                  }
                  disabled={securitySaving}
                >
                  {securitySaving
                    ? "Updating password..."
                    : "Update password"}
                </button>

              </div>

            </section>
          ) : activeSection === "account" ? (
            <section className="settings-card account-settings-card">

              <div className="settings-card-header">

                <div>

                  <span className="settings-section-label">
                    ACCOUNT
                  </span>

                  <h3>
                    Account access
                  </h3>

                  <p>
                    Manage your UpTrend account and
                    current session.
                  </p>

                </div>

              </div>

              {accountLoading ? (
                <div className="settings-note">

                  <span>i</span>

                  <p>
                    Loading your account...
                  </p>

                </div>
              ) : (
                <>

                  <div className="account-details-card">

                    <div className="account-detail-icon">
                      @
                    </div>

                    <div className="account-detail-copy">

                      <span>
                        SIGNED-IN EMAIL
                      </span>

                      <strong>
                        {accountEmail || "No email available"}
                      </strong>

                    </div>

                  </div>

                  <div className="account-access-row">

                    <div className="account-access-icon">
                      ↪
                    </div>

                    <div className="account-access-copy">

                      <strong>
                        Log out
                      </strong>

                      <span>
                        Sign out of this UpTrend account
                        on this device.
                      </span>

                    </div>

                    <button
                      type="button"
                      className="settings-logout-button"
                      onClick={handleLogout}
                    >
                      Log out
                    </button>

                  </div>

                </>
              )}

            </section>
          ) : (
            <>

          {/* =================================================
              APPEARANCE
          ================================================= */}

          <section className="settings-card">

            <div className="settings-card-header">

              <div>

                <span className="settings-section-label">
                  APPEARANCE
                </span>

                <h3>
                  Theme
                </h3>

                <p>
                  Choose how UpTrend should appear
                  across your device.
                </p>

              </div>

              <div className="current-theme">

                <span>
                  {effectiveTheme === "dark"
                    ? "☾"
                    : "☀"}
                </span>

                <small>
                  {effectiveTheme === "dark"
                    ? "Dark"
                    : "Light"}
                </small>

              </div>

            </div>

            <div className="theme-options">

              {themes.map((theme) => (

                <button
                  key={theme.id}
                  type="button"
                  className={`theme-option ${
                    themeMode === theme.id
                      ? "selected"
                      : ""
                  }`}
                  onClick={() =>
                    setThemeMode(theme.id)
                  }
                >

                  <div className="theme-option-icon">
                    {theme.icon}
                  </div>

                  <div className="theme-option-copy">

                    <strong>
                      {theme.title}
                    </strong>

                    <span>
                      {theme.description}
                    </span>

                  </div>

                  <span className="theme-radio">
                    {themeMode === theme.id
                      ? "✓"
                      : ""}
                  </span>

                </button>

              ))}

            </div>

          </section>

          {/* =================================================
              SCHEDULE
          ================================================= */}

          <section className="settings-card schedule-card">

            <div className="settings-card-header">

              <div>

                <span className="settings-section-label">
                  SCHEDULE
                </span>

                <h3>
                  Automatic theme
                </h3>

                <p>
                  Scheduled mode follows the
                  current UpTrend schedule.
                </p>

              </div>

            </div>

            <div className="schedule-preview">

              <div className="schedule-item">

                <div className="schedule-icon light">
                  ☀
                </div>

                <div>

                  <strong>
                    Light mode
                  </strong>

                  <span>
                    6:00 AM
                  </span>

                </div>

              </div>

              <div className="schedule-line" />

              <div className="schedule-item">

                <div className="schedule-icon dark">
                  ☾
                </div>

                <div>

                  <strong>
                    Dark mode
                  </strong>

                  <span>
                    6:00 PM
                  </span>

                </div>

              </div>

            </div>

          </section>

          {/* =================================================
              NOTE
          ================================================= */}

          <div className="settings-note">

            <span>
              i
            </span>

            <p>
              Your appearance preference is saved
              automatically and will remain after
              refreshing UpTrend.
            </p>

          </div>

            </>
          )}

        </main>

      </div>

    </div>
  );
}

export default Settings;
