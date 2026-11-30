# XWiki committers

The list of committers of the [xwiki](https://github.com/xwiki) and [xwiki-contrib](https://github.com/xwiki-contrib) GitHub organizations, and the scripts that keep our servers in sync with it.

| File | Content |
|---|---|
| [`xwiki.yaml`](xwiki.yaml) | Core committers and emeritus core committers. |
| [`xwiki-contrib.yaml`](xwiki-contrib.yaml) | Committers and emeritus committers of each xwiki-contrib repository. |
| [`people.yaml`](people.yaml) | Everyone listed above, keyed by GitHub login, with their numeric GitHub id (which survives a rename) and their username on our other servers once a sync needs it. |

## Rules

* Core committers: [Committership](https://dev.xwiki.org/xwiki/bin/view/Community/Committership).
* xwiki-contrib committers: the [adopted proposal](https://forum.xwiki.org/t/19109/18). In short:
  * Each contrib repository has its own committers. Its committer team gets Admin on it. Core committers have access to every contrib repository and are listed on the ones they work on.
  * A committer of the repository proposes a new committer. The vote takes place in a private forum message to the repository's committers and the core committers. When the repository has fewer than 3 committers, it passes with one +1 and no -1. A -1 from a core committer is binding.
  * Once a year, committers who haven't worked on core or on any contrib repository in the past year become emeritus. Coming back only requires asking.
  * "Working on a repository" means a commit changing the code that ships: files under `src/main/`, translation files excluded. Build, CI, test, documentation, release and bot commits don't count.

## Changing a list

Open a pull request that links the vote (or, for an emeritus move, the forum notice). For a contrib repository, anyone can open it. An org owner merges it after checking the vote.

## Scripts

```
npm install
npm run check                                   # validates the lists (run by CI on every pull request)
node scripts/sync-github-teams.mjs              # prints the xwiki-contrib team changes the lists imply
node scripts/sync-github-teams.mjs --apply      # makes them (an org owner token in GH_TOKEN)
node scripts/sync-github-rulesets.mjs           # prints the branch rulesets and org settings to change
node scripts/sync-github-rulesets.mjs --apply   # makes them (an org owner token in GH_TOKEN)
node scripts/sync-jira-groups.mjs               # prints the JIRA committer group changes the lists imply
node scripts/sync-jira-groups.mjs --apply       # makes them (a JIRA administrator token in JIRA_API_TOKEN)
```

More syncs (xwiki organization teams, the forum, Nexus) will be added here.
