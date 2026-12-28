import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { obsidianUri, folderNameFromRelativePaths } from "@/lib/settings/obsidian-uri";
import { ObsidianLocalSection } from "@/components/settings/VaultCard";

describe("obsidianUri", () => {
  it("取路径最后一段作为仓库名", () => {
    expect(obsidianUri("/Users/demo/个人资料/MyVault")).toBe(
      "obsidian://open?vault=MyVault",
    );
  });

  it("末尾斜杠不影响取段", () => {
    expect(obsidianUri("/a/b/")).toBe("obsidian://open?vault=b");
  });

  it("空格与中文正确编码", () => {
    expect(obsidianUri("/a/My Notes")).toBe("obsidian://open?vault=My%20Notes");
    expect(obsidianUri("/a/笔记 库")).toBe(
      `obsidian://open?vault=${encodeURIComponent("笔记 库")}`,
    );
  });

  it("Windows 本地路径、中文和末尾反斜杠", () => {
    expect(obsidianUri("C:\\Users\\demo\\工作 笔记\\")).toBe(
      "obsidian://open?vault=" + encodeURIComponent("工作 笔记"),
    );
    expect(obsidianUri("D:\\")).toBeNull();
  });

  it("空白路径返回 null", () => {
    expect(obsidianUri("")).toBeNull();
    expect(obsidianUri("   ")).toBeNull();
    expect(obsidianUri("/")).toBeNull();
  });
});

describe("folderNameFromRelativePaths", () => {
  it("从 webkitRelativePath 取首段文件夹名", () => {
    expect(
      folderNameFromRelativePaths(["MyVault/日记/2026-09-18.md", "MyVault/AGENTS.md"]),
    ).toBe("MyVault");
  });

  it("中文与空格文件夹名原样返回", () => {
    expect(folderNameFromRelativePaths(["笔记 库/a.md"])).toBe("笔记 库");
  });

  it("空列表返回 null(选中了空文件夹)", () => {
    expect(folderNameFromRelativePaths([])).toBeNull();
  });
});

function renderSection(props: Partial<Parameters<typeof ObsidianLocalSection>[0]> = {}) {
  return renderToStaticMarkup(
    React.createElement(ObsidianLocalSection, {
      value: "/Users/demo/个人资料/MyVault",
      saved: "/Users/demo/个人资料/MyVault",
      isMac: true,
      saving: false,
      error: null,
      onChange() {},
      onSave() {},
      onOpen() {},
      ...props,
    }),
  );
}

describe("ObsidianLocalSection(本机 Obsidian 区块)", () => {
  it("Mac 上:展示路径输入框与可用的打开按钮", () => {
    const html = renderSection();
    expect(html).toContain("本机 Obsidian 仓库");
    expect(html).toContain("/Users/demo/个人资料/MyVault");
    expect(html).toContain("在 Obsidian 中打开");
    expect(html).toContain("首次需在 Mac 的 Obsidian 里手动打开一次该文件夹");
  });

  it("提供选择文件夹按钮(浏览器只能拿到文件夹名)", () => {
    const html = renderSection();
    expect(html).toContain("选择文件夹");
  });

  it("未配置路径:打开按钮禁用", () => {
    const html = renderSection({ value: "", saved: null });
    const button = html.match(/<button[^>]*>在 Obsidian 中打开<\/button>/)?.[0] ?? "";
    expect(button).toContain("disabled");
  });

  it("非 Mac 浏览器:打开按钮禁用并提示", () => {
    const html = renderSection({ isMac: false });
    expect(html).toContain("请在安装了 Obsidian 的 Mac 浏览器中使用");
    const button = html.match(/<button[^>]*>在 Obsidian 中打开<\/button>/)?.[0] ?? "";
    expect(button).toContain("disabled");
  });

  it("保存失败时展示错误", () => {
    const html = renderSection({ error: "保存失败: 500" });
    expect(html).toContain("保存失败: 500");
  });
});

