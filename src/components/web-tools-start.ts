import { contextOf, type Place } from './web-tools-context';

// The tool itself is downloaded only by a browser that has somewhere to put it.
const context = contextOf(window as Place, document as Place, navigator as Place);
if (context) {
  const ready = import('./web-tools').then(({ offerSearch }) => offerSearch(context));
  context.waitForToolsUntil?.(ready);
}
