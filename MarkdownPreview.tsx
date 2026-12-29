import Markdown from "react-markdown";
import gfm from "remark-gfm";
import math from "remark-math";
import katex from "rehype-katex";
import "katex/dist/katex.min.css";
import type { ReactNode } from "react";
import {
  parseWiki,
  resolveWiki,
  internalFileFromHref,
  useFileLinks,
} from "./fileLinks";

type MdNode = {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
};
const wikiPattern = /\[\[([^\[\]\n]+)\]\]/g;

function splitWiki(value: string): MdNode[] | undefined {
  wikiPattern.lastIndex = 0;
  if (!wikiPattern.test(value)) return undefined;
  wikiPattern.lastIndex = 0;
  const nodes: MdNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = wikiPattern.exec(value))) {
    if (match.index > last)
      nodes.push({ type: "text", value: value.slice(last, match.index) });
    const inner = match[1];
    nodes.push({
      type: "link",
      url: "#wiki=" + encodeURIComponent(inner),
      children: [{ type: "text", value: parseWiki(inner).label }],
    });
    last = match.index + match[0].length;
  }
  if (last < value.length)
    nodes.push({ type: "text", value: value.slice(last) });
  return nodes;
}

function remarkWikiLinks() {
  return (tree: MdNode) => {
    const visit = (node: MdNode) => {
      if (!node.children || node.type === "link" || node.type === "code")
        return;
      let changed = false;
      const next: MdNode[] = [];
      for (const child of node.children) {
        if (child.type === "text" && child.value?.includes("[[")) {
          const parts = splitWiki(child.value);
          if (parts) {
            next.push(...parts);
            changed = true;
            continue;
          }
        }
        if (child.children) visit(child);
        next.push(child);
      }
      if (changed) node.children = next;
    };
    visit(tree);
  };
}

function FileLink({
  href,
  children,
}: {
  href?: string;
  children?: ReactNode;
}) {
  const links = useFileLinks();
  if (href?.startsWith("#wiki=")) {
    let inner = href.slice(6);
    try {
      inner = decodeURIComponent(inner);
    } catch {}
    const parts = parseWiki(inner);
    const file = parts.target
      ? resolveWiki(parts.target, links.files, links.currentFile)
      : undefined;
    if (!file)
      return (
        <span
          className="wikilink is-missing"
          title={
            parts.target
              ? "Файл не найден или недоступен: " + parts.target
              : "Укажите название файла"
          }
        >
          {children}
        </span>
      );
    return (
      <a
        href={"#file=" + encodeURIComponent(file.id)}
        className="wikilink"
        title={
          (file.type === "doc" ? "Документ" : "Доска") + " «" + file.name + "»"
        }
        onClick={(e) => {
          e.preventDefault();
          links.openFile(file);
        }}
      >
        {children}
      </a>
    );
  }
  const internal = href ? internalFileFromHref(href) : undefined;
  if (internal) {
    const file = links.files.find(
      (f) => f.id === internal.id && f.type !== "folder",
    );
    if (!file)
      return (
        <span className="wikilink is-missing" title="Файл не найден или недоступен">
          {children}
        </span>
      );
    return (
      <a
        href={href}
        className="wikilink"
        title={"Открыть файл «" + file.name + "»"}
        onClick={(e) => {
          e.preventDefault();
          links.openFile(file);
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

export default function MarkdownPreview({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown
        skipHtml
        remarkPlugins={[gfm, math, remarkWikiLinks]}
        rehypePlugins={[[katex, { trust: false, maxExpand: 500, maxSize: 20 }]]}
        components={{
          a: ({ href, children }) => (
            <FileLink href={href}>{children}</FileLink>
          ),
          img: ({ src, alt, title }) =>
            typeof src === "string" && /^https?:\/\//i.test(src) ? (
              <img
                src={src}
                title={title}
                alt={alt || ""}
                referrerPolicy="no-referrer"
                loading="lazy"
              />
            ) : (
              <span>{alt}</span>
            ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
