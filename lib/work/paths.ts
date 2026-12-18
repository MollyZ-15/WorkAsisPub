/**
 * 工作侧在 vault 里的根目录。
 *
 * 单独放一个文件是为了让不碰文件系统的模块也能引用目录常量
 * 原本住在 `scaffold.ts`，而那个模块 import 了 `node:fs`，客户端组件顺着它进来会把
 * 整个 Node 侧依赖图拖进浏览器 bundle。
 */
export const WORK_DIR = "Work";
