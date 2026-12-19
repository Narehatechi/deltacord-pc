package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const equilotlFile = "EquilotlCli.exe"

const discordProcs = "Discord.exe,DiscordPTB.exe,DiscordCanary.exe"

// %APPDATA%\Deltacord
func dataFolder() string {
	return filepath.Join(os.Getenv("APPDATA"), "Deltacord")
}

func checkUser() error { return nil }

func patcherCommand(patcher string, args, env []string) *exec.Cmd {
	cmd := exec.Command(patcher, args...)
	cmd.Env = append(os.Environ(), env...)
	return cmd
}

func closeDiscord() {
	for _, p := range strings.Split(discordProcs, ",") {
		exec.Command("taskkill", "/F", "/IM", p).Run()
	}
	time.Sleep(1500 * time.Millisecond)
}

func startDiscord() {
	update := filepath.Join(os.Getenv("LOCALAPPDATA"), "Discord", "Update.exe")
	if _, err := os.Stat(update); err == nil {
		exec.Command(update, "--processStart", "Discord.exe").Start()
	}
}
