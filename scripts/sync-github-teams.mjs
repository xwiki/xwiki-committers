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

// Syncs the xwiki-contrib GitHub teams with the lists:
// - team `core-committers`: the core committers of xwiki.yaml, Admin on every repository (proposal point 5);
// - team `<repo>-committers` for each repository with committers, Admin on that repository (point 15).
// Dry run by default: prints the changes. `--apply` makes them (needs an org owner token in GH_TOKEN).
// Teams it doesn't manage (xwikiorg, security...) are left alone.
import { execFileSync } from 'node:child_process';
import { load, validate } from './lists.mjs';

const ORG = 'xwiki-contrib';
const APPLY = process.argv.includes('--apply');
const lists = load();
const errors = validate(lists);
if (errors.length) { errors.forEach((e) => console.error(e)); process.exit(1); }

const gh = (args, input) => execFileSync('gh', ['api', ...args], { encoding: 'utf8', input, maxBuffer: 1 << 28 });
// GitHub's secondary rate limit refuses bursts of writes (about 80 a minute, 500 an hour) with a 429 or a 403:
// writes are spaced by a second, as GitHub asks, and a refused one is retried after a growing wait.
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const write = (args) => {
  for (let wait = 60;; wait = Math.min(wait * 2, 900)) {
    sleep(1000);
    try {
      return gh(args);
    } catch (e) {
      if (!/HTTP (429|403)/.test(e.stderr) || !/rate limit|HTTP 429/i.test(`${e.stderr}${e.stdout}`)) throw e;
      console.log(`  rate limited, retrying in ${wait}s`);
      sleep(wait * 1000);
    }
  }
};
const getAll = (path) => JSON.parse(gh(['--paginate', '--slurp', path])).flat();
const lc = (a) => (a || []).map((l) => String(l).toLowerCase());

// Private repositories are the temporary forks of GitHub security advisories (`<repo>-ghsa-…`): their access comes
// from the advisory, and GitHub refuses to give a team access to them (HTTP 422).
const repos = getAll(`orgs/${ORG}/repos?per_page=100`).filter((r) => !r.archived && !r.private).map((r) => r.name);
const teams = new Map(getAll(`orgs/${ORG}/teams?per_page=100`).map((t) => [t.slug, t]));

const desired = [{ slug: 'core-committers', members: lc(lists.xwiki.committers), repos }];
for (const [repo, l] of Object.entries(lists.contrib.repositories || {})) {
  if (!repos.includes(repo)) { console.warn(`! ${repo} is listed but isn't a repository of ${ORG}`); continue; }
  if (l.committers?.length) desired.push({ slug: `${repo.toLowerCase().replace(/[^a-z0-9-]/g, '-')}-committers`,
    name: `${repo}-committers`, members: lc(l.committers), repos: [repo] });
}

// GitHub makes the creator of a team its maintainer: drop them when they aren't a committer of it.
const me = JSON.parse(gh(['user'])).login.toLowerCase();
const plan = [];
for (const t of desired) {
  const existing = teams.get(t.slug);
  const members = existing ? lc(getAll(`orgs/${ORG}/teams/${t.slug}/members?per_page=100`).map((m) => m.login)) : [];
  if (!existing) plan.push({ what: `create team ${t.slug}`, args: ['-X', 'POST', `orgs/${ORG}/teams`,
    '-f', `name=${t.name || t.slug}`, '-f', 'privacy=closed'] });
  if (!existing && !t.members.includes(me)) plan.push({ what: `remove ${me} (the team creator) from ${t.slug}`,
    args: ['-X', 'DELETE', `orgs/${ORG}/teams/${t.slug}/memberships/${me}`] });
  for (const m of t.members.filter((m) => !members.includes(m))) plan.push({ what: `add ${m} to ${t.slug}`,
    args: ['-X', 'PUT', `orgs/${ORG}/teams/${t.slug}/memberships/${m}`, '-f', 'role=member'] });
  for (const m of members.filter((m) => !t.members.includes(m))) plan.push({ what: `remove ${m} from ${t.slug}`,
    args: ['-X', 'DELETE', `orgs/${ORG}/teams/${t.slug}/memberships/${m}`] });
  const current = existing ? new Map(getAll(`orgs/${ORG}/teams/${t.slug}/repos?per_page=100`)
    .map((r) => [r.name, r.role_name])) : new Map();
  for (const r of t.repos.filter((r) => current.get(r) !== 'admin')) plan.push({ what: `give ${t.slug} admin on ${r}`,
    args: ['-X', 'PUT', `orgs/${ORG}/teams/${t.slug}/repos/${ORG}/${r}`, '-f', 'permission=admin'] });
  for (const r of [...current.keys()].filter((r) => !t.repos.includes(r))) plan.push({
    what: `remove ${t.slug} from ${r}`, args: ['-X', 'DELETE', `orgs/${ORG}/teams/${t.slug}/repos/${ORG}/${r}`] });
}
// Teams `*-committers` of repositories that no longer have committers.
for (const slug of teams.keys()) {
  if (slug.endsWith('-committers') && !desired.some((t) => t.slug === slug)) plan.push({
    what: `delete team ${slug} (no committers listed)`, args: ['-X', 'DELETE', `orgs/${ORG}/teams/${slug}`] });
}

for (const step of plan) {
  console.log(`${APPLY ? '' : '[dry run] '}${step.what}`);
  if (APPLY) write(step.args);
}
console.log(`${plan.length} change(s)${APPLY ? ' applied' : ', none applied (pass --apply to make them)'}`);
