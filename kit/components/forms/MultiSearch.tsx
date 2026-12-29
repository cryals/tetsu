import { useState, useRef } from "react";
import { Input, type SelectOption } from "./index";
import { Button } from "../button";
import { getStaggerStyle } from "../motion";
import { Icon } from "../icons";

type Props = {
  options: SelectOption[];
  initial?: string[];
  field: "tags" | "assignees" | "access";
  create?: boolean;
};
export function MultiSearch({
  options,
  initial = [],
  field,
  create = true,
}: Props) {
  const tags = field === "tags",
    spaces = field === "access";
  const [query, setQuery] = useState(""),
    [selected, setSelected] = useState(initial),
    [active, setActive] = useState(-1),
    [focused, setFocused] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const term = query.trim().toLowerCase();
  const matches = (
    spaces && create
      ? [{ value: "*", label: "* Все пространства" }, ...options]
      : options
  )
    .filter(
      (o) =>
        !selected.includes(o.value) && o.label.toLowerCase().includes(term),
    )
    .sort(
      (a, b) =>
        Number(b.label.toLowerCase() === term) -
        Number(a.label.toLowerCase() === term),
    );
  const show = focused && term.length > 0 && matches.length > 0;
  const exact = options.find((o) => o.label.toLowerCase() === term);
  function add(value: string) {
    if (value === "*") setSelected(["*"]);
    else if (!selected.includes(value))
      setSelected([...selected.filter((x) => x !== "*"), value]);
    setQuery("");
    setActive(-1);
    root.current
      ?.querySelector("input:not([type=hidden])")
      ?.scrollIntoView({ block: "nearest" });
  }
  function remove(value: string) {
    setSelected(selected.filter((x) => x !== value));
  }
  return (
    <div
      ref={root}
      className="multi"
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
      onKeyDown={(e) => {
        if (
          !(e.target instanceof HTMLInputElement) ||
          e.nativeEvent.isComposing
        )
          return;
        if (e.key === "Escape" && query) {
          e.stopPropagation();
          setQuery("");
          setActive(-1);
        }
        if (spaces && e.key === "Enter" && !term) {
          e.preventDefault();
          return;
        }
        if (e.key === "Backspace" && !query && selected.length)
          remove(selected[selected.length - 1]);
        if (show && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
          e.preventDefault();
          const index =
            e.key === "ArrowDown"
              ? (active + 1) % matches.length
              : active <= 0
                ? matches.length - 1
                : active - 1;
          setActive(index);
          root.current
            ?.querySelectorAll("[role=option]")
            [index]?.scrollIntoView({ block: "nearest" });
        }
        if (e.key === "Enter") {
          e.preventDefault();
          if (!term) return;
          if (matches[active]) add(matches[active].value);
          else if (tags && (create || exact))
            add(exact?.value || "new:" + query.trim());
          else if (matches.length) add(matches[0].value);
        }
      }}
    >
      <label>
        {spaces ? "Доступ к пространствам" : tags ? "Теги" : "Исполнители"}
        <Input
          icon={tags ? "label" : "search"}
          value={query}
          maxLength={80}
          onChange={(v) => {
            if (spaces && create && v.trim() === "*") {
              add("*");
              return;
            }
            setQuery(v);
            setActive(-1);
          }}
          placeholder={
            spaces
              ? create
                ? "Название или * для всех"
                : "Название пространства"
              : tags
                ? create
                  ? "Введите тег и нажмите Enter"
                  : "Поиск тега"
                : "Поиск по логину"
          }
        />
      </label>
      {show && (
        <div className="swk-select__menu" role="listbox">
          {matches.map((o, i) => (
            <button
              type="button"
              role="option"
              aria-selected={active === i}
              key={o.value}
              style={getStaggerStyle(Math.min(i, 6))}
              className={
                "swk-select__option " + (active === i ? "is-selected" : "")
              }
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => add(o.value)}
            >
              {o.label}
              <Icon name="add" size={14} />
            </button>
          ))}
        </div>
      )}
      {!tags && focused && term && !matches.length && (
        <small>Нет совпадений</small>
      )}
      {selected.length > 0 && (
        <div className="picks">
          {selected.map((value) => {
            const fresh = value.startsWith("new:"),
              label =
                value === "*"
                  ? "* Все пространства"
                  : fresh
                    ? value.slice(4)
                    : options.find((o) => o.value === value)?.label;
            return (
              <span key={value}>
                <input
                  type="hidden"
                  name={fresh ? "newTags" : field}
                  value={fresh ? label : value}
                />
                <Button
                  size="small"
                  variant="secondary"
                  icon="close"
                  iconPosition="right"
                  ariaLabel={"Убрать " + label}
                  onClick={() => remove(value)}
                >
                  {label}
                </Button>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
