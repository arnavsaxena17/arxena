import {
  buildNaukriMfaResultPage,
  buildNaukriMfaScanPage,
} from 'src/engine/core-modules/naukri-mfa/utils/build-naukri-mfa-page.util';

describe('buildNaukriMfaScanPage', () => {
  it('renders one SVG frame per QR frame and rotates them', async () => {
    const html = await buildNaukriMfaScanPage({
      shareToken: 'share-token',
      frames: ['frame-1', 'frame-2', 'frame-3'],
      expiresAt: Date.now() + 300_000,
    });

    expect(html).toContain('data-frame-duration="300"');
    expect(html).toContain('/naukri-mfa/share-token/status');
    expect(html).toContain('noindex');
    // The three frames are embedded for the client-side encoder.
    expect(html).toContain('["frame-1","frame-2","frame-3"]');
    // The first frame is pre-rendered so the page shows a code before JS runs.
    const qrMarkup = html.slice(html.indexOf('id="qr"'), html.indexOf('id="countdown"'));
    expect(qrMarkup.match(/<svg/g)).toHaveLength(1);
    // The encoder is inlined so the page can refresh the timestamp per rotation.
    expect(html).toContain('function renderSVG');
  });

  it('inlines a working QR encoder so the page can refresh the timestamp', async () => {
    const html = await buildNaukriMfaScanPage({
      shareToken: 'share-token',
      frames: ['frame-1', 'frame-2', 'frame-3'],
      expiresAt: Date.now() + 300_000,
    });

    const script = html.slice(
      html.indexOf('<script>') + '<script>'.length,
      html.lastIndexOf('</script>'),
    );

    expect(script).not.toMatch(/<\/script/i);

    const encoderStart = script.indexOf('var renderSVG = (function () {');
    const encoderEnd = script.indexOf('})();', encoderStart) + '})();'.length;
    const renderSVG = new Function(
      `${script.slice(encoderStart, encoderEnd)}; return renderSVG;`,
    )() as (payload: string, options: { ecc: string; border: number }) => string;

    const svg = renderSVG(
      JSON.stringify({ timestamp: String(Date.now()), data: 'frame-1' }),
      { ecc: 'L', border: 1 },
    );

    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('<path');
  });

  it('escapes the share token in the status URL', async () => {
    const html = await buildNaukriMfaScanPage({
      shareToken: 'a"b',
      frames: ['frame-1'],
      expiresAt: Date.now() + 300_000,
    });

    expect(html).toContain('/naukri-mfa/a%22b/status');
    expect(html).not.toContain('a"b/status');
  });
});

describe('buildNaukriMfaResultPage', () => {
  it('escapes the title and message', () => {
    const html = buildNaukriMfaResultPage({
      title: '<script>alert(1)</script>',
      message: 'Expired & gone',
    });

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('Expired &amp; gone');
  });
});
