/**
 * @open-bots/bot-kit/bots: the Bot lifecycle (F2), pure and surface-agnostic.
 *
 *   templates            BOT_TEMPLATES, OPENBOT_TEMPLATE, findTemplate, BLANK_PERSONA
 *   avatar               BOT_COLORS, SHAPE_NAMES, lookFor (a look from the id), currentShape, suggestAvatar
 *   persona              renderPersonaFiles, renderMemoryFiles, renderBotFolder, OPEN_BOTS_RULES
 *   plan                 BotDraft, validateDraft, planNewBot, planDuplicate, planEdit, newBotState, withPlacement, withIntro, withVoice
 *   firstRun             OpenBot's scripted first run: firstRunBubbles (hello, what it sees, a card of starter jobs), firstRunPhase/firstRunSeen/finishFirstRun, withOwnerName
 *   primary              the primary Bot (the roster's star): primaryBotSlug, withPrimary, the Look ahead offer and its ledger
 *   starter              the starter routine offer: starterOffer (a template Bot's paused suggestEnable routine), STARTER_OFFER_COPY
 *   intro                a new Bot's hello (introHello, no model turn); the older intro turn: introMessage (its restart), isIntroMessage/introBody, introIds
 *   routines             planRoutines, toT3Schedule, exportRoutines, describeSchedule
 *   bundle               buildExport, parseImport, planImport, shareFileKind (.openbots.json; .openbot.json still imports)
 *   mausbot              parseMausbotTeam: an OpenMausBot / BotMRR team → one ordinary share file per member
 *   signature            checkSignatures (SSHSIG over the canonical spec), githubListsKey, installSigner
 *   lint / hidden        lintSpec, revealSegments, revealText, mixedScriptWords
 *   sessions             SESSION_START_FILES, changedSessionFiles, loadsAtSessionStart, pending restarts (a persona or
 *                        memory edit restarts the Bot's session so the next turn reads it)
 *   refresh              planAgentsRefresh (the launcher's ensure brings an untouched AGENTS.md up to date)
 *   templateUpdate       a template Bot to its template's newest revision, on the owner's tap: templateUpdateOffer
 *                        (part by part, before and after), planTemplateUpdate, planTemplateUndo; templateHistory
 *                        holds every revision's digests (templateHistory.json, scripts/template-history.mjs)
 *   abilities            what a Bot was given beyond its apps: abilityState, abilityLine (routines, helpers, Pages, skills)
 *   directory            joinBotRecords (linear, cached), reuseRecords, toRosterEntry, homeThreadOf, specDrift, specGate (the one gate for a new bot.json baseline)
 */
export * from "./abilities.ts";
export * from "./apps.ts";
export * from "./avatar.ts";
export * from "./bundle.ts";
export * from "./capacity.ts";
export * from "./catalog.ts";
export * from "./chats.ts";
export * from "./describe.ts";
export * from "./directory.ts";
export * from "./firstRun.ts";
export * from "./hidden.ts";
export * from "./intro.ts";
export * from "./lint.ts";
export * from "./mausbot.ts";
export * from "./persona.ts";
export * from "./plan.ts";
export * from "./primary.ts";
export * from "./punycode.ts";
export * from "./refresh.ts";
export * from "./routines.ts";
export * from "./sessions.ts";
export * from "./signature.ts";
export * from "./starter.ts";
export * from "./templateHistory.ts";
export * from "./templates.ts";
export * from "./templateUpdate.ts";
