/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The page drawn in Deltacord's own overlay window: the party, join/leave lines, message popups,
 * the call menu and the call's chat. Shared by Deltacord and Deltacord for Phoenix.
 */

import type { Area, partyEngine } from "./draw";
import type { Look } from "./lookData";

/** The overlay page's own script. It must not use anything from outside it: it's sent as source. */
export function overlayPage(E: ReturnType<typeof partyEngine>, styles: string, font: string) {
    const style = document.createElement("style");
    style.textContent = `@font-face { font-family: "Deltacord Determination"; src: url(data:font/ttf;base64,${font}) format("truetype"); }
html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent !important; }
${styles}`;
    document.head.append(style);
    const layer = document.createElement("div");
    layer.className = "dc-ov-layer";
    document.body.append(layer);
    const party = E.newParty();
    layer.append(party.box);
    const area = (): Area => ({ width: window.innerWidth, height: window.innerHeight });
    const send = (action: unknown) => console.log("dc-overlay:" + JSON.stringify(action));
    const el = (tag: string, cls?: string, text?: string) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined) n.textContent = text;
        return n;
    };

    let state: any = { list: [], call: {}, chat: { messages: [] } };
    let panel: "menu" | "chat" | "layout" | "edit" | "" = "";

    // The party
    const w = window as unknown as Record<string, any>;
    /** Where things were dragged to (see layoutPage), or nothing for the usual places. */
    const L = () => (w.dcLayoutNow?.() ?? {}) as Record<string, any>;
    let sample: any[] | undefined;
    const px = (n: number) => `${Math.round(n)}px`;

    function drawParty() {
        const list = sample ?? state.list;
        // Fades out when the call ends instead of vanishing.
        party.box.classList.toggle("dc-party-hidden", !list.length);
        if (!list.length || !state.look) return;
        const l = L().party;
        const look = l?.scale ? { ...state.look, scale: l.scale } : state.look;
        E.render(party, list, look, area(), state.me);
        if (l) {
            const scale = look.scale || 1;
            party.box.style.left = px(Math.max(0, Math.min(window.innerWidth - party.box.offsetWidth * scale, l.x)));
            party.box.style.top = px(Math.max(0, Math.min(window.innerHeight - party.box.offsetHeight * scale, l.y)));
        }
    }
    /** Party sizes Determination Mono is sharp at (16, 32 or 48px text). */
    w.dcPartyScales = () => [16, 32, 48].map(s => s / (state.look?.textSize || 16)).filter(s => s >= 0.5 && s <= 4);

    w.dcParty = (next: any) => {
        state = next;
        w.dcSetLayout?.(state.layout);
        w.dcEditState?.(state);
        // How see-through each part is (EDIT > SEE-THROUGH).
        const o = state.prefs?.opacity ?? {};
        for (const k of ["notes", "chat", "menu", "line", "stream", "cameras"]) {
            if (typeof o[k] === "number") layer.style.setProperty(`--ov-a-${k}`, String(o[k]));
            else layer.style.removeProperty(`--ov-a-${k}`);
        }
        drawParty();
        if (panel === "menu") drawMenu();
        if (panel === "chat") drawChat();
    };

    // Join and leave lines
    const queue: { text: string; look: Look; }[] = [];
    let showing = false;
    const next = async () => {
        const line = queue.shift();
        if (!line) {
            showing = false;
            return;
        }
        showing = true;
        const box = E.lineBox(line.look);
        layer.append(box);
        await E.typeInto(box, line.text, line.look, () => placeLine(box, line.look));
        await E.wait((line.look.lineTime * 1000) / (queue.length ? 2 : 1));
        box.classList.add("dc-ov-out");
        await E.wait(250);
        box.remove();
        void next();
    };
    function placeLine(box: HTMLElement, look: Look) {
        E.placeLine(box, look, area());
        const l = L().line;
        if (!l) return;
        const scale = look.scale || 1;
        const width = box.offsetWidth * scale;
        box.style.left = px(Math.max(0, Math.min(window.innerWidth - width, l.cx - width / 2)));
        box.style.top = px(Math.max(0, Math.min(window.innerHeight - box.offsetHeight * scale, l.y)));
    }
    w.dcSay = (text: string, look: Look) => {
        queue.push({ text, look });
        if (!showing) void next();
    };

    // Messages popping up
    const notes = el("div", "ov-notes");
    layer.append(notes);
    /** Pictures, GIFs and stickers, fitted on whole pixels into [maxW] × [maxH]. */
    function mediaBox(list: any[] | undefined, maxW: number, maxH: number) {
        if (!list?.length) return undefined;
        const box = el("div", "ov-media");
        for (const m of list) {
            const scale = Math.min(1, maxW / (m.width || maxW), maxH / (m.height || maxH));
            const width = Math.max(16, Math.round((m.width || maxW) * scale));
            const height = Math.max(16, Math.round((m.height || maxH) * scale));
            let n: HTMLImageElement | HTMLVideoElement;
            if (m.kind === "video") {
                const v = document.createElement("video");
                v.muted = true;
                v.loop = true;
                v.autoplay = true;
                v.playsInline = true;
                v.src = m.url;
                n = v;
            } else {
                const i = document.createElement("img");
                i.decoding = "async";
                i.src = m.url;
                n = i;
            }
            n.className = "ov-media-item";
            n.style.width = `${width}px`;
            n.style.height = `${height}px`;
            n.addEventListener("error", () => n.remove());
            box.append(n);
        }
        return box;
    }

    w.dcNotify = (n: { avatar?: string; title: string; where?: string; text: string; tag?: string; call?: boolean; media?: any[]; }) => {
        if (panel === "chat" && n.call) return;
        const box = el("div", "ov-note");
        const face = el("img", "ov-note-face") as HTMLImageElement;
        if (n.avatar) face.src = n.avatar;
        const body = el("div", "ov-note-body");
        const head = el("div", "ov-note-head", `* ${n.title}`);
        if (n.where) head.append(el("span", "ov-note-where", ` ${n.where}`));
        body.append(head);
        if (n.text) body.append(el("div", "ov-note-text", n.text));
        const pics = mediaBox(n.media, 176, 96);
        if (pics) body.append(pics);
        if (n.tag) body.append(el("div", "ov-note-tag", n.tag));
        box.append(face, body);
        notes.append(box);
        while (notes.children.length > 4) notes.firstElementChild?.remove();
        setTimeout(() => {
            // Its height is fixed first, so it can shrink smoothly while the ones below move up.
            box.style.height = `${box.offsetHeight}px`;
            void box.offsetHeight;
            box.classList.add("ov-note-leave");
            setTimeout(() => box.remove(), 260);
        }, 6500);
    };

    // The call menu
    const menu = el("div", "ov-panel ov-menu");
    let pick = 0;
    let confirming = false;
    const items = () => {
        const c = state.call ?? {};
        const list: { id: string; label: string; }[] = [];
        // Deltacord for Phoenix can't reach Phoenix's microphone, so it leaves these out.
        if (c.canMute !== false) {
            list.push({ id: "mute", label: c.muted ? "UNMUTE" : "MUTE" });
            list.push({ id: "deafen", label: c.deaf ? "UNDEAFEN" : "DEAFEN" });
        }
        if (c.jukebox) {
            list.push({ id: "jukebox", label: c.jukebox.playing ? "PAUSE MUSIC" : "PLAY MUSIC" });
            list.push({ id: "next", label: "NEXT SONG" });
        }
        if (c.streams) {
            if (c.streams.count) list.push({ id: "stream", label: c.streams.showing ? "HIDE STREAM" : "SHOW STREAM" });
            if (c.streams.count > 1) list.push({ id: "nextStream", label: "SWITCH STREAM" });
            if (c.streams.cameras) list.push({ id: "cameras", label: c.streams.camerasShowing ? "HIDE CAMERAS" : "SHOW CAMERAS" });
        }
        list.push({ id: "chat", label: "CHAT" }, { id: "edit", label: "EDIT" }, { id: "layout", label: "MOVE THINGS" }, { id: "disconnect", label: "LEAVE CALL" });
        return list;
    };
    const soul = el("div", "ov-soul");
    let built = "";
    function drawMenu() {
        const list = confirming ? [{ id: "yes", label: "YES" }, { id: "no", label: "NO" }] : items();
        pick = Math.max(0, Math.min(pick, list.length - 1));
        const key = (confirming ? "?" : "") + list.map(it => it.label).join("|") + (state.call?.channelName ?? "");
        // Built again only when the choices change; moving the pick just glides the SOUL.
        if (key !== built) {
            built = key;
            const head = el("div", "ov-panel-head", confirming ? "* Leave the call?" : `* ${state.call?.channelName || "Call"}`);
            const rows = list.map((it, i) => {
                const row = el("div", "ov-item", it.label);
                row.addEventListener("mouseenter", () => {
                    pick = i;
                    drawMenu();
                });
                row.addEventListener("click", () => choose(it.id));
                return row;
            });
            const hint = el("div", "ov-hint", "↑↓ pick · Enter choose · Esc close");
            menu.replaceChildren(head, ...rows, hint, soul);
            // In the middle of the screen, on whole pixels.
            menu.style.left = `${Math.round((window.innerWidth - menu.offsetWidth) / 2)}px`;
            menu.style.top = `${Math.round((window.innerHeight - menu.offsetHeight) / 2)}px`;
            placeMenu();
        }
        const rows = [...menu.querySelectorAll<HTMLElement>(".ov-item")];
        rows.forEach((row, i) => row.classList.toggle("ov-item-on", i === pick));
        const on = rows[pick];
        if (on) soul.style.top = `${on.offsetTop + Math.round((on.offsetHeight - 12) / 2)}px`;
    }
    function choose(id: string) {
        if (id === "disconnect") {
            confirming = true;
            pick = 1;
            return drawMenu();
        }
        if (id === "no") {
            confirming = false;
            return drawMenu();
        }
        if (id === "chat") return openPanel("chat");
        if (id === "layout") return openPanel("layout");
        if (id === "edit") return openPanel("edit");
        send({ type: id === "yes" ? "disconnect" : id });
        if (id === "yes") return send({ type: "close" });
    }

    // The call's chat
    const chat = el("div", "ov-panel ov-chat");
    const chatList = el("div", "ov-chat-list");
    const input = el("input", "ov-chat-input") as HTMLInputElement;
    input.placeholder = "Say something…";
    input.maxLength = 2000;
    const chatHead = el("div", "ov-panel-head");
    chat.append(chatHead, chatList, input, el("div", "ov-hint", "Enter send · Esc close"));
    let shownIds = "";
    function drawChat() {
        const c = state.chat ?? { messages: [] };
        chatHead.textContent = `* ${c.name || "Chat"}`;
        // Pictures and GIFs often arrive a moment after the message, so they count too.
        const ids = c.messages.map((m: any) => `${m.id}:${m.media?.length ?? 0}:${m.text?.length ?? 0}`).join(",");
        if (ids === shownIds) return;
        const before = new Set(shownIds.split(","));
        const first = !shownIds;
        shownIds = ids;
        chatList.replaceChildren(...c.messages.map((m: any) => {
            // New messages rise in; the ones already there stay still.
            const row = el("div", `ov-msg${!first && !before.has(m.id) ? " ov-msg-new" : ""}`);
            const face = el("img", "ov-msg-face") as HTMLImageElement;
            if (m.avatar) face.src = m.avatar;
            const name = el("span", "ov-msg-name", m.author);
            if (m.color) name.style.color = m.color;
            row.append(face, el("div", "ov-msg-body"));
            row.lastElementChild!.append(name);
            if (m.text) row.lastElementChild!.append(el("div", "ov-msg-text", m.text));
            const pics = mediaBox(m.media, 208, 112);
            if (pics) {
                row.lastElementChild!.append(pics);
                // Keeps the newest in view once it has loaded and grown.
                pics.querySelectorAll("img, video").forEach(p => p.addEventListener(p.tagName === "IMG" ? "load" : "loadeddata", () => {
                    chatList.scrollTop = chatList.scrollHeight;
                }, { once: true }));
            }
            return row;
        }));
        chatList.scrollTop = chatList.scrollHeight;
    }
    input.addEventListener("keydown", e => {
        if (e.key === "Enter" && input.value.trim()) {
            send({ type: "send", text: input.value });
            input.value = "";
        }
    });

    /** Panels close with a short fade instead of vanishing. */
    function closeEl(n: HTMLElement) {
        if (!n.isConnected) return;
        n.classList.add("ov-closing");
        setTimeout(() => {
            if (n.classList.contains("ov-closing")) n.remove();
        }, 150);
    }
    function show(n: HTMLElement) {
        n.classList.remove("ov-closing");
        // Taken out and put back, so it eases in again.
        n.remove();
        layer.append(n);
    }

    function openPanel(which: "menu" | "chat" | "layout" | "edit") {
        if (panel === "edit") w.dcEdit?.(false);
        if (which === "edit") {
            if (panel === "layout") w.dcArrange?.(false);
            closeEl(menu);
            closeEl(chat);
            panel = "edit";
            confirming = false;
            return w.dcEdit?.(true);
        }
        if (which === "layout") {
            panel = "layout";
            confirming = false;
            return w.dcArrange?.(true);
        }
        if (panel === "layout") w.dcArrange?.(false);
        closeEl(which === "menu" ? chat : menu);
        panel = which;
        confirming = false;
        if (which === "menu") {
            pick = 0;
            built = "";
            show(menu);
            drawMenu();
        } else {
            shownIds = "";
            show(chat);
            drawChat();
            setTimeout(() => input.focus(), 30);
        }
    }
    w.dcOpenPanel = openPanel;
    w.dcClosePanels = () => {
        // Leaving the overlay while arranging keeps what was arranged.
        if (panel === "layout") w.dcArrange?.(false);
        if (panel === "edit") w.dcEdit?.(false);
        closeEl(menu);
        closeEl(chat);
        panel = "";
    };

    // ---- Where things go when they've been dragged ----
    function placeMenu() {
        const l = L().menu;
        if (!l) return;
        menu.style.left = px(Math.max(0, Math.min(window.innerWidth - menu.offsetWidth, l.x)));
        menu.style.top = px(Math.max(0, Math.min(window.innerHeight - menu.offsetHeight, l.y)));
    }
    function placeBox(n: HTMLElement, l: any, sized: boolean) {
        n.style.left = l ? px(l.x) : "";
        n.style.top = l ? px(l.y) : "";
        n.style.right = l ? "auto" : "";
        n.style.bottom = l ? "auto" : "";
        n.style.width = l?.w ? px(l.w) : "";
        if (sized) n.style.height = l?.h ? px(l.h) : "";
    }
    w.dcApplyLayout = () => {
        const l = L();
        drawParty();
        placeBox(notes, l.notes, false);
        placeBox(chat, l.chat, true);
        if (l.menu) placeMenu();
        else if (menu.isConnected) {
            menu.style.left = px((window.innerWidth - menu.offsetWidth) / 2);
            menu.style.top = px((window.innerHeight - menu.offsetHeight) / 2);
        }
        if (lineSample) placeLine(lineSample, state.look);
    };

    // Stand-ins while arranging, for whatever isn't showing.
    let lineSample: HTMLElement | undefined;
    let noteSample: HTMLElement | undefined;
    w.dcArrangeSamples = (on: boolean) => {
        if (on) {
            if (!state.list.length) {
                const avatar = (n: number) => `https://cdn.discordapp.com/embed/avatars/${n}.png`;
                sample = [
                    { id: "s1", name: "You", avatar: avatar(0), color: "", muted: false, down: false, level: 0, speaking: false, joinedAt: 1 },
                    { id: "s2", name: "Kris", avatar: avatar(1), color: "", muted: false, down: false, level: 0, speaking: false, joinedAt: 2 },
                    { id: "s3", name: "Susie", avatar: avatar(2), color: "", muted: true, down: false, level: 0, speaking: false, joinedAt: 3 }
                ];
            }
            if (state.look) {
                lineSample = E.lineBox(state.look);
                lineSample.textContent = "* Kris joins the party!";
                layer.append(lineSample);
                placeLine(lineSample, state.look);
            }
            noteSample = el("div", "ov-note");
            const body = el("div", "ov-note-body");
            body.append(el("div", "ov-note-head", "* Messages"), el("div", "ov-note-text", "DMs and pings pop up here."));
            noteSample.append(el("div", "ov-note-face"), body);
            notes.append(noteSample);
            show(chat);
            drawChat();
            built = "";
            show(menu);
            drawMenu();
        } else {
            sample = undefined;
            lineSample?.remove();
            lineSample = undefined;
            noteSample?.remove();
            noteSample = undefined;
            closeEl(menu);
            closeEl(chat);
        }
        drawParty();
    };

    document.addEventListener("keydown", e => {
        if (panel === "layout" || panel === "edit") return;
        if (e.key === "Escape") {
            e.preventDefault();
            if (confirming) {
                confirming = false;
                return drawMenu();
            }
            return send({ type: "close" });
        }
        if (panel !== "menu") return;
        const count = confirming ? 2 : items().length;
        if (e.key === "ArrowDown" || e.key === "s") pick = (pick + 1) % count;
        else if (e.key === "ArrowUp" || e.key === "w") pick = (pick + count - 1) % count;
        else if (e.key === "Enter" || e.key === "z" || e.key === " ") {
            e.preventDefault();
            const list = confirming ? [{ id: "yes" }, { id: "no" }] : items();
            return choose(list[pick].id);
        } else return;
        e.preventDefault();
        drawMenu();
    });
}
