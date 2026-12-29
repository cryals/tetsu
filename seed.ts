import { newDocument } from "./collaboration.ts";
import type { Stored } from "./models.ts";
import { randomUUID as uid } from "node:crypto";
export const make = (kind: string, fields: Partial<Stored>): Stored => ({
  id: uid(),
  kind,
  ...fields,
});
export function createFile(
  space: string,
  owner: string,
  name: string,
  type: Stored["type"],
  parent = "",
) {
  const created = new Date().toISOString();
  return make("files", {
    space,
    owner,
    name,
    type,
    parent,
    created,
    updated: created,
  });
}
export function boardColumns(board: Stored) {
  return ["К выполнению", "В работе", "На проверке", "Готово"].map((name, i) =>
    make("columns", {
      name,
      space: board.space,
      board: board.id,
      order: i,
      done: i === 3,
    }),
  );
}
export function space(name: string, owner: string) {
  const s = make("spaces", { name, owner });
  const board = createFile(s.id, owner, "Канбан", "board");
  return [s, board, ...boardColumns(board)];
}
export function sample(admin: Stored) {
  const team = [
    admin,
    ...["Мария Волкова", "Иван Смирнов", "София Орлова", "Денис Ким"].map(
      (login) => make("users", { login, admin: false, disabled: false }),
    ),
  ];
  const [s, board, ...cols] = space("Разработка", admin.id);
  const tags = ["Дизайн", "Frontend", "Backend", "Исследование", "Контент"].map(
    (name, color) => make("tags", { name, color, space: s.id }),
  );
  const rows = [
    ...team,
    s,
    board,
    ...cols,
    ...tags,
    ...space("Маркетинг", admin.id),
  ];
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
      board: board.id,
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
  const folder = createFile(s.id, admin.id, "Документация", "folder");
  const plan = createFile(s.id, admin.id, "План релиза", "doc", folder.id);
  const design = createFile(s.id, admin.id, "Дизайн-система", "doc", folder.id);
  const notes = createFile(s.id, admin.id, "Заметки встречи", "doc");
  const backlog = createFile(s.id, admin.id, "Бэклог", "board");
  rows.push(
    folder,
    plan,
    design,
    notes,
    backlog,
    ...boardColumns(backlog),
    newDocument(
      plan,
      [
        "В этом спринте выпускаем **личный кабинет** и обновляем главную страницу.",
        "",
        "## Перед запуском",
        "",
        "- [x] Согласовать макеты с командой дизайна",
        "- [x] Проверить вход с временным паролем",
        "- [ ] Пройти сценарий регистрации на телефоне",
        "- [ ] Подготовить письмо для первых пользователей",
        "",
        "## Ответственные",
        "",
        "| Направление | Исполнитель |",
        "| --- | --- |",
        "| Интерфейс | Мария Волкова |",
        "| Авторизация | Денис Ким |",
        "| Тестирование | София Орлова |",
        "",
        "> Решение о запуске примем после проверки мобильной версии.",
      ].join("\n"),
    ),
    newDocument(
      design,
      "## Цвет и типографика\n\nИспользуем палитру Navy и шрифт Inter. Для дат и значений счётчиков - JetBrains Mono.",
    ),
    newDocument(
      notes,
      "## Итоги встречи\n\n1. Оставляем четыре этапа работы с задачами.\n2. Переносим идеи следующего спринта в бэклог.",
    ),
  );
  for (const [index, text] of [
    "Макеты готовы, добавила мобильную версию.",
    "Проверю форму входа после обеда.",
  ].entries())
    rows.push(
      make("chat", {
        space: s.id,
        author: team[index + 1].id,
        text,
        created: new Date(Date.now() - (2 - index) * 60000).toISOString(),
      }),
    );
  return rows;
}
