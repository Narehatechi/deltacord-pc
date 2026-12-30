/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The Jukebox panel: a small window that floats over Discord (so the call stays in view), in
 * Deltacord's style, with the same things as the mobile Jukebox.
 */

import { button, h } from "../deltalogger/ui";
import { Fun, Repeat } from "./engine";
import { addFiles, LIMITS, moveTrack, onLibraryChange, removeTrack, Shelf, Track, tracks } from "./library";
import * as player from "./player";
import { settings } from "./settings";

const REPEATS: Repeat[] = ["off", "all", "one"];
const SPEEDS: [number, string][] = [[0.5, "0.5× deep"], [0.75, "0.75×"], [1, "1× normal"], [1.25, "1.25×"], [1.5, "1.5×"], [2, "2× chipmunk"]];
const SOUNDS: [keyof Fun, string][] = [["echo", "Echo"], ["crush", "8-bit"], ["robot", "Robot"], ["radio", "Radio"], ["underwater", "Underwater"], ["bass", "Bass boost"], ["wobble", "Wobble"]];
const CABLE_URL = "https://vb-audio.com/Cable/";

let panel: HTMLElement | undefined;
let body: HTMLElement | undefined;
let ticker: ReturnType<typeof setInterval> | undefined;
let unsubscribe: (() => void)[] = [];
let dragging = false;

const clock = (s = 0) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const mb = (n: number) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;

function pickFiles(shelf: Shelf) {
    const input = h("input", { type: "file", accept: "audio/*", multiple: true, style: "display:none" });
    input.addEventListener("change", async () => {
        const files = [...(input.files ?? [])];
        input.remove();
        if (!files.length) return;
        player.say(`Adding ${files.length === 1 ? files[0].name : `${files.length} files`}...`);
        try {
            const tooBig = await addFiles(shelf, files);
            if (tooBig.length) player.say(`Too big (over ${mb(LIMITS[shelf])}): ${tooBig.join(", ")}`, true);
            else player.say(shelf === "songs" ? "Added to the Jukebox." : "Added to the sound effects.");
        } catch (err) {
            player.say(`Couldn't add that: ${(err as Error)?.message ?? err}`, true);
        }
    });
    document.body.append(input);
    input.click();
}

function slider(label: string, value: number, min: number, max: number, onInput: (v: number) => void, hint?: string) {
    const out = h("span", { class: "jb-value" }, `${Math.round(value * 100)}%`);
    const input = h("input", { class: "jb-range", type: "range", min: String(min), max: String(max), step: "0.05", value: String(value) });
    input.addEventListener("input", () => {
        out.textContent = `${Math.round(Number(input.value) * 100)}%`;
        onInput(Number(input.value));
    });
    input.addEventListener("pointerdown", () => { dragging = true; });
    input.addEventListener("pointerup", () => { dragging = false; });
    return h("label", { class: "jb-slider" },
        h("span", { class: "jb-slider-label" }, label), input, out,
        hint && h("span", { class: "jb-hint jb-wide" }, hint));
}

function check(label: string, on: boolean, change: (on: boolean) => void) {
    const input = h("input", { type: "checkbox", checked: on });
    input.addEventListener("change", () => change(input.checked));
    return h("label", { class: "jb-check" }, input, h("span", null, label));
}

function airLine(s: ReturnType<typeof player.state>) {
    if (s.air === "no-cable") {
        return h("div", { class: "jb-air jb-bad" },
            h("div", null, "* To play into the call, install VB-CABLE (free, by VB-Audio), then restart Discord. Until then, only you hear the Jukebox."),
            h("div", { class: "dc-buttons" }, button("Get VB-CABLE", () => VencordNative.native.openExternal(CABLE_URL), "primary")));
    }
    if (s.air === "error") return h("div", { class: "jb-air jb-bad" }, `* Couldn't play into the call: ${s.airError}`);
    if (s.air === "on") {
        return h("div", { class: "jb-air jb-on" },
            h("span", null, "● ON AIR: everyone in the call hears it."),
            button("Give my mic back", () => void player.release()));
    }
    return h("div", { class: "jb-air" }, s.inCall
        ? "* Play something and everyone in the call hears it."
        : "* Not in a call: only you hear it.");
}

