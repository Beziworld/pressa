/** In the preview of the customizer a click on a part of the page opens its setting. */
if (parent !== window) {
  document.addEventListener(
    'click',
    (event) => {
      const part = (event.target as Element).closest<HTMLElement>('[data-look]');
      if (!part) return;
      event.preventDefault();
      parent.postMessage({ pressa: 'pick', field: part.dataset.look }, location.origin);
    },
    true,
  );
  document.head.append(
    Object.assign(document.createElement('style'), {
      textContent: '[data-look]{cursor:pointer}[data-look]:hover{outline:2px dashed var(--accent);outline-offset:4px}',
    }),
  );
}
