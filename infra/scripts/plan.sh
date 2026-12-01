#!/usr/bin/env bash
# infra/envs/prod の plan を tfplan に書き、変わるか（changes）と、消すものを含むか（destroys: delete か replace）を GITHUB_OUTPUT に出す。
# 引数はそのまま tofu plan に渡す（PR の plan SA は state を書けないので -lock=false）
set -euo pipefail
dir=infra/envs/prod
tofu -chdir="$dir" init -input=false -no-color >/dev/null
set +e
tofu -chdir="$dir" plan -input=false -no-color -detailed-exitcode -out=tfplan "$@" >plan.txt
code=$?
set -e
cat plan.txt
if [ "$code" -eq 1 ]; then exit 1; fi
changes=false
if [ "$code" -eq 2 ]; then changes=true; fi
destroys=$(tofu -chdir="$dir" show -json tfplan | jq '[.resource_changes[]? | select(.change.actions | index("delete"))] | length > 0')
{
  echo "changes=$changes"
  echo "destroys=$destroys"
} >>"${GITHUB_OUTPUT:-/dev/null}"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "changes: $changes / destroys: $destroys"
    echo '```'
    grep -E '^(  [#~+-]|Plan:|No changes)' plan.txt | tail -c 60000
    echo '```'
  } >>"$GITHUB_STEP_SUMMARY"
fi
