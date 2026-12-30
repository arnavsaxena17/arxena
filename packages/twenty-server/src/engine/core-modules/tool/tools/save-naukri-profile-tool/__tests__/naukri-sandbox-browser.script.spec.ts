import { JSDOM } from 'jsdom';

import { NAUKRI_SANDBOX_BROWSER_SCRIPT } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-sandbox-browser.script';

const readSection = (isExpanded: boolean) => {
  const sectionFunction = /SECTION_JS = r"""([\s\S]*?)"""/.exec(
    NAUKRI_SANDBOX_BROWSER_SCRIPT,
  )?.[1];
  const { window } = new JSDOM(
    `<div class="naukri-collapser-header" aria-expanded="${isExpanded}">
      <div class="naukri-collapser-header-row">
        <h2 class="naukri-collapser-heading">Employment Details</h2>
        <span class="naukri-collapser-expand-ico"></span>
      </div>
    </div>`,
    { runScripts: 'outside-only' },
  );

  // jsdom has no layout: no innerText, no scrolling, every box is empty
  window.eval(`
    Object.defineProperty(HTMLElement.prototype, 'innerText', { get() { return this.textContent; } });
    Element.prototype.scrollIntoView = () => {};
    Element.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 24, height: 24 });
  `);

  return JSON.parse(
    String(window.eval(`${sectionFunction?.trim()}("Employment Details")`)),
  );
};

describe('Resdex form section state', () => {
  it('should report a collapsed section as closed when its arrow icon is visible', () => {
    expect(readSection(false)).toMatchObject({ found: true, open: false });
  });

  it('should report an expanded section as open', () => {
    expect(readSection(true)).toMatchObject({ found: true, open: true });
  });
});
