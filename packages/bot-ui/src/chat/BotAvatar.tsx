/**
 * The chat's Bot avatar is the one shared avatar (../avatar/BotAvatar): the mockup's nine shapes,
 * so a Bot looks the same in the chat, the roster, the details pane and the lifecycle pages.
 * Kept as a module so `@open-bots/bot-ui/chat/BotAvatar` imports keep working.
 */
export { BOT_AVATAR_SHAPES, BotAvatar, type BotAvatarShape } from "../avatar/BotAvatar";
