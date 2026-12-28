# Пример интеграции

Пример для Bash с curl и jq. Создаёт пространство, добавляет тег, назначает задачу владельцу ключа, переносит её во вторую колонку и оставляет комментарий.

```bash
set -euo pipefail
BASE=https://board.example.org/api
read -rs -p 'API token: ' TOKEN
request() {
  curl -fsS -X "$1" "$BASE/$2" -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' --data "$3"
}
me=$(curl -fsS "$BASE/me" -H "Authorization: Bearer $TOKEN" | jq -r .id)
space=$(request POST spaces '{"name":"Сайт"}' | jq -r .id)
cols=$(curl -fsS "$BASE/columns?space=$space" -H "Authorization: Bearer $TOKEN" | jq 'sort_by(.order)')
first=$(jq -r '.[0].id' <<<"$cols")
next=$(jq -r '.[1].id' <<<"$cols")
tag=$(request POST tags "{\"space\":\"$space\",\"name\":\"Срочно\",\"color\":3}" | jq -r .id)
task=$(request POST tasks "$(jq -nc --arg s "$space" --arg c "$first" --arg t "$tag" --arg u "$me" \
 '{title:"Проверить главную",space:$s,column:$c,tags:[$t],assignees:[$u],due:"2027-01-15"}')" | jq -r .id)
request PATCH "tasks/$task" "{\"column\":\"$next\"}"
request POST comments "{\"task\":\"$task\",\"text\":\"Взял в работу\"}"
```

Сценарий записывает данные. Используйте тестовое пространство и права view, keys, spaceCreate, tagCreate, taskCreate, taskEdit и comments. При повторном запуске создаётся ещё одно пространство.
