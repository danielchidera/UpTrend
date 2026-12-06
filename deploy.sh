#!/data/data/com.termux/files/usr/bin/bash

set -Eeuo pipefail

cd ~/UpTrend

echo ""
echo "=================================="
echo "       UPTREND AUTO DEPLOY"
echo "=================================="

# 1. Check branch
BRANCH=$(git branch --show-current)

if [ "$BRANCH" != "main" ]; then
    echo "ERROR: You are not on main."
    exit 1
fi

# 2. Check GitHub connection and latest remote state
echo ""
echo "Checking GitHub connection..."

git fetch origin main

REMOTE_AHEAD=$(git rev-list --count HEAD..origin/main)

if [ "$REMOTE_AHEAD" -gt 0 ]; then
    echo "ERROR: GitHub has commits missing from your local branch."
    echo "Please review and synchronize your branch before deploying."
    exit 1
fi

# 3. Stage everything
git add -A

# 4. Automatically remove trailing whitespace from staged text files
echo ""
echo "Checking and fixing trailing whitespace..."

python - <<'CLEANUP'
import os
import re
import subprocess
from pathlib import Path

result = subprocess.run(
    ["git", "diff", "--cached", "--name-only", "-z"],
    capture_output=True,
    check=True
)

fixed = []

for raw in result.stdout.split(b"\0"):
    if not raw:
        continue

    path = Path(os.fsdecode(raw))

    if not path.is_file() or path.is_symlink():
        continue

    data = path.read_bytes()

    if b"\0" in data:
        continue

    try:
        content = data.decode("utf-8")
    except UnicodeDecodeError:
        continue

    cleaned = re.sub(r"[ \t]+(?=\r?$)", "", content, flags=re.MULTILINE)

    if cleaned != content:
        path.write_bytes(cleaned.encode("utf-8"))
        fixed.append(str(path))

for name in fixed:
    print("Fixed:", name)

if not fixed:
    print("No trailing whitespace found.")
CLEANUP

# Stage cleaned files again
git add -A

echo ""
echo "Changes detected:"
git status --short

# 5. Verify whitespace checks
echo ""
echo "Verifying whitespace..."

git diff --cached --check
git diff --check

echo "Whitespace check passed."

HAS_CHANGES=false

if ! git diff --cached --quiet; then
    HAS_CHANGES=true
fi

# 5. Check pending commits
PENDING_COMMITS=$(git rev-list --count origin/main..HEAD)

if [ "$HAS_CHANGES" = false ] && [ "$PENDING_COMMITS" -eq 0 ]; then
    echo ""
    echo "No new changes or pending commits."
    exit 0
fi

# 6. Build UpTrend
echo ""
echo "Building UpTrend..."

BUILD_LOG="$HOME/uptrend-deploy-build.log"

set +e
timeout --kill-after=5s 30s node ./node_modules/vite/bin/vite.js build > "$BUILD_LOG" 2>&1
BUILD_STATUS=$?
set -e

cat "$BUILD_LOG"

if grep -qE 'built in [0-9.]+' "$BUILD_LOG" && { [ "$BUILD_STATUS" -eq 0 ] || [ "$BUILD_STATUS" -eq 124 ] || [ "$BUILD_STATUS" -eq 137 ]; }; then
    echo ""
    echo "BUILD SUCCESSFUL!"
else
    echo ""
    echo "BUILD FAILED OR TIMED OUT."
    exit 1
fi

# 7. Ask for commit/deployment name
echo ""
echo "=================================="

if [ "$HAS_CHANGES" = true ]; then
    echo "Enter your commit name:"
else
    echo "No new file changes detected."
    echo "Enter a label to confirm this pending deployment:"
fi

echo "=================================="

while true; do
    read -r -p "> " COMMIT_MSG

    if [ -n "${COMMIT_MSG//[[:space:]]/}" ]; then
        break
    fi

    echo "Please enter a name before continuing."
done

# 8. Create commit when there are staged changes
if [ "$HAS_CHANGES" = true ]; then
    git commit -m "$COMMIT_MSG"
else
    echo ""
    echo "Using existing pending commit(s):"
    git log origin/main..HEAD --oneline
fi

# 9. Confirm before pushing
echo ""
echo "=================================="
echo "       READY TO DEPLOY"
echo "=================================="
echo "Deployment name:"
echo "$COMMIT_MSG"
echo ""
echo "Commits to push:"
git log origin/main..HEAD --oneline
echo ""
read -r -p "Type YES to push to GitHub: " APPROVAL

if [ "$APPROVAL" != "YES" ]; then
    echo ""
    echo "Deployment cancelled. Local changes and commits are preserved."
    exit 0
fi

# 10. Push to GitHub
echo ""
echo "Pushing UpTrend to GitHub..."

git push origin main

# 11. Verify remote received latest commit
echo ""
echo "Verifying GitHub deployment..."

git fetch origin main

LOCAL_HEAD=$(git rev-parse HEAD)
REMOTE_HEAD=$(git rev-parse origin/main)

if [ "$LOCAL_HEAD" != "$REMOTE_HEAD" ]; then
    echo "ERROR: GitHub verification failed."
    exit 1
fi

if [ -n "$(git status --porcelain)" ]; then
    echo "WARNING: Some local changes remain."
    git status --short
    exit 1
fi

echo ""
echo "=================================="
echo "       DEPLOYMENT SUCCESSFUL"
echo "=================================="
echo "Deployment name: $COMMIT_MSG"
echo "Commit: $LOCAL_HEAD"
echo "GitHub push: VERIFIED"
echo "Vercel automatic deployment should now be triggered."
echo "Check Vercel for deployment status."
echo "=================================="
