import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import AchievementImage from "@/components/achievements/AchievementImage";
import ImageEditor from "@/components/achievements/ImageEditor";
import AchievementDetailDialog from "@/components/achievements/AchievementDetailDialog";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { VaultStore } from "@/lib/vault/store";
import {
  createAchievement,
  listAchievements,
  parseAchievement,
  updateAchievement,
  nextAchievementColor,
} from "@/lib/achievements/achievements";
import {
  imageSvg,
  imageUrl,
  itemImage,
  iconNameFor,
  textImage,
  textImageColor,
  DEFAULT_PHOTO_CROP,
  parsePhotoCrop,
  panPhotoCrop,
  photoCropStyle,
} from "@/lib/achievements/image";
import { addCandidate, getCandidate } from "@/lib/achievements/pending";
import { POST as confirmPOST } from "@/app/api/achievements/pending/confirm/route";
import { GET, PATCH, POST } from "@/app/api/achievements/route";
import { GET as attachmentGET } from "@/app/api/attachments/route";

let dir: string;
let store: VaultStore;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "achievement-images-"));
  store = new VaultStore(dir);
  process.env.VAULT_PATH = dir;
  process.env.DATABASE_PATH = path.join(dir, "index.db");
});
afterEach(async () => {
  vi.unstubAllGlobals();
  delete process.env.VAULT_PATH;
  delete process.env.DATABASE_PATH;
  await rm(dir, { recursive: true, force: true });
});
const request = (method: string, body: unknown) =>
  new Request("http://test/api/achievements", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const png = () =>
  sharp({ create: { width: 12, height: 20, channels: 3, background: "red" } })
    .png()
    .toBuffer();

describe("achievement imagery", () => {
  it("previews the server's next default without reserving it and saves that color", async () => {
    vi.stubGlobal("React", React);
    for (const expected of ["purple", "pink"]) {
      for (let i = 0; i < 2; i++) {
        const response = await GET(
          new Request("http://test/api/achievements?preview=true"),
        );
        expect(await response.json()).toEqual({ nextColor: expected });
      }
      const html = renderToStaticMarkup(
        React.createElement(ImageEditor, {
          value: textImage("Preview"),
          title: "Preview",
          date: "2026-09-01",
          defaultColor: expected as "purple" | "pink",
          onChange: () => {},
        }),
      );
      expect(html).toContain(`checked="" value="${expected}"`);
      expect(
        (await POST(request("POST", { title: expected, date: "2026-09-01" })))
          .status,
      ).toBe(200);
      expect(
        (await listAchievements(store)).achievements.find(
          (a) => a.title === expected,
        )?.image,
      ).toMatchObject({ color: expected });
    }
  });

  it("photos do not consume a text color position", async () => {
    await createAchievement(store, {
      title: "Photo",
      date: "2026-09-01",
      image: {
        mode: "photo",
        data: (await png()).toString("base64"),
        mime: "image/png",
        name: "photo.png",
      },
    });
    expect(await nextAchievementColor(store)).toBe("purple");
  });

  it.each([
    ["mauve", "#2f4a3c"],
    ["purple", "#40305b"],
    ["pink", "#243b5a"],
    ["blue", "#243b5a"],
  ] as const)("uses the same %s ink for all exported text", (color, ink) => {
    const svg = imageSvg(textImage("Title", "Note", color), "2026-09-01");
    // 标题、备注、底部日期三处文本 + 星形描边,全部用同一墨色。
    expect(
      [...svg.matchAll(/<text[^>]*fill="([^"]+)"/g)].map((m) => m[1]),
    ).toEqual([ink, ink, ink]);
    expect(svg).toContain(`stroke="${ink}"`);
  });

  it.each(["ai", "goal"])(
    "keeps legacy %s sources private and ignores stale image copy",
    async (type) => {
      const rel = "Personal/Achievements/Legacy.md";
      const raw = `---\ndate: 2026-09-01\ntype: ${type}\nimage:\n  mode: text\n  title: Stale title\n  text: Stale copy\n  color: mauve\n---\nPrivate diary\n\n> 来源:secret\n`;
      await store.writeTextUnique(rel, raw);
      const old = parseAchievement(rel, raw);
      expect(old.note).toBe("");
      expect(old.image).toEqual(textImage("Legacy", "", "mauve"));
      const note = "  Full note\n\n" + "Long content ".repeat(100) + "\n  ";
      const updated = await updateAchievement(store, rel, "New / title", note);
      expect(updated).toMatchObject({
        rel,
        title: "New / title",
        note,
        body: old.body,
        type,
      });
      expect((await listAchievements(store)).achievements).toHaveLength(1);
      expect(updated.image).toEqual(textImage("New / title", note, "mauve"));
      const cleared = await updateAchievement(store, rel, "New title", "");
      expect(cleared.note).toBe("");
      expect(cleared.body).toBe(old.body);
    },
  );

  it("rejects all noneditable PATCH fields and malformed metadata without writes", async () => {
    const rel = await createAchievement(store, {
      title: "Fixed",
      date: "2026-09-01",
    });
    const raw = await store.readFile(rel);
    for (const extra of [
      { date: "2020-01-01" },
      { type: "ai" },
      { image: { mode: "photo" } },
      { habit: "Other" },
      { goal: "Other" },
      { text: "Old copy" },
      { note: null },
      { title: " " },
    ]) {
      expect(
        (
          await PATCH(
            request("PATCH", { rel, title: "New", note: "Note", ...extra }),
          )
        ).status,
      ).toBe(400);
      expect(await store.readFile(rel)).toBe(raw);
    }
  });

  it("renders canonical creation copy without duplicate inputs and hides the lower detail preview", () => {
    vi.stubGlobal("React", React);
    const props = {
      value: textImage("Stale", "Stale copy", "mauve"),
      title: "Live title",
      note: "Live note",
      date: "2026-09-01",
      onChange: () => {},
    };
    const html = renderToStaticMarkup(React.createElement(ImageEditor, props));
    expect(html.match(/<img\b/g)).toHaveLength(1);
    expect(decodeURIComponent(html)).toContain("Live title");
    expect(decodeURIComponent(html)).toContain("Live note");
    expect(html).not.toContain("Stale");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain('type="text"');
    expect(html).toContain("min-h-6");
    expect(html).toContain("focus-visible:");
    const buttons = [
      ...html.matchAll(/<button\b[^>]*class="([^"]+)"[^>]*>([^<]+)<\/button>/g),
    ];
    expect(buttons.map((match) => match[2])).toEqual([
      "使用文字图",
      "选择图片",
    ]);
    expect(buttons[0][1]).toBe(buttons[1][1]);
    expect(buttons[1][1]).toContain("h-6 whitespace-nowrap");
    expect(html).toMatch(
      /<input[^>]*aria-label="选择图片"[^>]*type="file"[^>]*hidden=""/,
    );
    expect(html).not.toContain("上传一张照片");
    const disabled = renderToStaticMarkup(
      React.createElement(ImageEditor, { ...props, disabled: true }),
    );
    expect(disabled).toMatch(/^<fieldset disabled=""/);
    const controls = renderToStaticMarkup(
      React.createElement(ImageEditor, {
        ...props,
        allowPhoto: false,
        showPreview: false,
      }),
    );
    expect(controls).not.toContain("<img");
    expect(controls).not.toContain('type="file"');
    expect(controls.match(/type="radio"/g)).toHaveLength(4);
  });

  it("offers metadata editing for photos but never editing for dynamic statistics", () => {
    vi.stubGlobal("React", React);
    const render = (
      item: Parameters<typeof AchievementDetailDialog>[0]["item"],
    ) =>
      renderToStaticMarkup(
        React.createElement(AchievementDetailDialog, {
          item,
          tint: "#ffffff",
          onClose: () => {},
        }),
      );
    const photo = render({
      kind: "achievement",
      rel: "Personal/Achievements/Photo.md",
      title: "Photo",
      note: "Full note",
      body: "Private source",
      date: "2026-09-01",
      type: "manual",
      domain: "life",
      image: {
        mode: "photo",
        path: "Personal/Attachments/Achievements/photo.png",
        name: "photo.png",
      },
    });
    expect(photo).toContain("编辑成就");
    expect(photo).toContain("删除成就");
    expect(photo).toContain("Full note");
    expect(photo).not.toContain("Private source");
    expect(photo.match(/<img\b/g)).toHaveLength(1);
    const dynamic = render({
      kind: "derived",
      cardKind: "streak",
      habit: "Reading",
      value: 3,
      unit: "天",
      date: "2026-09-01",
      icon: "book",
      domain: "life",
    });
    expect(dynamic).not.toContain("编辑成就");
    expect(dynamic).not.toContain("删除成就");
  });

  it.each([
    ["purple", "#ebe4f4"],
    ["pink", "#fffee8"],
    ["blue", "#d2f1f6"],
    ["mauve", "#eaf4ee"],
  ] as const)(
    "round-trips %s through creation, parsing, PATCH and export",
    async (color, fill) => {
      const image = textImage("Color milestone", "Selected copy", color);
      const response = await POST(
        request("POST", {
          title: "Color milestone",
          note: "Selected copy",
          date: "2026-09-01",
          image,
        }),
      );
      expect(response.status).toBe(200);
      const { achievements } = await listAchievements(store);
      const saved = achievements[0];
      expect(saved.image).toEqual(image);
      expect((await response.json()).items).toEqual(
        expect.arrayContaining([expect.objectContaining({ image })]),
      );
      for (const date of ["2026-09-01", "2026-09-02"]) {
        expect(imageSvg(image, date)).toContain(
          `<rect width="100%" height="100%" fill="${fill}"/>`,
        );
        expect(decodeURIComponent(imageUrl(image, date).split(",")[1])).toBe(
          imageSvg(image, date),
        );
      }
      expect(
        (
          await PATCH(
            request("PATCH", {
              rel: saved.rel,
              title: "Edited",
              note: "Copy",
              color,
            }),
          )
        ).status,
      ).toBe(200);
      expect(
        parseAchievement(saved.rel, await store.readFile(saved.rel)).image,
      ).toEqual(textImage("Edited", "Copy", color));
      // Copy-only clients must not erase a previously selected color.
      await updateAchievement(store, saved.rel, "Again", "");
      expect(
        parseAchievement(saved.rel, await store.readFile(saved.rel)).image,
      ).toEqual(textImage("Again", "", color));
    },
  );

  it("normalizes persisted dustyPurple to mauve without skipping the record", async () => {
    const image = textImage("Legacy", "Saved copy", "mauve");
    expect(textImage("Legacy", "Saved copy", "dustyPurple")).toEqual(image);
    const rel = await createAchievement(store, {
      title: "Legacy",
      note: "Saved copy",
      date: "2026-09-01",
      image,
    });
    const raw = (await store.readFile(rel)).replace(
      "color: mauve",
      "color: dustyPurple",
    );
    await store.updateText(rel, () => raw);
    expect(parseAchievement(rel, raw).image).toEqual(image);
    const { achievements, parseErrors } = await listAchievements(store);
    expect(parseErrors).toEqual([]);
    expect(achievements).toHaveLength(1);
    expect(achievements[0].image).toEqual(image);
    expect(imageSvg(image, "2026-09-01")).toContain('fill="#eaf4ee"');
    await updateAchievement(store, rel, "Edited", "Copy");
    expect(await store.readFile(rel)).toContain("color: mauve");
    expect(await store.readFile(rel)).not.toContain("dustyPurple");
  });

  it("changes an existing image color and rejects invalid colors without writing", async () => {
    const rel = await createAchievement(store, {
      title: "Color validation",
      date: "2026-09-01",
      image: textImage("Title", "", "pink"),
    });
    expect(
      (
        await PATCH(
          request("PATCH", { rel, title: "Title", note: "", color: "blue" }),
        )
      ).status,
    ).toBe(200);
    expect(parseAchievement(rel, await store.readFile(rel)).image).toEqual(
      textImage("Title", "", "blue"),
    );
    const raw = await store.readFile(rel);
    for (const color of ["green", "#fffee8", "", null, 1, {}, "__proto__"]) {
      expect(
        (
          await POST(
            request("POST", {
              title: "Invalid color",
              image: { mode: "text", title: "Title", text: "", color },
            }),
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await PATCH(
            request("PATCH", { rel, title: "Title", note: "", color }),
          )
        ).status,
      ).toBe(400);
      expect(await store.readFile(rel)).toBe(raw);
      expect(() =>
        parseAchievement(
          rel,
          raw.replace("color: blue", `color: ${JSON.stringify(color)}`),
        ),
      ).toThrow("颜色");
    }
    expect((await listAchievements(store)).achievements).toHaveLength(1);
  });

  it("uses the current four-color date-picked palette for legacy text images", () => {
    for (const raw of [
      "---\ndate: 2026-09-01\n---\n",
      "---\ndate: 2026-09-01\nimage:\n  mode: text\n  title: Legacy\n  text: ''\n---\n",
    ]) {
      const image = parseAchievement(
        "Personal/Achievements/Legacy.md",
        raw,
      ).image;
      expect(image).toEqual(textImage("Legacy"));
      if (image.mode !== "text") throw new Error("Expected text");
      expect(textImageColor(image, "2026-09-01")).toBe("blue");
      expect(textImageColor(image, "2026-09-02")).toBe("mauve");
      expect(textImageColor(image, "2026-09-03")).toBe("purple");
      expect(textImageColor(image, "2026-09-04")).toBe("pink");
      expect(textImageColor(image, "2026-09-05")).toBe("blue");
    }
  });

  it("renders four labeled keyboard-accessible swatches in palette order with the selected preview", () => {
    vi.stubGlobal("React", React);
    const html = renderToStaticMarkup(
      React.createElement(ImageEditor, {
        value: textImage("Title", "", "blue"),
        title: "Title",
        date: "2026-09-01",
        onChange: () => {},
      }),
    );
    expect(html).toContain("图片背景颜色");
    expect(html.match(/type="radio"/g)).toHaveLength(4);
    expect(
      [...html.matchAll(/type="radio"[^>]*value="([^"]+)"/g)].map(
        (match) => match[1],
      ),
    ).toEqual(["purple", "pink", "blue", "mauve"]);
    expect(html).toMatch(/checked=""[^>]*value="blue"/);
    for (const label of ["淡紫", "奶黄", "冰蓝", "浅绿"])
      expect(html).toContain(label);
    expect(decodeURIComponent(html)).toContain("#d2f1f6");
  });

  it("uses the same fixed landscape frame for text and photos, including the editor", () => {
    vi.stubGlobal("React", React);
    const image = textImage("A milestone", "A short note");
    const html = renderToStaticMarkup(
      React.createElement(AchievementImage, {
        image,
        date: "2026-09-01",
      }),
    );
    expect(html).toContain("aspect-[3/2]");
    expect(html).toContain("max-w-[360px]");
    expect(html).not.toContain("aspect-[3/4]");
    const editor = renderToStaticMarkup(
      React.createElement(ImageEditor, {
        value: image,
        title: image.title,
        date: "2026-09-01",
        onChange: () => {},
      }),
    );
    expect(editor).toContain("max-w-[260px]");
    expect(editor).toContain("aspect-[3/2]");
    const photo = renderToStaticMarkup(
      React.createElement(AchievementImage, {
        image: {
          mode: "photo",
          path: "Personal/Attachments/Achievements/photo.png",
          name: "photo.png",
        },
        date: "2026-09-01",
      }),
    );
    expect(photo).toContain("aspect-[3/2]");
    expect(photo).not.toContain("aspect-[3/4]");
    expect(photo).toContain("object-cover");
    expect(photo).toContain("absolute inset-0 h-full w-full");
    expect(photo).toContain("max-w-[360px]");
    expect(photo).toContain("object-position:50% 50%");
    expect(photo).toContain("scale(1)");
  });

  it("offers a single keyboard-focusable cropped preview and only a labeled zoom slider", () => {
    vi.stubGlobal("React", React);
    const crop = { x: 0.25, y: 0.75, zoom: 2 };
    const html = renderToStaticMarkup(
      React.createElement(ImageEditor, {
        value: {
          mode: "photo",
          mime: "image/png",
          data: "YWJj",
          name: "tall.png",
          crop,
        },
        title: "Photo",
        date: "2026-09-01",
        onChange: () => {},
      }),
    );
    expect(html.match(/<img\b/g)).toHaveLength(1);
    expect(html).toContain("aspect-[3/2]");
    expect(html).toContain("touch-none");
    expect(html.match(/type="range"/g)).toHaveLength(1);
    expect(html).not.toContain("水平位置");
    expect(html).not.toContain("垂直位置");
    expect(html).toContain('<label class="mt-2 block text-xs">缩放<input');
    expect(html).toContain('aria-valuetext="2.00 倍"');
    expect(html).toContain('aria-label="照片裁剪位置"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain("使用方向键移动");
    expect(html).toContain('min="1" max="3" step="0.01"');
    expect(html).toContain(
      "object-position:25% 75%;transform-origin:25% 75%;transform:scale(2)",
    );
    const saved = renderToStaticMarkup(
      React.createElement(AchievementImage, {
        image: {
          mode: "photo",
          path: "Personal/Attachments/Achievements/photo.png",
          name: "tall.png",
          crop,
        },
        date: "2026-09-01",
      }),
    );
    expect(saved).toContain(
      "object-position:25% 75%;transform-origin:25% 75%;transform:scale(2)",
    );
  });

  it("repositions with all arrow keys, clamps edges, and ignores keys while disabled", () => {
    vi.stubGlobal("React", React);
    const onChange = vi.fn();
    let onKeyDown: React.KeyboardEventHandler<HTMLDivElement> | undefined;
    function Probe({ disabled = false, x = 0.25, y = 0.75 }) {
      const tree = ImageEditor({
        value: {
          mode: "photo",
          mime: "image/png",
          data: "YWJj",
          name: "photo.png",
          crop: { x, y, zoom: 2 },
        },
        title: "Photo",
        date: "2026-09-01",
        onChange,
        disabled,
      });
      function visit(node: React.ReactNode) {
        React.Children.forEach(node, (child) => {
          if (
            !React.isValidElement<{
              children?: React.ReactNode;
              "aria-label"?: string;
              onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
            }>(child)
          )
            return;
          if (child.props["aria-label"] === "照片裁剪位置")
            onKeyDown = child.props.onKeyDown;
          visit(child.props.children);
        });
      }
      visit(tree);
      return tree;
    }
    renderToStaticMarkup(React.createElement(Probe));
    for (const [key, x, y] of [
      ["ArrowLeft", 0.26, 0.75],
      ["ArrowRight", 0.24, 0.75],
      ["ArrowUp", 0.25, 0.76],
      ["ArrowDown", 0.25, 0.74],
    ] as const) {
      const preventDefault = vi.fn();
      onKeyDown!({
        key,
        preventDefault,
      } as unknown as React.KeyboardEvent<HTMLDivElement>);
      expect(preventDefault).toHaveBeenCalledOnce();
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ crop: { x, y, zoom: 2 } }),
      );
    }
    renderToStaticMarkup(React.createElement(Probe, { x: 1, y: 0 }));
    for (const key of ["ArrowLeft", "ArrowDown"]) {
      onKeyDown!({
        key,
        preventDefault: vi.fn(),
      } as unknown as React.KeyboardEvent<HTMLDivElement>);
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ crop: { x: 1, y: 0, zoom: 2 } }),
      );
    }
    onChange.mockClear();
    const preventDefault = vi.fn();
    onKeyDown!({
      key: "Tab",
      preventDefault,
    } as unknown as React.KeyboardEvent<HTMLDivElement>);
    const disabledHtml = renderToStaticMarkup(
      React.createElement(Probe, { disabled: true }),
    );
    expect(disabledHtml).toContain('tabindex="-1"');
    expect(disabledHtml).toContain('aria-disabled="true"');
    onKeyDown!({
      key: "ArrowLeft",
      preventDefault,
    } as unknown as React.KeyboardEvent<HTMLDivElement>);
    expect(onChange).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it("pans by actual cover overflow at any preview size and clamps at every edge", () => {
    // A 120x200 portrait covers a 300x200 frame at 300x500.
    expect(panPhotoCrop(DEFAULT_PHOTO_CROP, 0.6, 300, 100, 75)).toEqual({
      x: 0.5,
      y: 0.25,
      zoom: 1,
    });
    expect(panPhotoCrop(DEFAULT_PHOTO_CROP, 0.6, 150, 50, 37.5)).toEqual({
      x: 0.5,
      y: 0.25,
      zoom: 1,
    });
    expect(panPhotoCrop(DEFAULT_PHOTO_CROP, 3, 300, 75, 100)).toEqual({
      x: 0.25,
      y: 0.5,
      zoom: 1,
    });
    expect(panPhotoCrop({ x: 0.5, y: 0.5, zoom: 2 }, 1.5, 300, 75, 50)).toEqual(
      { x: 0.25, y: 0.25, zoom: 2 },
    );
    for (const aspect of [0.1, 0.6, 1.5, 3, 10]) {
      for (const zoom of [1, 2, 3]) {
        for (const direction of [-1, 1]) {
          const crop = panPhotoCrop(
            { x: 0.5, y: 0.5, zoom },
            aspect,
            260,
            direction * 100000,
            direction * 100000,
          );
          expect(parsePhotoCrop(crop)).toEqual(crop);
          // CSS offset is -(scaled cover size - frame size) * position.
          const w = Math.max(260, (260 / 1.5) * aspect) * zoom;
          const h = Math.max(260 / 1.5, 260 / aspect) * zoom;
          expect(-crop.x * (w - 260)).toBeLessThanOrEqual(0);
          expect(w - crop.x * (w - 260)).toBeGreaterThanOrEqual(260 - 1e-9);
          expect(-crop.y * (h - 260 / 1.5)).toBeLessThanOrEqual(0);
          expect(h - crop.y * (h - 260 / 1.5)).toBeGreaterThanOrEqual(
            260 / 1.5 - 1e-9,
          );
        }
      }
    }
    expect(photoCropStyle()).toEqual(photoCropStyle(DEFAULT_PHOTO_CROP));
  });

  it("defaults legacy photos to centered cover and rejects malformed crop metadata before writes", async () => {
    const rel = "Personal/Achievements/Legacy.md";
    const raw =
      "---\ndate: 2026-09-01\nimage:\n  mode: photo\n  path: Personal/Attachments/Achievements/old.png\n  name: old.png\n";
    expect(parseAchievement(rel, raw + "---\n").image).toMatchObject({
      crop: DEFAULT_PHOTO_CROP,
    });
    const bytes = await png();
    for (const crop of [
      null,
      [],
      {},
      "center",
      { x: 0, y: 0 },
      { x: "0", y: 0, zoom: 1 },
      { x: -0.1, y: 0, zoom: 1 },
      { x: 1.1, y: 0, zoom: 1 },
      { x: 0, y: 2, zoom: 1 },
      { x: 0, y: 0, zoom: 0.9 },
      { x: 0, y: 0, zoom: 3.1 },
      { x: NaN, y: 0, zoom: 1 },
      { x: 0, y: Infinity, zoom: 1 },
    ]) {
      expect(() => parsePhotoCrop(crop)).toThrow("裁剪");
      expect(() =>
        parseAchievement(rel, raw + `  crop: ${JSON.stringify(crop)}\n---\n`),
      ).toThrow("裁剪");
      const response = await POST(
        request("POST", {
          title: "Invalid crop",
          date: "2026-09-01",
          image: {
            mode: "photo",
            name: "photo.png",
            mime: "image/png",
            data: bytes.toString("base64"),
            crop,
          },
        }),
      );
      expect(response.status).toBe(400);
    }
    expect(
      await store.listDir("Personal/Attachments/Achievements"),
    ).toHaveLength(0);
    expect((await listAchievements(store)).achievements).toHaveLength(0);
  });

  it.each(["manual", "ai"] as const)(
    "round-trips a %s upload crop while serving untouched original bytes",
    async (kind) => {
      const bytes = await png();
      const crop = { x: 0, y: 0.8, zoom: 2.25 };
      const image = {
        mode: "photo",
        mime: "image/png",
        data: bytes.toString("base64"),
        name: "portrait.png",
        crop,
      };
      let response: Response;
      if (kind === "manual") {
        response = await POST(
          request("POST", { title: "Cropped", date: "2026-09-01", image }),
        );
      } else {
        const candidate = addCandidate(path.join(dir, "app.db"), {
          kind,
          title: "Cropped",
          date: "2026-09-01",
          note: "",
          source: "",
          fingerprint: kind,
        });
        if (!candidate) throw new Error("Missing candidate");
        response = await confirmPOST(
          request("POST", { id: candidate.id, image }),
        );
      }
      expect(response.status).toBe(200);
      const saved = (await listAchievements(store)).achievements[0];
      expect(saved.image).toMatchObject({
        mode: "photo",
        crop,
        name: "portrait.png",
      });
      if (saved.image.mode !== "photo") throw new Error("Expected photo");
      expect(await store.readBinary(saved.image.path)).toEqual(bytes);
      const original = await attachmentGET(
        new Request(`http://test${imageUrl(saved.image, saved.date)}`),
      );
      expect(Buffer.from(await original.arrayBuffer())).toEqual(bytes);
      await updateAchievement(store, saved.rel, "Renamed", "Note");
      expect(
        parseAchievement(saved.rel, await store.readFile(saved.rel)).image,
      ).toEqual(saved.image);
    },
  );

  it("edits canonical title/note at a stable path and preserves body/date/metadata", async () => {
    const rel = await createAchievement(store, {
      title: "Original",
      date: "2026-09-01",
      note: "Private diary\n\n> source",
      habit: "Reading",
    });
    const before = parseAchievement(rel, await store.readFile(rel));
    expect(before.image).toEqual(textImage("Original", before.note, "purple"));
    await updateAchievement(store, rel, "Updated title", "A short note");
    const after = parseAchievement(rel, await store.readFile(rel));
    expect(after).toEqual({
      ...before,
      title: "Updated title",
      note: "A short note",
      image: textImage("Updated title", "A short note", "purple"),
    });
    expect(
      (
        await PATCH(
          request("PATCH", { rel, title: "x", note: "y", date: "2020-01-01" }),
        )
      ).status,
    ).toBe(400);
    expect(
      (await PATCH(request("PATCH", { rel, title: "", note: "y" }))).status,
    ).toBe(400);
    expect(
      (
        await PATCH(
          request("PATCH", {
            rel: "Personal/Achievements/../secret.md",
            title: "x",
            note: "y",
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (await PATCH(request("PATCH", { rel, title: "New", note: "New note" })))
        .status,
    ).toBe(200);
  });

  it("edits photo metadata while preserving the original attachment", async () => {
    const bytes = await png();
    const rel = await createAchievement(store, {
      title: "Photo",
      date: "2026-09-01",
      image: {
        mode: "photo",
        mime: "image/png",
        name: "original.png",
        data: bytes.toString("base64"),
      },
    });
    const achievement = parseAchievement(rel, await store.readFile(rel));
    expect(achievement.image.mode).toBe("photo");
    if (achievement.image.mode !== "photo") throw new Error("Expected photo");
    expect(achievement.image.path).toMatch(
      /^Personal\/Attachments\/Achievements\//,
    );
    expect(await store.readBinary(achievement.image.path)).toEqual(bytes);
    const response = await attachmentGET(
      new Request(
        `http://test/api/attachments?path=${encodeURIComponent(achievement.image.path)}`,
      ),
    );
    expect(response.headers.get("cache-control")).toContain("private");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    const result = await PATCH(
      request("PATCH", { rel, title: "Changed", note: "Photo note" }),
    );
    expect(result.status).toBe(200);
    expect((await result.json()).achievement).toMatchObject({
      title: "Changed",
      note: "Photo note",
      image: achievement.image,
      rel,
    });
    expect(await store.readBinary(achievement.image.path)).toEqual(bytes);
    await expect(
      updateAchievement(store, rel, "Changed", "", "pink"),
    ).rejects.toThrow("照片");
    expect(await store.listDir("Daily")).toEqual([]);
  });

  it("rejects forged, truncated, mismatched, oversized and path-based uploads without persisting achievements", async () => {
    const bytes = await png();
    for (const image of [
      {
        mode: "photo",
        mime: "image/png",
        name: "bad.png",
        data: Buffer.from("not an image").toString("base64"),
      },
      {
        mode: "photo",
        mime: "image/jpeg",
        name: "bad.jpg",
        data: bytes.toString("base64"),
      },
      {
        mode: "photo",
        mime: "image/png",
        name: "bad.png",
        data: bytes.subarray(0, 40).toString("base64"),
      },
      {
        mode: "photo",
        mime: "image/png",
        name: "huge.png",
        data: "a".repeat(14 * 1024 * 1024 + 1),
      },
      { mode: "photo", path: "Personal/Attachments/Habits/inferred.png" },
      { mode: "other" },
    ])
      expect(
        (await POST(request("POST", { title: "Invalid", image }))).status,
      ).toBe(400);
    expect((await listAchievements(store)).achievements).toHaveLength(0);
    expect(
      await store.listDir("Personal/Attachments/Achievements"),
    ).toHaveLength(0);
  });

  it.each(["ai"] as const)(
    "confirms %s with canonical annotation, never source text or independent copy",
    async (kind) => {
      const db = path.join(dir, "app.db");
      const candidate = addCandidate(db, {
        kind,
        title: "Candidate",
        date: "2026-09-02",
        note: "Annotation",
        source: "Secret extraction source",
        fingerprint: kind,
      });
      if (!candidate) throw new Error("Missing candidate");
      expect(
        (
          await confirmPOST(
            request("POST", {
              id: candidate.id,
              image: { mode: "text", title: "Title", text: "", color: "green" },
            }),
          )
        ).status,
      ).toBe(409);
      expect(getCandidate(db, candidate.id)?.status).toBe("pending");
      expect((await listAchievements(store)).achievements).toHaveLength(0);
      expect(
        (
          await confirmPOST(
            request("POST", {
              id: candidate.id,
              image: textImage("Chosen title", "Chosen copy", "pink"),
            }),
          )
        ).status,
      ).toBe(200);
      const { achievements } = await listAchievements(store);
      expect(achievements[0].image).toEqual(
        textImage("Candidate", "Annotation", "pink"),
      );
      expect(achievements[0].body).toContain("Secret extraction source");
      expect(getCandidate(db, candidate.id)?.status).toBe("confirmed");
      const svg = imageSvg(
        achievements[0].image.mode === "text"
          ? achievements[0].image
          : textImage(""),
        achievements[0].date,
      );
      expect(svg).not.toContain("Secret extraction source");
      expect(svg).toContain("Annotation");
      expect(svg).not.toContain("Chosen copy");
    },
  );

  it("shares manual defaults with pending AI confirmations", async () => {
    await createAchievement(store, { title: "Manual", date: "2026-09-02" });
    for (const [kind, color] of [
      ["ai", "pink"],
    ] as const) {
      const candidate = addCandidate(path.join(dir, "app.db"), {
        kind,
        title: kind,
        date: "2026-09-02",
        note: "Note",
        source: "Source",
        fingerprint: kind,
      });
      if (!candidate) throw new Error("Missing candidate");
      const preview = await GET(
        new Request("http://test/api/achievements?preview=true"),
      );
      expect(await preview.json()).toEqual({ nextColor: color });
      expect(
        (
          await confirmPOST(
            request("POST", { id: candidate.id, image: textImage(kind) }),
          )
        ).status,
      ).toBe(200);
      expect(
        (await listAchievements(store)).achievements.find(
          (a) => a.type === kind,
        )?.image,
      ).toMatchObject({ color });
    }
    expect(await nextAchievementColor(store)).toBe("blue");
  });

  it("returns latest three persisted achievements without a statistics database", async () => {
    for (let i = 1; i <= 4; i++)
      await createAchievement(store, {
        title: `Achievement ${i}`,
        date: `2026-09-0${i}`,
      });
    const response = await GET(
      new Request("http://test/api/achievements?latest=3"),
    );
    const { items } = await response.json();
    expect(items.map((item: { date: string }) => item.date)).toEqual([
      "2026-09-04",
      "2026-09-03",
      "2026-09-02",
    ]);
    expect(
      items.every((item: { kind: string }) => item.kind === "achievement"),
    ).toBe(true);
  });

  it("bounds Unicode copy, escapes XML, renders a full 3:2 raster and reflects current dynamic data", async () => {
    const image = textImage("字".repeat(100), "文".repeat(200));
    expect(Array.from(image.title)).toHaveLength(48);
    expect(Array.from(image.text)).toHaveLength(80);
    const svg = imageSvg(textImage("<script>&", "test"), "2026-09-01");
    expect(svg).toContain("&lt;script&gt;&amp;");
    const output = await sharp(Buffer.from(svg)).png().toBuffer();
    expect(await sharp(output).metadata()).toMatchObject({
      format: "png",
      width: 900,
      height: 600,
    });
    const card = {
      kind: "derived",
      cardKind: "streak",
      habit: "Reading",
      value: 3,
      unit: "天",
      date: "2026-09-01",
      icon: "book",
      domain: "life",
    } as const;
    expect(itemImage(card)).toMatchObject({
      mode: "text",
      title: expect.stringContaining("3"),
    });
    expect(itemImage({ ...card, value: 4 })).toMatchObject({
      mode: "text",
      title: expect.stringContaining("4"),
    });
  });

  it.each([
    ["背单词", "streak", 4, "天", "连续 4 天"],
    ["字".repeat(40), "streak", 1234, "周", "连续 1234 周"],
    ["字".repeat(40), "count", 123456, "次", "本年累计 123456 次"],
    ["😀".repeat(40), "streak", 4, "天", "连续 4 天"],
  ] as const)("separates habit %s from its unbroken statistic", (habitName, cardKind, value, unit, statistic) => {
    const image = itemImage({
      kind: "derived", cardKind, habit: "habit-id", habitName,
      value, unit, date: "2026-09-17", icon: "book", domain: "life",
    });
    if (image.mode !== "text") throw new Error("Expected text image");
    const svg = imageSvg(image, "2026-09-17");
    const lines = [...svg.matchAll(/<text\b([^>]*)>([^<]*)<\/text>/g)];
    const statIndex = lines.findIndex((line) => line[2] === statistic);
    expect(statIndex).toBeGreaterThanOrEqual(1);
    expect(statIndex).toBeLessThanOrEqual(2);
    const names = lines.slice(0, statIndex);
    expect(names.map((line) => line[2]).join("")).toBe(
      habitName === "背单词" ? habitName : Array.from(habitName).slice(0, 31).join("") + "…",
    );
    const statSize = Number(lines[statIndex][1].match(/font-size="([\d.]+)"/)?.[1]);
    for (const line of names) {
      const size = Number(line[1].match(/font-size="([\d.]+)"/)?.[1]);
      expect(size).toBeLessThan(statSize);
      expect(Array.from(line[2]).length * size).toBeLessThanOrEqual(780);
    }
    expect(Array.from(statistic).length * statSize).toBeLessThanOrEqual(780);
    expect(svg).not.toContain("\uFFFD");
    for (const line of lines) {
      const y = Number(line[1].match(/y="([\d.]+)"/)?.[1]);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(600);
    }
  });

  it("keeps maximum copy within the landscape frame and uses stable theme pastels", () => {
    const svg = imageSvg(
      textImage("字".repeat(100), "文".repeat(200)),
      "2026-09-01",
    );
    const titleLines = [
      ...svg.matchAll(
        /<text x="450" y="(\d+)" text-anchor="middle" font-size="64" font-weight="700" fill="[^"]+">([^<]*)<\/text>/g,
      ),
    ];
    const bodyLines = [
      ...svg.matchAll(
        /<text x="450" y="(\d+)" text-anchor="middle" font-size="40" fill="[^"]+" fill-opacity="0.75">([^<]*)<\/text>/g,
      ),
    ];
    // 居中版式:标题至多 2 行(每行 11 字),备注至多 2 行(每行 19 字)。
    expect(titleLines).toHaveLength(2);
    expect(bodyLines).toHaveLength(2);
    for (const line of titleLines) {
      expect(Array.from(line[2]).length * 64).toBeLessThanOrEqual(780);
      expect(Number(line[1])).toBeLessThanOrEqual(600);
    }
    expect(titleLines[1][2].endsWith("…")).toBe(true);
    for (const line of bodyLines) {
      expect(Array.from(line[2]).length * 40).toBeLessThanOrEqual(780);
      expect(Number(line[1])).toBeLessThanOrEqual(600);
    }
    expect(bodyLines[1][2].endsWith("…")).toBe(true);
    const background = (value: string) =>
      value.match(/<rect[^>]+fill="([^"]+)"/)?.[1];
    expect(background(svg)).toMatch(/^#(ebe4f4|fffee8|d2f1f6|eaf4ee)$/);
    expect(background(imageSvg(textImage("Edited"), "2026-09-01"))).toBe(
      background(svg),
    );
    expect(background(imageSvg(textImage("Edited"), "2026-09-02"))).not.toBe(
      background(svg),
    );
    expect(svg).not.toMatch(/<(linearGradient|pattern|filter)\b/);
    expect(svg).toContain("2026.09.01 · 成就");
    expect(imageSvg(textImage("<&\"'", "<&\"'"), "<&\"'")).not.toContain("<&");
  });

  it.each([
    ["读完一本喜欢的书", "", "book-open"],
    ["第一次跑完 5 公里", "", "zap"],
    ["把一个小想法做出来", "", "lightbulb"],
    ["连续 30 天早起", "", "flame"],
    ["晚上十点前睡觉", "", "moon"],
    ["英语单词背完一轮", "", "graduation-cap"],
    ["这周加班到很晚", "", "briefcase"],
    ["第一次去海边", "", "waves"],
    ["标题看不出主题", "备注里说去了趟旅行", "plane"],
  ] as const)("picks the %s icon from copy", (title, note, icon) => {
    const svg = imageSvg(textImage(title, note), "2026-09-01");
    const inner = svg.match(/stroke-linejoin="round">([\s\S]*?)<\/g>/)?.[1];
    expect(inner).toBeDefined();
    const markup = {
      "book-open": "M12 7v14",
      zap: "M4 14a1 1",
      lightbulb: "M15 14c.2-1",
      flame: "M8.5 14.5",
      moon: "M12 3a6 6",
      "graduation-cap": "M21.42 10.922",
      briefcase: "M16 20V4a2",
      waves: "M2 6c.6.5",
      plane: "M17.8 19.2",
    }[icon];
    expect(inner).toContain(markup);
  });

  it("falls back to a stable non-star icon when no keyword matches", () => {
    const iconOf = (title: string, note: string) =>
      imageSvg(textImage(title, note), "2026-09-01").match(
        /stroke-linejoin="round">([\s\S]*?)<\/g>/,
      )?.[1];
    const icon = iconOf("哈哈哈", "不知道呀");
    expect(icon).toBeDefined();
    // 同一文案渲染稳定,且未命中不再是星星。
    expect(iconOf("哈哈哈", "不知道呀")).toBe(icon);
    expect(icon).not.toContain("M11.525 2.295");
  });

  it("iconNameFor 按文案关键词返回 lucide 图标名", () => {
    expect(iconNameFor("读完一本喜欢的书")).toBe("book-open");
    expect(iconNameFor("第一次跑完 5 公里", "坚持晨跑")).toBe("zap");
    expect(iconNameFor("标题看不出主题", "备注里说去了趟旅行")).toBe("plane");
  });

  it("iconNameFor 未命中时稳定兜底,与文字图图标一致", () => {
    const name = iconNameFor("哈哈哈", "不知道呀");
    expect(name).not.toBe("star");
    expect(iconNameFor("哈哈哈", "不知道呀")).toBe(name);
  });
});
