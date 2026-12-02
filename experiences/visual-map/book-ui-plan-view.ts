import { EditorView, ViewPlugin } from "@codemirror/view";
import { editorInfoField, type Plugin } from "obsidian";
import { markAttentionCallouts, markEmptyReviewContent, markPlanCallouts, type PlanViewEnv } from "./book-ui-callouts";

const touchesCallout = (mutation: MutationRecord): boolean =>
  Array.from(mutation.addedNodes).some(
    node =>
      node.nodeType === 1 &&
      ((node as Element).matches(".callout, .cm-callout") || !!(node as Element).querySelector?.(".callout"))
  ) || !!(mutation.target as Element).closest?.(".cm-callout");

/** Reading view (a markdown post processor) and live preview (a watcher on each editor, which Obsidian does not hand to post processors). Display only. */
export function registerBookPlanMarks(
  plugin: Plugin,
  env: PlanViewEnv,
  rerun: (notePath: string) => void = () => undefined
): void {
  plugin.registerMarkdownPostProcessor((element, ctx) => {
    markPlanCallouts(element, env);
    markAttentionCallouts(element, () => rerun(ctx.sourcePath));
    markEmptyReviewContent(element);
  });
  plugin.registerEditorExtension(
    ViewPlugin.fromClass(
      class {
        private readonly observer: MutationObserver;
        constructor(view: EditorView) {
          const path = (): string | undefined => view.state.field(editorInfoField, false)?.file?.path;
          const mark = (): void => {
            markPlanCallouts(view.dom, env);
            markAttentionCallouts(view.dom, () => {
              const notePath = path();
              if (notePath) rerun(notePath);
            });
            markEmptyReviewContent(view.dom);
          };
          this.observer = new MutationObserver(mutations => {
            if (mutations.some(touchesCallout)) mark();
          });
          this.observer.observe(view.dom, { childList: true, subtree: true });
          mark();
        }
        destroy(): void {
          this.observer.disconnect();
        }
      }
    )
  );
}
