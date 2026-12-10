/*
 * LastSeen, a Vencord plugin
 * Copyright (c) 2026 lucas.vmm
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import * as DataStore from "@api/DataStore";
import { classNameFactory } from "@utils/css";
import definePlugin from "@utils/types";
import { RenderModalProps, User } from "@vencord/discord-types";
import { Menu, Modal, openModal, PresenceStore, RelationshipStore, UserStore, useState } from "@webpack/common";

export const AUTHOR = { name: "lucas.vmm", id: 418195992605884427n };

const KEY = "LastSeen_v1";
const TICK_MS = 30_000;
const cl = classNameFactory("vc-ls-");

interface Entry {
    status: string;
    /** when the current status started (0 = before we started watching) */
    since: number;
    /** last time they were seen not offline */
    lastOnline: number;
    lastGame?: string;
    lastGameAt?: number;
}

let data: Record<string, Entry> = {};
let timer: ReturnType<typeof setInterval> | undefined;

const COLORS: Record<string, string> = { online: "#23a55a", idle: "#f0b232", dnd: "#f23f43", offline: "#80848e" };

export function ago(ts: number) {
    const s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 90) return "just now";
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 48) return `${h}h ago`;
    return `${Math.round(h / 24)} days ago`;
}

function span(ts: number) {
    return ago(ts).replace(" ago", "").replace("just now", "a moment");
}

async function tick() {
    const now = Date.now();
    let changed = false;
    for (const id of RelationshipStore.getFriendIDs()) {
        const status = PresenceStore.getStatus(id) ?? "offline";
        const game = (PresenceStore.getActivities(id) as any[] | undefined)?.find(a => a.type === 0)?.name;
        const prev = data[id];
        const e: Entry = prev ? { ...prev } : { status, since: 0, lastOnline: 0 };

        if (prev && prev.status !== status) e.since = now;
        e.status = status;
        if (status !== "offline") e.lastOnline = now;
        if (game) {
            e.lastGame = game;
            e.lastGameAt = now;
        }
        if (JSON.stringify(e) !== JSON.stringify(prev)) {
            data[id] = e;
            changed = true;
        }
    }
    if (changed) await DataStore.set(KEY, data);
}

export function describe(id: string) {
    const e = data[id];
    const status = PresenceStore.getStatus(id) ?? "offline";
    if (status !== "offline") return e?.since ? `Online for ${span(e.since)}` : "Online now";
    if (!e?.lastOnline) return "Not seen online yet";
    return `Last seen ${ago(e.lastOnline)}`;
}

function LastSeenModal({ modalProps }: { modalProps: RenderModalProps; }) {
    const [filter, setFilter] = useState("");
    const rows = RelationshipStore.getFriendIDs()
        .map(id => ({ id, user: UserStore.getUser(id) as User | undefined, status: PresenceStore.getStatus(id) ?? "offline", e: data[id] }))
        .filter(r => r.user && (!filter || (r.user.globalName ?? r.user.username).toLowerCase().includes(filter.toLowerCase())))
        .sort((a, b) => {
            const ao = a.status !== "offline", bo = b.status !== "offline";
            if (ao !== bo) return ao ? -1 : 1;
            return (b.e?.lastOnline ?? 0) - (a.e?.lastOnline ?? 0);
        });
    const online = rows.filter(r => r.status !== "offline").length;

    return (
        <Modal {...modalProps} size="md" title="Last seen" subtitle={`${online} friends online. Watched only while your Discord is open.`}
            actions={[{ text: "Close", variant: "primary", onClick: modalProps.onClose }]}>
            <div className={cl("content")}>
                <input className={cl("search")} placeholder="Search friends" value={filter} onChange={e => setFilter(e.currentTarget.value)} />
                {rows.map(({ id, user, status, e }) => (
                    <div key={id} className={cl("item")}>
                        <img className={cl("avatar")} src={user!.getAvatarURL(undefined, 64)} alt="" />
                        <div className={cl("body")}>
                            <span>{user!.globalName ?? user!.username}</span>
                            <span className={cl("sub")}>
                                {describe(id)}
                                {e?.lastGame && ` · ${e.lastGameAt && Date.now() - e.lastGameAt < TICK_MS * 2 ? "Playing" : "Last played"} ${e.lastGame}`}
                            </span>
                        </div>
                        <span className={cl("dot")} style={{ background: COLORS[status] ?? COLORS.offline }} />
                    </div>
                ))}
            </div>
        </Modal>
    );
}

export const openLastSeen = () => openModal(props => <LastSeenModal modalProps={props} />);

const userMenu: NavContextMenuPatchCallback = (children, { user }: { user?: User; }) => {
    if (!user || !RelationshipStore.isFriend(user.id)) return;
    children.push(<Menu.MenuItem id="vc-ls-item" label={`🕒 ${describe(user.id)}`} action={openLastSeen} />);
};

export default definePlugin({
    name: "LastSeen",
    description: "Remembers when each friend was last online and what they last played. Right-click a friend or use /lastseen.",
    tags: ["Friends", "Utility"],
    authors: [AUTHOR],
    searchTerms: ["last seen", "online", "offline", "friends", "activity"],

    contextMenus: { "user-context": userMenu },
    toolboxActions: { "Last seen": openLastSeen },
    commands: [{
        name: "lastseen",
        description: "See when your friends were last online",
        execute: () => { openLastSeen(); }
    }],

    async start() {
        data = (await DataStore.get<Record<string, Entry>>(KEY)) ?? {};
        await tick();
        timer = setInterval(() => void tick(), TICK_MS);
    },

    stop() {
        clearInterval(timer);
    }
});
