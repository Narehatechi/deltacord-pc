/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The editor inside Deltacord's overlay (EDIT in the call menu): a Deltarune menu over your game, so
 * you change the look while seeing the real thing. Arrow keys (or W/S) pick a row, left/right (or
 * A/D, or clicking the arrows) change it, Q/E or Tab switch tabs, Esc closes. Every change shows at
 * once on the real party, popups, chat and videos behind it. Self-contained: shipped as source.
 */

export function editPage() {
    const w = window as unknown as Record<string, any>;
    const layer = (document.querySelector(".dc-ov-layer") ?? document.body) as HTMLElement;
    const send = (action: unknown) => console.log("dc-overlay:" + JSON.stringify(action));
    const el = (tag: string, cls?: string, text?: string) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined) n.textContent = text;
        return n;
    };

    let state: any = {};
    w.dcEditState = (s: any) => {
        state = s;
        if (open) draw();
    };

    interface Row { label: string; value(): string; change(dir: 1 | -1): void; }
    const cycle = <T,>(list: readonly T[], now: T, dir: 1 | -1) => list[(list.indexOf(now) + dir + list.length) % list.length] ?? list[0];
    const look = () => state.look ?? {};
    const prefs = () => state.prefs ?? {};
    const opacity = () => prefs().opacity ?? {};
    const setLook = (patch: object) => {
        // Shown at once; Discord's side saves it and sends it back.
        state = { ...state, look: { ...look(), ...patch } };
        send({ type: "look", patch });
        // The real overlay behind redraws with it right away.
        if (w.dcParty) w.dcParty(state);
        else draw();
    };
    const setPref = (key: string, value: unknown) => {
        state = { ...state, prefs: { ...prefs(), [key]: value } };
        send({ type: "pref", key, value });
        if (w.dcParty) w.dcParty(state);
        else draw();
    };
    const onOff = (v: boolean) => (v ? "ON" : "OFF");
    const percent = (v: number) => `${Math.round(v * 100)}%`;
    const PLACES = ["top-left", "top-right", "bottom-left", "bottom-right", "top", "bottom", "left", "right"] as const;
    const PLACE_NAMES: Record<string, string> = { "top-left": "TOP LEFT", "top-right": "TOP RIGHT", "bottom-left": "BOTTOM LEFT", "bottom-right": "BOTTOM RIGHT", top: "TOP", bottom: "BOTTOM", left: "LEFT", right: "RIGHT", free: "WHERE DRAGGED" };
    const ALPHAS = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
    const PARTY_ALPHAS = [0, 20, 40, 60, 80, 100];
    const near = (list: number[], v: number) => list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), list[0]);
    const alphaRow = (label: string, key: string, fallback: number): Row => ({
        label,
        value: () => percent(opacity()[key] ?? fallback),
        change: dir => setPref("opacity", { ...opacity(), [key]: cycle(ALPHAS, near(ALPHAS, opacity()[key] ?? fallback), dir) })
    });
    const lookToggle = (label: string, key: string): Row => ({ label, value: () => onOff(!!look()[key]), change: () => setLook({ [key]: !look()[key] }) });
    const prefToggle = (label: string, key: string): Row => ({ label, value: () => onOff(!!prefs()[key]), change: () => setPref(key, !prefs()[key]) });

    const TABS: { name: string; rows: () => Row[]; }[] = [
        {
            name: "PARTY", rows: () => [
                { label: "Look", value: () => String(state.presets?.[presetPick] ?? "").toUpperCase(), change: dir => {
                    const list = state.presets ?? [];
                    if (!list.length) return;
                    presetPick = (presetPick + dir + list.length) % list.length;
                    send({ type: "preset", name: list[presetPick] });
                    draw();
                } },
                { label: "Place", value: () => PLACE_NAMES[look().place] ?? "", change: dir => setLook({ place: cycle(PLACES, look().place, dir) }) },
                {
                    label: "Size", value: () => `${Math.round((look().scale || 1) * (look().textSize || 16))}PX`,
                    change: dir => {
                        const scales = [16, 32, 48].map(s => s / (look().textSize || 16)).filter(s => s >= 0.5 && s <= 4);
                        setLook({ scale: cycle(scales, near(scales, look().scale || 1), dir) });
                    }
                },
                { label: "Rows", value: () => (look().rowStyle === "stacked" ? "STACKED" : "SLIM"), change: () => setLook({ rowStyle: look().rowStyle === "stacked" ? "inline" : "stacked" }) },
                { label: "Avatars", value: () => onOff(!!look().avatar), change: () => setLook({ avatar: look().avatar ? 0 : 16 }) },
                lookToggle("HP bars", "showHp"),
                lookToggle("Leave me out", "hideSelf"),
                { label: "Fade when quiet", value: () => onOff((look().idleFade ?? 0) > 0), change: () => setLook({ idleFade: (look().idleFade ?? 0) > 0 ? 0 : 8 }) }
            ]
        },
        {
            name: "SEE-THROUGH", rows: () => [
                { label: "Party", value: () => `${Math.round(look().panelOpacity ?? 100)}%`, change: dir => setLook({ panelOpacity: cycle(PARTY_ALPHAS, near(PARTY_ALPHAS, look().panelOpacity ?? 100), dir) }) },
                alphaRow("Messages", "notes", 0.8),
                alphaRow("Chat", "chat", 0.8),
                alphaRow("Menu", "menu", 0.85),
                alphaRow("Join/leave line", "line", 0.9),
                ...(prefs().videos ? [alphaRow("Stream", "stream", 1), alphaRow("Cameras", "cameras", 0.9)] : [])
            ]
        },
        ...(prefs().videos ? [{
            name: "VIDEOS", rows: (): Row[] => [
                prefToggle("Stream corner", "streamView"),
                prefToggle("Cameras", "cameraView"),
                prefToggle("My own too", "showMine"),
                { label: "Size", value: () => String(prefs().streamSize ?? "medium").toUpperCase(), change: dir => setPref("streamSize", cycle(["small", "medium", "large"], prefs().streamSize ?? "medium", dir)) }
            ]
        }] : []),
        {
            name: "POPUPS", rows: () => [
                prefToggle("Messages pop up", "overlayNotifications"),
                prefToggle("Join/leave lines", "lines")
            ]
        }
    ];
    let presetPick = 0;

    let open = false;
    let tab = 0;
    let pick = 0;
    const panel = el("div", "ov-panel ov-edit");
    const soul = el("div", "ov-soul");

    function rows() {
        return TABS[tab]?.rows() ?? [];
    }

    function draw() {
        const list = rows();
        pick = Math.max(0, Math.min(pick, list.length + 1));
        const tabs = el("div", "ov-edit-tabs");
        TABS.forEach((t, i) => {
            const b = el("div", `ov-edit-tab${i === tab ? " ov-item-on" : ""}`, t.name);
            b.addEventListener("click", () => {
                tab = i;
                pick = 0;
                draw();
            });
            tabs.append(b);
        });
        const body = el("div", "ov-edit-rows");
        list.forEach((r, i) => {
            const row = el("div", `ov-item ov-edit-row${i === pick ? " ov-item-on" : ""}`);
            const left = el("span", "ov-edit-arrow", "◄");
            const right = el("span", "ov-edit-arrow", "►");
            left.addEventListener("click", e => {
                e.stopPropagation();
                r.change(-1);
            });
            right.addEventListener("click", e => {
                e.stopPropagation();
                r.change(1);
            });
            row.append(el("span", "ov-edit-label", r.label), el("span", "ov-edit-value"));
            row.lastElementChild!.append(left, el("span", "", ` ${r.value()} `), right);
            row.addEventListener("mouseenter", () => {
                pick = i;
                moveSoul();
            });
            row.addEventListener("click", () => r.change(1));
            body.append(row);
        });
        const buttons = el("div", "ov-edit-buttons");
        const button = (label: string, index: number, go: () => void) => {
            const b = el("div", `ov-item ov-edit-button${pick === index ? " ov-item-on" : ""}`, label);
            b.addEventListener("click", go);
            b.addEventListener("mouseenter", () => {
                pick = index;
                moveSoul();
            });
            buttons.append(b);
        };
        button("MOVE THINGS", list.length, () => {
            close(false);
            w.dcOpenPanel?.("layout");
        });
        button("DONE", list.length + 1, () => close(true));
        panel.replaceChildren(el("div", "ov-panel-head", "* Overlay"), tabs, body, buttons, el("div", "ov-hint", "↑↓ pick · ←→ change · Q/E tabs · Esc done"), soul);
        if (!panel.isConnected) layer.append(panel);
        panel.style.left = `${Math.round((window.innerWidth - panel.offsetWidth) / 2)}px`;
        panel.style.top = `${Math.round((window.innerHeight - panel.offsetHeight) / 2)}px`;
        moveSoul();
    }

    function moveSoul() {
        const items = [...panel.querySelectorAll<HTMLElement>(".ov-edit-row, .ov-edit-button")];
        items.forEach((n, i) => n.classList.toggle("ov-item-on", i === pick));
        const on = items[pick];
        if (!on) return;
        const box = panel.getBoundingClientRect();
        const r = on.getBoundingClientRect();
        soul.style.left = `${Math.round(r.left - box.left + 4)}px`;
        soul.style.top = `${Math.round(r.top - box.top + (r.height - 12) / 2)}px`;
    }

    function close(tell: boolean) {
        if (!open) return;
        open = false;
        layer.classList.remove("ov-editing");
        panel.classList.add("ov-closing");
        setTimeout(() => {
            if (!open) {
                panel.remove();
                panel.classList.remove("ov-closing");
            }
        }, 150);
        if (tell) send({ type: "close" });
    }

    w.dcEdit = (on: boolean) => {
        if (!on) return close(false);
        open = true;
        tab = 0;
        pick = 0;
        presetPick = Math.max(0, (state.presets ?? []).indexOf(state.preset));
        panel.classList.remove("ov-closing");
        layer.classList.add("ov-editing");
        draw();
    };

    document.addEventListener("keydown", e => {
        if (!open) return;
        const list = rows();
        const count = list.length + 2;
        const k = e.key;
        let handled = true;
        if (k === "Escape") close(true);
        else if (k === "ArrowDown" || k === "s") pick = (pick + 1) % count;
        else if (k === "ArrowUp" || k === "w") pick = (pick + count - 1) % count;
        else if ((k === "ArrowRight" || k === "d") && list[pick]) list[pick].change(1);
        else if ((k === "ArrowLeft" || k === "a") && list[pick]) list[pick].change(-1);
        else if (k === "e" || (k === "Tab" && !e.shiftKey)) {
            tab = (tab + 1) % TABS.length;
            pick = 0;
        } else if (k === "q" || (k === "Tab" && e.shiftKey)) {
            tab = (tab + TABS.length - 1) % TABS.length;
            pick = 0;
        } else if (k === "Enter" || k === "z" || k === " ") {
            if (list[pick]) list[pick].change(1);
            else (panel.querySelectorAll<HTMLElement>(".ov-edit-button")[pick - list.length])?.click();
        } else handled = false;
        if (!handled) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (open) draw();
    }, true);
}
