from pathlib import Path
from datetime import datetime
import re
import sys

FILE = Path("src/components/SmartAlerts.jsx")

if not FILE.exists():
    sys.exit("STOP: SmartAlerts.jsx was not found.")

source = FILE.read_text(encoding="utf-8")
updated = source

def replace_once(old, new, label):
    global updated
    count = updated.count(old)
    if count != 1:
        raise RuntimeError(
            f"{label}: expected exactly 1 match, found {count}"
        )
    updated = updated.replace(old, new, 1)

def replace_between(start, end, new, label):
    global updated
    if updated.count(start) != 1:
        raise RuntimeError(f"{label}: start marker missing or duplicated")
    if updated.count(end) != 1:
        raise RuntimeError(f"{label}: end marker missing or duplicated")

    a = updated.index(start)
    b = updated.index(end, a)

    if b <= a:
        raise RuntimeError(f"{label}: invalid marker order")

    updated = updated[:a] + new + updated[b:]

try:
    # -----------------------------------------------------
    # 1. Replace local notification state with DB state.
    # Preserve the existing notification preferences.
    # -----------------------------------------------------

    state_start = "  const [readNotificationIds"
    state_end = "  const [remoteData, setRemoteData] ="

    new_state = """  const [databaseNotifications, setDatabaseNotifications] =
    useState([]);

  const [notificationsLoaded, setNotificationsLoaded] =
    useState(false);

  const [notificationRefreshKey, setNotificationRefreshKey] =
    useState(0);

  const [
    notificationPreferences,
    setNotificationPreferences,
  ] = useState({
    enabled: true,
    inventory: true,
    payments: true,
    salesExpenses: true,
    targets: true,
  });

"""

    replace_between(
        state_start,
        state_end,
        new_state,
        "Notification state replacement"
    )

    # -----------------------------------------------------
    # 2. Clear notification state on branch switch.
    # -----------------------------------------------------

    branch_marker = """  /* =======================================================
     NOTIFICATION PREFERENCES
  ======================================================= */"""

    branch_effect = """  /* =======================================================
     CLEAR DATABASE NOTIFICATIONS WHEN BRANCH CHANGES
  ======================================================= */

  useEffect(() => {
    setDatabaseNotifications([]);
    setNotificationsLoaded(false);
  }, [branchId]);

"""

    replace_once(
        branch_marker,
        branch_effect + branch_marker,
        "Branch notification reset"
    )

    # -----------------------------------------------------
    # 3. Load notifications from Supabase.
    # Only the selected user's selected branch is queried.
    # -----------------------------------------------------

    query_effect = """  /* =======================================================
     STAGE 7B: LOAD DATABASE NOTIFICATIONS
  ======================================================= */

  useEffect(() => {
    let active = true;

    const loadDatabaseNotifications = async () => {
      if (!branchId) {
        setDatabaseNotifications([]);
        setNotificationsLoaded(true);
        return;
      }

      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError) {
          throw authError;
        }

        if (!user || !active) {
          return;
        }

        const { data, error } = await supabase
          .from("uptrend_notifications")
          .select(
            "id,user_id,branch_id,category,title,message,priority,status,is_read,is_important,source_type,source_id,action_url,dedupe_key,metadata,created_at,read_at,resolved_at"
          )
          .eq("user_id", user.id)
          .eq("branch_id", branchId)
          .eq("status", "active")
          .order("created_at", { ascending: false })
          .limit(100);

        if (error) {
          throw error;
        }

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
          setDatabaseNotifications([]);
          setNotificationsLoaded(true);
        }
      }
    };

    setNotificationsLoaded(false);
    loadDatabaseNotifications();

    return () => {
      active = false;
    };
  }, [branchId, notificationRefreshKey]);

"""

    insert_before = """  /* =======================================================
     NOTIFICATION PREFERENCES
  ======================================================= */"""

    replace_once(
        insert_before,
        query_effect + insert_before,
        "Database notification loader"
    )

    # -----------------------------------------------------
    # 4. Add notification table to existing realtime channel.
    # Do not alter existing business subscriptions.
    # -----------------------------------------------------

    realtime_insert = """              .on(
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

"""

    replace_once(
        "              .subscribe();",
        realtime_insert + "              .subscribe();",
        "Notification realtime subscription"
    )

    # -----------------------------------------------------
    # 5. Refresh DB notification list after RPC sync.
    # -----------------------------------------------------

    rpc_old = """        if (active && data) {
          console.info(
            "UpTrend Smart Alerts synchronised:",
            data
          );
        }"""

    rpc_new = """        if (active && data) {
          console.info(
            "UpTrend Smart Alerts synchronised:",
            data
          );

          setNotificationRefreshKey(
            (value) => value + 1
          );
        }"""

    replace_once(
        rpc_old,
        rpc_new,
        "RPC notification refresh"
    )

    # -----------------------------------------------------
    # 6. Remove old eight-alert frontend limit.
    # -----------------------------------------------------

    replace_once(
        """    return filteredAlerts.slice(
      0,
      8
    );""",
        """    return filteredAlerts;""",
        "Alert display limit"
    )

    # -----------------------------------------------------
    # 7. Replace localStorage actions with DB actions.
    # -----------------------------------------------------

    action_start = """  /* =======================================================
     NOTIFICATION CENTRE FILTERS AND ACTIONS
  ======================================================= */"""

    signature_start = """  /* =======================================================
     CREATE STABLE NOTIFICATION SIGNATURE
  ======================================================= */"""

    new_actions = """  /* =======================================================
     STAGE 7B: DATABASE NOTIFICATION FILTERS AND ACTIONS
  ======================================================= */

  const unreadAlerts = useMemo(
    () =>
      databaseNotifications.filter(
        (notification) => !notification.is_read
      ),
    [databaseNotifications]
  );

  const visibleAlerts = useMemo(() => {
    if (activeFilter === "unread") {
      return unreadAlerts;
    }

    if (activeFilter === "important") {
      return databaseNotifications.filter(
        (notification) => notification.is_important
      );
    }

    return databaseNotifications;
  }, [
    databaseNotifications,
    unreadAlerts,
    activeFilter,
  ]);

  const markNotificationRead = useCallback(
    async (notificationId) => {
      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError) throw authError;
        if (!user || !branchId) return;

        const { error } = await supabase
          .from("uptrend_notifications")
          .update({
            is_read: true,
            read_at: new Date().toISOString(),
          })
          .eq("id", notificationId)
          .eq("user_id", user.id)
          .eq("branch_id", branchId);

        if (error) throw error;

        setNotificationRefreshKey(
          (value) => value + 1
        );
      } catch (error) {
        console.error(
          "Failed to mark notification as read:",
          error
        );
      }
    },
    [branchId]
  );

  const toggleNotificationImportant = useCallback(
    async (notificationId, currentlyImportant) => {
      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError) throw authError;
        if (!user || !branchId) return;

        const { error } = await supabase
          .from("uptrend_notifications")
          .update({
            is_important: !currentlyImportant,
          })
          .eq("id", notificationId)
          .eq("user_id", user.id)
          .eq("branch_id", branchId);

        if (error) throw error;

        setNotificationRefreshKey(
          (value) => value + 1
        );
      } catch (error) {
        console.error(
          "Failed to update notification importance:",
          error
        );
      }
    },
    [branchId]
  );

  const markAllNotificationsRead = useCallback(
    async () => {
      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError) throw authError;
        if (!user || !branchId) return;

        const { error } = await supabase
          .from("uptrend_notifications")
          .update({
            is_read: true,
            read_at: new Date().toISOString(),
          })
          .eq("user_id", user.id)
          .eq("branch_id", branchId)
          .eq("status", "active")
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
      }
    },
    [branchId]
  );

"""

    replace_between(
        action_start,
        signature_start,
        new_actions,
        "Notification actions replacement"
    )

    # -----------------------------------------------------
    # 8. Change signature to DB notification records.
    # -----------------------------------------------------

    signature_old = """  const notificationSignature =
    useMemo(() => {
      return alerts
        .map(
          (alert) =>
            [
              alert.id,
              alert.type,
              alert.title,
              alert.message,
            ].join("::")
        )
        .join("||");
    }, [alerts]);"""

    signature_new = """  const notificationSignature =
    useMemo(() => {
      return databaseNotifications
        .map(
          (notification) =>
            [
              notification.id,
              notification.title,
              notification.message,
              notification.is_read,
              notification.is_important,
            ].join("::")
        )
        .join("||");
    }, [databaseNotifications]);"""

    replace_once(
        signature_old,
        signature_new,
        "Notification signature"
    )

    # -----------------------------------------------------
    # 9. Update Header callback dependencies.
    # -----------------------------------------------------

    replace_once(
        """  }, [
    unreadAlerts.length,
    notificationSignature,
    onAlertsChange,
  ]);""",
        """  }, [
    unreadAlerts.length,
    notificationSignature,
    onAlertsChange,
  ]);""",
        "Header callback dependency validation"
    )

    # -----------------------------------------------------
    # 10. Update notification counts in the toolbar.
    # -----------------------------------------------------

    replace_once(
        """            All <span>{alerts.length}</span>""",
        """            All <span>{databaseNotifications.length}</span>""",
        "All notification count"
    )

    important_old = """              {importantNotificationIds.filter((id) =>
                alerts.some(
                  (alert) => getNotificationId(alert) === id
                )
              ).length}"""

    important_new = """              {databaseNotifications.filter(
                (notification) => notification.is_important
              ).length}"""

    replace_once(
        important_old,
        important_new,
        "Important notification count"
    )

    # -----------------------------------------------------
    # 11. Render database records instead of local alerts.
    # -----------------------------------------------------

    replace_once(
        """          {visibleAlerts.map((alert) => {
            const notificationId = getNotificationId(alert);
            const isRead =
              readNotificationIds.includes(notificationId);
            const isImportant =
              importantNotificationIds.includes(notificationId);""",
        """          {visibleAlerts.map((alert) => {
            const notificationId = alert.id;
            const isRead = alert.is_read;
            const isImportant = alert.is_important;

            const alertType =
              alert.metadata?.alert_type ||
              (
                alert.priority === "high"
                  ? "danger"
                  : alert.priority === "low"
                    ? "positive"
                    : "warning"
              );

            const alertIcon =
              alert.metadata?.icon ||
              (
                alert.category === "inventory"
                  ? "▣"
                  : alert.category === "payments"
                    ? "₦"
                    : alert.category === "targets"
                      ? "◎"
                      : "!"
              );""",
        "Notification render state"
    )

    replace_once(
        """                className={`smart-alert smart-alert-${alert.type} ${""",
        """                className={`smart-alert smart-alert-${alertType} ${""",
        "Notification CSS type"
    )

    replace_once(
        """                  {alert.icon}""",
        """                  {alertIcon}""",
        "Notification icon"
    )

    replace_once(
        """                        toggleNotificationImportant(notificationId)
                      }""",
        """                        toggleNotificationImportant(
                          notificationId,
                          isImportant
                        )
                      }""",
        "Important action"
    )

    # -----------------------------------------------------
    # 12. Add loading feedback.
    # -----------------------------------------------------

    replace_once(
        """      {visibleAlerts.length === 0 ? (
        <div className="smart-alerts-empty">""",
        """      {!notificationsLoaded ? (
        <div className="smart-alerts-empty">
          <strong>Loading notifications...</strong>
        </div>
      ) : visibleAlerts.length === 0 ? (
        <div className="smart-alerts-empty">""",
        "Notification loading state"
    )

    # -----------------------------------------------------
    # 13. Final source validation.
    # -----------------------------------------------------

    forbidden = [
        "readNotificationIds",
        "importantNotificationIds",
        "loadedNotificationBranchKey",
        "notificationStorageKey",
        "getNotificationId",
        "localStorage.getItem",
        "localStorage.setItem",
    ]

    for item in forbidden:
        if item in updated:
            raise RuntimeError(
                f"Old notification state still exists: {item}"
            )

    required = [
        'from("uptrend_notifications")',
        'table: "uptrend_notifications"',
        'eq("user_id", user.id)',
        'eq("branch_id", branchId)',
        "setNotificationRefreshKey",
        "notification.is_read",
        "notification.is_important",
        "export default SmartAlerts;",
    ]

    for item in required:
        if item not in updated:
            raise RuntimeError(
                f"Required Stage 7B code missing: {item}"
            )

    # -----------------------------------------------------
    # 14. Create backup and write only after all checks pass.
    # -----------------------------------------------------

    timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = FILE.with_name(
        f"SmartAlerts.jsx.backup-stage7b-fixed-{timestamp}"
    )

    backup.write_text(source, encoding="utf-8")
    FILE.write_text(updated, encoding="utf-8")

    print("")
    print("SUCCESS: Stage 7B patch applied.")
    print(f"Backup: {backup}")
    print(f"Updated: {FILE}")
    print("")
    print("Next step: inspect the changes and run npm run build.")

except Exception as error:
    print("")
    print("STOP: No changes were written to SmartAlerts.jsx.")
    print(f"Reason: {error}")
    sys.exit(1)
