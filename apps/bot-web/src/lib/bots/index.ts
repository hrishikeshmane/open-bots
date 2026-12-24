/**
 * `~/lib/bots`: the app's Bots, for every feature (roster, chat, details, lifecycle pages).
 *
 * Read
 *   useBotDirectory()        every Bot of the active server: BotRecord[] (slug, project, home thread,
 *                            spec from bot.json, BotState from the launcher), status, root, taken names
 *   useBotRecord(slug)       one Bot (and the directory's status)
 *   botSpecState(dir, rec)   why a record's spec is what it is: ready, invalid, reading, failed or none
 *                            (only none says the Bot isn't there); retryBotJsons(env) reads failed ones now
 *   botName(record)          what to call a Bot: its name, the name this browser last showed, else its slug
 *   useBotCount()            how many Bots, or null when it can't tell (no launcher token)
 *   useBotChats(slug)        its home chat, side chats, archived ones and the home chat's chips for
 *                            routine runs in a fresh chat (docs/hld/side-chats.md)
 *   refreshBotDirectory()    re-read after a change made elsewhere
 *   useCreatesInProgress()   the launcher's creates in progress once the directory is confirmed
 *                            (cutCreates.ts: a reload's cut-off create, undone by the tab that made it)
 *
 * Write (BotState through the control API, T3 through the adapter; each refreshes the directory)
 *   updateBotState(slug, { pinned?, hidden?, section?, tag? })   roster row actions
 *   markBotRead(slug)        marks the home chat read
 *   setPrimary(slug, on)     the roster's star (bots/primary.ts): one primary Bot; its Look ahead
 *                            routine turns off with the star (setEnabled, never a delete) and on again
 *   markOffer(slug, offer, outcome)   Not now / Dismiss on an offer (BotState.offers)
 *   primarySlugOf(records)   the one primary Bot of a directory, or null
 *   rememberSentDestinations(slug, keys)   where a draft went (known destinations, hashes)
 *   moveBotProvider          a Bot on a disallowed instance (codex) → the bots instance, one click
 *   switchBotModel           the chat's model switch: the edit save with only the model (bot.json too)
 *   pickModel / pickFallback / holdModelPick, useShownModel(s) / useShownFallback
 *                            the panel's picks: shown at once, saved behind (picks.ts, pickHolds.ts)
 *   botProviderProblem(id)   why a Bot may not run there (v1: claude-bots, plus the fake in dev)
 *   startBotChat / renameBotChat / archiveBotChat / deleteBotChat / titleChatFromFirstMessage
 *                            side chats (chatsCore.ts): never the home chat
 *   createBot / duplicateBot / saveBot / placeBot / deleteBot / setHiddenBySlug
 *                            the lifecycle pages' actions. duplicateBot and saveBot refuse a
 *                            bot.json open-bots didn't write (bot-kit `specGate`): a copy never,
 *                            a save only with `reviewed`. Every action returns `{ ok, error }`.
 *                            createBot({ …, intro }) records the hello as pending (bot-kit
 *                            introHello: OpenBots' own words, nothing sent) or skipped
 *   storeFirstRun            OpenBot's scripted first run (bot-kit `bots/firstRun.ts`): its progress in BotState
 *   restartIntro({ … })      starts an intro again that a restart or Stop cut off (the chat's
 *                            "Restart intro", only then: bot-kit `introCutOff`)
 *   restartBotSessions(…) / restartSessionsForEdit(slug, path)
 *                            after an owner edit of a file a session loads at its start (persona,
 *                            USER.md, MEMORY.md): the Bot's quiet threads restart their sessions now,
 *                            busy ones once quiet (SessionRestarter, the bots feature's overlay), so
 *                            the next turn reads the edit. saveBot does it itself.
 *
 * Pure helpers (spec drift, roster entries, routines…) are in `@open-bots/bot-kit/bots`.
 */
export type { BotRecord } from "@open-bots/bot-kit/bots";
export {
  botSpecState,
  knownBotRoots,
  lastBotRecord,
  LAUNCHER_UNREACHABLE,
  refreshBotDirectory,
  retryBotJsons,
  useBotCount,
  useBotDirectory,
  useBotRecord,
  useCreatesInProgress,
  type BotDirectory,
  type BotSpecState,
  type SpecReadStatus,
} from "./directory";
export { beginCreate, cutCreateFailedTitle, cutCreateTitle, settleCutCreates } from "./cutCreates";
export { botName } from "./knownNames";
export {
  botModelProblem,
  botProviderProblem,
  botSendProblem,
  botsInstanceModel,
  createBot,
  deleteBot,
  devBotProvider,
  duplicateBot,
  markBotRead,
  modelOf,
  moveBotProvider,
  switchBotModel,
  placeBot,
  rememberSentDestinations,
  restartIntro,
  saveBot,
  setHiddenBySlug,
  setFallbackBySlug,
  setPlacementBySlug,
  storeFirstRun,
  updateBotState,
  type ActionResult,
  type BotPlacementPatch,
  type DeleteReport,
  type SaveReport,
  type SessionRestartReport,
} from "./lifecycle";
export { holdModelPick, pickFallback, pickModel, useShownFallback, useShownModel, useShownModels } from "./picks";
export { lookAheadRoutineId, lookAheadToggles, markOffer, primarySlugOf, setPrimary } from "./primary";
export { pendingSessionRestarts, restartBotSessions, restartSessionsForEdit, SessionRestarter } from "./sessions";
export { canTidyUp, tidyUpChat, tidyUpUnavailable } from "./tidyUp";
export { archiveBotChat, deleteBotChat, readBotChatArchive, refreshBotChatArchive, renameBotChat, startBotChat, titleChatFromFirstMessage, useBotChats, type BotChats } from "./chats";
