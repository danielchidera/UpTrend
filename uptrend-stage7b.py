from pathlib import Path
import shutil
import sys

path = Path("src/components/SmartAlerts.jsx")
backup = Path("src/components/SmartAlerts.jsx.backup-stage7b-before-db-ui")

if not path.exists():
    sys.exit("ERROR: SmartAlerts.jsx was not found.")

source = path.read_text()

required = [
    "const [readNotificationIds, setReadNotificationIds]",
    "const [notificationPreferences,",
    "const [remoteData, setRemoteData]",
    "return filteredAlerts.slice(",
    '"sync_uptrend_smart_alerts"',
    "/* NOTIFICATION CENTRE FILTERS AND ACTIONS */",
    "/* CREATE STABLE NOTIFICATION SIGNATURE */",
    "/* REPORT ALERT STATE TO HEADER */",
    "/* RENDER",
    "export default SmartAlerts;",
]

for marker in required:
    if marker not in source:
        sys.exit("STOP: Expected source marker missing: " + marker)

if backup.exists():
    sys.exit("STOP: Safety backup already exists. Do not overwrite it.")

shutil.copy2(path, backup)

# ---------------------------------------------------------
# 1. Replace local read/important state with database state.
# ---------------------------------------------------------

start = source.index(
    "  const [readNotificationIds, setReadNotificationIds]"
)
end = source.index(
    "  const [notificationPreferences,",
    start
)

new_state = """  const [databaseNotifications, setDatabaseNotifications] =
    useState([]);

  const [notificationsLoaded, setNotificationsLoaded] =
    useState(false);

  const [notificationRefreshKey, setNotificationRefreshKey] =
    useState(0);

  const [notificationActionBusy, setNotificationActionBusy] =
    useState(false);

"""

source = source[:start] + new_state + source[end:]

# ---------------------------------------------------------
# 2. Remove the old localStorage notification persistence.
# ---------------------------------------------------------

start_marker = "  /* =======================================================\n     LOAD AND SAVE NOTIFICATION STATE PER BRANCH"
end_marker = "  const [remoteData, setRemoteData]"

start = source.index(start_marker)
end = source.index(end_marker, start)

source = source[:start] + source[end:]

# ---------------------------------------------------------
# 3. Do not truncate active alerts to the old eight-alert cap.
# ---------------------------------------------------------

old_limit = """    return filteredAlerts.slice(
      0,
      8
    );"""

if old_limit not in source:
    sys.exit("STOP: Could not locate the original eight-alert limit.")

source = source.replace(
    old_limit,
    "    return filteredAlerts;",
    1
)

# ---------------------------------------------------------
# 4. Refresh notification list after successful RPC sync.
# ---------------------------------------------------------

old_sync = """        if (active && data) {
          console.info(
            "UpTrend Smart Alerts synchronised:",
            data
          );
        }"""

new_sync = """        if (active && data) {
          console.info(
            "UpTrend Smart Alerts synchronised:",
            data
          );

          setNotificationRefreshKey(
            (value) => value + 1
          );
        }"""

if old_sync not in source:
    sys.exit("STOP: Could not locate the Smart Alerts sync success block.")

source = source.replace(old_sync, new_sync, 1)

# ---------------------------------------------------------
# 5. Replace local notification actions with Supabase actions.
# ---------------------------------------------------------

start_marker = "  /* =======================================================\n     NOTIFICATION CENTRE FILTERS AND ACTIONS"
end_marker = "  /* =======================================================\n     REPORT ALERT STATE TO HEADER"

start = source.index(start_marker)
end = source.index(end_marker, start)

