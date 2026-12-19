package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"syscall"
	"time"
)

var equilotlFile = map[bool]string{true: "EquilotlCli-linux-arm64", false: "EquilotlCli-linux"}[runtime.GOARCH == "arm64"]

// The names Discord runs under, in every branch and in every way it's packaged (deb, rpm, tar, AUR).
var discordProcs = []string{"Discord", "DiscordPTB", "DiscordCanary", "discord", "discord-ptb", "discord-canary"}

var flatpaks = []string{"com.discordapp.Discord", "com.discordapp.DiscordCanary"}

// $XDG_CONFIG_HOME/Deltacord, usually ~/.config/Deltacord.
func dataFolder() string {
	if dir := os.Getenv("XDG_CONFIG_HOME"); dir != "" {
		return filepath.Join(dir, "Deltacord")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".config", "Deltacord")
}

// Run as yourself: Deltacord's files belong in your own folders. The patcher asks for your password
// itself when it needs it.
func checkUser() error {
	if os.Getuid() == 0 {
		return errors.New("Run the installer as yourself, not as root (no sudo). It asks for your password when it needs it.")
	}
	return nil
}

// Discord is often installed where only the system can write (/opt, /usr/share), so the patcher runs
// with sudo, doas, run0 or pkexec, the same as Equicord's own installer. It's told who you are, so it
// patches your Discord and leaves your files yours.
func patcherCommand(patcher string, args, env []string) *exec.Cmd {
	user := os.Getenv("USER")
	if user == "" {
		user = os.Getenv("LOGNAME")
	}
	plain := append([]string{patcher}, args...)
	elevated := append(append([]string{"env"}, env...), "XDG_CONFIG_HOME="+os.Getenv("XDG_CONFIG_HOME"), "SUDO_USER="+user)

	for _, tool := range []string{"sudo", "doas", "run0", "pkexec"} {
		if _, err := exec.LookPath(tool); err == nil {
			fmt.Println("  * Your password may be needed to patch Discord.")
			return exec.Command(tool, append(elevated, plain...)...)
		}
	}
	// No way to ask for permission: try as yourself (works when Discord is a Flatpak or in your home folder).
	cmd := exec.Command(patcher, args...)
	cmd.Env = append(os.Environ(), env...)
	return cmd
}

func closeDiscord() {
	for _, p := range discordProcs {
		exec.Command("pkill", "-x", p).Run()
	}
	if _, err := exec.LookPath("flatpak"); err == nil {
		for _, app := range flatpaks {
			exec.Command("flatpak", "kill", app).Run()
		}
	}
	time.Sleep(1500 * time.Millisecond)
}

// Starts Discord again, on its own, so closing this window doesn't close Discord too.
func startDiscord() {
	start := func(name string, args ...string) bool {
		cmd := exec.Command(name, args...)
		cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
		cmd.Stdin, cmd.Stdout, cmd.Stderr = nil, nil, nil
		return cmd.Start() == nil
	}
	for _, name := range []string{"discord", "Discord", "discord-ptb", "discord-canary"} {
		if path, err := exec.LookPath(name); err == nil && start(path) {
			return
		}
	}
	if _, err := exec.LookPath("flatpak"); err == nil {
		for _, app := range flatpaks {
			if exec.Command("flatpak", "info", app).Run() == nil && start("flatpak", "run", app) {
				return
			}
		}
	}
	fmt.Println("  * Open Discord again.")
}
