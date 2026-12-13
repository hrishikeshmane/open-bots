# Bots test fixtures

Published team files, copied unchanged for the importer's tests (`../mausbot.test.ts`):

- `botmrr-inbox-follow-up.md`: `packages/inbox-follow-up.md`, and
- `openmaus-team-inbox-follow-up.json`: `teams/inbox-follow-up/team.mausteam.json`,

from https://github.com/milind-soni/openmausbot-teams at commit
c45cc3c4c88db8bfc125a691553d448141d735f9 (MIT License, Copyright (c) 2026 Milind Soni and
OpenMausBot contributors).

`describe-reply.json` is a sample "Describe a Bot" reply for `../describe.test.ts`.

`chief-of-staff.r2.json` is the Chief of Staff template's soul, rules and routine prompts as
`../templates.ts` held them before the prompt rewrite (revision 2 in `../templateHistory.json`), and
its revision 1 rules, for `../templateUpdate.test.ts`: an older Bot keeps exactly these texts.
