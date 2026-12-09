from pathlib import Path
import shutil

jsx = Path("src/components/Settings.jsx")
css = Path("src/components/Settings.css")

source = jsx.read_text()
styles = css.read_text()

state_anchor = '  const [profileError, setProfileError] = useState("");'
nav_anchor = '''          <button
            className={`settings-nav-item settings-backup-nav ${'''
content_anchor = '''          ) : activeSection === "profile" ? ('''

if 'activeSection === "branches"' in source:
    raise SystemExit("Branches section already exists. No changes made.")

for anchor in (state_anchor, nav_anchor, content_anchor):
    if source.count(anchor) != 1:
        raise SystemExit("An insertion point was not found uniquely. No changes made.")

shutil.copy2(jsx, str(jsx) + ".before-branches.bak")
shutil.copy2(css, str(css) + ".before-branches.bak")

branch_state = '''

  // Branch management
  const [branches, setBranches] = useState([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchSaving, setBranchSaving] = useState(false);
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
    }

    setBranchSaving(false);
  };
'''

source = source.replace(state_anchor, state_anchor + branch_state, 1)

branch_nav = '''          <button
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

'''
source = source.replace(nav_anchor, branch_nav + nav_anchor, 1)

branch_content = '''          ) : activeSection === "branches" ? (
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

              <form className="branch-create-form" onSubmit={handleCreateBranch}>
                <h4>Add a new branch</h4>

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
                  {branchSaving ? "Creating branch..." : "Create branch"}
                </button>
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
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
'''

source = source.replace(content_anchor, branch_content + content_anchor, 1)

branch_css = '''

/* BRANCH MANAGEMENT */
.branch-management { min-width: 0; }

.branch-create-form {
  margin-top: 22px;
  padding: 18px;
  border: 1px solid var(--line);
  border-radius: 15px;
  background: var(--panel);
}

.branch-create-form h4,
.branch-list-heading h4 {
  margin: 0 0 14px;
  color: var(--text);
  font-size: 14px;
}

.branch-form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.branch-form-grid label {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

.branch-form-grid label span {
  color: var(--muted);
  font-size: 11px;
  font-weight: 700;
}

.branch-form-grid input {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 11px 12px;
  border: 1px solid var(--line);
  border-radius: 9px;
  outline: none;
  background: var(--background, var(--panel));
  color: var(--text);
  font: inherit;
  font-size: 12px;
}

.branch-form-grid input:focus { border-color: var(--green); }

.branch-submit-button {
  margin-top: 16px;
  padding: 11px 17px;
  border: 0;
  border-radius: 9px;
  background: var(--green);
  color: white;
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
}

.branch-submit-button:disabled { opacity: 0.55; cursor: not-allowed; }

.branch-list-section { margin-top: 26px; }

.branch-list-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.branch-list-heading h4 { margin-bottom: 4px; }
.branch-list-heading p { margin: 0; color: var(--muted); font-size: 11px; }

.branch-list-heading button {
  padding: 7px 11px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: transparent;
  color: var(--text);
  font-size: 11px;
  cursor: pointer;
}

.branch-list { display: flex; flex-direction: column; gap: 10px; }

.branch-list-item {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 13px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--panel);
}

.branch-list-icon {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  flex: 0 0 38px;
  border-radius: 10px;
  background: rgba(40, 170, 105, 0.12);
  color: var(--green);
  font-size: 20px;
}

.branch-list-details {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.branch-list-details strong { color: var(--text); font-size: 12px; }

.branch-list-details small {
  overflow-wrap: anywhere;
  color: var(--muted);
  font-size: 10px;
}

.branch-list-status {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 5px;
}

.branch-default-label,
.branch-active-label,
.branch-inactive-label {
  padding: 5px 7px;
  border-radius: 20px;
  font-size: 9px;
  font-weight: 800;
}

.branch-default-label {
  background: rgba(220, 175, 75, 0.13);
  color: #d8ad54;
}

.branch-active-label {
  background: rgba(40, 170, 105, 0.12);
  color: var(--green);
}

.branch-inactive-label {
  background: rgba(180, 70, 70, 0.12);
  color: #d87979;
}

.branch-success { margin-top: 12px; }

@media (max-width: 600px) {
  .branch-form-grid { grid-template-columns: 1fr; }
  .branch-list-item { align-items: flex-start; flex-wrap: wrap; }
  .branch-list-status {
    width: 100%;
    padding-left: 50px;
    justify-content: flex-start;
  }
}
'''

jsx.write_text(source)
css.write_text(styles + branch_css)

print("SUCCESS: Branch Management added to Settings.")
print("Backup files created.")
