// Classify the renderer of the actual test surface, not any GPU installed on the machine.
// Missing driver, redacted adapter identifiers, and unknown vendors remain unverified.
const software = /\bwarp\b|swiftshader|llvmpipe|softpipe|software|microsoft basic render/i;
const vendors = [[0x10de, /\bnvidia\b/i], [0x1002, /\b(?:amd|ati|radeon)\b/i],
  [0x8086, /\bintel\b/i], [0x5143, /\b(?:qualcomm|adreno)\b/i]];
export function classifyWindowsGpu(renderer, info) {
  const unknown = reason => ({ status: 'unverified', reason });
  if (typeof renderer !== 'string' || !renderer.trim()) return unknown('no live renderer');
  if (software.test(renderer) || info?.auxAttributes?.softwareRendering === true ||
      software.test(info?.auxAttributes?.glRenderer ?? '')) return { status: 'software' };
  const active = Array.isArray(info?.gpuDevice) ? info.gpuDevice.filter(d => d?.active === true) : [];
  if (active.length !== 1) return unknown('expected one active adapter');
  const {vendorId, deviceId, driverVersion, vendorString, deviceString, driverVendor} = active[0];
  if (software.test([vendorString, deviceString, driverVendor].join(' ')) ||
      (vendorId === 0x1414 && deviceId === 0x008c)) return { status: 'software' };
  const vendorIds = vendors.filter(([, pattern]) => pattern.test(renderer)).map(([id]) => id);
  // Require an explicit matching device token; do not match shader versions or marketing numbers.
  const deviceIds = Array.from(renderer.matchAll(/\(0x([0-9a-f]{1,8})\)/ig), m => parseInt(m[1], 16));
  if (vendorIds.length !== 1 || vendorIds[0] !== vendorId || deviceIds.length !== 1 ||
      !Number.isInteger(deviceId) || deviceId <= 0 || deviceId > 65535 || deviceIds[0] !== deviceId)
    return unknown('renderer and active PCI adapter not bound');
  if (typeof driverVersion !== 'string' || !/\d/.test(driverVersion)) return unknown('no driver version');
  return { status: 'hardware-candidate', vendorId, deviceId, driverVersion };
}
