import React, { useEffect, useState, useRef } from "react";
import { Button, ButtonGroup } from "./kit/components/button";
import { Input, Textarea } from "./kit/components/forms";
import {
  isHttpUrl,
  isLinkTarget,
  isWikiLink,
  searchWikiFiles,
  useFileLinks,
} from "./fileLinks";
import type { WorkspaceFile } from "./models";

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
type Suggest = {
  start: number;
  end: number;
  items: WorkspaceFile[];
  active: number;
};
export function Editor({
  initial = "",
  existing,
}: {
  initial?: string;
  existing: boolean;
}) {
  const links = useFileLinks();
  const [value, setValue] = useState(initial),
    [preview, show] = useState(existing && !!initial),
    [link, setLink] = useState(""),
    [url, setUrl] = useState(""),
    [title, setTitle] = useState(""),
    [suggest, setSuggest] = useState<Suggest | null>(null);
  const root = useRef<HTMLDivElement>(null);
  function detect(input: HTMLTextAreaElement) {
    const pos = input.selectionStart;
    if (input.selectionStart !== input.selectionEnd || link) {
      setSuggest((current) => (current ? null : current));
      return;
    }
    const before = input.value.slice(Math.max(0, pos - 120), pos);
    const match = before.match(/\[\[([^\[\]\n|#]*)$/);
    const items = match
      ? searchWikiFiles(match[1], links.files, links.currentFile).slice(0, 8)
      : [];
    if (!match || !items.length) {
      setSuggest((current) => (current ? null : current));
      return;
    }
    const start = pos - match[1].length;
    setSuggest((previous) => ({
      start,
      end: pos,
      items,
      active:
        previous && previous.start === start
          ? Math.min(previous.active, items.length - 1)
          : 0,
    }));
  }
  function choose(file: WorkspaceFile) {
    if (!suggest) return;
    const input = root.current?.querySelector("textarea");
    if (!input) return;
    const { start, end } = suggest;
    const tail = value.slice(end, end + 2) === "]]" ? end + 2 : end;
    const inserted = file.name + "]]";
    setValue(value.slice(0, start) + inserted + value.slice(tail));
    setSuggest(null);
    requestAnimationFrame(() => {
      input.focus();
      const caret = start + inserted.length;
      input.setSelectionRange(caret, caret);
    });
  }
  useEffect(() => {
    const input = root.current?.querySelector("textarea");
    if (input && document.activeElement === input) detect(input);
  }, [value, link]);
  function insert(before: string, after = "", hint = "Текст") {
    const input = root.current!.querySelector("textarea")!;
    let a = input.selectionStart,
      b = input.selectionEnd;
    setSuggest(null);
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
    const raw = url.trim();
    if (!(link === "image" ? isHttpUrl(raw) : isLinkTarget(raw))) return;
    if (link !== "image" && isWikiLink(raw)) {
      const input = root.current?.querySelector("textarea");
      if (!input) return;
      const a = input.selectionStart,
        b = input.selectionEnd;
      const inner = raw.slice(2, -2).trim();
      const target = inner.split("|")[0].trim();
      const wiki =
        "[[" +
        (title.trim() ? target + "|" + title.trim() : inner) +
        "]]";
      setValue(value.slice(0, a) + wiki + value.slice(b));
      setSuggest(null);
      setLink("");
      requestAnimationFrame(() => {
        input.focus();
        const caret = a + wiki.length;
        input.setSelectionRange(caret, caret);
      });
      return;
    }
    insert(
      link === "image" ? "![" : "[",
      "](<" + raw.replaceAll(">", "%3E").replaceAll("<", "%3C") + ">)",
      title.replaceAll("]", "\\]") || (link === "image" ? "Изображение" : raw),
    );
    setLink("");
  }
  return (
    <div
      ref={root}
      className="editor"
      onBlur={(e) => {
        if (
          !(
            e.relatedTarget instanceof Element &&
            e.relatedTarget.closest(".wikilink-suggest")
          )
        )
          setSuggest(null);
      }}
      onClick={(e) => {
        if (e.target instanceof HTMLTextAreaElement) detect(e.target);
      }}
      onKeyUp={(e) => {
        if (
          e.target instanceof HTMLTextAreaElement &&
          !["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)
        )
          detect(e.target);
      }}
      onKeyDown={(e) => {
        if (suggest && e.target instanceof HTMLTextAreaElement) {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setSuggest((current) =>
              current
                ? {
                    ...current,
                    active:
                      (current.active +
                        (e.key === "ArrowDown" ? 1 : -1) +
                        current.items.length) %
                      current.items.length,
                  }
                : current,
            );
            return;
          }
          if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            choose(suggest.items[suggest.active]);
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setSuggest(null);
            return;
          }
        }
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
            setSuggest(null);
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
              placeholder={
                link === "image" ? "https://…" : "https://… или [[Документ]]"
              }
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
                disabled={
                  link === "image" ? !isHttpUrl(url) : !isLinkTarget(url)
                }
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
        <div className="wikilink-field">
          <Textarea
            name="description"
            rows={7}
            maxLength={20000}
            value={value}
            onChange={setValue}
            placeholder="Текст в Markdown"
          />
          {suggest && (
            <div
              className="wikilink-suggest"
              role="listbox"
              aria-label="Ссылки на файлы"
            >
              {suggest.items.map((file, index) => (
                <button
                  key={file.id}
                  type="button"
                  role="option"
                  aria-selected={index === suggest.active}
                  className={
                    "wikilink-option" +
                    (index === suggest.active ? " is-active" : "")
                  }
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(file);
                  }}
                  onMouseEnter={() =>
                    setSuggest((current) =>
                      current ? { ...current, active: index } : current,
                    )
                  }
                >
                  <span className="wikilink-option-name">{file.name}</span>
                  <span className="wikilink-option-kind">
                    {file.type === "doc" ? "Документ" : "Доска"}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {preview && <Description text={value || "Описание не заполнено"} />}
    </div>
  );
}
