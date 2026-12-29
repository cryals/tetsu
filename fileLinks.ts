import { createContext, useContext } from "react";
import type { WorkspaceFile } from "./models";

export type FileLinks = {
  files: WorkspaceFile[];
  currentFile?: WorkspaceFile;
  openFile: (file: WorkspaceFile) => void;
};

const FileLinksContext = createContext<FileLinks>({
  files: [],
  currentFile: undefined,
  openFile: () => {},
});

export const FileLinksProvider = FileLinksContext.Provider;
export const useFileLinks = () => useContext(FileLinksContext);

const normalize = (value: string) =>
  value.toLocaleLowerCase("ru").replaceAll("ё", "е").replace(/\.md$/i, "").trim();

export type WikiLink = {
  raw: string;
  target: string;
  section: string;
  label: string;
};

export function parseWiki(inner: string): WikiLink {
  const pipe = inner.indexOf("|");
  const left = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
  const alias = pipe >= 0 ? inner.slice(pipe + 1).trim() : "";
  const hash = left.indexOf("#");
  const target = (hash >= 0 ? left.slice(0, hash) : left).trim();
  const section = hash >= 0 ? left.slice(hash + 1).trim() : "";
  const name = (target.split("/").pop() || target).replace(/\.md$/i, "");
  const label =
    alias ||
    (name ? (section ? name + " › " + section : name) : section) ||
    inner.trim();
  return { raw: inner, target, section, label };
}

export function filePath(file: WorkspaceFile, files: WorkspaceFile[]) {
  const parts = [file.name];
  const seen = new Set([file.id]);
  let parent = files.find((f) => f.id === file.parent);
  while (parent && !seen.has(parent.id)) {
    seen.add(parent.id);
    parts.unshift(parent.name);
    const id = parent.parent;
    parent = files.find((f) => f.id === id);
  }
  return parts.join("/");
}

function prefer(list: WorkspaceFile[], current?: WorkspaceFile) {
  return (
    list.find((f) => f.space === current?.space) ??
    list[0]
  );
}

export function resolveWiki(
  target: string,
  files: WorkspaceFile[],
  current?: WorkspaceFile,
): WorkspaceFile | undefined {
  const query = target.trim().replace(/^\/+/, "");
  if (!query) return undefined;
  const byId = files.find((f) => f.id === query && f.type !== "folder");
  if (byId) return byId;
  const wanted = normalize(query);
  if (!wanted) return undefined;
  const candidates = files.filter((f) => f.type !== "folder");
  const exact = candidates.filter((f) => normalize(f.name) === wanted);
  if (exact.length) return prefer(exact, current);
  const path = candidates.filter(
    (f) => normalize(filePath(f, files)) === wanted,
  );
  return path.length ? prefer(path, current) : undefined;
}

export function searchWikiFiles(
  query: string,
  files: WorkspaceFile[],
  current?: WorkspaceFile,
) {
  const q = normalize(query);
  return files
    .filter(
      (f) =>
        f.type !== "folder" &&
        f.id !== current?.id &&
        !/[\[\]|#\n]/.test(f.name),
    )
    .filter(
      (f) =>
        !q ||
        normalize(f.name).includes(q) ||
        normalize(filePath(f, files)).includes(q),
    )
    .sort((a, b) => {
      const spaceA = a.space === current?.space ? 0 : 1;
      const spaceB = b.space === current?.space ? 0 : 1;
      if (spaceA !== spaceB) return spaceA - spaceB;
      const startA = normalize(a.name).startsWith(q) ? 0 : 1;
      const startB = normalize(b.name).startsWith(q) ? 0 : 1;
      if (startA !== startB) return startA - startB;
      return a.name.localeCompare(b.name, "ru", { numeric: true });
    });
}

export const isHttpUrl = (url: string) => /^https?:\/\/[^\s]+$/i.test(url.trim());
export const isWikiLink = (url: string) =>
  /^\[\[[^\[\]\n]+\]\]$/.test(url.trim());
export const isLinkTarget = (url: string) =>
  isHttpUrl(url) || isWikiLink(url);

export function internalFileFromHref(href: string) {
  if (!href || href.startsWith("#wiki=")) return undefined;
  try {
    const url = new URL(href, location.href);
    if (url.origin !== location.origin || url.pathname !== location.pathname)
      return undefined;
    const id = new URLSearchParams(url.hash.slice(1)).get("file");
    return id ? { id } : undefined;
  } catch {
    return undefined;
  }
}
