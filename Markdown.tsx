import React, { useState, useRef } from "react";
import { Button, ButtonGroup } from "./kit/components/button";
import { Input, Textarea } from "./kit/components/forms";

const Preview = React.lazy(() => import("./MarkdownPreview"));
export function Description({ text }: { text: string }) {
  return (
    <React.Suspense fallback={<p>Загрузка…</p>}>
      <Preview text={text} />
    </React.Suspense>
  );
}
type Tool = [string, string, string, string?, string?];
export const tools: Tool[][] = [
  [
    ["format_bold", "Жирный", "**", "**"],
    ["format_italic", "Курсив", "_", "_"],
    ["format_strikethrough", "Зачёркнутый", "~~", "~~"],
  ],
  [
    ["link", "Ссылка", "link"],
    ["image", "Изображение по ссылке", "image"],
  ],
  [
    ["title", "Заголовок", "## "],
    ["format_list_bulleted", "Список", "- "],
    ["format_list_numbered", "Нумерация", "1. "],
    ["checklist", "Чек-лист", "- [ ] "],
    ["format_quote", "Цитата", "> "],
  ],
  [
    ["code", "Код", "`", "`"],
    ["data_object", "Блок кода", "\n```\n", "\n```\n"],
    [
      "table_chart",
      "Таблица",
      "\n| ",
      " | Значение |\n| --- | --- |\n| Строка | Данные |\n",
      "Поле",
    ],
    ["horizontal_rule", "Разделитель", "\n\n---\n\n", "", ""],
    ["functions", "Формула", "$", "$", "x^2"],
  ],
];
export function Editor({
  initial = "",
  existing,
}: {
  initial?: string;
  existing: boolean;
}) {
  const [value, setValue] = useState(initial),
    [preview, show] = useState(existing && !!initial),
    [link, setLink] = useState(""),
    [url, setUrl] = useState(""),
    [title, setTitle] = useState("");
  const root = useRef<HTMLDivElement>(null);
  function insert(before: string, after = "", hint = "Текст") {
    const input = root.current!.querySelector("textarea")!;
    let a = input.selectionStart,
      b = input.selectionEnd;
    const selection = value.slice(a, b);
    if (before === "link" || before === "image") {
      setLink(before);
      setUrl("");
      setTitle(selection);
      return;
    }
    let middle = selection || hint;
    if (before.startsWith("![") || before === "[") middle = hint;
    if (!after && before.endsWith(" ") && before !== "\n| ") {
      if (a > 0 && value[a - 1] !== "\n") before = "\n" + before;
      let index = 1;
      middle = middle.replace(
        /\n/g,
        () =>
          "\n" + (before.trim() === "1." ? ++index + ". " : before.trimStart()),
      );
    }
    if (
      before &&
      after &&
      before === after &&
      value.slice(Math.max(0, a - before.length), a) === before &&
      value.slice(b, b + after.length) === after
    ) {
      a -= before.length;
      b += after.length;
      before = "";
      after = "";
    }
    const result = value.slice(0, a) + before + middle + after + value.slice(b);
    setValue(result);
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(
        a + before.length,
        a + before.length + middle.length,
      );
    });
  }
  function apply() {
    if (!/^https?:\/\/[^\s]+$/i.test(url)) return;
    insert(
      link === "image" ? "![" : "[",
      "](<" + url.replaceAll(">", "%3E").replaceAll("<", "%3C") + ">)",
      title.replaceAll("]", "\\]") || (link === "image" ? "Изображение" : url),
    );
    setLink("");
  }
  return (
    <div
      ref={root}
      className="editor"
      onKeyDown={(e) => {
        if (link && e.key === "Enter") {
          e.preventDefault();
          apply();
          return;
        }
        if (link && e.key === "Escape") {
          e.stopPropagation();
          setLink("");
          return;
        }
        if (
          !preview &&
          (e.ctrlKey || e.metaKey) &&
          e.target instanceof HTMLTextAreaElement
        ) {
          const tool = (
            {
              KeyB: tools[0][0],
              KeyI: tools[0][1],
              KeyK: tools[1][0],
            } as Record<string, Tool>
          )[e.code];
          if (tool) {
            e.preventDefault();
            insert(tool[2], tool[3]);
          }
        }
      }}
    >
      <div className="row">
        Описание
        <Button
          size="small"
          className="end"
          variant="ghost"
          icon={preview ? "edit" : "visibility"}
          onClick={() => {
            show(!preview);
            setLink("");
          }}
        >
          {preview ? "Редактировать" : "Предпросмотр"}
        </Button>
      </div>
      <div hidden={preview}>
        <div
          className="formatbar"
          role="toolbar"
          aria-label="Форматирование Markdown"
        >
          {tools.map((group) => (
            <ButtonGroup key={group[0][0]}>
              {group.map(([icon, label, before, after, hint]) => (
                <Button
                  key={icon}
                  icon={icon}
                  title={label}
                  ariaLabel={label}
                  size="small"
                  onClick={() => insert(before, after, hint)}
                />
              ))}
            </ButtonGroup>
          ))}
        </div>
        {link && (
          <div className="linkbox">
            <Input
              autoFocus
              value={url}
              placeholder="https://…"
              onChange={setUrl}
            />
            <Input
              placeholder={
                link === "image" ? "Описание изображения" : "Текст ссылки"
              }
              value={title}
              onChange={setTitle}
            />
            <div className="row">
              <Button
                size="small"
                disabled={!/^https?:\/\/[^\s]+$/i.test(url)}
                onClick={apply}
              >
                Вставить
              </Button>
              <Button size="small" variant="ghost" onClick={() => setLink("")}>
                Отмена
              </Button>
            </div>
          </div>
        )}
        <Textarea
          name="description"
          rows={7}
          maxLength={20000}
          value={value}
          onChange={setValue}
          placeholder="Текст в Markdown"
        />
      </div>
      {preview && <Description text={value || "Описание не заполнено"} />}
    </div>
  );
}