function nowPlaying(s: ReturnType<typeof player.state>) {
    if (!s.current) return h("div", { class: "jb-now jb-idle" }, "* Nothing playing.");
    const bar = h("div", { class: "jb-bar", title: "Click to jump" },
        h("div", { class: "jb-bar-fill", style: `width:${s.duration ? (s.position / s.duration) * 100 : 0}%` }));
    bar.addEventListener("click", e => {
        const r = bar.getBoundingClientRect();
        player.seek(((e.clientX - r.left) / r.width) * s.duration, false);
    });
    const many = s.queueLength > 1 || settings.store.repeat === "all";
    return h("div", { class: "jb-now" },
        h("div", { class: "jb-title" }, `${s.paused ? "❚❚" : "♪"} ${s.current.name}`),
        bar,
        h("div", { class: "jb-times" }, h("span", { class: "jb-time" }, clock(s.position)), h("span", null, clock(s.duration))),
        h("div", { class: "jb-transport" },
            button("⏮", () => void player.previous()),
            button("−10s", () => player.seek(-10, true)),
            button(s.paused ? "▶" : "❚❚", () => player.pause(!s.paused), "primary"),
            button("+10s", () => player.seek(10, true)),
            Object.assign(button("⏭", () => void player.next()), { disabled: !many }),
            button("Stop", player.stop, "danger")
        )
    );
}

function modes() {
    const repeat = settings.store.repeat as Repeat;
    const shuffle = settings.store.shuffle;
    return h("div", { class: "jb-row" },
        button(`Repeat: ${repeat}`, () => player.setMode(REPEATS[(REPEATS.indexOf(repeat) + 1) % REPEATS.length], shuffle), repeat === "off" ? "secondary" : "primary"),
        button(`Shuffle: ${shuffle ? "on" : "off"}`, () => player.setMode(repeat, !shuffle), shuffle ? "primary" : "secondary"),
        button("▶ Play all", player.playAll)
    );
}

function songList(current: Track | undefined) {
    const songs = tracks("songs");
    return h("div", { class: "jb-section" },
        h("div", { class: "jb-heading" }, `SONGS (${songs.length})`),
        songs.length
            ? h("div", { class: "jb-list" }, songs.map((t, i) => h("div", { class: `jb-track${current?.id === t.id ? " jb-playing" : ""}` },
                h("button", { class: "jb-track-name", type: "button", title: "Play", onclick: () => player.play(t) }, `${current?.id === t.id ? "♪ " : ""}${t.name}`),
                h("span", { class: "jb-size" }, mb(t.size)),
                h("button", { class: "jb-icon", type: "button", title: "Move up", disabled: i === 0, onclick: () => void moveTrack("songs", t.id, -1) }, "↑"),
                h("button", { class: "jb-icon", type: "button", title: "Move down", disabled: i === songs.length - 1, onclick: () => void moveTrack("songs", t.id, 1) }, "↓"),
                h("button", { class: "jb-icon jb-remove", type: "button", title: "Remove", onclick: () => { player.forgetTrack(t.id); void removeTrack("songs", t.id); } }, "✕")
            )))
            : h("div", { class: "jb-hint" }, "Add songs from your PC (up to 60 MB each). They're kept in Deltacord."),
        h("div", { class: "dc-buttons" }, button("+ Add songs", () => pickFiles("songs"), "primary"))
    );
}

