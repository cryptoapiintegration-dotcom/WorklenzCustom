import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** A `fetch` for tests: under vitest an asset URL is the path of the file from the project root. */
export const serveEmojiData = async (url: string): Promise<Response> =>
  new Response(await readFile(join(process.cwd(), url)));
