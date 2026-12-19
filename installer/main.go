// Deltacord installer for Windows and Linux: downloads the latest Deltacord build and patches Discord to
// load it, using Equicord's installer (Equilotl) in dev-install mode so it loads Deltacord instead of
// Equicord. What differs between the two (folders, the patcher's file, closing and starting Discord,
// asking for permission on Linux) is in os_windows.go and os_linux.go.
package main

import (
	"bufio"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	asarURL      = "https://github.com/Narehatechi/deltacord-pc/releases/download/latest/desktop.asar"
	equilotlBase = "https://github.com/Equicord/Equilotl/releases/latest/download/"
	userAgent    = "Deltacord-Installer"
)

var in = bufio.NewReader(os.Stdin)

func main() {
	fmt.Println()
	fmt.Println("  * DELTACORD")
	fmt.Println("  * A Discord mod, now on your PC.")
	fmt.Println()

	if err := checkUser(); err != nil {
		fmt.Println("  " + err.Error())
		fmt.Println()
		fmt.Print("  Press Enter to close.")
		in.ReadString('\n')
		os.Exit(1)
	}

	dataDir := dataFolder()
	asar := filepath.Join(dataDir, "deltacord.asar")
	equilotl := filepath.Join(dataDir, "installer", equilotlFile)

	fmt.Println("  Press Enter to install or update Deltacord.")
	fmt.Println("  Type U and press Enter to uninstall it.")
	fmt.Print("  > ")
	choice, _ := in.ReadString('\n')
	uninstall := strings.EqualFold(strings.TrimSpace(choice), "u")

	var err error
	if uninstall {
		err = run(dataDir, asar, equilotl, "-uninstall")
	} else {
		err = install(dataDir, asar, equilotl)
	}

	fmt.Println()
	if err != nil {
		fmt.Println("  Something went wrong:", err)
		fmt.Println("  Make sure Discord is installed and you're online, then try again.")
	} else if uninstall {
		fmt.Println("  * Deltacord was removed. Discord is back to normal.")
		startDiscord()
	} else {
		fmt.Println("  * Deltacord is installed. You are filled with DETERMINATION.")
		startDiscord()
	}
	fmt.Println()
	fmt.Print("  Press Enter to close.")
	in.ReadString('\n')
}

func install(dataDir, asar, equilotl string) error {
	closeDiscord()

	step("Downloading Deltacord")
	if err := download(asarURL, asar); err != nil {
		return err
	}
	return run(dataDir, asar, equilotl, "-install")
}

func run(dataDir, asar, equilotl, action string) error {
	closeDiscord()

	step("Getting the Discord patcher")
	if err := download(equilotlBase+equilotlFile, equilotl); err != nil {
		return err
	}
	if err := os.Chmod(equilotl, 0o755); err != nil {
		return err
	}

	step("Patching Discord")
	cmd := patcherCommand(equilotl, []string{action, "-branch", "auto"}, []string{
		"EQUICORD_DEV_INSTALL=1",
		"EQUICORD_DIRECTORY=" + asar,
		"EQUICORD_USER_DATA_DIR=" + dataDir,
	})
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("the patcher failed (%w)", err)
	}
	return nil
}

func download(url, dest string) error {
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return err
	}
	req, err := http.NewRequest("GET", url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", userAgent)
	res, err := (&http.Client{Timeout: 5 * time.Minute}).Do(req)
	if err != nil {
		return fmt.Errorf("couldn't download %s (%w)", filepath.Base(dest), err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("couldn't download %s (%s)", filepath.Base(dest), res.Status)
	}

	tmp := dest + ".download"
	out, err := os.Create(tmp)
	if err != nil {
		return err
	}
	n, err := io.Copy(out, res.Body)
	out.Close()
	if err == nil && res.ContentLength > 0 && n != res.ContentLength {
		err = fmt.Errorf("the download of %s was cut short", filepath.Base(dest))
	}
	if err != nil {
		os.Remove(tmp)
		return err
	}
	os.Remove(dest)
	return os.Rename(tmp, dest)
}

func step(text string) {
	fmt.Println("  * " + text + "...")
}
