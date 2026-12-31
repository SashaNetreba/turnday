#!/usr/bin/env bash
# Proves that .gitleaks.toml still catches guest data and secrets, so a rule can't silently stop working.
# Runs in the CI job `gitleaks`; locally: bash tools/gitleaks/self-test.sh [config]
#
# The bad samples are built here at run time, in throwaway git repos, with an invented guest. They are never
# committed, and this file holds no complete header, row or token that the rules would match.
#
# --exit-code 42: "leak found" (42) must differ from "gitleaks failed" (1), or a broken config would look like a catch.
set -uo pipefail

# Git hooks export GIT_DIR / GIT_INDEX_FILE: without this, the throwaway repos would write to the real one.
unset $(git rev-parse --local-env-vars)

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
config="${1:-$root/.gitleaks.toml}"
case "$config" in /*) ;; *) config="$PWD/$config" ;; esac

command -v gitleaks >/dev/null 2>&1 || { echo "self-test: gitleaks is not installed" >&2; exit 1; }
[ -f "$config" ] || { echo "self-test: no config at $config" >&2; exit 1; }

work="$(mktemp -d)" || exit 1
trap 'rm -rf "$work"' EXIT

failures=0
cases=0

# check <expected exit code> <rule id, or "all"> <path in the repo> <content> <what is proven>
# Every case runs in the three modes we use: staged (pre-commit), history (pre-push, CI), directory (CI).
check() {
  local want="$1" rule="$2" path="$3" content="$4" label="$5"
  local repo mode got
  cases=$((cases + 1))
  repo="$work/case-$cases"
  mkdir -p "$repo/$(dirname "$path")" && git init -q "$repo" && printf '%s\n' "$content" >"$repo/$path" &&
    git -C "$repo" add -A || { echo "self-test: could not build case: $label" >&2; exit 1; }

  local flags=(--config "$config" --no-banner --redact --ignore-gitleaks-allow --exit-code 42 --log-level error)
  [ "$rule" = all ] || flags+=(--enable-rule "$rule")

  for mode in staged history dir; do
    case "$mode" in
      staged) (cd "$repo" && gitleaks git --staged "${flags[@]}") ;;
      history)
        git -C "$repo" -c user.name=self-test -c user.email=self-test@example.invalid -c commit.gpgsign=false \
          commit -q -m sample || { echo "self-test: could not commit case: $label" >&2; exit 1; }
        (cd "$repo" && gitleaks git --log-opts=HEAD "${flags[@]}")
        ;;
      dir) (cd "$repo" && gitleaks dir "${flags[@]}" .) ;;
    esac
    got=$?
    if [ "$got" -eq "$want" ]; then
      echo "ok    $label [$mode]"
    else
      echo "FAIL  $label [$mode]: expected exit $want, got $got"
      failures=$((failures + 1))
    fi
  done
}

bom=$'\xef\xbb\xbf'
name='Invented Person'
first='BookRef'
header="$first,GuestName,FolioID,Arrival,Departure,RoomID"
header_semicolon="\"$first\";\"GuestName\";\"FolioID\";\"Arrival\";\"Departure\";\"RoomID\""
date='14/11/2026 00:00:00'
row="\"XX000900/1\",\"$name\",\"1\",\"$date\",\"$date\",\"1\","
row_plain="XX000900/1;$name;1;$date;$date;1"
# The set and order of columns are not fixed (docs/domain-model.md §8).
header_23="$first,GuestName,FolioID,Arrival,Departure,RoomID,RoomType,Infants,CreatedDate,CreatedBy,Channel"
header_apart="FolioID,$first,Arrival,Departure,GuestName,RoomID"
header_name_first="\"FolioID\";\"GuestName\";\"Arrival\";\"$first\";\"RoomID\""
row_23="\"XX000900/1\",\"$name\",\"1\",\"$date\",\"$date\",\"12\",\"PREMUIM_3\",\"0\",\"$date\",\"STAFF1\",\"\","
sample_row="\"TEST0001/1\",\"Guest 1\",\"1\",\"$date\",\"$date\",\"1\","
prefix='ghp_'
token="${prefix}k3Vq9TzR1mXw7LbN5cYd2HsJ8fGpA4uE6oQi"

H=rezlynx-guest-list-header
R=rezlynx-guest-list-row

check 42 $H report.csv "$bom$header"$'\n'"$row" 'header rule: export with BOM and an invented guest'
check 42 $H report.csv "$header" 'header rule: header without BOM or rows'
check 42 $H report.txt "$header_semicolon" 'header rule: quoted, semicolon-separated header'
check 42 $H report.csv "$bom$header_23" 'header rule: longer header with CreatedDate and CreatedBy'
check 42 $H report.csv "$bom$header_apart" 'header rule: other columns before and between the two names'
check 42 $H report.txt "$header_name_first" 'header rule: GuestName before BookRef'
check 42 $R notes.md "$row_23" 'row rule: a row of the longer export'
check 42 $R notes.md "Example: $row" 'row rule: a guest row pasted into a text file, no header'
check 42 $R notes.txt "$row_plain" 'row rule: unquoted, semicolon-separated row'
check 42 $H docs/report.sample.csv "$bom$header" 'header rule: *.sample.csv outside tests/fixtures is not exempt'
check 42 $R docs/report.sample.csv "$row" 'row rule: *.sample.csv outside tests/fixtures is not exempt'
check 42 $H tests/fixtures/report.csv "$bom$header" 'header rule: tests/fixtures without .sample.csv is not exempt'
check 42 $R tests/fixtures/report.csv "$row" 'row rule: tests/fixtures without .sample.csv is not exempt'
check 42 github-pat src/config.ts "const t = '$token';" 'default rules are on: a GitHub token'
check 42 github-pat tests/fixtures/a.sample.csv "$token" 'default rules still scan the fixtures'
check 42 github-pat src/config.ts "const t = '$token'; // gitleaks:allow" 'an inline gitleaks:allow comment does not help'
check 0 all tests/fixtures/a.sample.csv "$bom$header"$'\n'"$sample_row" 'an anonymised fixture is allowed'
check 0 all src/parse.ts "const HEADER = '$header';" 'column names inside code are allowed'

# scan.sh must fail when it can't scan, instead of passing.
must_fail() {
  local label="$1"
  shift
  if "$@" >/dev/null 2>&1; then
    echo "FAIL  scan.sh: $label: expected a failure, got exit 0"
    failures=$((failures + 1))
  else
    echo "ok    scan.sh: $label"
  fi
}
scan="$root/tools/gitleaks/scan.sh"
must_fail 'fails if gitleaks is not installed' env PATH=/usr/bin:/bin bash "$scan" staged
must_fail 'staged: fails if git cannot read the repo' env GIT_DIR="$work/missing" bash "$scan" staged
must_fail 'history: fails if git cannot read the repo' env GIT_DIR="$work/missing" bash "$scan" history
git init -q "$work/empty"
must_fail 'history: fails if git log fails (no commit yet)' env GIT_DIR="$work/empty/.git" bash "$scan" history
git clone -q --depth 1 "file://$root" "$work/shallow" || { echo "self-test: could not clone" >&2; exit 1; }
must_fail 'history: fails in a shallow clone' env GIT_DIR="$work/shallow/.git" bash "$scan" history

# scan.sh output: what a test run wrote, before CI uploads or publishes it (ADR 0009).
# check_output <expected exit code> <text the output must hold, or ""> <folder> <what is proven>
# The text matters: scan.sh also exits 1 when it can't scan, and that must not look like a catch.
check_output() {
  local want="$1" text="$2" dir="$3" label="$4" out got
  out="$(bash "$scan" output "$dir" 2>&1)"
  got=$?
  if [ "$got" -eq "$want" ] && [[ "$out" == *"$text"* ]] && [[ "$out" != *"$token"* ]]; then
    echo "ok    scan.sh output: $label"
  else
    echo "FAIL  scan.sh output: $label: exit $got (expected $want, with \"$text\" and without the secret itself)"
    failures=$((failures + 1))
  fi
}
command -v zip >/dev/null 2>&1 || { echo "self-test: zip is not installed" >&2; exit 1; }
out="$work/output"
mkdir -p "$out/clean" "$out/text" "$out/trace" "$out/base64" "$out/guest" "$out/empty" "$work/trace"
printf '{"message":"ok"}\n' >"$out/clean/a-result.json"
printf '{"message":"token %s"}\n' "$token" >"$out/text/a-result.json"
printf 'authorization: %s\n' "$token" >"$work/trace/trace.network"
zip -q -j "$out/trace/a-attachment.zip" "$work/trace/trace.network" || { echo "self-test: zip failed" >&2; exit 1; }
printf '<script>d("a.txt","%s")</script>\n' "$(printf 'token %s\n' "$token" | base64 | tr -d '\n')" >"$out/base64/index.html"
printf 'page: %s\n' "$row" >"$out/guest/a-attachment.md"
check_output 0 '' "$out/clean" 'clean test output passes'
check_output 1 github-pat "$out/text" 'a planted secret in a test result'
check_output 1 github-pat "$out/trace" 'a planted secret inside a trace (zip)'
check_output 1 github-pat "$out/base64" 'a planted secret in a text attachment inside the HTML report'
check_output 1 "$R" "$out/guest" 'a guest row in a text attachment'
check_output 1 'nothing to scan' "$out/empty" 'an empty folder fails'
check_output 1 'nothing to scan' "$out/missing" 'a missing folder fails'

# scan.sh warns, without failing, if the installed gitleaks is not the version CI uses. A stand-in reports the version.
# check_version <reported version> <yes|no: warning expected> <what is proven>
check_version() {
  local reported="$1" want="$2" label="$3" err code got=no
  mkdir -p "$work/bin"
  printf '#!/bin/sh\n[ "$1" = version ] && echo "%s"\nexit 0\n' "$reported" >"$work/bin/gitleaks"
  chmod +x "$work/bin/gitleaks"
  err="$(PATH="$work/bin:$PATH" bash "$scan" files 2>&1 >/dev/null)"
  code=$?
  case "$err" in *"$reported"*"$pinned"*) got=yes ;; esac
  if [ "$code" -eq 0 ] && [ "$got" = "$want" ]; then
    echo "ok    scan.sh: $label"
  else
    echo "FAIL  scan.sh: $label: exit $code, warning: $got (expected exit 0, warning: $want)"
    failures=$((failures + 1))
  fi
}
pinned="$(. "$root/tools/gitleaks/version.env" && echo "$GITLEAKS_VERSION")"
[ -n "$pinned" ] || { echo "self-test: no pinned version in tools/gitleaks/version.env" >&2; exit 1; }
check_version 0.0.1 yes 'another gitleaks version: warns with both versions, does not fail'
check_version "$pinned" no 'the pinned gitleaks version: no warning'

if [ "$failures" -ne 0 ]; then
  echo "self-test: $failures check(s) failed" >&2
  exit 1
fi
echo "self-test: all $cases cases passed in 3 modes, and scan.sh fails when it can't scan"