notification_logic = r'''  /* =======================================================
     STAGE 7B: DATABASE NOTIFICATION CENTRE
  ======================================================= */

  // Clear the previous branch immediately when switching branches.
  useEffect(() => {
    setDatabaseNotifications([]);
    setNotificationsLoaded(false);
    setActiveFilter("all");
  }, [branchId]);

  // Load notifications belonging only to the selected branch.
  useEffect(() => {
    let active = true;

    const loadNotifications = async () => {
      if (!branchId) {
        if (active) {
          setDatabaseNotifications([]);
          setNotificationsLoaded(true);
        }
        return;
      }

      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError) throw authError;

        if (!user || !active) return;

        const { data, error } = await supabase
          .from("uptrend_notifications")
          .select(
            "id, category, title, message, priority, status, is_read, is_important, source_type, source_id, metadata, created_at, read_at, resolved_at"
          )
          .eq("user_id", user.id)
          .eq("branch_id", branchId)
          .order("created_at", { ascending: false })
          .limit(100);

        if (error) throw error;

        if (active) {
          setDatabaseNotifications(data || []);
          setNotificationsLoaded(true);
        }
      } catch (error) {
        console.error(
          "Failed to load database notifications:",
          error
        );

        if (active) {
          setNotificationsLoaded(true);
        }
      }
    };

    loadNotifications();

    return () => {
      active = false;
    };
  }, [branchId, notificationRefreshKey]);

  // Keep the notification centre updated through Supabase Realtime.
  useEffect(() => {
    let active = true;
    let channel = null;

    const subscribeToNotifications = async () => {
      if (!branchId) return;

      try {
        const {
          data: { user },
          error,
        } = await supabase.auth.getUser();

        if (error) throw error;
        if (!active || !user) return;

        channel = supabase
          .channel(
            `uptrend-notifications-${user.id}-${branchId}`
          )
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "uptrend_notifications",
              filter: `user_id=eq.${user.id}`,
            },
            () => {
              setNotificationRefreshKey(
                (value) => value + 1
              );
            }
          )
          .subscribe();
      } catch (error) {
        console.error(
          "Notification realtime subscription failed:",
          error
        );
      }
    };

    subscribeToNotifications();

    return () => {
      active = false;

      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [branchId]);

  const unreadNotifications = useMemo(
    () =>
      databaseNotifications.filter(
        (notification) => !notification.is_read
      ),
    [databaseNotifications]
  );

  const importantNotifications = useMemo(
    () =>
      databaseNotifications.filter(
        (notification) => notification.is_important
      ),
    [databaseNotifications]
  );

  const visibleNotifications = useMemo(() => {
    if (activeFilter === "unread") {
      return unreadNotifications;
    }

    if (activeFilter === "important") {
      return importantNotifications;
    }

    return databaseNotifications;
  }, [
    activeFilter,
    databaseNotifications,
    unreadNotifications,
    importantNotifications,
  ]);

  // All writes are scoped by the authenticated user and selected branch.
  const updateNotification = useCallback(
    async (notificationId, changes) => {
      if (!branchId) return;

      setNotificationActionBusy(true);

      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError) throw authError;
        if (!user) throw new Error("You are not signed in.");

        const updateValues = { ...changes };

        if (changes.is_read === true) {
          updateValues.read_at = new Date().toISOString();
        } else if (changes.is_read === false) {
          updateValues.read_at = null;
        }

        const { error } = await supabase
          .from("uptrend_notifications")
          .update(updateValues)
          .eq("id", notificationId)
          .eq("user_id", user.id)
          .eq("branch_id", branchId);

        if (error) throw error;

        setNotificationRefreshKey(
          (value) => value + 1
        );
      } catch (error) {
        console.error(
          "Failed to update notification:",
          error
        );
      } finally {
        setNotificationActionBusy(false);
      }
    },
    [branchId]
  );

  const markNotificationRead = useCallback(
    (notificationId) => {
      updateNotification(notificationId, {
        is_read: true,
      });
    },
    [updateNotification]
  );

  const toggleNotificationImportant = useCallback(
    (notification) => {
      updateNotification(notification.id, {
        is_important: !notification.is_important,
      });
    },
    [updateNotification]
  );

  const markAllNotificationsRead = useCallback(
    async () => {
      if (!branchId || unreadNotifications.length === 0) {
        return;
      }

      setNotificationActionBusy(true);

      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError) throw authError;
        if (!user) throw new Error("You are not signed in.");

        const { error } = await supabase
          .from("uptrend_notifications")
          .update({
            is_read: true,
            read_at: new Date().toISOString(),
          })
          .eq("user_id", user.id)
          .eq("branch_id", branchId)
          .eq("is_read", false);

        if (error) throw error;

        setNotificationRefreshKey(
          (value) => value + 1
        );
      } catch (error) {
        console.error(
          "Failed to mark all notifications as read:",
          error
        );
      } finally {
        setNotificationActionBusy(false);
      }
    },
    [branchId, unreadNotifications.length]
  );

  const getNotificationIcon = useCallback(
    (notification) => {
      if (notification.metadata?.icon) {
        return notification.metadata.icon;
      }

      const icons = {
        inventory: "📦",
        payments: "₦",
        targets: "◎",
        finance: "↗",
        business: "●",
      };

      return icons[notification.category] || "●";
    },
    []
  );

  const getNotificationAlertType = useCallback(
    (notification) => {
      if (notification.metadata?.alert_type) {
        return notification.metadata.alert_type;
      }

      if (notification.priority === "critical" ||
          notification.priority === "high") {
        return "danger";
      }

      if (notification.priority === "low") {
        return "positive";
      }

      return "warning";
    },
    []
  );

  /* =======================================================
     CREATE STABLE NOTIFICATION SIGNATURE
  ======================================================= */

  const notificationSignature = useMemo(
    () =>
      unreadNotifications
        .map((notification) =>
          [
            notification.id,
            notification.title,
            notification.message,
          ].join("::")
        )
        .join("||"),
    [unreadNotifications]
  );

'''

