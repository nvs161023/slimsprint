# Public stage static assets only. Mutable photo paths have bounded freshness;
# new pages use a catalogue revision query. Do not mark mutable URLs immutable.
stage_cache_for() {
  local file=$1
  if [[ "$file" =~ ^docs/account/account\.[a-f0-9]{16}\.(css|js)$ || "$file" =~ ^docs/dev/menu/(account-workspace|smart-cooking|recipe-instructions|smart-cooking-sync|reminders-core|workspace-bundle)\.[a-f0-9]{16}\.(css|js)$ || "$file" =~ ^docs/dev/menu/recipe-images\.[a-f0-9]{16}\.json$ ]]; then
    printf '%s\n' 'public, max-age=31536000, immutable'
  elif [[ "$file" =~ ^docs/dev/menu/images/recipe-[1-9][0-9]*\.webp$ ]]; then
    printf '%s\n' 'public, max-age=3600, must-revalidate'
  else
    printf '%s\n' 'no-cache'
  fi
}
stage_cache_normalize() {
  printf '%s\n' "$1" | tr '[:upper:]' '[:lower:]' | tr -d '\r\t ' | tr ',' '\n' | sed '/^$/d' | sort
}
stage_cache_ok() {
  local expected=$1 headers=$2 actual
  # Preserve the prior no-cache handling for unrelated objects.
  if [[ "$expected" == 'no-cache' ]]; then return 0; fi
  actual=$(awk 'tolower($0) ~ /^cache-control:/ {sub(/^[^:]*:/,"");print}' "$headers")
  [[ "$(stage_cache_normalize "$actual")" == "$(stage_cache_normalize "$expected")" ]]
}
