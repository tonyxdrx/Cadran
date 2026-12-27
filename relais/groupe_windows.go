package main

import (
	"fmt"
	"os"
	"syscall"
	"unsafe"
)

var (
	kernel32                 = syscall.NewLazyDLL("kernel32.dll")
	createJobObject          = kernel32.NewProc("CreateJobObjectW")
	setInformationJobObject  = kernel32.NewProc("SetInformationJobObject")
	assignProcessToJobObject = kernel32.NewProc("AssignProcessToJobObject")
)

const (
	jobObjectExtendedLimitInformation = 9
	jobObjectLimitKillOnJobClose      = 0x2000
	synchronize                       = 0x00100000
	processQueryLimitedInformation    = 0x1000
)

type jobObjectBasicLimitInformation struct {
	PerProcessUserTimeLimit int64
	PerJobUserTimeLimit     int64
	LimitFlags              uint32
	MinimumWorkingSetSize   uintptr
	MaximumWorkingSetSize   uintptr
	ActiveProcessLimit      uint32
	Affinity                uintptr
	PriorityClass           uint32
	SchedulingClass         uint32
}

type jobObjectExtendedLimitInformationData struct {
	Basic                 jobObjectBasicLimitInformation
	IoInfo                [6]uint64
	ProcessMemoryLimit    uintptr
	JobMemoryLimit        uintptr
	PeakProcessMemoryUsed uintptr
	PeakJobMemoryUsed     uintptr
}

// Le relais garde la seule poignée du groupe, jamais transmise ni fermée. À sa fin, même brutale,
// Windows ferme la poignée et arrête tout le groupe.
var groupe syscall.Handle

// entrerDansLeGroupe crée le groupe puis y place le relais lui-même, avant de lancer l'outil :
// l'outil y naît donc déjà, sans instant où il pourrait en sortir. Aucune sortie n'est autorisée.
func entrerDansLeGroupe() error {
	h, _, err := createJobObject.Call(0, 0)
	if h == 0 {
		return fmt.Errorf("création : %w", err)
	}
	groupe = syscall.Handle(h)
	var limites jobObjectExtendedLimitInformationData
	limites.Basic.LimitFlags = jobObjectLimitKillOnJobClose
	if r, _, err := setInformationJobObject.Call(h, jobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limites)), unsafe.Sizeof(limites)); r == 0 {
		return fmt.Errorf("réglage : %w", err)
	}
	moi, err := syscall.GetCurrentProcess()
	if err != nil {
		return err
	}
	if r, _, err := assignProcessToJobObject.Call(h, uintptr(moi)); r == 0 {
		return fmt.Errorf("entrée : %w", err)
	}
	return nil
}

func depart(p syscall.Handle) (int64, error) {
	var cree, fini, noyau, util syscall.Filetime
	if err := syscall.GetProcessTimes(p, &cree, &fini, &noyau, &util); err != nil {
		return 0, err
	}
	return cree.Nanoseconds(), nil
}

// surveillerParent appelle fin quand le programme qui a lancé le relais disparaît.
func surveillerParent(fin func()) {
	p, err := syscall.OpenProcess(synchronize|processQueryLimitedInformation, false, uint32(os.Getppid()))
	if err != nil {
		if err == syscall.ERROR_ACCESS_DENIED {
			return // il existe, mais ne se laisse pas observer
		}
		fin()
		return
	}
	// Windows réutilise les numéros : un « parent » né après nous n'est pas le nôtre.
	moi, _ := syscall.GetCurrentProcess()
	sien, err1 := depart(p)
	mien, err2 := depart(moi)
	if err1 == nil && err2 == nil && sien > mien {
		fin()
		return
	}
	go func() {
		if r, _ := syscall.WaitForSingleObject(p, syscall.INFINITE); r == syscall.WAIT_OBJECT_0 {
			fin()
		}
	}()
}
