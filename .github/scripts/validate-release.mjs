import { readFileSync } from 'node:fs';

const input = readFileSync(0, 'utf8');
function requireValid(condition, message) {
  if (!condition) {
    console.error(message);
    process.exit(1);
  }
}

switch (process.argv[2]) {
  case 'tag': {
    // Leave room for the unique run and attempt suffix in the registry tag.
    const tag = input.slice('refs/tags/'.length);
    requireValid(input.startsWith('refs/tags/') && tag.length <= 80 &&
      /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-(beta|rc)\.[1-9]\d*)?$/.test(tag),
      'Expected a release tag like v1.2.3, v1.2.3-beta.1 or v1.2.3-rc.1');
    console.log(tag);
    break;
  }
  case 'digest':
    requireValid(/^sha256:[a-f0-9]{64}$/.test(input), 'Invalid image digest');
    break;
  case 'spdx': {
    let doc;
    try {
      doc = JSON.parse(input);
    } catch {
      requireValid(false, 'Invalid SBOM JSON');
    }
    requireValid(doc?.SPDXID === 'SPDXRef-DOCUMENT' && /^SPDX-2\.\d+$/.test(doc.spdxVersion) &&
      Array.isArray(doc.packages) && doc.packages.length > 0 &&
      doc.packages.every(pkg => typeof pkg?.name === 'string' && pkg.name.trim() && pkg.SPDXID),
      'Expected an SPDX 2.x inventory with named packages');
    break;
  }
  default:
    requireValid(false, 'Unknown validation mode');
}
