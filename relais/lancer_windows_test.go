package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

const (
	detachedProcess        = 0x8
	createNewProcessGroup  = 0x200
	createBreakawayFromJob = 0x01000000
)

// Le programme d'essai joue tous les rôles : relais, outil, programme laissé derrière, parent.
func TestMain(m *testing.M) {
	if role := os.Getenv("ESSAI_ROLE"); role != "" && len(os.Args) > 1 {
		os.Unsetenv("ESSAI_ROLE")
		jouer(role, os.Args[1:])
	}
	os.Exit(m.Run())
}

func moi() string { p, _ := os.Executable(); return p }

func jouer(role string, args []string) {
	switch role {
	case "relais": // args : rôle de l'outil, arguments
		os.Setenv("ESSAI_ROLE", args[0])
		os.Exit(executer(append([]string{"lancer", moi()}, args[1:]...), os.Stdin, os.Stdout, os.Stderr))
	case "code":
		n, _ := strconv.Atoi(args[0])
		os.Exit(n)
	case "echo":
		b, _ := json.Marshal(args[1:])
		os.WriteFile(args[0], b, 0o600)
		os.Exit(0)
	case "dormir":
		time.Sleep(time.Minute)
		os.Exit(0)
	case "famille": // lance un enfant détaché, un petit-enfant détaché, et tente de sortir du groupe
		var pids []string
		for _, drapeaux := range []uint32{0, detachedProcess | createNewProcessGroup, createBreakawayFromJob | detachedProcess} {
			c := exec.Command(moi(), "x")
			c.Env = append(os.Environ(), "ESSAI_ROLE=dormir")
			c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: drapeaux}
			if err := c.Start(); err == nil {
				pids = append(pids, strconv.Itoa(c.Process.Pid))
			}
		}
		os.WriteFile(args[0]+".tmp", []byte(strings.Join(pids, " ")), 0o600)
		os.Rename(args[0]+".tmp", args[0])
		if len(args) > 1 {
			os.Exit(0)
		}
		time.Sleep(time.Minute)
		os.Exit(0)
	case "parent": // lance un relais puis disparaît brutalement
		c := exec.Command(moi(), "famille", args[0])
		c.Env = append(os.Environ(), "ESSAI_ROLE=relais")
		c.Start()
		attendreFichier(args[0])
		p, _ := syscall.GetCurrentProcess()
		syscall.TerminateProcess(p, 9)
	}
}

func attendreFichier(f string) []string {
	for i := 0; i < 200; i++ {
		if b, err := os.ReadFile(f); err == nil {
			return strings.Fields(string(b))
		}
		time.Sleep(50 * time.Millisecond)
	}
	return nil
}

func relais(args ...string) *exec.Cmd {
	c := exec.Command(moi(), args...)
	c.Env = append(os.Environ(), "ESSAI_ROLE=relais")
	return c
}

func vivant(pid int) bool {
	h, err := syscall.OpenProcess(synchronize, false, uint32(pid))
	if err != nil {
		return false
	}
	defer syscall.CloseHandle(h)
	r, _ := syscall.WaitForSingleObject(h, 0)
	return r == syscall.WAIT_TIMEOUT
}

func exigerMorts(t *testing.T, pids []string) {
	t.Helper()
	if len(pids) < 2 {
		t.Fatalf("la famille n'a pas été lancée : %v", pids)
	}
	for _, s := range pids {
		n, _ := strconv.Atoi(s)
		mort := false
		for i := 0; i < 100 && !mort; i++ {
			if mort = !vivant(n); !mort {
				time.Sleep(50 * time.Millisecond)
			}
		}
		if !mort {
			t.Errorf("le programme %s survit", s)
		}
	}
}

func TestCodeDeSortie(t *testing.T) {
	for _, n := range []int{0, 1, 7, 255} {
		c := relais("code", strconv.Itoa(n))
		c.Run()
		if got := c.ProcessState.ExitCode(); got != n {
			t.Errorf("code %d au lieu de %d", got, n)
		}
	}
}

func TestArgumentsIntacts(t *testing.T) {
	f := filepath.Join(t.TempDir(), "args été.json")
	voulu := []string{"", "deux mots", `"guillemets"`, `fin\`, `C:\a b\`, `\\"x`, "ligne 1\nligne 2", "%PATH% & | > ^", "é « œ » 日本 🙂", "--", "-p"}
	if err := relais(append([]string{"echo", f}, voulu...)...).Run(); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(f)
	var lu []string
	json.Unmarshal(b, &lu)
	if !reflect.DeepEqual(lu, voulu) {
		t.Fatalf("\nlu    %q\nvoulu %q", lu, voulu)
	}
}

func TestToutFermeAvecLeRelaisTue(t *testing.T) {
	f := filepath.Join(t.TempDir(), "pids")
	c := relais("famille", f)
	if err := c.Start(); err != nil {
		t.Fatal(err)
	}
	pids := attendreFichier(f)
	c.Process.Kill()
	c.Wait()
	exigerMorts(t, pids)
}

func TestToutFermeQuandLOutilFinit(t *testing.T) {
	f := filepath.Join(t.TempDir(), "pids")
	c := relais("famille", f, "finir")
	c.Run()
	if got := c.ProcessState.ExitCode(); got != 0 {
		t.Errorf("code %d", got)
	}
	exigerMorts(t, attendreFichier(f))
}

func TestToutFermeQuandLAppDisparait(t *testing.T) {
	f := filepath.Join(t.TempDir(), "pids")
	c := exec.Command(moi(), f)
	c.Env = append(os.Environ(), "ESSAI_ROLE=parent")
	c.Run()
	exigerMorts(t, attendreFichier(f))
}

func TestRefuse(t *testing.T) {
	for prog, code := range map[string]int{`C:\x\claude.cmd`: codeUsage, `C:\x\a.BAT`: codeUsage, "claude.exe": codeUsage, `C:\absent\claude.exe`: codeAbsent} {
		var e strings.Builder
		if got := lancerAPart(prog, &e); got != code {
			t.Errorf("%s : code %d, voulu %d (%s)", prog, got, code, strings.TrimSpace(e.String()))
		}
	}
}

// Dans un processus à part : « lancer » place son propre processus dans le groupe.
func lancerAPart(prog string, e *strings.Builder) int {
	c := exec.Command(moi(), "-test.run=^TestAideLancer$")
	c.Env = append(os.Environ(), "ESSAI_PROG="+prog)
	c.Stderr = e
	c.Run()
	return c.ProcessState.ExitCode()
}

func TestAideLancer(t *testing.T) {
	if p := os.Getenv("ESSAI_PROG"); p != "" {
		os.Exit(lancer(p, nil, os.Stderr))
	}
}
