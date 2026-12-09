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

// Syncs the JIRA committer groups of the xwiki-contrib projects with xwiki-contrib.yaml
// (https://forum.xwiki.org/t/19109/18, points 4 and 16):
// - group `contrib-<project key>-committers` for each repository with committers, with their `jira` usernames
//   from people.yaml;
// - that group in the project's "Committers" role (resolve issues, set the Confidential security level) and
//   "Administrators" role (project administration, which replaces the Project Lead).
// The project of a repository is its `jira` key in xwiki-contrib.yaml, else the JIRA key of its root pom.xml
// (xwiki.issueManagement.jira.id, or the <issueManagement> URL), else the key its recent commits reference most.
// Dry run by default: prints the changes. `--apply` makes them (needs a JIRA administrator token in
// JIRA_API_TOKEN). The roles' other members (xwiki-committers, contrib-committers...) are left alone.
import { execFileSync } from 'node:child_process';
import { load, validate } from './lists.mjs';

const ORG = 'xwiki-contrib';
const JIRA = 'https://jira.xwiki.org/rest/api/2';
const ROLES = ['Committers', 'Administrators'];
const APPLY = process.argv.includes('--apply');
const lists = load();
const errors = validate(lists);
if (errors.length) { errors.forEach((e) => console.error(e)); process.exit(1); }
if (!process.env.JIRA_API_TOKEN) { console.error('JIRA_API_TOKEN is not set'); process.exit(1); }

async function jira(path, method = 'GET', body, tries = 3) {
  let r;
  try {
    r = await fetch(`${JIRA}/${path}`, { method, headers: { Authorization: `Bearer ${process.env.JIRA_API_TOKEN}`,
    'Content-Type': 'application/json', Accept: 'application/json' }, body: body && JSON.stringify(body) });
  } catch (e) {
    // The connection is sometimes dropped over a few hundred calls: retry.
    if (tries > 1) return jira(path, method, body, tries - 1);
    throw e;
  }
  if (r.status === 404 && method === 'GET') return null;
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json();
}
function projectKey(repo) {
  let pom;
  try {
    pom = execFileSync('gh', ['api', `repos/${ORG}/${repo}/contents/pom.xml`,
      '-H', 'Accept: application/vnd.github.raw'], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  } catch { return null; }
  // The contrib parent builds <issueManagement> from this property; some poms spell the URL out instead.
  // A key in an XML comment is not the project's (very-simple-status keeps a commented-out RPN, another project's).
  pom = pom.replace(/<!--[\s\S]*?-->/g, '');
  const id = pom.match(/<xwiki\.issueManagement\.jira\.id>\s*([A-Z][A-Z0-9_]*)\s*</)?.[1];
  const im = pom.match(/<issueManagement>[\s\S]*?<\/issueManagement>/)?.[0] || '';
  return id || im.match(/jira\.xwiki\.org\/(?:browse|projects)\/([A-Z][A-Z0-9_]*)/)?.[1] || null;
}
// Fallback when the pom names no project (or there's no pom): the key most referenced by the last 100 commits.
function keyFromCommits(repo) {
  let messages;
  try {
    messages = execFileSync('gh', ['api', `repos/${ORG}/${repo}/commits?per_page=100`, '--jq', '.[].commit.message'],
      { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 26 });
  } catch { return null; }
  const counts = new Map();
  // Core keys are skipped: a repository extracted from core carries core's history.
  const key = /\b(?!(?:UTF|SHA|ISO|JDK|CVE|GHSA|RFC|PR|XWIKI|XRENDERING|XCOMMONS)-)([A-Z][A-Z0-9]+)-\d+\b/g;
  for (const m of messages.matchAll(key)) {
    counts.set(m[1], (counts.get(m[1]) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

const people = new Map(Object.entries(lists.people).map(([l, p]) => [l.toLowerCase(), p]));
const plan = [], warnings = [];
// Several repositories can share a JIRA project: its group gets the committers of all of them.
const projects = new Map();
for (const [repo, l] of Object.entries(lists.contrib.repositories || {})) {
  if (!l.committers?.length) continue;
  const fromPom = l.jira ? null : projectKey(repo);
  const key = l.jira || fromPom || keyFromCommits(repo);
  if (!key) {
    warnings.push(`${repo}: no JIRA project key in xwiki-contrib.yaml, its pom.xml or its commits`);
    continue;
  }
  // The project gets the repository's committers as administrators: show where its key comes from, for review.
  console.log(`${repo} -> ${key} (from ${l.jira ? 'xwiki-contrib.yaml' : fromPom ? 'its pom.xml' : 'its commits'})`);
  if (!projects.has(key)) projects.set(key, new Set());
  for (const c of l.committers) {
    const u = people.get(String(c).toLowerCase())?.jira;
    if (u) projects.get(key).add(u); else warnings.push(`${repo}: ${c} has no jira username in people.yaml`);
  }
}
for (const [key, users] of projects) {
  const roles = await jira(`project/${key}/role`);
  // Not a JIRA project: the repository uses OpenProject (op.xwiki.org), whose sync doesn't exist yet.
  if (!roles) { warnings.push(`${key} isn't a JIRA project (OpenProject?)`); continue; }
  const group = `contrib-${key.toLowerCase()}-committers`;
  const wanted = [...users];
  const current = await jira(`group/member?groupname=${encodeURIComponent(group)}&maxResults=1000`);
  const members = (current?.values || []).map((u) => u.name);
  if (!current) plan.push({ what: `create group ${group}`, call: ['group', 'POST', { name: group }] });
  for (const u of wanted.filter((u) => !members.some((m) => m.toLowerCase() === u.toLowerCase()))) plan.push({
    what: `add ${u} to ${group}`, call: [`group/user?groupname=${encodeURIComponent(group)}`, 'POST', { name: u }] });
  for (const m of members.filter((m) => !wanted.some((u) => u.toLowerCase() === m.toLowerCase()))) plan.push({
    what: `remove ${m} from ${group}`,
    call: [`group/user?groupname=${encodeURIComponent(group)}&username=${encodeURIComponent(m)}`, 'DELETE'] });
  for (const role of ROLES) {
    const id = roles[role]?.split('/').pop();
    if (!id) { warnings.push(`${key}: no "${role}" role`); continue; }
    const actors = (await jira(`project/${key}/role/${id}`)).actors.map((a) => a.name);
    if (!actors.includes(group)) plan.push({ what: `add ${group} to the ${role} role of ${key}`,
      call: [`project/${key}/role/${id}`, 'POST', { group: [group] }] });
  }
}

for (const step of plan) {
  console.log(`${APPLY ? '' : '[dry run] '}${step.what}`);
  if (APPLY) await jira(...step.call);
}
warnings.forEach((w) => console.warn(`! ${w}`));
console.log(`${plan.length} change(s)${APPLY ? ' applied' : ', none applied (pass --apply to make them)'}`);
