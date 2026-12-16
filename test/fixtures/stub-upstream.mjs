// Preloaded with `node --import ./test/fixtures/stub-upstream.mjs server.mjs`
// so offline contract tests spawn the real server without touching the network:
// DNS resolves to a public IP and fetch fails fast with a timeout for
// `make=timeout`, otherwise with a generic network TypeError.
import dns from 'node:dns/promises';

const PUBLIC_IP = '93.184.216.34';

dns.lookup = async () => [{ address: PUBLIC_IP, family: 4 }];

globalThis.fetch = async (input) => {
  const url = typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.href
      : input?.url ?? String(input);
  if (String(url).includes('make=timeout')) {
    throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  }
  throw new TypeError('fetch failed');
};
