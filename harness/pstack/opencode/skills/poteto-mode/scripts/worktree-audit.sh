#!/usr/bin/env bash
# Read-only worktree prune audit. Classifies every git worktree by size, merge
# state, uncommitted work, remote/PR state, and the most recent OpenCode session
# (root or linked child) whose directory is the worktree. Emits a table sorted by
# size with a suggested bucket. Never deletes anything; deletion stays a
# human-gated step in the playbook. Missing evidence reads as unknown, never as
# inactive or clean. Set PSTACK_OPENCODE_SERVER to query a server URL instead of
# the background service.
#
# Usage: worktree-audit.sh [-b|--base <ref>] [repo-path]
#   repo-path defaults to the current repo.
#   -b sets the ref the MERGED column checks against (e.g. origin/integration).
#   Without it the base is origin/HEAD, then origin/main, then origin/master.
#   origin/HEAD is the remote's default branch, not necessarily the branch PRs
#   merge into; pass -b when they differ.
set -u

base=""
while [ $# -gt 0 ]; do
	case "$1" in
	-b|--base) [ $# -ge 2 ] || { echo "error: $1 needs a ref" >&2; exit 2; }; base="$2"; shift 2 ;;
	-h|--help) sed -n '2,/^set -u/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 0 ;;
	-*) echo "error: unknown option: $1" >&2; exit 2 ;;
	*) break ;;
	esac
done

repo="${1:-$(git rev-parse --show-toplevel 2>/dev/null)}"
[ -z "$repo" ] && { echo "not in a git repo; pass a repo path" >&2; exit 1; }
cd "$repo" || exit 1
git rev-parse --git-dir >/dev/null 2>&1 || { echo "error: not a git repo: $repo" >&2; exit 1; }

# Worktree paths, read NUL-delimited so spaces and newlines survive. The main
# worktree is the first entry; everything else is a candidate.
wts=()
while IFS= read -r -d '' rec; do
	case "$rec" in worktree\ *) wts+=("${rec#worktree }") ;; esac
