/**
 * Prints an HTML document through the browser's print dialog, from a hidden
 * frame, so the page behind it is not printed.
 *
 * The frame is same-origin (`srcdoc`), so its window can be told to print;
 * it waits for the logo to load first, then removes itself once printing is
 * done.
 */
export function printHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    // Zero-sized rather than hidden: some browsers print a hidden frame blank.
    Object.assign(frame.style, {
      position: 'fixed',
      insetInlineEnd: '0',
      bottom: '0',
      width: '0',
      height: '0',
      border: '0',
    });

    let removed = false;
    const remove = () => {
      if (removed) return;
      removed = true;
      frame.remove();
    };

    frame.addEventListener('load', () => {
      const view = frame.contentWindow;
      if (!view) {
        remove();
        reject(new Error('The print frame did not open.'));
        return;
      }
      const images = Array.from(view.document.images).filter((image) => !image.complete);
      void Promise.all(
        images.map(
          (image) =>
            new Promise<void>((done) => {
              image.addEventListener('load', () => done(), { once: true });
              image.addEventListener('error', () => done(), { once: true });
            }),
        ),
      ).then(() => {
        view.addEventListener('afterprint', () => window.setTimeout(remove, 100), { once: true });
        try {
          view.focus();
          view.print();
          resolve();
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        } finally {
          // A browser that never says "afterprint" still gets its frame back.
          window.setTimeout(remove, 60_000);
        }
      });
    });

    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}
