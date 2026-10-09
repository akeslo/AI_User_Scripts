import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = readFileSync(path.resolve(__dirname, '..', 'Gemini Bulk Deleter.user.js'), 'utf8');

// Pull findLiveConversation out of the userscript by brace matching, so the
// test exercises the shipped source. The DOM-bound helpers are stubbed.
function loadFindLive(rows) {
  const start = src.indexOf('function findLiveConversation(');
  if (start === -1) throw new Error('findLiveConversation not found');
  let i = src.indexOf('{', start);
  let depth = 0;
  let end = i;
  for (; end < src.length; end++) {
    if (src[end] === '{') depth++;
    else if (src[end] === '}' && --depth === 0) break;
  }
  const body = src.slice(start, end + 1);
  return new Function('getConversationDivs', 'extractTitle', `${body}; return findLiveConversation;`)(
    () => rows,
    d => d.title
  );
}

const row = (key, title) => ({ dataset: { gbdKey: key }, title });

describe('findLiveConversation', () => {
  it('returns the row when key and title both match', () => {
    const a = row('k1', 'Alpha');
    const find = loadFindLive([row('k0', 'Zed'), a]);
    expect(find('k1', 'Alpha', new Set())).toBe(a);
  });

  it('treats a key match with a mismatched title as a recycled node and skips it', () => {
    const recycled = row('k1', 'Different');
    const find = loadFindLive([recycled]);
    expect(find('k1', 'Alpha', new Set())).toBeNull();
  });

  it('falls back to title when exactly one unused row has it', () => {
    const only = row('other', 'Alpha');
    const find = loadFindLive([only, row('k9', 'Beta')]);
    expect(find('gone', 'Alpha', new Set())).toBe(only);
  });

  it('refuses the title fallback when several rows share the title', () => {
    const find = loadFindLive([row('a', 'Untitled'), row('b', 'Untitled')]);
    expect(find('gone', 'Untitled', new Set())).toBeNull();
  });

  it('ignores rows already acted on', () => {
    const used = row('k1', 'Alpha');
    const find = loadFindLive([used]);
    expect(find('k1', 'Alpha', new Set([used]))).toBeNull();
  });

  it('counts only unused rows when judging title ambiguity', () => {
    const used = row('a', 'Alpha');
    const free = row('b', 'Alpha');
    const find = loadFindLive([used, free]);
    expect(find('gone', 'Alpha', new Set([used]))).toBe(free);
  });
});
