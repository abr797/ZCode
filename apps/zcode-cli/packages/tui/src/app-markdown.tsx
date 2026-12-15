import { baseComponents } from "@mbears/opentui-react";
import React from "react";
import { createMarkdownSyntaxStyle } from "./app-markdown-theme.js";
import { activeTuiTheme } from "./theme/index.js";

type MarkdownRenderMode = "markdown" | "code" | "plain";

type MarkdownTextProps = {
  backgroundColor?: string;
  content: string;
  foregroundColor?: string;
  mode?: MarkdownRenderMode;
  streaming?: boolean;
};

const h = React.createElement as (
  type: React.ElementType | string,
  props?: Record<string, unknown> | null,
  ...children: React.ReactNode[]
) => React.ReactElement;

// Memory fix (2026-12-15): a fresh syntaxStyle object per render made opentui-react's
// updateProperties() re-apply the style on every re-render (it compares props by reference), which
// re-highlights the whole native <markdown> content. Themes are stable objects, so cache per theme.
const syntaxStyleByTheme = new WeakMap<object, ReturnType<typeof createMarkdownSyntaxStyle>>();
function markdownSyntaxStyle(theme: Parameters<typeof createMarkdownSyntaxStyle>[0]) {
  let style = syntaxStyleByTheme.get(theme);
  if (style === undefined) {
    style = createMarkdownSyntaxStyle(theme);
    syntaxStyleByTheme.set(theme, style);
  }
  return style;
}

export function detectMarkdownRenderMode(
  components: Record<string, unknown> = baseComponents,
): MarkdownRenderMode {
  if (typeof components.markdown === "function") return "markdown";
  if (typeof components.code === "function") return "code";
  return "plain";
}

export const MarkdownText = React.memo(function MarkdownText({
  content,
  foregroundColor,
  mode = detectMarkdownRenderMode(),
  streaming = false,
}: MarkdownTextProps): React.ReactElement {
  const theme = activeTuiTheme();
  const textColor = foregroundColor ?? theme.markdownText;
  if (!content) {
    return h("text", { style: { fg: textColor } }, "");
  }

  const syntaxStyle = markdownSyntaxStyle(theme);
  if (mode === "markdown") {
    if (syntaxStyle) {
      return h("markdown", {
        conceal: true,
        content,
        streaming,
        syntaxStyle,
      });
    }
    return h("text", { style: { fg: textColor } }, content);
  }

  if (mode === "code" && syntaxStyle) {
    return h("code", {
      conceal: true,
      content,
      drawUnstyledText: false,
      fg: textColor,
      filetype: "markdown",
      streaming,
      syntaxStyle,
    });
  }

  return h("text", { style: { fg: textColor } }, content);
});
