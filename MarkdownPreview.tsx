import Markdown from "react-markdown";
import gfm from "remark-gfm";
import math from "remark-math";
import katex from "rehype-katex";
import "katex/dist/katex.min.css";
export default function MarkdownPreview({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown
        skipHtml
        remarkPlugins={[gfm, math]}
        rehypePlugins={[[katex, { trust: false, maxExpand: 500, maxSize: 20 }]]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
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
