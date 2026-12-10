#!/usr/bin/env bash
set -euo pipefail

# Validate inputs that flow into API URL paths
if [[ ! "$TARGET_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
  echo "::error::invalid target_repo format"; exit 1
fi

# Validate numeric inputs used in arithmetic
if [[ ! "$MAX_WAIT_TIME" =~ ^[0-9]+$ ]]; then
  echo "::error::invalid max_wait_time"; exit 1
fi
if [[ ! "$CHECK_INTERVAL" =~ ^[0-9]+$ ]]; then
  echo "::error::invalid check_interval"; exit 1
fi
MAX_WAIT_TIME=$((10#$MAX_WAIT_TIME))
CHECK_INTERVAL=$((10#$CHECK_INTERVAL))
if [ "$MAX_WAIT_TIME" -le 0 ]; then
  echo "::error::max_wait_time must be greater than 0"; exit 1
fi
if [ "$CHECK_INTERVAL" -le 0 ]; then
  echo "::error::check_interval must be greater than 0"; exit 1
fi
if [ "$CHECK_INTERVAL" -gt "$MAX_WAIT_TIME" ]; then
  echo "::error::check_interval must be less than or equal to max_wait_time"; exit 1
fi

run_id="${RUN_ID:-}"
run_url="${RUN_URL:-}"

if [[ -z "$run_id" || "$run_id" == "null" || ! "$run_id" =~ ^[0-9]+$ ]]; then
  echo "::error::invalid run_id output from trigger_workflow: '$run_id'"
  exit 1
fi

echo "⏳ Waiting for '$WORKFLOW_NAME' workflow run $run_id to complete..."
echo "📊 Max wait time: ${MAX_WAIT_TIME}s, Check interval: ${CHECK_INTERVAL}s"
echo "🔗 Monitor at: $run_url"

# Invoked indirectly by the cancellation signal trap.
# shellcheck disable=SC2329
cleanup_and_cancel() {
  echo ""
  echo "🚨 Cancellation detected! Attempting to cancel external workflow..."
  echo "🔄 Cancelling workflow run $run_id..."

  cancel_result=$(gh api \
    --method POST \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "/repos/${TARGET_REPO}/actions/runs/$run_id/cancel" 2>&1 || echo "CANCEL_FAILED")

  if [[ "$cancel_result" == *"CANCEL_FAILED"* ]]; then
    echo "⚠️  Could not cancel external workflow (may already be completed)"
    echo "🔗 Check status manually at: $run_url"
  else
    echo "✅ External workflow cancellation requested successfully"
    echo "🔗 Verify cancellation at: $run_url"
  fi

  echo "🏁 Cleanup completed. Exiting..."
  exit 1
}

# Register signal handlers (primary cancellation mechanism)
trap 'cleanup_and_cancel' TERM INT

# Keep one overall deadline across token mints and leave ten minutes of token headroom.
chunk_started_at=$((10#$(date +%s)))
wait_started_at=${WAIT_STARTED_AT:-$chunk_started_at}
if [[ ! "$wait_started_at" =~ ^[0-9]+$ ]]; then
  echo "::error::invalid wait_started_at"; exit 1
fi
wait_started_at=$((10#$wait_started_at))
echo "wait_started_at=$wait_started_at" >> "$GITHUB_OUTPUT"
wait_deadline=$((wait_started_at + MAX_WAIT_TIME))
chunk_deadline=$wait_deadline
if [ "$CHUNKED_WAIT" = "true" ] && [ $((chunk_started_at + 3000)) -lt "$chunk_deadline" ]; then
  chunk_deadline=$((chunk_started_at + 3000))
fi
now=$chunk_started_at
elapsed_time=$((now - wait_started_at))

while [ "$now" -lt "$chunk_deadline" ]; do
  # Get workflow run details. Capture stderr separately so a
  # successful call with stderr noise can not corrupt the JSON.
  run_data_stderr=$(mktemp)
  if ! run_data=$(gh api \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "/repos/${TARGET_REPO}/actions/runs/$run_id" 2>"$run_data_stderr"); then
    echo "::error::failed to fetch run details for $run_id"
    if [ -s "$run_data_stderr" ]; then
      echo "gh stderr:"
      cat "$run_data_stderr"
    fi
    rm -f "$run_data_stderr"
    echo "🔗 Check status manually at: $run_url"
    echo "status=error" >> "$GITHUB_OUTPUT"
    echo "conclusion=error" >> "$GITHUB_OUTPUT"
    exit 1
  fi
  rm -f "$run_data_stderr"

  run_status=$(echo "$run_data" | jq -r '.status')
  run_conclusion=$(echo "$run_data" | jq -r '.conclusion')

  echo "📈 Status: $run_status | Conclusion: $run_conclusion | Elapsed: ${elapsed_time}s"

  # Check if workflow is completed
  if [ "$run_status" = "completed" ]; then
    echo "🏁 '$WORKFLOW_NAME' workflow completed with conclusion: $run_conclusion"

    # Output results for GitHub Actions
    echo "status=$run_status" >> "$GITHUB_OUTPUT"
    echo "conclusion=$run_conclusion" >> "$GITHUB_OUTPUT"

    # Exit with appropriate code based on conclusion
    if [ "$run_conclusion" = "success" ]; then
      echo "✅ '$WORKFLOW_NAME' workflow passed!"
      exit 0
    else
      echo "❌ '$WORKFLOW_NAME' workflow failed with conclusion: $run_conclusion"
      echo "🔗 Check details at: $run_url"
      exit 1
    fi
  fi

  # Stop at the nearer deadline even when the polling interval is longer.
  now=$((10#$(date +%s)))
  remaining_time=$((chunk_deadline - now))
  if [ "$remaining_time" -gt 0 ]; then
    sleep_time=$CHECK_INTERVAL
    if [ "$sleep_time" -gt "$remaining_time" ]; then
      sleep_time=$remaining_time
    fi
    sleep "$sleep_time"
  fi
  now=$((10#$(date +%s)))
  elapsed_time=$((now - wait_started_at))
done

if [ "$CHUNKED_WAIT" = "true" ] && [ "$CHUNK_NUMBER" -lt 3 ] && [ "$now" -lt "$wait_deadline" ]; then
  echo "continue_wait=true" >> "$GITHUB_OUTPUT"
  exit 0
fi

# Timeout reached
echo "::error::'$WORKFLOW_NAME' did not complete within ${MAX_WAIT_TIME}s: $run_url"
echo "status=timeout" >> "$GITHUB_OUTPUT"
echo "conclusion=timeout" >> "$GITHUB_OUTPUT"
exit 1
