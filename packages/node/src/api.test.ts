import { describe, expect, it } from 'vitest';
import * as api from './index';

// The public API of @rullino/node: adding or removing an export is a deliberate change that shows up here.
describe('@rullino/node public API', () => {
  it('exports exactly these runtime names', () => {
    expect(Object.keys(api).sort()).toEqual(['createRenderer']);
  });

  it('keeps the command line under the unstable "./internal" subpath', async () => {
    const internal = await import('./internal');
    expect(Object.keys(internal).sort()).toEqual(['runCli']);
    expect(Object.keys(api)).not.toContain('runCli');
  }, 60_000); // it loads the whole command line: over 5 s once in a full run on Windows
});
