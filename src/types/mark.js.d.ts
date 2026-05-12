declare module "mark.js" {
  interface MarkOptions {
    separateWordSearch?: boolean;
    accuracy?: "partially" | "complementary" | "exactly";
    className?: string;
    done?: (matchCount: number) => void;
    each?: (element: HTMLElement) => void;
    filter?: (textNode: Text) => boolean;
  }

  interface MarkJumpOptions {
    offset?: number;
    length?: number;
  }

  class Mark {
    constructor(context: HTMLElement);
    mark(keyword: string | string[], options?: MarkOptions): void;
    unmark(options?: { className?: string }): void;
    jump(options?: MarkJumpOptions): void;
  }

  export default Mark;
}
