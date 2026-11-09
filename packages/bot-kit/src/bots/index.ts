/**
 * @open-bots/bot-kit/bots: the Bot lifecycle (F2), pure and surface-agnostic.
 *
 *   templates            BOT_TEMPLATES, OPENBOT_TEMPLATE, findTemplate, BLANK_PERSONA
 *   avatar               BOT_COLORS, SHAPE_NAMES, lookFor (a look from the id), currentShape, suggestAvatar
 *   persona              renderPersonaFiles, renderMemoryFiles, renderBotFolder, OPEN_BOTS_RULES
 *   plan                 BotDraft, validateDraft, planNewBot, planDuplicate, planEdit, newBotState, withPlacement, withIntro, withVoice
 *   firstRun             OpenBot's scripted first run: firstRunBubbles, answerOwnerName/answerBotName/skipFirstRun, withOwnerName
 *   primary              the primary Bot (the roster's star): primaryBotSlug, withPrimary, the Look ahead offer and its ledger
 *   starter              the starter routine offer: starterOffer (a template Bot's paused suggestEnable routine), STARTER_OFFER_COPY
 *   intro                the creation intro turn: introMessage, isIntroMessage/introBody (the chat's chip), introIds
 *   routines             planRoutines, toT3Schedule, exportRoutines, describeSchedule
 *   bundle               buildExport, parseImport, planImport, shareFileKind (.openbots.json; .openbot.json still imports)
 *   mausbot              parseMausbotTeam: an OpenMausBot / BotMRR team → one ordinary share file per member
 *   signature            checkSignatures (SSHSIG over the canonical spec), githubListsKey, installSigner
 *   lint / hidden        lintSpec, revealSegments, revealText, mixedScriptWords
 *   sessions             SESSION_START_FILES, changedSessionFiles, loadsAtSessionStart, pending restarts (a persona or
 *                        memory edit restarts the Bot's session so the next turn reads it)
 *   freshStart           planFreshStart, earlierHomeTitle (Start fresh: a new home chat, the old one kept as "Before 21 Oct")
 *   refresh              planAgentsRefresh (the launcher's ensure brings an untouched AGENTS.md up to date)
 *   directory            joinBotRecords (linear, cached), reuseRecords, toRosterEntry, homeThreadOf, specDrift, specGate (the one gate for a new bot.json baseline)
 */
export * from "./apps.ts";
export * from "./avatar.ts";
export * from "./bundle.ts";
export * from "./catalog.ts";
export * from "./chats.ts";
export * from "./describe.ts";
export * from "./directory.ts";
export * from "./firstRun.ts";
export * from "./freshStart.ts";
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
export * from "./templates.ts";
