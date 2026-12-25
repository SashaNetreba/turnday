#!/usr/bin/env bash
# The one way gitleaks runs here: git hooks (lefthook.yml) and the CI job `gitleaks` use the same rules and flags.
#   scan.sh staged    staged changes (pre-commit)
#   scan.sh history   every commit of the local branches and HEAD (pre-push, CI)
#   scan.sh files     the files on disk (CI): git log -p leaves out edits made while resolving a merge conflict
# Exit 0 only if the scan ran and found nothing.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

if ! command -v gitleaks >/dev/null 2>&1; then
  echo "gitleaks is not installed, so this check fails. Install it: brew install gitleaks" >&2
  exit 1
fi

# CI installs the version in version.env. Another local version may find other things, so say so, but don't block.
. tools/gitleaks/version.env
installed="$(gitleaks version)"
if [ "$installed" != "$GITLEAKS_VERSION" ]; then
  echo "warning: the installed gitleaks is $installed, CI uses $GITLEAKS_VERSION (tools/gitleaks/version.env)" >&2
fi

flags=(--config .gitleaks.toml --no-banner --redact --verbose --ignore-gitleaks-allow)

# gitleaks reports "no leaks found" and exits 0 when git itself fails (8.30.1). So git reads the same changes first:
# if it can't, set -e stops here with git's error.
case "${1:-}" in
  staged)
    git diff --staged --no-ext-diff >/dev/null
    gitleaks git --staged "${flags[@]}"
    ;;
  history)
    if [ "$(git rev-parse --is-shallow-repository)" != false ]; then
      echo "This clone does not have the full history (or is no git repo), so not every commit can be scanned." >&2
      exit 1
    fi
    git log -p --branches HEAD >/dev/null
    gitleaks git --log-opts="--branches HEAD" "${flags[@]}"
    ;;
  files)
    gitleaks dir "${flags[@]}" .
    ;;
  *)
    echo "usage: scan.sh staged|history|files" >&2
    exit 2
    ;;
esac