source = source[:start] + notification_logic + source[end:]

# ---------------------------------------------------------
# 6. Report database unread count to the existing Header.
# ---------------------------------------------------------

old_report = """    onAlertsChange({
      count: unreadAlerts.length,
      signature:
        notificationSignature,
    });"""

new_report = """    onAlertsChange({
      count: unreadNotifications.length,
      signature: notificationSignature,
    });"""

if old_report not in source:
    sys.exit("STOP: Could not locate the existing Header callback.")

source = source.replace(old_report, new_report, 1)

old_report_dependencies = """    unreadAlerts.length,
    notificationSignature,
    onAlertsChange,"""

new_report_dependencies = """    unreadNotifications.length,
    notificationSignature,
    onAlertsChange,"""

if old_report_dependencies not in source:
    sys.exit("STOP: Could not locate Header callback dependencies.")

source = source.replace(
    old_report_dependencies,
    new_report_dependencies,
    1
)

# ---------------------------------------------------------
# 7. Replace the old alert renderer with database records.
# ---------------------------------------------------------

render_start = source.index(
    "  /* =======================================================\n     RENDER"
)

render_end = source.index(
    "export default SmartAlerts;",
    render_start
)

new_render = r'''  /* =======================================================
     RENDER DATABASE NOTIFICATIONS
  ======================================================= */

  return (
    <div
      className={`smart-alerts ${
        isOpen ? "smart-alerts-open" : "smart-alerts-closed"
      }`}
      aria-hidden={!isOpen}
    >
      <div className="smart-alerts-header">
        <div>
          <span>SMART ALERTS</span>
          <h3>Notifications</h3>
        </div>

        <div className="smart-alerts-count">
          {unreadNotifications.length}
        </div>
      </div>

      <div className="notification-centre-toolbar">
        <div className="notification-centre-filters">
          <button
            type="button"
            className={activeFilter === "all" ? "active" : ""}
            onClick={() => setActiveFilter("all")}
          >
            All <span>{databaseNotifications.length}</span>
          </button>

          <button
            type="button"
            className={activeFilter === "unread" ? "active" : ""}
            onClick={() => setActiveFilter("unread")}
          >
            Unread <span>{unreadNotifications.length}</span>
          </button>

          <button
            type="button"
            className={activeFilter === "important" ? "active" : ""}
            onClick={() => setActiveFilter("important")}
          >
            Important
            <span>{importantNotifications.length}</span>
          </button>
        </div>

        {unreadNotifications.length > 0 && (
          <button
            type="button"
            className="notification-mark-all"
            onClick={markAllNotificationsRead}
            disabled={notificationActionBusy}
          >
            Mark all as read
          </button>
        )}
      </div>

      {!notificationsLoaded ? (
        <div className="smart-alerts-empty">
          <p>Loading notifications...</p>
        </div>
      ) : visibleNotifications.length === 0 ? (
        <div className="smart-alerts-empty">
          <div className="smart-alerts-empty-icon">✓</div>

          <strong>
            {activeFilter === "unread"
              ? "You're all caught up"
              : activeFilter === "important"
                ? "No important notifications"
                : "No notifications yet"}
          </strong>

          <p>
            {activeFilter === "unread"
              ? "There are no unread notifications at the moment."
              : activeFilter === "important"
                ? "Notifications you mark as important will appear here."
                : "UpTrend will notify you when something needs attention."}
          </p>
        </div>
      ) : (
        <div className="smart-alerts-list">
          {visibleNotifications.map((notification) => {
            const isRead = notification.is_read;
            const isImportant = notification.is_important;
            const alertType =
              getNotificationAlertType(notification);

            const createdAt = notification.created_at
              ? new Date(notification.created_at)
                  .toLocaleString("en-NG", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })
              : "";

            return (
              <article
                className={`smart-alert smart-alert-${alertType} ${
                  isRead
                    ? "notification-read"
                    : "notification-unread"
                }`}
                key={notification.id}
              >
                <div className="smart-alert-icon">
                  {getNotificationIcon(notification)}
                </div>

                <div className="smart-alert-copy">
                  <div className="notification-title-row">
                    <strong>{notification.title}</strong>

                    {!isRead && (
                      <span className="notification-new-label">
                        NEW
                      </span>
                    )}
                  </div>

                  <p>{notification.message}</p>

                  <div className="notification-actions">
                    <button
                      type="button"
                      disabled={notificationActionBusy}
                      onClick={() =>
                        toggleNotificationImportant(notification)
                      }
                    >
                      {isImportant
                        ? "★ Important"
                        : "☆ Mark important"}
                    </button>

                    {!isRead && (
                      <button
                        type="button"
                        disabled={notificationActionBusy}
                        onClick={() =>
                          markNotificationRead(notification.id)
                        }
                      >
                        Mark as read
                      </button>
                    )}
                  </div>

                  <div className="notification-timestamp">
                    {createdAt}
                    {notification.status === "resolved" &&
                      " · Resolved"}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );

}

'''

source = source[:render_start] + new_render + source[render_end:]

# ---------------------------------------------------------
# 8. Final safety checks before writing.
# ---------------------------------------------------------

for forbidden in [
    "readNotificationIds",
    "importantNotificationIds",
    "loadedNotificationBranchKey",
    "notificationStorageKey",
    "localStorage.getItem",
    "localStorage.setItem",
    "unreadAlerts",
    "visibleAlerts",
    "filteredAlerts.slice",
]:
    if forbidden in source:
        sys.exit("STOP: Old notification code remains: " + forbidden)

for required_new in [
    'from("uptrend_notifications")',
    '.eq("user_id", user.id)',
    '.eq("branch_id", branchId)',
    "setNotificationRefreshKey",
    "unreadNotifications",
    "importantNotifications",
    "markAllNotificationsRead",
    "export default SmartAlerts;",
]:
    if required_new not in source:
        sys.exit("STOP: New notification code missing: " + required_new)

# Ensure the component export remains the final source statement.
if not source.rstrip().endswith("export default SmartAlerts;"):
    sys.exit("STOP: Unexpected file ending.")

path.write_text(source)

print("Stage 7B patch applied successfully.")
print("Backup created:", backup)
print("Updated file:", path)
print("Next step: run npm run build.")
