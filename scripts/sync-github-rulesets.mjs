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

// Protects the branches of every xwiki-contrib repository (https://forum.xwiki.org/t/19109/18, points 9 and 15):
// - a repository ruleset preventing force-pushes and deletion of master, stable-* and the default branch. The
//   free plan has no organization rulesets, so each repository gets its own, and repository admins (the
//   committer teams) could remove it: this script puts it back;
// - only organization owners can delete or transfer a repository (organization setting).
// Dry run by default: prints the changes. `--apply` makes them (needs an org owner token in GH_TOKEN).
// The repositories' other rulesets are left alone.
import { execFileSync } from 'node:child_process';

const ORG = 'xwiki-contrib';
const APPLY = process.argv.includes('--apply');
const NAME = 'Protected branches (xwiki-committers)';
const RULESET = {
  name: NAME,
  target: 'branch',
  enforcement: 'active',
  conditions: { ref_name: { include: ['~DEFAULT_BRANCH', 'refs/heads/master', 'refs/heads/stable-*'], exclude: [] } },
  rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
  bypass_actors: []
};

// GitHub answers the odd request with a 502 over a few hundred calls: retry those.
function gh(args, input, tries = 3) {
  try {
    return execFileSync('gh', ['api', ...args],
      { encoding: 'utf8', input, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    if (tries > 1 && /HTTP 50[234]/.test(e.stderr)) return gh(args, input, tries - 1);
    throw e;
  }
}
const getAll = (path) => JSON.parse(gh(['--paginate', '--slurp', path])).flat();
const sorted = (a) => [...a].sort();
const sameSet = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const same = (r) => r.enforcement === RULESET.enforcement && r.target === RULESET.target
  && sameSet(r.conditions?.ref_name?.include || [], RULESET.conditions.ref_name.include)
  && !(r.conditions?.ref_name?.exclude || []).length
  && sameSet(r.rules.map((x) => x.type), RULESET.rules.map((x) => x.type))
  && !(r.bypass_actors || []).length;

const plan = [];
const org = JSON.parse(gh([`orgs/${ORG}`]));
if (org.members_can_delete_repositories) plan.push({ what: 'restrict repository deletion and transfer to org owners',
  args: ['-X', 'PATCH', `orgs/${ORG}`, '-F', 'members_can_delete_repositories=false'] });

const repos = getAll(`orgs/${ORG}/repos?per_page=100`).filter((r) => !r.archived);
const skipped = repos.filter((r) => r.private).map((r) => r.name);
for (const repo of repos.filter((r) => !r.private).map((r) => r.name)) {
  const mine = getAll(`repos/${ORG}/${repo}/rulesets?per_page=100&includes_parents=false`).find((r) => r.name === NAME);
  if (!mine) {
    plan.push({ what: `create the ruleset on ${repo}`, input: JSON.stringify(RULESET),
      args: ['-X', 'POST', `repos/${ORG}/${repo}/rulesets`, '--input', '-'] });
  } else if (!same(JSON.parse(gh([`repos/${ORG}/${repo}/rulesets/${mine.id}`])))) {
    plan.push({ what: `reset the ruleset on ${repo}`, input: JSON.stringify(RULESET),
      args: ['-X', 'PUT', `repos/${ORG}/${repo}/rulesets/${mine.id}`, '--input', '-'] });
  }
}

for (const step of plan) {
  console.log(`${APPLY ? '' : '[dry run] '}${step.what}`);
  if (APPLY) gh(step.args, step.input);
}
if (skipped.length) {
  console.warn(`! private repositories skipped (no rulesets on the free plan): ${skipped.join(', ')}`);
}
console.log(`${plan.length} change(s)${APPLY ? ' applied' : ', none applied (pass --apply to make them)'}`);
