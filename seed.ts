import type { Stored } from "./models.ts";
import { randomUUID as uid } from "node:crypto";
export const make = (kind: string, fields: Partial<Stored>): Stored => ({
  id: uid(),
  kind,
  ...fields,
});
export function space(name: string) {
  const s = make("spaces", { name });
  return [
    s,
    ...["К выполнению", "В работе", "На проверке", "Готово"].map((name, i) =>
      make("columns", { name, space: s.id, order: i, done: i === 3 }),
    ),
  ];
}
export function sample(admin: Stored) {
  const team = [
    admin,
    ...["Мария Волкова", "Иван Смирнов", "София Орлова", "Денис Ким"].map(
      (login) => make("users", { login, admin: false, disabled: false }),
    ),
  ];
  const [s, ...cols] = space("Разработка");
  const tags = ["Дизайн", "Frontend", "Backend", "Исследование", "Контент"].map(
    (name, color) => make("tags", { name, color, space: s.id }),
  );
  const rows = [...team, s, ...cols, ...tags, ...space("Маркетинг")];
  const add = (
    c: number,
    title: string,
    t: number,
    u: number,
    days: number,
    description = "",
    n = 0,
  ) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const task = make("tasks", {
      title,
      description,
      space: s.id,
      column: cols[c].id,
      tags: [tags[t].id],
      assignees: [team[u].id],
      due: d.toISOString().slice(0, 10),

      order: rows.length,
    });
    rows.push(task);
    for (let i = 0; i < n; i++)
      rows.push(
        make("comments", {
          task: task.id,
          author: team[(u + i + 1) % 5].id,
          text: [
            "Есть примеры из прошлого спринта?",
            "Да, добавлю в описание.",
            "Давайте обсудим на встрече.",
          ][i],
          created: new Date().toISOString(),
        }),
      );
  };
  add(0, "Подготовить иллюстрации для лендинга", 0, 1, 2, "", 2);
  add(
    0,
    "Настроить уведомления",
    2,
    2,
    4,
    "Добавить оповещения о новых комментариях и смене статуса.",
    1,
  );
  add(0, "Анализ конкурентов", 3, 3, 6);
  add(
    1,
    "Обновить дизайн-систему",
    0,
    3,
    0,
    "Собрать компоненты и привести к единому стилю.",
    3,
  );
  add(1, "Адаптивная вёрстка главной страницы", 1, 0, 1, "", 1);
  add(1, "Подключить авторизацию", 2, 4, 3);
  add(
    2,
    "Страница профиля",
    1,
    0,
    1,
    "Проверить отображение на мобильных устройствах.",
    2,
  );
  add(2, "Тексты для онбординга", 4, 1, 3);
  add(3, "Настроить CI/CD", 2, 4, -2, "", 1);
  add(
    3,
    "Собрать референсы",
    3,
    3,
    -1,
    "Подобрать примеры навигации и структуры разделов.",
  );
  return rows;
}
