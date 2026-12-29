/** What a browser with WebMCP gives a page to register its tools in. */
export interface ToolContext {
  registerTool: (tool: object, options?: { signal?: AbortSignal }) => unknown;
  waitForToolsUntil?: (ready: Promise<unknown>) => void;
}
export interface Place {
  toolManager?: ToolContext;
  modelContext?: ToolContext;
}
/**
 * The draft of the standard names the place `window.toolManager`. Browsers that try the feature out
 * know it as `document.modelContext`, and the first of them as `navigator.modelContext`.
 */
export const contextOf = (page?: Place, document?: Place, browser?: Place): ToolContext | undefined =>
  [page?.toolManager, document?.modelContext, browser?.modelContext].find((place) => typeof place?.registerTool === 'function');
