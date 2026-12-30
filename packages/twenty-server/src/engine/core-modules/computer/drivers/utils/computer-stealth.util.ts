// Per-desktop canvas/WebGL/audio noise so two E2B desktops do not report the
// same fingerprint hash. The seed is written once per desktop by
// randomizeComputerDeviceIdentity and injected before any page script runs.
export const COMPUTER_STEALTH_SCRIPT_TEMPLATE = `(() => {
  const seed = __SEED__ >>> 0;
  let state = seed || 1;
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  try {
    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      try {
        const ctx = this.getContext('2d');
        if (ctx && this.width > 0 && this.height > 0) {
          const clone = document.createElement('canvas');
          clone.width = this.width;
          clone.height = this.height;
          const cloneCtx = clone.getContext('2d');
          cloneCtx.drawImage(this, 0, 0);
          const w = Math.min(clone.width, 8);
          const h = Math.min(clone.height, 8);
          const data = cloneCtx.getImageData(0, 0, w, h);
          for (let i = 0; i < data.data.length; i += 4) {
            data.data[i] = (data.data[i] + Math.floor(rand() * 3)) & 255;
          }
          cloneCtx.putImageData(data, 0, 0);
          return origToDataURL.apply(clone, args);
        }
      } catch (error) {}
      return origToDataURL.apply(this, args);
    };
  } catch (error) {}
  const patchGetParameter = (proto) => {
    if (!proto || !proto.getParameter) return;
    const orig = proto.getParameter;
    proto.getParameter = function (parameter) {
      if (parameter === 37445) return 'Google Inc.';
      if (parameter === 37446) {
        return 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver) ' + seed;
      }
      return orig.apply(this, arguments);
    };
  };
  try {
    patchGetParameter(window.WebGLRenderingContext && WebGLRenderingContext.prototype);
    patchGetParameter(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype);
  } catch (error) {}
  try {
    const origGetFloatFrequencyData = AnalyserNode.prototype.getFloatFrequencyData;
    AnalyserNode.prototype.getFloatFrequencyData = function (array) {
      origGetFloatFrequencyData.call(this, array);
      for (let i = 0; i < array.length; i += 1) {
        array[i] += (rand() - 0.5) * 0.0001;
      }
    };
  } catch (error) {}
  try {
    Object.defineProperty(Navigator.prototype, 'webdriver', {
      get: () => false,
    });
  } catch (error) {}
})();`;

export const buildComputerStealthScript = (seed: number): string =>
  COMPUTER_STEALTH_SCRIPT_TEMPLATE.replace('__SEED__', String(seed >>> 0));
