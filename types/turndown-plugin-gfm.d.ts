declare module "@joplin/turndown-plugin-gfm" {
  import type TurndownService from "turndown";
  export const gfm: TurndownService.Plugin;
  export const tables: TurndownService.Plugin;
  export const strikethrough: TurndownService.Plugin;
  export const taskListItems: TurndownService.Plugin;
}

// @types/turndown is in devDependencies but the Docker build's type check
// doesn't always resolve it; ambient declaration is the reliable fallback.
declare module "turndown" {
  namespace TurndownService {
    type Plugin = (service: TurndownService) => void;
    interface Options {
      headingStyle?: "setext" | "atx";
      codeBlockStyle?: "indented" | "fenced";
      [key: string]: unknown;
    }
  }
  class TurndownService {
    constructor(options?: TurndownService.Options);
    use(plugin: TurndownService.Plugin | TurndownService.Plugin[]): void;
    turndown(input: string): string;
  }
  export = TurndownService;
}
