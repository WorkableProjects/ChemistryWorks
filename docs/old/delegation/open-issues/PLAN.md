# 8.1.0: implement all open issues (37)

Orchestrator: Opus (plan, contracts, merges, final testing, release). Executors: Sonnet subagents in isolated git worktrees,
merged into `claude/adoring-thompson-iq49xc` after each finishes.

## Decisions
- One release, **8.1.0** (minor), backend redeploy required. Version/changelog done once by the orchestrator at the end.
- Backend features live in `apps-script/<Feature>.gs` during development, dispatched through the `apiAdmin_<action>` /
  `apiPublic_<action>` hook added to Code.gs (contract commit). At integration they are folded into Code.gs so teachers
  still paste one file. Only T02 edits Code.gs directly (scheduler section).
- API wrappers per feature module, not api.js. Admin nav via registerNavItem.
- Qtype count tests made dynamic (>= 42) so type tasks don't collide.
- Testing: agents run their own tests; after all implementation the orchestrator runs the full unit + e2e + smoke suite.

## Waves
| Wave | Tasks |
|---|---|
| 1 | T01 CI (#97 #62 #63) · T02 Scheduler (#57 #58 #65 #67) · T03 stoich+empirical (#82 #83) · T04 measurement (#84) · T05 trends/polarity/IMF (#85) · T07 test console polish+a11y (#59 #60 #68, #64 console) |
| 2 | T06 sketch (#86) · T08 mastery+adaptive (#72) · T09 item analysis (#73) · T10 gradebook (#89) · T14 feedback (#92) · T19 explorer (#81) |
| 3 | T11 tutor program+workspace (#76 #93) · T12 student comfort options (#94) · T13 study hub+portfolio (#91 #80) · T15 live sessions (#75) · T18 guardians (#77) |
| 4 | T16 planning (#90) · T17 lab notebooks (#74) · T20 command palette (#88) |
| 5 | T21 design system + dark mode + sign-in (#87 #64 #66) · T22 layout tests + docs (#61 #69) |

## Finish (user request)
Open one PR from `claude/adoring-thompson-iq49xc` whose body has `Closes #N` for every issue that is fully done (partial ones are
listed as "Refs #N" with what's left), plus the deploy notes: Code.gs redeploy (VERSION/BACKEND_VERSION), new script properties,
triggers, Discord webhook changes, MailApp quota notes.
