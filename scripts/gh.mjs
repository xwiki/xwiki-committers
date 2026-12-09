/*
 * See the NOTICE file distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This is free software; you can redistribute it and/or modify it
 * under the terms of the GNU Lesser General Public License as
 * published by the Free Software Foundation; either version 2.1 of
 * the License, or (at your option) any later version.
 *
 * This software is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public
 * License along with this software; if not, write to the Free
 * Software Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA
 * 02110-1301 USA, or see the FSF site: http://www.fsf.org.
 */

// The GitHub API calls of the syncs, through the gh CLI (its token: GH_TOKEN, else gh's login).
import { execFileSync } from 'node:child_process';

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// A call, retried when GitHub answers the odd 502/503/504, as it does over a few hundred calls.
export function gh(args, input, tries = 3) {
  try {
    return execFileSync('gh', ['api', ...args],
      { encoding: 'utf8', input, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    if (tries > 1 && /HTTP 50[234]/.test(e.stderr)) return gh(args, input, tries - 1);
    throw e;
  }
}

// Every page of a list.
export const getAll = (path) => JSON.parse(gh(['--paginate', '--slurp', path])).flat();

// A change. GitHub's secondary rate limit refuses bursts of writes (about 80 a minute, 500 an hour) with a 429 or
// a 403: writes are spaced by a second, as GitHub asks, and a refused one is retried after a growing wait.
export function write(args, input) {
  for (let wait = 60;; wait = Math.min(wait * 2, 900)) {
    sleep(1000);
    try {
      return gh(args, input);
    } catch (e) {
      if (!/HTTP (429|403)/.test(e.stderr) || !/rate limit|HTTP 429/i.test(`${e.stderr}${e.stdout}`)) throw e;
      console.log(`  rate limited, retrying in ${wait}s`);
      sleep(wait * 1000);
    }
  }
}
