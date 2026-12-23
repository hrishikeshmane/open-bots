// Control API routes for the Bots themselves (bots.mjs, memory.mjs): the list, each Bot's stored state,
// its folder (made exclusively, deleted with everything kept for it outside), bot.json and its memory
// files. The table, and every check before a handler, are server.mjs's; the scopes are scopes.mjs's.
//
//   GET    /v1/bots                                    { root, taken, bots: [{ botId, folder, state, problem, deleting? }], creating };
//                                                      first finishes a delete cut off after its folder went
//   GET|PUT|DELETE /v1/bots/:botId/state               BotState (<state>/bots-state/<botId>/state.json), ETag;
//                                                      PUT honours If-Match / If-None-Match: *
//   GET|POST|DELETE /v1/bots/:botId/folder             folder info / create it exclusively / delete it
//                                                      (bot.json or made here; no .git anywhere; no symlink),
//                                                      and with it the Bot's connectors, caps and state
//   GET    /v1/bots/:botId/spec, GET /v1/bots/:botId/memory   bot.json and the memory files' list (a phone reads them here)
//   GET|PUT /v1/bots/:botId/memory/<path>              a memory file (MEMORY.md, USER.md, memory/**/*.md): never
//                                                      through a symlink, atomic, If-Match on its revision
import * as Bots from "./bots.mjs";
import { assertRoomForBot, awaitSettingsWritable, settingsLockBusy, settingsSettled } from "./botsSettings.mjs";
import { uncoveredBotFolders } from "./botsSettingsState.mjs";
import * as Memory from "./memory.mjs";
import { assertDeviceStateChange } from "./stateScope.mjs";

/**
 * The steps around a folder's change are server.mjs's (they share its lifecycle): `finishBotDelete(botId)`,
 * `removeBotRecord(botId)`, `afterFolderChange(result)`, `sweepLater(botId, threads)`. `roomHost` and
 * `computerHost` may be null.
 */
export function botsRoutes({ paths, readJson, finishBotDelete, removeBotRecord, afterFolderChange, sweepLater, roomHost, computerHost, onError }) {
  /** The one cover of uncovered folders under way (GET /v1/bots asks for it again on every list). */
  let covering = null;
  return [
    ["GET", ["v1", "bots"], async () => {
      // A delete cut off after its folder went (the page reloaded or closed between its steps):
      // finished here, so the Bot never lingers as a row nothing can open or delete.
      for (const botId of Bots.unfinishedDeletes(paths)) await finishBotDelete(botId);
      const listing = Bots.listBots(paths);
      // A folder the bots settings don't list yet (made through T3 directly, or renamed): cover it now.
      if (uncoveredBotFolders(paths).length > 0) {
        covering ??= afterFolderChange().finally(() => (covering = null));
        // Another process holds the Bots' settings: the list answers now, the cover lands once it
        // ends (readiness says who holds them).
        if (!settingsLockBusy(paths)) await covering;
      }
      return listing;
    }],
    ["GET", ["v1", "bots", ":bot", "state"], (_request, params) => Bots.getBotState(paths, params.bot)],
    ["PUT", ["v1", "bots", ":bot", "state"], async (request, params, context) => {
      Bots.assertBotId(params.bot);
      const conditions = {
        ...(request.headers["if-match"] === undefined ? {} : { ifMatch: String(request.headers["if-match"]) }),
        ...(request.headers["if-none-match"] === undefined ? {} : { ifNoneMatch: String(request.headers["if-none-match"]) }),
      };
      const body = await readJson(request, Bots.MAX_BOT_STATE_BYTES);
      // A phone changes placement, the intro, its chats and the known destinations (appended) only.
      if (!context.can("admin")) assertDeviceStateChange(Bots.storedBotState(paths, params.bot), body);
      return Bots.putBotState(paths, params.bot, body, conditions);
    }],
    ["DELETE", ["v1", "bots", ":bot", "state"], async (_request, params) => removeBotRecord(params.bot)],
    ["GET", ["v1", "bots", ":bot", "folder"], (_request, params) => Bots.folderInfo(paths, params.bot)],
    ["POST", ["v1", "bots", ":bot", "folder"], async (request, params) => {
      Bots.assertBotId(params.bot);
      await readJson(request);
      // A Bot whose denies can't be written now (another process holds the settings) is refused before anything is made (409 settings_busy).
      const made = await awaitSettingsWritable(paths, {
        ...(paths.createLockWaitMs === undefined ? {} : { waitMs: paths.createLockWaitMs }),
        act: () => {
          // One Bot more than OpenBots can keep apart is refused before anything is made (409 bots_limit, sandbox_limit).
          assertRoomForBot(paths, params.bot);
          return Bots.createBotFolder(paths, params.bot);
        },
      });
      return afterFolderChange(made);
    }],
    ["DELETE", ["v1", "bots", ":bot", "folder"], async (_request, params) => {
      // The sessions this sweep finds the Bot's: a later sweep takes their transcripts again even
      // when a closing session wrote one back without its folder (QA-2 B2).
      const knownSessions = new Set();
      // Never under an ensure that is writing into the folder. The threads come from the stored state, which goes right after it.
      const { threads, result } = await settingsSettled(paths, () => ({ threads: Bots.botThreadIds(paths, params.bot), result: Bots.removeBotFolder(paths, params.bot, { knownSessions, computerHost }) }));
      sweepLater(params.bot, { ...threads, knownSessions });
      // The rest of the delete goes with the folder, in this request: a page that reloads or
      // closes before its own next steps leaves no Bot behind (bot-web's repeats find nothing).
      if (result.deleted) await finishBotDelete(params.bot);
      // Its room seats go with it (folders, chats, transcripts), and rooms left short pause (R2).
      if (roomHost !== null) void roomHost.botDeleted(params.bot).catch((error) => onError(error));
      return afterFolderChange(result);
    }],
    // A phone's server session can't read files (no filesystem:read): bot.json and the memory list come from here.
    // `strict`: a phone's read or write; off Linux it reaches root-level files only (fsguard strictFolders).
    ["GET", ["v1", "bots", ":bot", "spec"], (_request, params) => Memory.readSpec(paths, params.bot)],
    ["GET", ["v1", "bots", ":bot", "memory"], (_request, params, context) => Memory.listMemory(paths, params.bot, { strict: context.device !== null })],
    ["GET", ["v1", "bots", ":bot", "memory", "*path"], (_request, params, context) => Memory.readMemory(paths, params.bot, params.path, Bots.Reply, { strict: context.device !== null })],
    ["PUT", ["v1", "bots", ":bot", "memory", "*path"], async (request, params, context) => {
      Memory.memorySegments(params.path);
      const conditions = {
        ...(request.headers["if-match"] === undefined ? {} : { ifMatch: String(request.headers["if-match"]) }),
        ...(request.headers["if-none-match"] === undefined ? {} : { ifNoneMatch: String(request.headers["if-none-match"]) }),
        strict: context.device !== null,
      };
      return Memory.writeMemory(paths, params.bot, params.path, await readJson(request, Memory.MAX_MEMORY_BODY_BYTES), conditions, Bots.Reply);
    }],
  ];
}
