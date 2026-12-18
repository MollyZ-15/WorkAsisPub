"use client";

import { useEffect, useState } from "react";
import type { UniverCellStyle, UniverTable } from "@/lib/markdown/univer-embed";

type Context = { reviewId?: string; diaryDate?: string; knowledgeRel?: string; noteRel?: string; domain: string };

function apiUrl(embed: string, { reviewId, diaryDate, knowledgeRel, noteRel, domain }: Context): string | null {
  const query = new URLSearchParams({ path: embed });
  if (noteRel) query.set("rel", noteRel);
  else if (knowledgeRel) query.set("rel", knowledgeRel);
  else if (diaryDate) query.set("date", diaryDate);
  else if (reviewId) query.set("id", reviewId);
  else return null;
  query.set("domain", domain);
  return `/api/vault/sheet?${query}`;
}

function cellCss(style?: UniverCellStyle): React.CSSProperties | undefined {
  if (!style) return undefined;
  return {
    fontWeight: style.bold ? 600 : undefined,
    fontStyle: style.italic ? "italic" : undefined,
    textDecoration: [
      style.underline ? "underline" : "",
      style.strike ? "line-through" : "",
    ].filter(Boolean).join(" ") || undefined,
    color: style.color,
    backgroundColor: style.background,
    fontSize: style.fontSize ? `${Math.max(9, style.fontSize - 1)}px` : undefined,
    fontFamily: style.fontFamily,
    textAlign: style.align,
  };
}

function columnLabel(index: number): string {
  let label = "";
  let value = index;
  do {
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return label;
}

/** Sheet Plus(.univer)嵌入的只读表格预览。 */
export default function UniverEmbed({ embed, context }: { embed: string; context: Context }) {
  const url = apiUrl(embed, context);
  if (!url) return (
    <span className="my-1 block rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-xs text-[var(--muted-foreground)]">
      表格预览失败:缺少笔记上下文
    </span>
  );
  return <UniverEmbedTable url={url} />;
}

function UniverEmbedTable({ url }: { url: string }) {
  const [table, setTable] = useState<UniverTable | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(url, { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "无法加载表格");
        if (!cancelled) setTable(body as UniverTable);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (error) {
    return (
      <span className="my-1 block rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-xs text-[var(--muted-foreground)]">
        表格预览失败:{error}
      </span>
    );
  }
  if (!table) {
    return (
      <span className="my-1 block rounded-lg border border-[var(--border)] bg-[var(--muted)] px-3 py-4 text-center text-xs text-[var(--muted-foreground)]">
        正在加载表格…
      </span>
    );
  }

  return (
    <span className="my-2 block overflow-x-auto rounded-lg border border-[var(--border)]" title={`${table.file}${table.sheet ? `#${table.sheet}` : ""}`}>
      <table className="border-collapse text-xs">
        <thead>
          <tr>
            <th className="sticky left-0 border border-[var(--border)] bg-[var(--muted)] px-1 py-0.5 font-normal text-[var(--muted-foreground)]" aria-label="行号" />
            {table.columns.map((column, index) => column.hidden ? null : (
              <th
                key={index}
                className="border border-[var(--border)] bg-[var(--muted)] px-1 py-0.5 font-normal text-[var(--muted-foreground)]"
                style={{ minWidth: column.width ? `${Math.min(column.width, 320)}px` : "3.5rem" }}
              >
                {columnLabel(table.startCol + index)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, rowIndex) => row.hidden ? null : (
            <tr key={rowIndex} style={{ height: row.height ? `${row.height}px` : undefined }}>
              <th className="sticky left-0 border border-[var(--border)] bg-[var(--muted)] px-1 py-0.5 font-normal text-[var(--muted-foreground)]">
                {table.startRow + rowIndex + 1}
              </th>
              {table.cells[rowIndex].map((cell, colIndex) => {
                if (!cell || table.columns[colIndex].hidden) return null;
                return (
                  <td
                    key={colIndex}
                    rowSpan={cell.rowSpan}
                    colSpan={cell.colSpan}
                    className="whitespace-pre-wrap border border-[var(--border)] px-1.5 py-0.5 align-top"
                    style={cellCss(cell.style)}
                  >
                    {cell.text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </span>
  );
}
