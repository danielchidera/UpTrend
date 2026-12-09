from pathlib import Path
import shutil

app = Path("src/App.jsx")
settings = Path("src/components/Settings.jsx")

a = app.read_text()
s = settings.read_text()

# Verify exact insertion points before changing anything.
state_anchor = '''  const [branchLoading, setBranchLoading] = useState(false);'''
settings_signature = '''function Settings({ subscription, onLogout, userId }) {'''
settings_refresh_anchor = '''      await loadBranches();
    }

    setBranchSaving(false);'''

settings_call_anchor = '''      userId={supabaseUser?.id}
    />'''

if a.count(state_anchor) != 1:
    raise SystemExit("App.jsx branch state anchor not found uniquely.")
if s.count(settings_signature) != 1:
    raise SystemExit("Settings component signature not found uniquely.")
if s.count(settings_refresh_anchor) != 1:
    raise SystemExit("Branch creation refresh anchor not found uniquely.")
if a.count(settings_call_anchor) != 1:
    raise SystemExit("App Settings component call not found uniquely.")

if "const refreshAppBranches = async () =>" in a:
    raise SystemExit("App branch refresh function already exists.")
if "onBranchesChanged" in s:
    raise SystemExit("Settings already has an onBranchesChanged connection.")

# Back up both files.
shutil.copy2(app, str(app) + ".before-branch-refresh.bak")
shutil.copy2(settings, str(settings) + ".before-branch-refresh.bak")

refresh_function = '''

  // Refresh the shared branch selector after branch management changes.
  const refreshAppBranches = async () => {
    const userId = supabaseUser?.id;
    if (!userId) return;

    const { data, error } = await supabase
      .from("uptrend_branches")
      .select("id,user_id,name,code,is_default,is_active")
      .eq("user_id", userId)
      .eq("is_active", true)
      .order("is_default", { ascending: false })
      .order("name", { ascending: true });

    if (error) {
      console.error("Failed to refresh app branches:", error);
      return;
    }

    const loadedBranches = data || [];
    setBranches(loadedBranches);

    const currentBranch = loadedBranches.find(
      (branch) => branch.id === selectedBranchId
    );

    const nextBranch =
      currentBranch ||
      loadedBranches.find((branch) => branch.is_default) ||
      loadedBranches[0];

    setSelectedBranchId(nextBranch?.id || "");
  };
'''

a = a.replace(state_anchor, state_anchor + refresh_function, 1)

s = s.replace(
    settings_signature,
    '''function Settings({
  subscription,
  onLogout,
  userId,
  onBranchesChanged,
}) {''',
    1
)

s = s.replace(
    settings_refresh_anchor,
    '''      await loadBranches();
      if (onBranchesChanged) {
        await onBranchesChanged();
      }
    }

    setBranchSaving(false);''',
    1
)

s = s.replace(
    settings_call_anchor,
    '''      userId={supabaseUser?.id}
      onBranchesChanged={refreshAppBranches}
    />''',
    1
)

app.write_text(a)
settings.write_text(s)

print("SUCCESS: Settings is now connected to the shared app branch state.")
print("Backups created:")
print(" - src/App.jsx.before-branch-refresh.bak")
print(" - src/components/Settings.jsx.before-branch-refresh.bak")