function effectsPad(s: ReturnType<typeof player.state>) {
    const effects = tracks("effects");
    return h("div", { class: "jb-section" },
        h("div", { class: "jb-heading" }, `SOUND EFFECTS (${effects.length})`),
        h("div", { class: "jb-pad" },
            effects.map(t => {
                const b = button(t.name.length > 16 ? `${t.name.slice(0, 15)}…` : t.name, () => void player.playEffect(t));
                b.title = `${t.name}\nRight-click to remove.`;
                b.addEventListener("contextmenu", e => {
                    e.preventDefault();
                    player.forgetTrack(t.id);
                    void removeTrack("effects", t.id);
                    player.say(`Removed ${t.name}.`);
                });
                return b;
            }),
            button("+ Add", () => pickFiles("effects"), "primary")
        ),
        s.effectsPlaying > 0 && h("div", { class: "dc-buttons" }, button("Stop sounds", player.stopEffects, "danger")),
        h("div", { class: "jb-hint" }, effects.length
            ? "Click one to play it, on top of any music. Right-click to remove."
            : "Add short sounds (up to 5 MB) to play with one click.")
    );
}

function mixer() {
    const st = settings.store;
    const set = (key: "volume" | "voice" | "effectsVolume" | "hearVolume") => (v: number) => { st[key] = v; player.applyMix(); };
    return h("div", { class: "jb-section" },
        h("div", { class: "jb-heading" }, "MIX"),
        slider("Music", st.volume, 0, 2, set("volume")),
        slider("Sound effects", st.effectsVolume, 0, 2, set("effectsVolume")),
        slider("My voice", st.voice, 0, 1, set("voice"), "0% sends only the music."),
        check("Hear it myself", st.hear, on => { st.hear = on; player.applyMix(); redraw(); }),
        st.hear && slider("How loud I hear it", st.hearVolume, 0, 1.5, set("hearVolume")),
        check("Lower the music while I talk", st.duck, on => { st.duck = on; player.applyMix(); }),
        check("Fade songs in and out", st.fade, on => { st.fade = on; player.applyMix(); })
    );
}

function myMic() {
    const st = settings.store;
    const on = player.isMonitoring();
    const f = player.fun();
    return h("div", { class: "jb-section" },
        h("div", { class: "jb-heading" }, "MY MIC"),
        check("Clean up my mic (noise suppression)", st.micCleanup, v => { st.micCleanup = v; player.applyMix(); }),
        check("Echo cancellation (only for speakers)", st.micEcho, v => { st.micEcho = v; player.applyMix(); }),
        check("Hear my mic", on, v => void player.setMonitor(v)),
        on && slider("How loud I hear myself", st.monitorVolume, 0, 1.5, v => { st.monitorVolume = v; player.applyMix(); }),
        on && h("div", { class: "jb-meter" }, h("div", { class: "jb-meter-fill" })),
        on && f.voiceBackwards && h("div", { class: "jb-listen" }),
        h("div", { class: "jb-hint" }, on
            ? "You hear yourself the way the call does: backwards and with effects, if those are on. Use headphones, or it'll squeal. Off again when Discord restarts."
            : "Hear your own voice, to test backwards and the effects before (or during) a call. Ctrl+Alt+M turns it on and off.")
    );
}

function funStuff() {
    const f = player.fun();
    const speed = h("select", { class: "dc-select" }, SPEEDS.map(([v, label]) => h("option", { value: String(v), selected: v === f.speed }, label)));
    speed.addEventListener("change", () => player.setFun({ speed: Number(speed.value) }));
    return h("div", { class: "jb-section" },
        h("div", { class: "jb-heading" }, "FUN"),
        h("label", { class: "jb-slider" }, h("span", { class: "jb-slider-label" }, "Speed"), speed),
        h("div", { class: "jb-pad" },
            button("Backwards", () => player.setFun({ reverse: !f.reverse }), f.reverse ? "primary" : "secondary"),
            SOUNDS.map(([key, label]) => button(label, () => player.setFun({ [key]: !f[key] }), f[key] ? "primary" : "secondary"))
        ),
        check("Change my voice too", f.voiceToo, on => player.setFun({ voiceToo: on })),
        check("My voice backwards", f.voiceBackwards, on => player.setFun({ voiceBackwards: on })),
        f.voiceBackwards && backwardsMode(f.backwardsMode),
        f.voiceBackwards && h("div", { class: "jb-hint" }, f.backwardsMode === "chunks"
            ? "Everything you say comes out in short reversed pieces, almost straight away. Quick, but scrambled more than backwards."
            : "Say something, then pause: the whole sentence plays back reversed, like a tape played the wrong way. Turn on \"Hear my mic\" to try it."),
        button("Reset", () => player.setFun({ speed: 1, reverse: false, echo: false, crush: false, robot: false, radio: false, underwater: false, bass: false, wobble: false, voiceToo: false, voiceBackwards: false }))
    );
}

