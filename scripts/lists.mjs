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

// Loads and validates the committer lists. Shared by the check and the sync scripts.
import fs from 'node:fs';
import { parse } from 'yaml';

const root = new URL('..', import.meta.url).pathname;
const read = (f) => (fs.existsSync(`${root}/${f}`) ? parse(fs.readFileSync(`${root}/${f}`, 'utf8')) : null) || {};

export function load() {
  const xwiki = read('xwiki.yaml');
  const logins = (a) => (a || []).filter((e) => typeof e !== 'object');
  const contrib = read('xwiki-contrib.yaml');
  const people = read('people.yaml').people || {};
  return { xwiki, contrib, people, logins };
}

/** @returns {string[]} the problems found, empty when the lists are consistent */
export function validate({ xwiki, contrib, people }) {
  const errors = [];
  const known = new Set(Object.keys(people).map((l) => l.toLowerCase()));
  const check = (where, logins = []) => {
    const seen = new Set();
    for (const entry of logins) {
      // A former committer without a known GitHub account is listed as { name: ... }.
      if (entry && typeof entry === 'object') {
        if (!entry.name) errors.push(`${where}: an entry without a GitHub login needs a name`);
        continue;
      }
      const l = entry;
      if (!known.has(String(l).toLowerCase())) errors.push(`${where}: ${l} is missing from people.yaml`);
      if (seen.has(String(l).toLowerCase())) errors.push(`${where}: ${l} is listed twice`);
      seen.add(String(l).toLowerCase());
    }
    return seen;
  };
  for (const [login, info] of Object.entries(people)) {
    if (!Number.isInteger(info?.github_id)) errors.push(`people.yaml: ${login} needs its numeric github_id`);
    for (const [other, id] of Object.entries(info?.other_accounts || {})) {
      if (!Number.isInteger(id)) errors.push(`people.yaml: ${login}'s other account ${other} needs its numeric github_id`);
      // An account belongs to one person: listed once, either as a person or as another account of one.
      if (known.has(other.toLowerCase())) errors.push(`people.yaml: ${other} is both a person and an account of ${login}`);
    }
  }
  const c = check('xwiki.yaml committers', xwiki.committers);
  for (const l of check('xwiki.yaml emeritus', xwiki.emeritus)) {
    if (c.has(l)) errors.push(`xwiki.yaml: ${l} is both committer and emeritus`);
  }
  check('xwiki-contrib.yaml emeritus', contrib.emeritus);
  for (const [repo, lists] of Object.entries(contrib.repositories || {})) {
    const rc = check(`xwiki-contrib.yaml ${repo} committers`, lists.committers);
    if (lists.jira !== undefined && !/^[A-Z][A-Z0-9_]{1,9}$/.test(String(lists.jira))) {
      errors.push(`xwiki-contrib.yaml ${repo}: jira must be a JIRA project key (at most 10 characters)`);
    }
    for (const l of check(`xwiki-contrib.yaml ${repo} emeritus`, lists.emeritus)) {
      if (rc.has(l)) errors.push(`xwiki-contrib.yaml ${repo}: ${l} is both committer and emeritus`);
    }
  }
  return errors;
}
