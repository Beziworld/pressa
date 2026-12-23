/** Messages for everybody belong at the very top of a page, above whatever a theme puts there. */
export {};
for (const box of document.querySelectorAll('aside[data-plugin=office]')) document.body.prepend(box);