done < <(git worktree list --porcelain -z)
[ ${#wts[@]} -gt 0 ] || { echo "error: git worktree list failed" >&2; exit 1; }
main_wt="${wts[0]}"

if [ -z "$base" ]; then
	for cand in "$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null)" origin/main origin/master; do
		[ -n "$cand" ] && git rev-parse --verify --quiet "$cand^{commit}" >/dev/null && { base="$cand"; break; }
	done
	[ -z "$base" ] && { echo "error: no base ref (origin/HEAD, origin/main, origin/master all missing); pass -b <ref>" >&2; exit 1; }
	echo "warn: no -b given; MERGED checks against $base" >&2
fi

# The base drives the merge check. The fetch is best-effort (stale is fine for
# a first pass) and runs before the check, since -b may name a branch not
# fetched yet. The explicit refspec creates it even in a single-branch clone.
case "$base" in
origin/*) git fetch origin "+refs/heads/${base#origin/}:refs/remotes/$base" --quiet 2>/dev/null \
	|| echo "warn: could not fetch $base; merged column may be stale" >&2 ;;
esac
git rev-parse --verify --quiet "$base^{commit}" >/dev/null 2>&1 || { echo "error: base ref not found: $base" >&2; exit 1; }

# GNU coreutils (Linux, Homebrew gnubin) reads `date -r` as a file.
if date -d @0 >/dev/null 2>&1; then fmt_day() { date -d "@$1" '+%Y-%m-%d'; }
else fmt_day() { date -r "$1" '+%Y-%m-%d'; }; fi

# PR state by branch, fetched once as [{number, state, head}] with a lowercase
# state. Origin when its CLI can read this repo's PRs, otherwise gh. Empty when
# neither can.
prs=$(mktemp)
status=$(mktemp)
if command -v origin >/dev/null 2>&1 \
	&& raw=$(origin pr list --author "@me" --state all --limit 1000 \
		--json number,status,headRef 2>/dev/null); then
	printf '%s' "$raw" | jq '[.[] | {number, state: .status, head: .headRef}]' > "$prs" 2>/dev/null
elif raw=$(gh pr list --author "@me" --state all --limit 1000 \
	--json number,state,headRefName 2>/dev/null); then
	printf '%s' "$raw" | jq '[.[] | {number, state: (.state | ascii_downcase), head: .headRefName}]' > "$prs" 2>/dev/null
fi
[ -s "$prs" ] || echo "[]" > "$prs"

now=$(date +%s)
oc_server=()
[ -n "${PSTACK_OPENCODE_SERVER:-}" ] && oc_server=(--server "$PSTACK_OPENCODE_SERVER")

# Newest OpenCode session, child sessions included, whose directory is exactly
# $1. Prints "<epoch-seconds> <busy:0|1> <id>[<parent]" or "none"; returns 1
# when the evidence is missing or unreadable. The list is newest first, so the
# first page of one answers the question; an empty page that still offers a
# next cursor is not trusted.
newest_session() {
	command -v opencode >/dev/null 2>&1 && command -v jq >/dev/null 2>&1 || return 1
	local raw
	raw=$(opencode ${oc_server[@]+"${oc_server[@]}"} api session.list --param limit=1 --param order=desc \
		--param "directory=$1" 2>/dev/null) || return 1
	printf '%s' "$raw" | jq -er '
		if (.data | type) != "array" then error("no data")
		elif (.data | length) == 0 then
			if .cursor.next == null then "none" else error("paged") end
		else .data[0]
			| ([.time.updated, .time.busy] | map(numbers) | max) as $ts
			| if $ts == null or (.id | type) != "string" then error("no time") else
				"\($ts / 1000 | floor) \(if .time.busy != null and .time.idle == null then 1 else 0 end) \(.id)\(if .parentID then "<" + .parentID else "" end)"
			end
		end' 2>/dev/null
}

echo "# base: $base"
printf "SIZE\tAGE\tMERGED\tDIRTY\tREMOTE\tPR\tLAST_CHAT\tSESSION\tBUCKET\tWORKTREE\n"

for wt in "${wts[@]:1}"; do
	size=$(du -sh "$wt" 2>/dev/null | awk '{print $1}')
	head=$(git -C "$wt" rev-parse HEAD 2>/dev/null)
	head_ts=$(git -C "$wt" log -1 --format='%ct' HEAD 2>/dev/null || echo 0)
	age=$([ "$head_ts" -gt 0 ] 2>/dev/null && echo "$(( (now - head_ts) / 86400 ))d" || echo "?")

	# Squash-merged branches are not ancestors of the base, so PR state is the
	# real signal; merge-base only catches fast-forward/rebase merges.
	git merge-base --is-ancestor "$head" "$base" 2>/dev/null && merged=YES || merged=no

	# Count tracked edits and untracked files from NUL-delimited status. A
	# rename or copy carries its source path as one extra record. A failed read
	# is unknown, never clean.
	tracked=0; untracked=0; skip=
	if git -C "$wt" status --porcelain=v1 -z >"$status" 2>/dev/null; then
		while IFS= read -r -d '' rec; do
			if [ -n "$skip" ]; then skip=; continue; fi
			if [ "${rec:0:2}" = '??' ]; then untracked=$((untracked + 1)); continue; fi
			tracked=$((tracked + 1))
			case "${rec:0:2}" in *R*|*C*) skip=1 ;; esac
		done <"$status"
		if [ "$tracked" -gt 0 ]; then dirty="wip:$tracked"
		elif [ "$untracked" -gt 0 ]; then dirty="untracked:$untracked"
		else dirty=clean; fi
	else dirty=unknown; fi

	branch=$(git -C "$wt" symbolic-ref --quiet --short HEAD 2>/dev/null || echo "")
	if [ -z "$branch" ]; then remote=detached
	elif git -C "$wt" show-ref --verify --quiet "refs/remotes/origin/$branch"; then
		[ "$(git -C "$wt" rev-parse "origin/$branch" 2>/dev/null)" = "$head" ] \
			&& remote=pushed \
			|| remote="ahead$(git -C "$wt" rev-list --count "origin/$branch..HEAD" 2>/dev/null)"
	else remote=no-remote; fi

	pr=$([ -n "$branch" ] && jq -r --arg b "$branch" \
		'.[] | select(.head==$b) | "#\(.number)/\(.state)"' "$prs" 2>/dev/null | head -1)
	[ -z "$pr" ] && pr="-"

	# Newest OpenCode session in this worktree, under its listed and real path.
	last=none; sess=-; recent=no
	real=$(cd "$wt" 2>/dev/null && pwd -P)
	[ "$real" = "$wt" ] && real=
	for dir in "$wt" ${real:+"$real"}; do
		if ! found=$(newest_session "$dir"); then last=unknown; sess=-; recent=unknown; break; fi
		[ "$found" = none ] && continue
		read -r ts busy id <<<"$found"
		if [ "$last" = none ] || [ "$ts" -gt "${last_ts:-0}" ]; then
			last_ts=$ts; last=$(fmt_day "$ts" 2>/dev/null || echo "$ts"); sess=$id
			{ [ "$busy" = 1 ] || [ $(( (now - ts) / 86400 )) -le 4 ]; } && recent=yes || recent=no
		fi
	done
	last_ts=0

	case "$dirty" in unknown) bucket=hold-unknown ;; wip:*) bucket=hold-wip ;; *)
		case "$pr" in */open|*/draft) bucket=hold-open-pr ;; *)
			if [ "$recent" = unknown ]; then bucket=verify-unknown-chat
			elif [ "$recent" = yes ]; then bucket=verify-recent-chat
			elif [ "$dirty" != clean ]; then bucket=review-untracked
			elif [ "$merged" = YES ] || [ "$pr" != "-" ]; then bucket=safe
			else bucket=review; fi ;;
		esac ;;
	esac

	printf "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n" \
		"$size" "$age" "$merged" "$dirty" "$remote" "$pr" "$last" "$sess" "$bucket" "$wt"
done | sort -t$'\t' -k1,1 -rh

rm -f "$prs" "$status"