function backwardsMode(mode: string) {
    const pick = h("select", { class: "dc-select" },
        h("option", { value: "sentences", selected: mode !== "chunks" }, "Whole sentences"),
        h("option", { value: "chunks", selected: mode === "chunks" }, "Short chunks"));
    pick.addEventListener("change", () => player.setFun({ backwardsMode: pick.value as "sentences" | "chunks" }));
    return h("label", { class: "jb-slider" }, h("span", { class: "jb-slider-label" }, "Backwards by"), pick);
}

function redraw() {
    if (!body || dragging) return;
    const s = player.state();
    const note = player.currentNote();
    const scroll = body.scrollTop;
    const parts: (Node | null)[] = [
        note ? h("div", { class: `jb-note${note.bad ? " jb-bad" : ""}` }, note.text) : null,
        airLine(s),
        nowPlaying(s),
        modes(),
        songList(s.current),
        effectsPad(s),
        mixer(),
        myMic(),
        funStuff()
    ];
    body.replaceChildren(...parts.filter((n): n is Node => n !== null));
    body.scrollTop = scroll;
}

/** Just the time and bar, several times a second. */
function tick() {
    if (!panel) return;
    const meter = panel.querySelector<HTMLElement>(".jb-meter-fill");
    if (meter) meter.style.width = `${Math.round(Math.sqrt(player.micLevel()) * 100)}%`;
    const listen = panel.querySelector(".jb-listen");
    if (listen) listen.textContent = player.listening() ? "● Listening… pause to hear it backwards" : "";
    const s = player.state();
    if (!s.current || s.paused) return;
    const time = panel.querySelector(".jb-time");
    const fill = panel.querySelector<HTMLElement>(".jb-bar-fill");
    if (time) time.textContent = clock(s.position);
    if (fill) fill.style.width = `${s.duration ? (s.position / s.duration) * 100 : 0}%`;
}

export function openPanel() {
    if (panel) return void panel.querySelector<HTMLElement>(".jb-body")?.focus();
    body = h("div", { class: "jb-body", tabindex: "-1" });
    const head = h("div", { class: "jb-head" },
        h("div", { class: "jb-head-title" }, "* JUKEBOX"),
        h("button", { class: "dc-close", type: "button", "aria-label": "Close", onclick: closePanel }, "✕"));
    panel = h("div", { class: "jb-panel", role: "dialog", "aria-label": "Jukebox" }, head, body);

    // Drag it around by its title.
    head.addEventListener("pointerdown", e => {
        if ((e.target as HTMLElement).closest("button") || !panel) return;
        const r = panel.getBoundingClientRect();
        const dx = e.clientX - r.left;
        const dy = e.clientY - r.top;
        const move = (ev: PointerEvent) => {
            if (!panel) return;
            panel.style.left = `${Math.min(Math.max(0, ev.clientX - dx), innerWidth - 120)}px`;
            panel.style.top = `${Math.min(Math.max(0, ev.clientY - dy), innerHeight - 60)}px`;
            panel.style.right = "auto";
            panel.style.bottom = "auto";
        };
        const up = () => {
            removeEventListener("pointermove", move);
            removeEventListener("pointerup", up);
        };
        addEventListener("pointermove", move);
        addEventListener("pointerup", up);
    });

    document.body.append(panel);
    unsubscribe = [player.onPlayerChange(redraw), onLibraryChange(redraw)];
    ticker = setInterval(tick, 80);
    redraw();
}

export function closePanel() {
    clearInterval(ticker);
    unsubscribe.forEach(fn => fn());
    unsubscribe = [];
    panel?.remove();
    panel = undefined;
    body = undefined;
}

export const togglePanel = () => panel ? closePanel() : openPanel();
export const panelOpen = () => !!panel;
