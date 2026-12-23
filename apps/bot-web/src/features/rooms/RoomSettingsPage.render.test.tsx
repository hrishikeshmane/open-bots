// @vitest-environment jsdom
/** Deleting a group chat from its settings: Back never returns to the settings of a chat that is gone. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const went: Array<unknown> = [];
const deleteRoom = vi.fn(async (_slug: string) => ({ ok: true }));
const room = { slug: "offsite", name: "Offsite", purpose: null, members: [], lead: null, state: "active", budget: { limit: 1_000_000, spent: 0 }, policy: {} };
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: (props: { readonly children?: React.ReactNode }) => <a href="#x">{props.children}</a>,
  useNavigate: () => (to: unknown) => void went.push(to),
  useParams: () => ({ slug: "offsite" }),
  useSearch: () => ({}),
}));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => false }));
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ records: [], environmentId: null }) }));
vi.mock("../../lib/rooms", () => ({ changeRoomMember: vi.fn(), deleteRoom, renameRoom: vi.fn(), resumeRoom: vi.fn(), setRoomBudget: vi.fn(), shortTokens: String, useRooms: () => ({ status: "ready", rooms: [room] }) }));
vi.mock("../../lib/toast", () => ({ toast: vi.fn() }));
vi.mock("./RoomPanel", () => ({ MemberRows: () => null, useMemberIdentities: () => new Map(), useShownRoom: () => ({ room, name: "Offsite", status: "ready" }) }));
vi.mock("./roomCandidates", () => ({ roomCandidates: () => [] }));
vi.mock("../settings/SettingsNav", () => ({ SettingsModalFrame: (props: { readonly children?: React.ReactNode }) => <div>{props.children}</div> }));
const { RoomSettingsPage } = await import("./RoomSettingsPage");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = "";
});

it("leaves for home in the settings' own place in the history", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<RoomSettingsPage />));
  await act(async () => document.querySelector<HTMLElement>("[data-testid=room-delete]")!.click());
  await act(async () => document.querySelector<HTMLElement>("[data-testid=room-delete-confirm]")!.click());
  expect(deleteRoom).toHaveBeenCalledWith("offsite");
  expect(went).toEqual([{ to: "/", replace: true }]);
});
