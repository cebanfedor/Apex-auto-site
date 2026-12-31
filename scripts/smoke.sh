#!/usr/bin/env bash
# Дымовая проверка прода: ключевые страницы, статика и API каталога.
# Запуск: scripts/smoke.sh [https://apexauto.md]   Код выхода 1 — что-то не работает.
# Проверки идут ПОСЛЕДОВАТЕЛЬНО (под ≥4 параллельными запросами каталог отдаёт 503) и с одним повтором:
# единичный сбой сети не считается падением, а два подряд — считается.
BASE="${1:-https://apexauto.md}"
FAIL=0
SLOW_MS=8000

say() { printf '%s\n' "$*"; }

# check_page <путь> <подстрока в теле> [мин. размер, байт]
check_page() {
  local path="$1" needle="$2" minsize="${3:-5000}" try out code size ms
  for try in 1 2; do
    out=$(curl -s -m 25 -o /tmp/smoke_body -w '%{http_code} %{size_download} %{time_total}' "$BASE$path")
    code=${out%% *}; size=$(echo "$out" | awk '{print $2}'); ms=$(echo "$out" | awk '{printf "%d", $3*1000}')
    if [ "$code" = "200" ] && [ "$size" -ge "$minsize" ] && grep -q -- "$needle" /tmp/smoke_body; then
      say "ok   $path  ${ms}мс  ${size}Б"
      [ "$ms" -gt "$SLOW_MS" ] && say "warn $path медленно: ${ms}мс"
      return 0
    fi
    sleep 3
  done
  say "FAIL $path  http=$code size=$size (ждали «$needle»)"; FAIL=1
}

# check_json <путь> <regex, который должен найтись в ответе>
check_json() {
  local path="$1" pattern="$2" try out code ms
  for try in 1 2; do
    out=$(curl -s -m 40 -o /tmp/smoke_body -w '%{http_code} %{time_total}' "$BASE$path&_x=$RANDOM$RANDOM")
    code=${out%% *}; ms=$(echo "$out" | awk '{printf "%d", $2*1000}')
    if [ "$code" = "200" ] && grep -Eq -- "$pattern" /tmp/smoke_body; then
      say "ok   ${path%%&*}  ${ms}мс"
      [ "$ms" -gt "$SLOW_MS" ] && say "warn ${path%%&*} медленно: ${ms}мс"
      return 0
    fi
    sleep 5
  done
  say "FAIL ${path}  http=$code (ждали /$pattern/)"; FAIL=1
}

check_page "/" "Apex"
check_page "/auctions" "Apex"
check_page "/in-transit" "Apex"
check_page "/about" "Apex" 3000
check_page "/contacts" "Apex" 3000
check_page "/cabinet" "Apex" 3000
check_page "/manheim" "Apex" 3000
check_page "/styles.css" "--red" 3000
check_page "/auctions.js" "auctions" 50000
check_json "/api/auctions?action=search&make=16&yearFrom=2019&per_page=24" '"ok":true.*"total":[1-9]|"total":[1-9].*"ok":true'
check_json "/api/auctions?action=facets&tab=all&yearFrom=2019&yearTo=2023" '"ok":true'

if [ "$FAIL" = "0" ]; then say "SMOKE OK"; else say "SMOKE FAILED"; fi
exit "$FAIL"
